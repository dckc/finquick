// secret-tool, faked for tests

/**
 * secret-tool over a map, items by schema and petname, as the real one
 * answers: secrets and all. Each item keeps its attributes, as `attrs`.
 * @param {Map<string, { label: string, secret: string, attrs: Record<string, string> }>} items
 */
export const fakeSecretTool = items => async (/** @type {string[]} */ args, /** @type {string} */ input) => {
  const [cmd, ...rest] = args.filter(a => !a.startsWith('--'));
  /** @type {Record<string, string>} */
  const at = {};
  for (let i = 0; i < rest.length; i += 2) at[rest[i]] = rest[i + 1];
  const key = `${at['xdg:schema']}/${at.petname}`;
  /** @param {{ attrs: Record<string, string> }} it as the real one matches: every attribute asked for */
  const matches = it => Object.entries(at).every(([k, v]) => it.attrs[k] === v);
  const hit = items.get(key);
  if (cmd === 'lookup') return hit && matches(hit) ? { code: 0, stdout: `${hit.secret}\n` } : { code: 1, stdout: '' };
  if (cmd === 'store') {
    items.set(key, { label: args[1].replace(/^--label=/, ''), secret: input, attrs: at });
    return { code: 0, stdout: '' };
  }
  if (cmd === 'clear') return { code: hit && matches(hit) && items.delete(key) ? 0 : 1, stdout: '' };
  if (cmd === 'search') {
    const blocks = [...items.entries()]
      .filter(([, it]) => matches(it))
      .map(([, it], i) => `[/${i}]\nlabel = ${it.label}\nsecret = ${it.secret}\n`);
    return { code: blocks.length ? 0 : 1, stdout: blocks.join('') };
  }
  throw Error(`unexpected: ${args}`);
};

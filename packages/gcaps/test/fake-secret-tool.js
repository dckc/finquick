// secret-tool, faked for tests

/** secret-tool over a map, items by service and petname, as the real one answers: secrets and all */
export const fakeSecretTool = items => async (args, input) => {
  const [cmd] = args;
  const attrs = args.filter(a => !a.startsWith('--')).slice(1);
  const at = Object.fromEntries([[attrs[0], attrs[1]], [attrs[2], attrs[3]]]);
  const key = `${at.service}/${at.petname}`;
  if (cmd === 'lookup') return items.has(key) ? { code: 0, stdout: `${items.get(key).secret}\n` } : { code: 1, stdout: '' };
  if (cmd === 'store') {
    items.set(key, { label: args[1].replace(/^--label=/, ''), secret: input });
    return { code: 0, stdout: '' };
  }
  if (cmd === 'clear') return { code: items.delete(key) ? 0 : 1, stdout: '' };
  if (cmd === 'search') {
    const blocks = [...items.entries()]
      .filter(([k]) => k.startsWith(`${args[3]}/`))
      .map(([, it], i) => `[/${i}]\nlabel = ${it.label}\nsecret = ${it.secret}\n`);
    return { code: blocks.length ? 0 : 1, stdout: blocks.join('') };
  }
  throw Error(`unexpected: ${args}`);
};

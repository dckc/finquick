/**
 * @file Load src/ as Apps Script does: every file in one global scope, in name order (as clasp pushes them).
 */

/**
 * Run src's files in a context of their own, and get the names asked for.
 * (Top-level consts aren't properties of the context, so the scripts hand
 * them back.)
 * @param {{ readFile: typeof import('node:fs/promises').readFile,
 *   readdir: typeof import('node:fs/promises').readdir,
 *   vm: typeof import('node:vm') }} io
 * @param {string[]} names
 */
export const loadSrc = async ({ readFile, readdir, vm }, names) => {
  const dir = new URL('../src/', import.meta.url);
  const files = (await readdir(dir)).filter(f => f.endsWith('.js')).sort((a, b) => a.localeCompare(b));
  const srcs = await Promise.all(files.map(f => readFile(new URL(f, dir), 'utf8')));
  return vm.runInNewContext(`${srcs.join('\n;\n')}\n;({ ${names.join(', ')} })`);
};

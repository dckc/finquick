#!/usr/bin/env node
/**
 * @file Compile the Apps Script files as one script, as Apps Script loads
 * them: one global scope. Catches what broke the 2026-11-12 push
 * (`const NonNullish` in two files) before `clasp push`.
 *
 * Usage: node check-load.mjs *.js polyfill/*.js
 */
// @ts-check
import { readFile } from 'node:fs/promises';
import { Script } from 'node:vm';

/**
 * @param {Array<{ name: string, text: string }>} files
 * @returns {string | undefined} the error, if they don't load together
 */
export const loadError = files => {
  const src = files.map(f => `// ${f.name}\n${f.text}\n`).join('');
  try {
    new Script(src, { filename: 'sync26' });
    return undefined;
  } catch (err) {
    return String(err);
  }
};

const main = async (/** @type {string[]} */ paths) => {
  const files = await Promise.all(
    paths.map(async name => ({ name, text: await readFile(name, 'utf8') })),
  );
  const err = loadError(files);
  if (err) {
    console.error(err);
    process.exitCode = 1;
  }
};

if (import.meta.url === `file://${process.argv[1]}`) {
  await main(process.argv.slice(2));
}

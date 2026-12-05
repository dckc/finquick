#!/usr/bin/env node
// @ts-check
/**
 * @file Save a pasted webkey to a 0600 file, unseen; print its row id's first 8 hex digits to check against the sheet and the robot.
 */
import { createHash } from 'node:crypto';
import * as fsp from 'node:fs/promises';
import { webkeyId } from './webkey.js';

const HELP = `usage: save-webkey.js FILE

Paste a webkey; it isn't echoed. It's saved to FILE, mode 0600, which
must not exist yet. The row id printed is the start of the id in the
sheet, beside the robot in the mint dialog and on the paste page.`;

/** @param {string} s */
const sha256hex = s => createHash('sha256').update(s).digest('hex');

/**
 * @param {string} text the webkey, as pasted
 * @param {string} file
 * @param {{ fs: Pick<typeof fsp, 'writeFile'> }} io
 */
export const saveWebkey = async (text, file, { fs }) => {
  const webkey = text.trim();
  const id = webkeyId(webkey, sha256hex); // throws if it's not a webkey
  await fs.writeFile(file, `${webkey}\n`, { mode: 0o600, flag: 'wx' });
  return { id8: id.slice(0, 8) };
};

/**
 * One line from a terminal, not echoed; or all of stdin, from a pipe.
 * @param {NodeJS.ReadStream} stdin
 * @param {(s: string) => void} prompt
 * @returns {Promise<string>}
 */
export const readHidden = (stdin, prompt) =>
  new Promise((resolve, reject) => {
    let text = '';
    if (!stdin.isTTY) {
      stdin.setEncoding('utf8');
      stdin.on('data', chunk => (text += chunk));
      stdin.on('end', () => resolve(text));
      stdin.on('error', reject);
      return;
    }
    prompt('webkey (not shown): ');
    stdin.setRawMode(true);
    stdin.setEncoding('utf8');
    /** @param {string} chunk */
    const onData = chunk => {
      for (const c of chunk) {
        if (c === '\r' || c === '\n' || c === '\u0004') {
          done();
          return resolve(text);
        }
        if (c === '\u0003') {
          done();
          return reject(Error('cancelled'));
        }
        text = c === '\u007f' || c === '\b' ? text.slice(0, -1) : text + c;
      }
    };
    const done = () => {
      stdin.off('data', onData);
      stdin.setRawMode(false);
      stdin.pause();
      prompt('\n');
    };
    stdin.on('data', onData);
    stdin.resume();
  });

/**
 * @param {string[]} [argv]
 * @param {{ fs?: typeof fsp, stdin?: NodeJS.ReadStream, err?: (s: string) => void, out?: (s: string) => void }} [io]
 */
const main = async (
  argv = process.argv.slice(2),
  {
    fs = fsp,
    stdin = process.stdin,
    err = s => process.stderr.write(s),
    out = s => console.log(s),
  } = {},
) => {
  const [file] = argv;
  if (!file || file === '--help') throw Error(HELP);
  const { id8 } = await saveWebkey(await readHidden(stdin, err), file, { fs });
  out(`saved ${file}; row id ${id8}…`);
};

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch(e => {
    console.error(e.message);
    process.exit(1);
  });
}

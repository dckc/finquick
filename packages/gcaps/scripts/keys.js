#!/usr/bin/env node
// @ts-check
/**
 * @file `make keys`: the agent's gcaps names in the keyring, and what each is for; never the secrets.
 *
 *   node scripts/keys.js
 */
import { spawn as spawnAmbient } from 'node:child_process';
import { makeKeyring, makeSecretTool } from '../lib/keyring.js';

/**
 * @param {object} io
 * @param {string[]} [io.args]
 * @param {typeof spawnAmbient} [io.spawn] to run secret-tool
 * @param {(s: string) => void} [io.print]
 */
export const main = async ({ args = process.argv.slice(2), spawn = spawnAmbient, print = s => console.log(s) } = {}) => {
  if (args.length) throw Error('usage: keys.js');
  const keyring = makeKeyring({ secretTool: makeSecretTool(spawn) });
  for (const it of await keyring.list()) print(`${it.name}\t${it.about}`);
};

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch(e => {
    console.error(e.message);
    process.exit(1);
  });
}

#!/usr/bin/env node
// @ts-check
/**
 * @file Spend a pasted invitation for a session: show what it's for, ask, then keep the session's webkey in the keyring under a petname. No file, nothing on screen.
 */
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import { acceptInvitation } from './webkey.js';
import { readHidden } from './save-webkey.js';
import { makeKeyring, makeSecretTool, PETNAME } from './keyring.js';

const HELP = `usage: accept.js NAME

Paste an invitation; it isn't echoed. What it's for is shown, and on a
yes it's spent for a session, whose webkey goes into the keyring as
NAME (service gcaps petname NAME), for the gcaps MCP server to use.`;

/**
 * An invitation's amount, as a keyring label says it.
 * @param {any} amount
 */
export const aboutAmount = amount => {
  const [{ grant, holder, days }] = amount.value;
  const what =
    grant.kind === 'calendar'
      ? `calendar ${grant.calendar}, ${grant.write ? 'review and note' : 'read'}${grant.projectsStyle ? ', projects style' : ''}`
      : `mail ${grant.query}`;
  return `${what}; for ${holder}${days ? `, ${days} days` : ''}`;
};

/**
 * @param {string[]} argv
 * @param {object} io
 * @param {ReturnType<typeof makeKeyring>} io.keyring
 * @param {typeof fetch} io.fetch
 * @param {NodeJS.ReadStream} io.stdin
 * @param {NodeJS.WriteStream} io.stderr
 */
const main = async ([name], { keyring, fetch, stdin, stderr }) => {
  if (!name || name === '--help' || !PETNAME.test(name)) throw Error(HELP);
  if (!stdin.isTTY) throw Error('paste the invitation at a terminal, to answer whether to accept it');
  if ((await keyring.list()).some(it => it.name === name)) throw Error(`${name} is taken`);
  const invitation = await readHidden(stdin, s => stderr.write(s));
  /** @param {unknown} amount */
  const confirm = async amount => {
    stderr.write(`${JSON.stringify(amount, null, 2)}\n`);
    const rl = createInterface({ input: stdin, output: stderr });
    try {
      return /^y/i.test(await rl.question('Accept? [y/N] '));
    } finally {
      rl.close();
    }
  };
  const { amount, session, expires } = await acceptInvitation(invitation, { fetch, confirm });
  await keyring.store(name, aboutAmount(amount), session);
  stderr.write(`kept as ${name}${expires ? `; expires ${expires}` : ''}\n`);
};

if (import.meta.url === `file://${process.argv[1]}`) {
  const keyring = makeKeyring({ secretTool: makeSecretTool(spawn) });
  main(process.argv.slice(2), { keyring, fetch, stdin: process.stdin, stderr: process.stderr }).catch(e => {
    console.error(e.message);
    process.exit(1);
  });
}

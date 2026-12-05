#!/usr/bin/env node
// @ts-check
/**
 * @file Give an agent an invitation: paste it, unseen; it's claimed at once, and the fresh one waits in the agent's inbox (the keyring's com.madmode.gcaps.Message items) as a message saying what it's for, until the agent adopts or dismisses it.
 */
import { spawn } from 'node:child_process';
import { aboutAmount, makeCall, parseWebkey } from '../lib/webkey.js';
import { MESSAGES, makeKeyring, makeSecretTool } from '../lib/keyring.js';

/**
 * One line from a terminal, not echoed; or all of stdin, from a pipe.
 * @param {NodeJS.ReadStream} stdin
 * @param {(s: string) => void} prompt
 * @returns {Promise<string>}
 */
const readHidden = (stdin, prompt) =>
  new Promise((resolve, reject) => {
    let text = '';
    if (!stdin.isTTY) {
      stdin.setEncoding('utf8');
      stdin.on('data', chunk => (text += chunk));
      stdin.on('end', () => resolve(text));
      stdin.on('error', reject);
      return;
    }
    prompt('invitation (not shown): ');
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
 * Put an invitation in the inbox, as the next message. Asking what it's
 * for (getAmountOf) spends nothing, and refuses one that's spent or
 * revoked. Then it's claimed: the pasted one stops working (a copy left
 * in a clipboard's history is dead), and only the inbox holds the fresh
 * one. If someone spent it first, claiming fails, and says so.
 *
 * @param {string} invitation
 * @param {object} powers
 * @param {Pick<ReturnType<typeof makeKeyring>, 'list' | 'store'>} powers.inbox
 * @param {typeof fetch} powers.fetch
 */
export const give = async (invitation, { inbox, fetch }) => {
  const { base } = parseWebkey(invitation);
  const call = makeCall(invitation.trim(), fetch);
  const about = aboutAmount(await call('getAmountOf'));
  const numbers = (await inbox.list()).map(({ name }) => Number(name.replace(/^m/, ''))).filter(Number.isInteger);
  const number = Math.max(0, ...numbers) + 1;
  const { s } = await call('claim');
  await inbox.store(`m${number}`, about, `${base}#s=${s}`);
  return { number, about };
};

if (import.meta.url === `file://${process.argv[1]}`) {
  const inbox = makeKeyring({ secretTool: makeSecretTool(spawn), kind: MESSAGES });
  (async () => {
    if (!process.stdin.isTTY) throw Error('paste the invitation at a terminal');
    const invitation = await readHidden(process.stdin, s => process.stderr.write(s));
    const { number, about } = await give(invitation, { inbox, fetch });
    console.log(`message #${number}: ${about}`);
  })().catch(e => {
    console.error(e.message);
    process.exit(1);
  });
}

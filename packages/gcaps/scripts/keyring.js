#!/usr/bin/env node
// @ts-check
/**
 * @file The holder's keyring: gcaps webkeys in the XDG Secret Service, by petname. A listing shows labels, never secrets.
 *
 *   node scripts/keyring.js list
 *   node scripts/keyring.js import NAME FILE   a webkey file, into the keyring
 */
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';

const { freeze } = Object;

export const PETNAME = /^[a-z0-9][a-z0-9-]{0,63}$/;

/**
 * secret-tool's answer: its exit code and stdout. Its stderr (where
 * search puts attributes) isn't kept.
 * @typedef {(args: string[], input?: string) => Promise<{ code: number, stdout: string }>} SecretTool
 */

/**
 * @param {object} io
 * @param {SecretTool} io.secretTool
 * @param {string} [io.service] whose items these are: gcaps (names), gcaps-inbox (messages)
 */
export const makeKeyring = ({ secretTool, service = 'gcaps' }) => {
  /** @param {unknown} name */
  const check = name => {
    if (typeof name !== 'string' || !PETNAME.test(name)) {
      throw Error(`petname ${JSON.stringify(name)}: lowercase letters, digits, and -`);
    }
    return name;
  };
  /** @param {string} name */
  const attrs = name => ['service', service, 'petname', name];

  return freeze({
    /**
     * the webkey a petname names; for the holder only, never for an agent
     * @param {unknown} name
     */
    async lookup(name) {
      const { code, stdout } = await secretTool(['lookup', ...attrs(check(name))]);
      const webkey = stdout.trim();
      if (code !== 0 || !webkey) throw Error(`no such name: ${String(name)}`);
      return webkey;
    },

    /**
     * keep a webkey under a new petname
     * @param {string} name
     * @param {string} about what it's for, as the label says it
     * @param {string} webkey
     */
    async store(name, about, webkey) {
      const taken = await secretTool(['lookup', ...attrs(check(name))]);
      if (taken.code === 0) throw Error(`${name} is taken`);
      const { code } = await secretTool(['store', `--label=${service} ${name}: ${about}`, ...attrs(name)], webkey);
      if (code !== 0) throw Error(`secret-tool store: exit ${code}`);
    },

    /** petnames, and what each is for, from the labels; secret lines are dropped as they're read */
    async list() {
      const { stdout } = await secretTool(['search', '--all', 'service', service]);
      const label = new RegExp(`^label = ${service} (${PETNAME.source.slice(1, -1)}): (.*)$`);
      return stdout
        .split('\n')
        .map(line => label.exec(line))
        .flatMap(m => (m ? [{ name: m[1], about: m[2] }] : []))
        .sort((a, b) => a.name.localeCompare(b.name));
    },

    /**
     * drop a name; what it designates stays as it was (only its grant's
     * owner can revoke it)
     * @param {unknown} name
     */
    async clear(name) {
      const { code } = await secretTool(['lookup', ...attrs(check(name))]);
      if (code !== 0) throw Error(`no such name: ${String(name)}`);
      const cleared = await secretTool(['clear', ...attrs(check(name))]);
      if (cleared.code !== 0) throw Error(`secret-tool clear: exit ${cleared.code}`);
    },
  });
};

/**
 * Run secret-tool; its stderr is dropped.
 * @param {typeof spawn} spawnAmbient
 * @returns {SecretTool}
 */
export const makeSecretTool = spawnAmbient => (args, input) =>
  new Promise((resolve, reject) => {
    const child = spawnAmbient('secret-tool', args, { stdio: ['pipe', 'pipe', 'ignore'] });
    let stdout = '';
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', chunk => (stdout += chunk));
    child.on('error', reject);
    child.on('close', code => resolve({ code: code ?? 1, stdout }));
    child.stdin?.end(input ?? '');
  });

/**
 * @param {string[]} argv
 * @param {object} io
 * @param {ReturnType<typeof makeKeyring>} io.keyring
 * @param {(file: string) => Promise<string>} io.read
 * @param {(s: string) => void} io.out
 */
const main = async ([cmd, name, file], { keyring, read, out }) => {
  if (cmd === 'list') {
    for (const it of await keyring.list()) out(`${it.name}\t${it.about}`);
    return;
  }
  if (cmd === 'import' && name && file) {
    const webkey = (await read(file)).trim();
    if (!/^https:\/\/[^#]+#s=./.test(webkey)) throw Error(`${file}: not a webkey`);
    await keyring.store(name, `webkey from ${file.split('/').pop()}`, webkey);
    out(`stored ${name}; ${file} can go now`);
    return;
  }
  throw Error('usage: keyring.js list | keyring.js import NAME FILE');
};

if (import.meta.url === `file://${process.argv[1]}`) {
  const keyring = makeKeyring({ secretTool: makeSecretTool(spawn) });
  main(process.argv.slice(2), { keyring, read: f => readFile(f, 'utf8'), out: s => console.log(s) }).catch(e => {
    console.error(e.message);
    process.exit(1);
  });
}

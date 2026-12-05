// @ts-check
/**
 * @file The holder's keyring: gcaps webkeys in the XDG Secret Service, by petname. A listing shows labels, never secrets.
 */
import { workspaceOf } from './webkey.js';

const { freeze } = Object;

export const PETNAME = /^[a-z0-9][a-z0-9-]{0,63}$/;

/**
 * secret-tool's answer: its exit code and stdout. Its stderr (where
 * search puts attributes) isn't kept.
 * @typedef {(args: string[], input?: string) => Promise<{ code: number, stdout: string }>} SecretTool
 */

/**
 * Which items are gcaps': the Secret Service has no registry, so, as
 * freedesktop's convention has it, an `xdg:schema` named in reverse DNS
 * (an item stored by plain `secret-tool` gets
 * `org.freedesktop.Secret.Generic`). A name can't keep out another
 * program running as you; it only keeps gcaps' items from colliding with
 * another's. The label starts with a word for a person reading it.
 *
 * @typedef {{ schema: string, label: string }} ItemKind
 */

/** @type {ItemKind} the agent's names: its hosts */
export const NAMES = freeze({ schema: 'com.madmode.gcaps.Name', label: 'gcaps' });
/** @type {ItemKind} invitations given to the agent, unadopted: m1, m2, ... */
export const MESSAGES = freeze({ schema: 'com.madmode.gcaps.Message', label: 'gcaps-inbox' });

/**
 * @param {object} io
 * @param {SecretTool} io.secretTool
 * @param {ItemKind} [io.kind]
 * @param {string} [io.workspace] only items whose webkeys are deployed in
 *   this Google Workspace domain (dm93.org), or script.google.com for a
 *   consumer account's; without it, all of gcaps'
 */
export const makeKeyring = ({ secretTool, kind = NAMES, workspace }) => {
  const { schema, label: word } = kind;
  const scope = workspace ? ['workspace', workspace] : [];
  /** @param {unknown} name */
  const check = name => {
    if (typeof name !== 'string' || !PETNAME.test(name)) {
      throw Error(`petname ${JSON.stringify(name)}: lowercase letters, digits, and -`);
    }
    return name;
  };
  /** @param {string} name petnames are unique in a kind, across workspaces */
  const anywhere = name => ['xdg:schema', schema, 'petname', name];
  /** @param {string} name */
  const attrs = name => [...anywhere(name), ...scope];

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
     * keep a webkey under a new petname; where it's deployed goes in
     * attribute `workspace` (workspaceOf), which must be this keyring's, if
     * it has one
     * @param {string} name
     * @param {string} about what it's for, as the label says it
     * @param {string} webkey
     */
    async store(name, about, webkey) {
      const taken = await secretTool(['lookup', ...anywhere(check(name))]);
      if (taken.code === 0) throw Error(`${name} is taken`);
      const where = workspaceOf(webkey);
      if (workspace && where !== workspace) throw Error(`${name}: not a webkey of workspace ${workspace}`);
      const { code } = await secretTool(['store', `--label=${word} ${name}: ${about}`, ...anywhere(name), 'workspace', where], webkey);
      if (code !== 0) throw Error(`secret-tool store: exit ${code}`);
    },

    /** petnames, and what each is for, from the labels; secret lines are dropped as they're read */
    async list() {
      const { stdout } = await secretTool(['search', '--all', 'xdg:schema', schema, ...scope]);
      const label = new RegExp(`^label = ${word} (${PETNAME.source.slice(1, -1)}): (.*)$`);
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
 * @param {typeof import('node:child_process').spawn} spawnAmbient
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

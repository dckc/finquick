// @ts-check
/**
 * @file An agent as a guest of gcaps hosts: the guest ops of toybox's wallet and Endo's (view, eval, adopt, dismiss, forget, send) over names in the keyring. A name in the keyring is a host, as the agent named it when it accepted the host's invitation; what the host shares has a path under it, as dan/projects (Endo's petname paths, on endo-but-for-bots). The agent holds names, never secrets.
 */
import { aboutAmount, aboutGrant, makeCall, parseWebkey } from './webkey.js';
import { makeKeyring } from './keyring.js';

const { freeze } = Object;

const IDENT = '[A-Za-z_$][\\w$]*';
const CALL = new RegExp(`^\\s*(?:await\\s+)?E\\(\\s*(${IDENT})\\s*\\)\\.(${IDENT})\\(([\\s\\S]*)\\)\\s*;?\\s*$`);

/**
 * The source eval takes, for now: one call, `E(name).method(args)`
 * (`await` before it is fine), its args JSON. Nothing is evaluated;
 * this only takes the call apart.
 *
 * @param {unknown} source
 * @returns {{ codeName: string, method: string, args: unknown[] }}
 */
export const parseCall = source => {
  const m = typeof source === 'string' ? CALL.exec(source) : null;
  if (!m) throw Error('eval: for now, the source is one call: E(name).method(args), with JSON args');
  const [, codeName, method, argText] = m;
  let args;
  try {
    args = JSON.parse(`[${argText}]`);
  } catch {
    throw Error(`eval: ${method}: args aren't JSON (quote keys and strings with ")`);
  }
  return { codeName, method, args };
};

/** a host's keyring label starts so; the rest says who the agent is to it */
const HOST = /^host\b/;

/**
 * A petname path, as Endo's CLI takes it (dan/projects) or as an array:
 * its first name is in the keyring; the rest, the host's.
 * @param {unknown} petName
 * @returns {[string, string[]]}
 */
export const parsePath = petName => {
  const parts = typeof petName === 'string' ? petName.split('/') : petName;
  if (!Array.isArray(parts) || !parts.length || !parts.every(p => typeof p === 'string' && p !== '')) {
    throw Error(`${JSON.stringify(petName)}: not a name or a path of names (host/name)`);
  }
  const [first, ...rest] = parts;
  return [first, rest];
};

/** an inbox message's keyring name: m1, m2, ... */
const MESSAGE = /^m([1-9][0-9]*)$/;
/** @param {unknown} number */
const messageName = number => {
  if (!Number.isInteger(number) || Number(number) < 1) throw Error(`number: ${String(number)}: not a message number`);
  return `m${number}`;
};

/**
 * @param {object} powers
 * @param {Pick<ReturnType<typeof makeKeyring>, 'lookup' | 'list' | 'store' | 'clear'>} powers.names the agent's names
 * @param {Pick<ReturnType<typeof makeKeyring>, 'lookup' | 'list' | 'clear'>} powers.inbox invitations given to it, unadopted
 * @param {typeof fetch} powers.fetch
 * @param {(record: object) => Promise<void>} powers.outbox where messages to the host go
 * @param {(record: object) => Promise<void>} powers.note the agent's side of Horton's log: each call it asks a host for, before it's sent
 */
export const makeGuest = ({ names, inbox, fetch, outbox, note }) => {
  return freeze({
    /**
     * your names, and your messages; under each host, the names it
     * shares with you now, asked of it live
     */
    async view() {
      const messages = (await inbox.list()).flatMap(({ name, about }) => {
        const m = MESSAGE.exec(name);
        return m ? [{ number: Number(m[1]), from: 'host', strings: [about], edgeNames: ['invitation'] }] : [];
      });
      const mine = [];
      for (const { name, about } of await names.list()) {
        mine.push({ name, about });
        if (!HOST.test(about)) continue;
        try {
          /** @type {{ name: string, grant: unknown }[]} */
          const webkey = await names.lookup(name);
          await note({ asked: name, path: [], method: 'list', args: [] });
          const shared = await makeCall(webkey, fetch)('list');
          for (const s of shared) mine.push({ name: `${name}/${s.name}`, about: aboutGrant(s.grant) });
        } catch (e) {
          mine.push({ name: `${name}/`, about: `can't list: ${e instanceof Error ? e.message : String(e)}` });
        }
      }
      return { names: mine, messages };
    },

    /**
     * evaluate source with names in scope, as Endo's evaluate does:
     * codeNames[i] in the source is petNames[i], a name or a path
     * (dan/projects, or ['dan', 'projects']). For now, the source
     * is one call, `E(codeName).method(args)`, args as JSON; see
     * parseCall. Confinement (an SES Compartment) would let it be more.
     * @param {{ source: unknown, codeNames?: unknown, petNames?: unknown }} it
     */
    async eval({ source, codeNames = [], petNames = [] }) {
      if (!Array.isArray(codeNames) || !Array.isArray(petNames) || codeNames.length !== petNames.length) {
        throw Error('eval: codeNames and petNames: arrays, one petname for each code name');
      }
      const { codeName, method, args } = parseCall(source);
      const ix = codeNames.indexOf(codeName);
      if (ix < 0) throw Error(`eval: ${codeName} is not in codeNames`);
      const [first, path] = parsePath(petNames[ix]);
      const webkey = await names.lookup(first);
      await note({ asked: first, path, method, args });
      return makeCall(webkey, fetch, path)(method, args);
    },

    /**
     * accept the invitation a message carries: you become its host's
     * guest, and petName is your name for the host. What it shares with
     * you is then petName/name.
     * @param {{ number: unknown, edgeName?: unknown, petName: unknown }} it
     */
    async adopt({ number, edgeName = 'invitation', petName }) {
      if (edgeName !== 'invitation') throw Error(`adopt: no edge ${String(edgeName)}; a message's only edge is invitation`);
      const m = messageName(number);
      if (typeof petName !== 'string' || (await names.list()).some(n => n.name === petName)) {
        throw Error(`adopt: ${String(petName)}: taken, or not a name`);
      }
      // give claimed it, so only the inbox holds it: accept is enough
      const invitation = await inbox.lookup(m);
      const { base } = parseWebkey(invitation);
      const call = makeCall(invitation, fetch);
      const shares = aboutAmount(await call('getAmountOf'));
      const { s, guest } = await call('accept');
      const about = `host; you're ${guest}`;
      await names.store(petName, about, `${base}#s=${s}`);
      await inbox.clear(m);
      return { adopted: petName, about, shares };
    },

    /** @param {{ number: unknown }} it */
    async dismiss({ number }) {
      await inbox.clear(messageName(number));
      return { dismissed: number };
    },

    /**
     * drop a name; the grant stays until its owner revokes it. A name
     * under a host is the host's to revoke; forget the host to drop all.
     * @param {{ name: unknown }} it
     */
    async forget({ name }) {
      if (typeof name === 'string' && name.includes('/')) {
        throw Error(`forget: ${name} is the host's name; ask the host to revoke it, or forget ${name.split('/')[0]}`);
      }
      await names.clear(name);
      return { forgot: name };
    },

    /**
     * a message to one of your hosts: words only, for now
     * @param {{ to: unknown, strings: unknown, edgeNames?: unknown[], petNames?: unknown[] }} it
     */
    async send({ to, strings, edgeNames = [], petNames = [] }) {
      const hosts = (await names.list()).filter(n => HOST.test(n.about)).map(n => n.name);
      if (typeof to !== 'string' || !hosts.includes(to)) {
        throw Error(`send: to ${String(to)}: not one of your hosts (${hosts.join(', ') || 'none yet'})`);
      }
      if (!Array.isArray(strings) || !strings.every(s => typeof s === 'string')) throw Error('send: strings: not strings');
      if (edgeNames.length || petNames.length) throw Error("send: names can't go to the host yet; say it in words");
      await outbox({ to, strings });
      return { sent: true };
    },
  });
};

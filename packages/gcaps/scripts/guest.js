// @ts-check
/**
 * @file An agent as a guest of the gcaps holder: the guest ops of toybox's wallet and Endo's (view, eval, adopt, dismiss, forget, send) over names in the keyring. The agent holds names, never secrets.
 */
import { aboutAmount, makeCall, parseWebkey } from './webkey.js';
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
 */
export const makeGuest = ({ names, inbox, fetch, outbox }) => {
  return freeze({
    /** your names, and your messages */
    async view() {
      const messages = (await inbox.list()).flatMap(({ name, about }) => {
        const m = MESSAGE.exec(name);
        return m ? [{ number: Number(m[1]), from: 'host', strings: [about], edgeNames: ['invitation'] }] : [];
      });
      return { names: await names.list(), messages };
    },

    /**
     * evaluate source with names in scope, as Endo's evaluate does:
     * codeNames[i] in the source is petNames[i]. For now, the source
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
      return makeCall(await names.lookup(petNames[ix]), fetch)(method, args);
    },

    /**
     * spend an invitation from your messages for a session, kept as petName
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
      const about = aboutAmount(await call('getAmountOf'));
      const { s } = await call('accept');
      await names.store(petName, about, `${base}#s=${s}`);
      await inbox.clear(m);
      return { adopted: petName, about };
    },

    /** @param {{ number: unknown }} it */
    async dismiss({ number }) {
      await inbox.clear(messageName(number));
      return { dismissed: number };
    },

    /**
     * drop a name; the grant stays until its owner revokes it
     * @param {{ name: unknown }} it
     */
    async forget({ name }) {
      await names.clear(name);
      return { forgot: name };
    },

    /**
     * a message to your host: words only, for now
     * @param {{ to: unknown, strings: unknown, edgeNames?: unknown[], petNames?: unknown[] }} it
     */
    async send({ to, strings, edgeNames = [], petNames = [] }) {
      if (to !== 'host') throw Error(`send: to ${String(to)}: you know only your host`);
      if (!Array.isArray(strings) || !strings.every(s => typeof s === 'string')) throw Error('send: strings: not strings');
      if (edgeNames.length || petNames.length) throw Error("send: names can't go to the host yet; say it in words");
      await outbox({ to, strings });
      return { sent: true };
    },
  });
};

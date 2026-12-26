// @ts-check
/** @file Serve capability lists over 9P on a socket: the attach name is a list's capability. */
import { openCap } from './chk.js';
import { parseList } from './list.js';
import { makeTree } from './tree.js';
import { makeSession, serveStream } from './ninep.js';

/**
 * Serve 9P2000.L on a socket. A client attaches with a sealed capability list's capability as the
 * attach name, and sees that list as a read-only tree.
 *
 * @see https://github.com/chaos/diod/blob/master/protocol.md 9P2000.L
 * @param {{ readable: ReadableStream<Uint8Array>, writable: WritableStream<Uint8Array> }} socket
 * @param {object} io
 * @param {(name: string) => Promise<Uint8Array<ArrayBuffer>>} io.getObject from the bucket
 * @param {SubtleCrypto} io.subtle
 * @param {(...args: unknown[]) => void} io.log
 * @param {Parameters<typeof makeTree>[2]} io.placeOf where each row's file goes
 */
export const serveLists = async (socket, { getObject, subtle, log, placeOf }) => {
  /** @param {string} cap */
  const open = (cap) => openCap(subtle, cap, getObject);
  const session = makeSession({
    log,
    attach: async (aname) => makeTree(parseList(new TextDecoder().decode(await open(aname))), open, placeOf),
  });
  await serveStream(socket.readable, socket.writable, session);
};

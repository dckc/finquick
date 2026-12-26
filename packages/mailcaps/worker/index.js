// @ts-check
/** @file Serve capability lists over 9P: the attach name is a list's capability. */
import { openCap } from '../src/chk.js';
import { parseCaps } from '../src/caps.js';
import { makeTree } from '../src/tree.js';
import { makeSession, serveStream } from '../src/ninep.js';

/**
 * @typedef {{ get: (name: string) => Promise<{ arrayBuffer: () => Promise<ArrayBuffer> } | null> }} R2BucketLike
 * @typedef {{ readable: ReadableStream<Uint8Array>, writable: WritableStream<Uint8Array> }} SocketLike
 */

export default {
  /**
   * @param {SocketLike} socket
   * @param {{ BUCKET: R2BucketLike }} env
   */
  async connect(socket, env) {
    /** @param {string} name */
    const get = async (name) => {
      const obj = await env.BUCKET.get(name);
      if (!obj) throw Error(`no object ${name}`);
      return new Uint8Array(await obj.arrayBuffer());
    };
    /** @param {string} cap */
    const open = (cap) => openCap(crypto.subtle, cap, get);
    const session = makeSession({
      log: console.error,
      attach: async (aname) => makeTree(parseCaps(new TextDecoder().decode(await open(aname))), open),
    });
    await serveStream(socket.readable, socket.writable, session);
  },

  async fetch() {
    return new Response('mailcaps serves 9P over TCP, not HTTP.\n', { status: 404 });
  },
};

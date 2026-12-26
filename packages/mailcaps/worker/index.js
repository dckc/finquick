// @ts-check
/** @file Serve mail capability lists over 9P: the attach name is a list's capability. */
import { serveLists } from 'trover/src/serve.js';
import { placeMessage } from '../src/place.js';

/**
 * @typedef {{ get: (name: string) => Promise<{ arrayBuffer: () => Promise<ArrayBuffer> } | null> }} R2BucketLike
 * @typedef {{ readable: ReadableStream<Uint8Array>, writable: WritableStream<Uint8Array> }} SocketLike
 */

export default {
  /**
   * A TCP connection: 9P2000.L, served from the bucket.
   *
   * @param {SocketLike} socket
   * @param {{ BUCKET: R2BucketLike }} env
   * @see https://developers.cloudflare.com/workers/runtime-apis/handlers/connect/ the connect() handler
   */
  async connect(socket, env) {
    /** @param {string} name */
    const getObject = async (name) => {
      const obj = await env.BUCKET.get(name);
      if (!obj) throw Error(`no object ${name}`);
      return new Uint8Array(await obj.arrayBuffer());
    };
    await serveLists(socket, { getObject, subtle: crypto.subtle, log: console.error, placeOf: placeMessage });
  },

  async fetch() {
    return new Response('mailcaps serves 9P over TCP, not HTTP.\n', { status: 404 });
  },
};

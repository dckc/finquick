// @ts-check
/**
 * @file Serve mail capability lists: over 9P, where the attach name is a list's capability, and
 * to the web page in public/, which decrypts in the browser.
 */
import { serveLists } from 'trover/src/serve.js';
import { placeMessage } from '../src/place.js';

/**
 * @typedef {{ get: (name: string) => Promise<{ arrayBuffer: () => Promise<ArrayBuffer>, body: ReadableStream } | null> }} R2BucketLike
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

  /**
   * HTTP: `GET /o/<storage index>` is that ciphertext, as is; everything else is the page, from
   * public/. Ciphertext is all this serves: capabilities stay in the page's URL fragment, which
   * browsers don't send, and are opened in the browser.
   *
   * @param {Request} request
   * @param {{ BUCKET: R2BucketLike }} env
   */
  async fetch(request, env) {
    const m = /^\/o\/(tv2\/[0-9a-f]{64})$/.exec(new URL(request.url).pathname);
    if (!m || request.method !== 'GET') return new Response('not found\n', { status: 404 });
    const obj = await env.BUCKET.get(m[1]);
    if (!obj) return new Response('no such object\n', { status: 404 });
    return new Response(obj.body, {
      headers: {
        'content-type': 'application/octet-stream',
        // Sealed objects never change.
        'cache-control': 'public, max-age=31536000, immutable',
        'x-content-type-options': 'nosniff',
      },
    });
  },
};

#!/usr/bin/env node
// @ts-check
/** @file A small userspace 9P2000.L client: list and read files a server shares, no kernel mount. */
import net from 'node:net';
import { readFile } from 'node:fs/promises';
import { makeFramer, client, T } from '../src/ninep.js';

const HELP = `usage: 9p.js HOST:PORT ANAME-FILE ls|cat|stat PATH

Attach to the 9P2000.L server at HOST:PORT, with the attach name read from
ANAME-FILE (for trover, a list's capability: kept in a file so it stays out
of the process table), then:

ls PATH     list the directory at PATH, one name per line (dirs end in /)
cat PATH    print the file at PATH
stat PATH   print its size and mtime`;

const enc = new TextEncoder();

/**
 * A 9P session over a connected socket: attach, then walk and call.
 *
 * @param {import('node:net').Socket} sock
 * @param {{ aname: string, uid: number }} who
 */
const attach = async (sock, { aname, uid }) => {
  const framer = makeFramer();
  /** @type {Map<number, (f: Uint8Array) => void>} */
  const waiting = new Map();
  sock.on('data', (chunk) => {
    for (const f of framer.push(new Uint8Array(chunk))) {
      const { tag } = client.header(f);
      waiting.get(tag)?.(f);
      waiting.delete(tag);
    }
  });
  let nextTag = 0;
  /**
   * @param {number} type
   * @param {(w: ReturnType<typeof client.makeWriter>) => void} body
   * @param {number} [fixedTag]
   */
  const rpc = async (type, body, fixedTag) => {
    const w = client.makeWriter();
    body(w);
    const tag = fixedTag ?? (nextTag += 1);
    /** @type {Promise<Uint8Array>} */
    const answer = new Promise((resolve) => waiting.set(tag, resolve));
    sock.write(w.frame(type, tag));
    const { type: rtype, body: rbody } = client.header(await answer);
    const r = client.makeReader(rbody);
    if (rtype === T.Rlerror) throw Error(`9P error: errno ${r.u32()}`);
    return { r, body: rbody };
  };
  let msize;
  try {
    const v = await rpc(T.Tversion, (w) => w.u32(65536).str('9P2000.L'), 0xffff);
    msize = v.r.u32();
    await rpc(T.Tattach, (w) => w.u32(0).u32(0xffffffff).str('').str(aname).u32(uid));
  } catch (err) {
    sock.end();
    throw err;
  }
  let nextFid = 1;
  /** @param {string} path */
  const walk = async (path) => {
    const fid = nextFid;
    nextFid += 1;
    const names = path.split('/').filter((s) => s !== '');
    const res = await rpc(T.Twalk, (w) => {
      w.u32(0).u32(fid).u16(names.length);
      for (const n of names) w.str(n);
    });
    if (res.r.u16() !== names.length) throw Error(`no such file: ${path}`);
    return fid;
  };
  return { rpc, walk, msize, close: () => sock.end() };
};

/**
 * @param {object} [io]
 * @param {string[]} [io.argv]
 * @param {typeof readFile} [io.read]
 * @param {(port: number, host: string) => import('node:net').Socket} [io.dial]
 * @param {number} [io.uid] whose files they appear to be
 * @param {(chunk: string | Uint8Array) => void} [io.write]
 */
const main = async ({
  argv = process.argv.slice(2),
  read = readFile,
  dial = (port, host) => net.connect(port, host),
  uid = process.getuid?.() ?? 0,
  write = (chunk) => process.stdout.write(chunk),
} = {}) => {
  const [addr, anameFile, command, path = '/'] = argv;
  if (!command) throw Error(HELP);
  const aname = (await read(anameFile, 'utf-8')).trim();
  const [host, port] = addr.split(':');
  const sock = dial(Number(port), host);
  await new Promise((resolve, reject) => sock.once('connect', resolve).once('error', reject));
  const c = await attach(sock, { aname, uid });
  try {
    const fid = await c.walk(path);
    switch (command) {
      case 'ls': {
        await c.rpc(T.Tlopen, (w) => w.u32(fid).u32(0));
        let offset = 0n;
        for (;;) {
          const { r } = await c.rpc(T.Treaddir, (w) => w.u32(fid).u64(offset).u32(c.msize - 11));
          const n = r.u32();
          if (n === 0) break;
          let used = 0;
          while (used < n) {
            const qtype = r.u8(); r.u32(); r.u64();
            offset = r.u64();
            r.u8();
            const name = r.str();
            used += 13 + 8 + 1 + 2 + enc.encode(name).length;
            write(`${name}${qtype & 0x80 ? '/' : ''}\n`);
          }
        }
        return;
      }
      case 'cat': {
        await c.rpc(T.Tlopen, (w) => w.u32(fid).u32(0));
        let offset = 0n;
        for (;;) {
          const { r, body } = await c.rpc(T.Tread, (w) => w.u32(fid).u64(offset).u32(c.msize - 11));
          const n = r.u32();
          if (n === 0) break;
          write(body.subarray(4, 4 + n));
          offset += BigInt(n);
        }
        return;
      }
      case 'stat': {
        const { r } = await c.rpc(T.Tgetattr, (w) => w.u32(fid).u64(0x7ffn));
        r.u64(); r.u8(); r.u32(); r.u64();
        const mode = r.u32(); r.u32(); r.u32(); r.u64(); r.u64();
        const size = r.u64(); r.u64(); r.u64(); r.u64(); r.u64();
        const mtime = r.u64();
        write(`mode ${mode.toString(8)} size ${size} mtime ${new Date(Number(mtime) * 1000).toISOString()}\n`);
        return;
      }
      default:
        throw Error(HELP);
    }
  } finally {
    c.close();
  }
};

// Output piped into head or less may close early; that ends the run, not an error.
process.stdout.on('error', (err) => {
  if (/** @type {NodeJS.ErrnoException} */ (err).code === 'EPIPE') process.exit(0);
  throw err;
});

main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});

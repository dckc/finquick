// @ts-check
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeSession, makeFramer, serveStream, client, T, ERRNO } from '../src/ninep.js';
import { makeTree, placeOf } from '../src/tree.js';
import { parseCaps } from '../src/caps.js';
import { CAPS_COLUMNS } from '../src/archive.js';

const enc = new TextEncoder();
const dec = new TextDecoder();

const capsText = [
  CAPS_COLUMNS.join('\t'),
  ['<a@w3.org>', 'Thu, 30 Nov 2006 18:55:39 -0600', 'Dan', 'an annual Christmas letter', '11', 'mc1.AAAAAAAAone'].join('\t'),
  ['<b@w3.org>', 'Tue, 1 Dec 1998 10:00:00 +0000', 'Tim', 'HTML 4.0', '5', 'mc1.BBBBBBBBtwo'].join('\t'),
  ['<a@w3.org>', 'Thu, 30 Nov 2006 18:55:39 -0600', 'Dan', 'an annual Christmas letter', '11', 'mc1.AAAAAAAAone'].join('\t'),
  ['<c@w3.org>', 'not a date', 'X', '', '3', 'mc1.CCCCCCCCtri'].join('\t'),
].join('\n');

/** @type {Record<string, string>} */
const bodies = { 'mc1.AAAAAAAAone': 'hello world', 'mc1.BBBBBBBBtwo': 'html4', 'mc1.CCCCCCCCtri': 'xyz' };

const setup = () => {
  /** @type {string[]} */
  const opened = [];
  const session = makeSession({
    log: () => {},
    attach: async (aname) => {
      if (aname !== 'the-list') throw Error('no such list');
      return makeTree(parseCaps(capsText), async (cap) => {
        opened.push(cap);
        return enc.encode(bodies[cap]);
      });
    },
  });
  let tag = 0;
  /**
   * @param {number} type
   * @param {(w: ReturnType<typeof client.makeWriter>) => void} body
   */
  const rpc = async (type, body) => {
    const w = client.makeWriter();
    body(w);
    tag += 1;
    const resp = client.header(await session.handle(w.frame(type, tag)));
    assert.equal(resp.tag, tag);
    return { type: resp.type, body: resp.body, r: client.makeReader(resp.body) };
  };
  return { rpc, opened };
};

/** @param {Awaited<ReturnType<ReturnType<typeof setup>['rpc']>>} resp */
const errnoOf = (resp) => {
  assert.equal(resp.type, T.Rlerror);
  return resp.r.u32();
};

/** @param {ReturnType<typeof setup>['rpc']} rpc */
const mount = async (rpc) => {
  const v = await rpc(T.Tversion, (w) => w.u32(65536).str('9P2000.L'));
  assert.equal(v.type, T.Rversion);
  assert.equal(v.r.u32(), 65536);
  assert.equal(v.r.str(), '9P2000.L');
  const a = await rpc(T.Tattach, (w) => w.u32(1).u32(0xffffffff).str('dan').str('the-list').u32(1000));
  assert.equal(a.type, T.Rattach);
  assert.equal(a.r.u8(), 0x80, 'the root is a directory');
};

/**
 * @param {ReturnType<typeof setup>['rpc']} rpc
 * @param {number} fid an open directory
 */
const readdir = async (rpc, fid) => {
  const d = await rpc(T.Treaddir, (w) => w.u32(fid).u64(0).u32(8192));
  assert.equal(d.type, T.Rreaddir);
  const n = d.r.u32();
  /** @type {string[]} */
  const names = [];
  let used = 0;
  while (used < n) {
    d.r.u8(); d.r.u32(); d.r.u64(); // qid
    d.r.u64(); // next offset
    d.r.u8(); // type
    const name = d.r.str();
    names.push(name);
    used += 13 + 8 + 1 + 2 + enc.encode(name).length;
  }
  return names;
};

test('placeOf files a message by the date its sender wrote', () => {
  const [row] = parseCaps(capsText);
  assert.deepEqual(placeOf(row), { dir: ['2006', '11'], stem: '2006-11-30-an-annual-Christmas-letter', mtime: 1164934539 });
  assert.deepEqual(placeOf({ ...row, date: 'Sun, 01 Oct 95 23:37:12 -0700' }).dir, ['1995', '10']);
  assert.deepEqual(placeOf({ ...row, date: '28 Nov 06 10:00:00 +0000' }).dir, ['2006', '11']);
  assert.deepEqual(placeOf(parseCaps(capsText)[3]).dir, ['undated']);
});

test('mount, walk to a month, list it, and read a message', async () => {
  const { rpc, opened } = setup();
  await mount(rpc);

  const root = await rpc(T.Tlopen, (w) => w.u32(1).u32(0));
  assert.equal(root.type, T.Rlopen);
  assert.deepEqual(await readdir(rpc, 1), ['1998', '2006', 'index.tsv', 'undated'], 'sorted');

  const walk = await rpc(T.Twalk, (w) => w.u32(1).u32(2).u16(2).str('2006').str('11'));
  assert.equal(walk.type, T.Rwalk);
  assert.equal(walk.r.u16(), 2);
  assert.equal((await rpc(T.Tlopen, (w) => w.u32(2).u32(0))).type, T.Rlopen);
  const names = await readdir(rpc, 2);
  assert.equal(names.length, 1, 'a message filed twice is one file');
  assert.match(names[0], /^2006-11-30-an-annual-Christmas-letter-AAAAAAAA\.eml$/);
  assert.deepEqual(opened, [], 'listing fetches nothing');

  assert.equal((await rpc(T.Twalk, (w) => w.u32(2).u32(3).u16(1).str(names[0]))).type, T.Rwalk);
  const attr = await rpc(T.Tgetattr, (w) => w.u32(3).u64(0x7ffn));
  assert.equal(attr.type, T.Rgetattr);
  attr.r.u64(); attr.r.u8(); attr.r.u32(); attr.r.u64(); // valid, qid
  assert.equal(attr.r.u32(), 0o100444, 'a read-only file');
  assert.equal(attr.r.u32(), 1000, 'owned by the attaching uid');
  attr.r.u32(); attr.r.u64(); attr.r.u64();
  assert.equal(attr.r.u64(), 11n, 'size from the list, without fetching');

  assert.equal((await rpc(T.Tlopen, (w) => w.u32(3).u32(0))).type, T.Rlopen);
  const read = await rpc(T.Tread, (w) => w.u32(3).u64(6).u32(100));
  assert.equal(read.type, T.Rread);
  const n = read.r.u32();
  assert.equal(n, 5);
  const eof = await rpc(T.Tread, (w) => w.u32(3).u64(11).u32(100));
  assert.equal(eof.r.u32(), 0);
  assert.deepEqual(opened, ['mc1.AAAAAAAAone']);
});

test('index.tsv lists headers and no capabilities', async () => {
  const { rpc } = setup();
  await mount(rpc);
  await rpc(T.Twalk, (w) => w.u32(1).u32(2).u16(1).str('index.tsv'));
  await rpc(T.Tlopen, (w) => w.u32(2).u32(0));
  const read = await rpc(T.Tread, (w) => w.u32(2).u64(0).u32(4096));
  assert.equal(read.type, T.Rread);
  const n = read.r.u32();
  const text = dec.decode(read.body.subarray(4, 4 + n));
  assert.match(text, /^message_id\tdate\tfrom\tsubject\n/);
  assert.match(text, /<b@w3.org>\tTue, 1 Dec 1998 10:00:00 \+0000\tTim\tHTML 4.0\n/);
  assert.ok(!text.includes('mc1.'));
});

test('refusals: unknown names, writing, unknown fids, a wrong attach name', async () => {
  const { rpc } = setup();
  await mount(rpc);
  assert.equal(errnoOf(await rpc(T.Twalk, (w) => w.u32(1).u32(2).u16(1).str('nope'))), ERRNO.ENOENT);
  const partial = await rpc(T.Twalk, (w) => w.u32(1).u32(2).u16(2).str('2006').str('nope'));
  assert.equal(partial.type, T.Rwalk);
  assert.equal(partial.r.u16(), 1, 'a partial walk answers the steps that worked');
  assert.equal(errnoOf(await rpc(T.Tlopen, (w) => w.u32(2).u32(0))), ERRNO.EBADF, 'and makes no fid');
  assert.equal(errnoOf(await rpc(T.Tlopen, (w) => w.u32(1).u32(2))), ERRNO.EROFS, 'O_RDWR');
  assert.equal(errnoOf(await rpc(T.Tlopen, (w) => w.u32(1).u32(0o100))), ERRNO.EROFS, 'O_CREAT');
  assert.equal(errnoOf(await rpc(72, (w) => w.u32(1).str('d').u32(0o755).u32(0))), ERRNO.EROFS, 'Tmkdir');
  assert.equal(errnoOf(await rpc(T.Tgetattr, (w) => w.u32(99).u64(0x7ffn))), ERRNO.EBADF);
  const bad = await rpc(T.Tattach, (w) => w.u32(5).u32(0xffffffff).str('dan').str('other').u32(1000));
  assert.equal(errnoOf(bad), ERRNO.ENOENT);
});

test('serveStream: frames split across chunks, answered over a stream', async () => {
  const session = makeSession({ log: () => {}, attach: async () => makeTree([], async () => new Uint8Array()) });
  const version = client.makeWriter().u32(8192).str('9P2000.L').frame(T.Tversion, 0xffff);
  const attach = client.makeWriter().u32(1).u32(0xffffffff).str('u').str('').u32(0).frame(T.Tattach, 1);
  const bytes = new Uint8Array([...version, ...attach]);
  const readable = new ReadableStream({
    start(c) {
      c.enqueue(bytes.slice(0, 5));
      c.enqueue(bytes.slice(5, 30));
      c.enqueue(bytes.slice(30));
      c.close();
    },
  });
  /** @type {Uint8Array[]} */
  const written = [];
  const writable = new WritableStream({ write(chunk) { written.push(chunk); } });
  await serveStream(readable, writable, session);
  const framer = makeFramer();
  const frames = written.flatMap((c) => framer.push(c)).map(client.header);
  assert.deepEqual(frames.map((f) => f.type).sort(), [T.Rattach, T.Rversion].sort());
});

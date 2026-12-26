// @ts-check
/**
 * @file A read-only 9P2000.L server over a tree of directories and files, independent of
 * transport: frames in, frames out.
 * @see {@link makeSession}
 */

const { freeze } = Object;
const utf8 = new TextEncoder();
const fromUtf8 = new TextDecoder();

/** 9P2000.L message types used here. */
export const T = freeze({
  Rlerror: 7,
  Tstatfs: 8,
  Rstatfs: 9,
  Tlopen: 12,
  Rlopen: 13,
  Tgetattr: 24,
  Rgetattr: 25,
  Txattrwalk: 30,
  Treaddir: 40,
  Rreaddir: 41,
  Tversion: 100,
  Rversion: 101,
  Tauth: 102,
  Tattach: 104,
  Rattach: 105,
  Tflush: 108,
  Rflush: 109,
  Twalk: 110,
  Rwalk: 111,
  Tread: 116,
  Rread: 117,
  Tclunk: 120,
  Rclunk: 121,
});

/** Linux errno values sent in Rlerror. */
export const ERRNO = freeze({ ENOENT: 2, EIO: 5, EBADF: 9, EACCES: 13, ENOTDIR: 20, EISDIR: 21, EINVAL: 22, EROFS: 30, ENOSYS: 38, EOPNOTSUPP: 95 });

const QT_DIR = 0x80;
const QT_FILE = 0;
const S_IFDIR = 0o040000;
const S_IFREG = 0o100000;
/** Every field of a basic stat: mode, nlink, uid, gid, rdev, atime, mtime, ctime, ino, size, blocks. */
const GETATTR_BASIC = 0x7ffn;
/** Linux open flags that ask to write. */
const O_ACCMODE = 3;
const O_TRUNC = 0o1000;
const O_CREAT = 0o100;

/**
 * @typedef {{ kind: 'dir', path: bigint, mtime: number, entries: () => Promise<Map<string, Node>> }} DirNode
 * @typedef {{ kind: 'file', path: bigint, mtime: number, size: number, read: (offset: number, count: number) => Promise<Uint8Array> }} FileNode
 * @typedef {DirNode | FileNode} Node
 */

/** An error to answer with Rlerror. */
class NinePError extends Error {
  /** @param {number} errno @param {string} message */
  constructor(errno, message) {
    super(message);
    this.errno = errno;
  }
}

/**
 * Reads the fields of one message's body.
 *
 * @param {Uint8Array} bytes
 */
const makeReader = (bytes) => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 0;
  const need = (/** @type {number} */ n) => {
    if (at + n > bytes.length) throw new NinePError(ERRNO.EINVAL, 'message too short');
  };
  return freeze({
    u8: () => { need(1); at += 1; return view.getUint8(at - 1); },
    u16: () => { need(2); at += 2; return view.getUint16(at - 2, true); },
    u32: () => { need(4); at += 4; return view.getUint32(at - 4, true); },
    u64: () => { need(8); at += 8; return view.getBigUint64(at - 8, true); },
    str: () => {
      need(2);
      const n = view.getUint16(at, true);
      at += 2;
      need(n);
      at += n;
      return fromUtf8.decode(bytes.subarray(at - n, at));
    },
  });
};

/** Builds one message. */
const makeWriter = () => {
  /** @type {number[]} */
  const out = [];
  const le = (/** @type {bigint} */ v, /** @type {number} */ n) => {
    for (let i = 0; i < n; i += 1) out.push(Number((v >> BigInt(8 * i)) & 0xffn));
  };
  const w = freeze({
    u8: (/** @type {number} */ v) => { le(BigInt(v), 1); return w; },
    u16: (/** @type {number} */ v) => { le(BigInt(v), 2); return w; },
    u32: (/** @type {number} */ v) => { le(BigInt(v), 4); return w; },
    u64: (/** @type {bigint | number} */ v) => { le(BigInt(v), 8); return w; },
    str: (/** @type {string} */ s) => {
      const b = utf8.encode(s);
      le(BigInt(b.length), 2);
      for (const x of b) out.push(x);
      return w;
    },
    bytes: (/** @type {Uint8Array} */ b) => { for (const x of b) out.push(x); return w; },
    qid: (/** @type {Node} */ node) => w.u8(node.kind === 'dir' ? QT_DIR : QT_FILE).u32(0).u64(node.path),
    length: () => out.length,
    /** @param {number} type @param {number} tag */
    frame: (type, tag) => {
      const size = 7 + out.length;
      const f = new Uint8Array(size);
      const v = new DataView(f.buffer);
      v.setUint32(0, size, true);
      v.setUint8(4, type);
      v.setUint16(5, tag, true);
      f.set(out, 7);
      return f;
    },
  });
  return w;
};

/**
 * Split a byte stream into 9P frames.
 *
 * @returns {{ push: (chunk: Uint8Array) => Uint8Array[] }}
 */
export const makeFramer = () => {
  let buf = new Uint8Array(0);
  return freeze({
    push: (chunk) => {
      const joined = new Uint8Array(buf.length + chunk.length);
      joined.set(buf);
      joined.set(chunk, buf.length);
      buf = joined;
      /** @type {Uint8Array[]} */
      const frames = [];
      while (buf.length >= 4) {
        const size = new DataView(buf.buffer, buf.byteOffset).getUint32(0, true);
        if (size < 7) throw Error(`9P frame of ${size} bytes`);
        if (buf.length < size) break;
        frames.push(buf.slice(0, size));
        buf = buf.slice(size);
      }
      return frames;
    },
  });
};

/**
 * One client's 9P session: answer each request frame with a response frame. Requests may be
 * answered concurrently; each response carries its request's tag.
 *
 * @param {object} opts
 * @param {(aname: string) => Promise<DirNode>} opts.attach the tree that an attach names; a
 *   rejection refuses the attach
 * @param {(...args: unknown[]) => void} opts.log where failures other than refusals are reported
 * @param {number} [opts.maxMsize]
 * @see https://github.com/chaos/diod/blob/master/protocol.md 9P2000.L: its messages, as Linux v9fs speaks them
 * @see http://man.cat-v.org/plan_9/5/intro 9P2000, which 9P2000.L extends: version, attach, walk, read, clunk
 */
export const makeSession = ({ attach, log, maxMsize = 256 * 1024 }) => {
  let msize = maxMsize;
  /** @type {Map<number, { node: Node, open: boolean, uid: number, listing?: [string, Node][] }>} */
  const fids = new Map();

  /** @param {number} fid */
  const fidOf = (fid) => {
    const f = fids.get(fid);
    if (!f) throw new NinePError(ERRNO.EBADF, `no fid ${fid}`);
    return f;
  };

  /** @type {Record<number, (r: ReturnType<typeof makeReader>, tag: number) => Promise<Uint8Array>>} */
  const handlers = {
    [T.Tversion]: async (r, tag) => {
      const requested = r.u32();
      const version = r.str();
      msize = Math.min(requested, maxMsize);
      fids.clear();
      const ok = version.startsWith('9P2000.L');
      return makeWriter().u32(msize).str(ok ? '9P2000.L' : 'unknown').frame(T.Rversion, tag);
    },
    [T.Tauth]: async () => {
      throw new NinePError(ERRNO.EOPNOTSUPP, 'no auth: the attach name is the capability');
    },
    [T.Tattach]: async (r, tag) => {
      const fid = r.u32();
      r.u32(); // afid
      r.str(); // uname
      const aname = r.str();
      const uid = r.u32();
      const root = await attach(aname).catch((err) => {
        throw new NinePError(ERRNO.ENOENT, `attach: ${err.message}`);
      });
      fids.set(fid, { node: root, open: false, uid });
      return makeWriter().qid(root).frame(T.Rattach, tag);
    },
    [T.Tflush]: async (_r, tag) => makeWriter().frame(T.Rflush, tag),
    [T.Twalk]: async (r, tag) => {
      const f = fidOf(r.u32());
      const newfid = r.u32();
      const n = r.u16();
      const names = Array.from({ length: n }, () => r.str());
      /** @type {Node[]} */
      const walked = [];
      let node = f.node;
      for (const name of names) {
        if (node.kind !== 'dir') break;
        const next = name === '..' ? undefined : (await node.entries()).get(name);
        if (!next) break;
        walked.push(next);
        node = next;
      }
      if (n > 0 && walked.length === 0) throw new NinePError(ERRNO.ENOENT, `no ${names[0]}`);
      if (walked.length === n) fids.set(newfid, { node, open: false, uid: f.uid });
      const w = makeWriter().u16(walked.length);
      for (const q of walked) w.qid(q);
      return w.frame(T.Rwalk, tag);
    },
    [T.Tlopen]: async (r, tag) => {
      const f = fidOf(r.u32());
      const flags = r.u32();
      if ((flags & O_ACCMODE) !== 0 || flags & (O_TRUNC | O_CREAT)) throw new NinePError(ERRNO.EROFS, 'read-only');
      f.open = true;
      return makeWriter().qid(f.node).u32(0).frame(T.Rlopen, tag);
    },
    [T.Tread]: async (r, tag) => {
      const f = fidOf(r.u32());
      const offset = Number(r.u64());
      const count = Math.min(r.u32(), msize - 11);
      if (!f.open) throw new NinePError(ERRNO.EBADF, 'not open');
      if (f.node.kind !== 'file') throw new NinePError(ERRNO.EISDIR, 'a directory');
      const data = offset >= f.node.size ? new Uint8Array(0) : await f.node.read(offset, Math.min(count, f.node.size - offset));
      return makeWriter().u32(data.length).bytes(data).frame(T.Rread, tag);
    },
    [T.Treaddir]: async (r, tag) => {
      const f = fidOf(r.u32());
      const offset = Number(r.u64());
      const count = Math.min(r.u32(), msize - 11);
      if (!f.open) throw new NinePError(ERRNO.EBADF, 'not open');
      if (f.node.kind !== 'dir') throw new NinePError(ERRNO.ENOTDIR, 'not a directory');
      f.listing ||= [...(await f.node.entries())];
      const body = makeWriter();
      for (let i = offset; i < f.listing.length; i += 1) {
        const [name, child] = f.listing[i];
        const size = 13 + 8 + 1 + 2 + utf8.encode(name).length;
        if (body.length() + size > count) break;
        body.qid(child).u64(i + 1).u8(child.kind === 'dir' ? 4 : 8).str(name);
      }
      const payload = body.frame(0, 0).subarray(7);
      return makeWriter().u32(payload.length).bytes(payload).frame(T.Rreaddir, tag);
    },
    [T.Tgetattr]: async (r, tag) => {
      const f = fidOf(r.u32());
      const mask = r.u64();
      const { node } = f;
      const isDir = node.kind === 'dir';
      const size = isDir ? 0 : node.size;
      const w = makeWriter()
        .u64(GETATTR_BASIC & mask)
        .qid(node)
        .u32(isDir ? S_IFDIR | 0o555 : S_IFREG | 0o444)
        .u32(f.uid)
        .u32(f.uid)
        .u64(isDir ? 2 : 1) // nlink
        .u64(0) // rdev
        .u64(size)
        .u64(4096) // blksize
        .u64(Math.ceil(size / 512));
      for (let i = 0; i < 4; i += 1) w.u64(Math.max(0, Math.floor(node.mtime))).u64(0); // atime, mtime, ctime, btime
      return w.u64(0).u64(0).frame(T.Rgetattr, tag); // gen, data_version
    },
    [T.Tstatfs]: async (r, tag) => {
      fidOf(r.u32());
      // type V9FS_MAGIC; nothing free on a read-only filesystem.
      return makeWriter().u32(0x01021997).u32(4096).u64(0).u64(0).u64(0).u64(0).u64(0).u64(0).u32(255).frame(T.Rstatfs, tag);
    },
    [T.Tclunk]: async (r, tag) => {
      fids.delete(r.u32());
      return makeWriter().frame(T.Rclunk, tag);
    },
    [T.Txattrwalk]: async () => {
      throw new NinePError(ERRNO.EOPNOTSUPP, 'no xattrs');
    },
  };

  return freeze({
    /**
     * @param {Uint8Array} frame one whole request
     * @returns {Promise<Uint8Array>} its response
     */
    handle: async (frame) => {
      const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
      const type = view.getUint8(4);
      const tag = view.getUint16(5, true);
      const handler = handlers[type];
      try {
        // Messages that would change the tree are refused as on a read-only mount.
        if (!handler) throw new NinePError(type % 2 === 0 && type < 100 ? ERRNO.EROFS : ERRNO.ENOSYS, `message type ${type}`);
        return await handler(makeReader(frame.subarray(7)), tag);
      } catch (err) {
        const errno = err instanceof NinePError ? err.errno : ERRNO.EIO;
        if (!(err instanceof NinePError)) log('9P', type, err);
        return makeWriter().u32(errno).frame(T.Rlerror, tag);
      }
    },
  });
};

/**
 * Serve a session over a byte stream: requests are handled concurrently, and responses
 * written one at a time as each is ready.
 *
 * @param {ReadableStream<Uint8Array>} readable
 * @param {WritableStream<Uint8Array>} writable
 * @param {ReturnType<typeof makeSession>} session
 */
export const serveStream = async (readable, writable, session) => {
  const writer = writable.getWriter();
  const framer = makeFramer();
  /** @type {Promise<unknown>[]} */
  const pending = [];
  for await (const chunk of /** @type {AsyncIterable<Uint8Array>} */ (/** @type {unknown} */ (readable))) {
    for (const frame of framer.push(chunk)) {
      pending.push(session.handle(frame).then((resp) => writer.write(resp)));
    }
  }
  await Promise.allSettled(pending);
  await writer.close().catch(() => {});
};

/** Client-side helpers, for tests and for a userspace client. */
export const client = freeze({
  makeWriter,
  makeReader,
  /** @param {Uint8Array} frame */
  header: (frame) => {
    const v = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
    return { type: v.getUint8(4), tag: v.getUint16(5, true), body: frame.subarray(7) };
  },
});

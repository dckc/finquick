#!/usr/bin/env node
// @ts-check
/** @file Seal the messages of a mail archive into an S3 bucket; write a capability per message. */
import { open, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { makeSealer } from '../src/chk.js';
import { makeS3Bucket, s3ConfigFrom, S3_ENV_HELP } from '../src/bucket.js';
import { parseIndex, sealRows } from '../src/archive.js';

const HELP = `usage: seal.js INDEX.tsv ROOT SECRET CAPS.tsv

Seal each message that INDEX.tsv lists (an index.tsv of the archive, or some of
its lines under the same header), reading it from its file under ROOT, and put
it in the bucket. SECRET is a file of at least 32 random bytes, the convergence
secret; keep it, and the same message always seals the same way. CAPS.tsv gets
a line per message: its index columns, with a read capability in place of its
place in the archive. CAPS.tsv grants read access to every message in it, so it
is written mode 0600.

${S3_ENV_HELP}`;

/**
 * Read byte ranges of files, given a way to open a file by its path in the archive.
 *
 * @param {(rel: string) => Promise<import('node:fs/promises').FileHandle>} openRel
 * @returns {(rel: string, offset: number, length: number) => Promise<Uint8Array<ArrayBuffer>>}
 */
const makeSliceReader = (openRel) => async (rel, offset, length) => {
  const fh = await openRel(rel);
  try {
    const buf = new Uint8Array(length);
    const { bytesRead } = await fh.read(buf, 0, length, offset);
    if (bytesRead !== length) throw Error(`${rel}@${offset}: read ${bytesRead} of ${length} bytes`);
    return buf;
  } finally {
    await fh.close();
  }
};

/**
 * @param {object} [io]
 * @param {string[]} [io.argv]
 * @param {Record<string, string | undefined>} [io.env]
 * @param {typeof readFile} [io.read]
 * @param {typeof writeFile} [io.writeFile]
 * @param {typeof open} [io.open]
 * @param {typeof fetch} [io.fetch]
 * @param {SubtleCrypto} [io.subtle]
 * @param {(text: string) => void} [io.report]
 */
const main = async ({
  argv = process.argv.slice(2),
  env = process.env,
  read = readFile,
  writeFile: write = writeFile,
  open: openFile = open,
  fetch: fetchBucket = fetch,
  subtle = crypto.subtle,
  report = (text) => process.stderr.write(text),
} = {}) => {
  const [indexFile, root, secretFile, capsFile] = argv;
  if (!capsFile) throw Error(HELP);
  const rows = parseIndex(await read(indexFile, 'utf-8'));
  const sealer = await makeSealer(subtle, new Uint8Array(await read(secretFile)));
  const bucket = makeS3Bucket(fetchBucket, s3ConfigFrom(env));
  const top = path.resolve(root);
  /** @param {string} rel */
  const openRel = (rel) => {
    const full = path.resolve(top, rel);
    if (!full.startsWith(top + path.sep)) throw Error(`outside the archive: ${rel}`);
    return openFile(full, 'r');
  };
  const progress = (/** @type {number} */ done) => {
    if (done % 500 === 0 || done === rows.length) report(`${done}/${rows.length}\r`);
  };
  const caps = await sealRows(rows, { readSlice: makeSliceReader(openRel), sealer, bucket, progress });
  await write(capsFile, caps, { mode: 0o600 });
  report(`\nsealed ${rows.length} messages; capabilities in ${capsFile}\n`);
};

main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});

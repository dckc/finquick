#!/usr/bin/env node
// @ts-check
/** @file Seal the objects an index locates into an S3 bucket; write a capability per object. */
import { open, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { makeSealer } from '../src/chk.js';
import { makeS3Bucket, s3ConfigFrom, S3_ENV_HELP } from '../src/bucket.js';
import { parseIndex, sealRows } from '../src/list.js';

const HELP = `usage: seal.js INDEX.tsv ROOT SECRET-FILE LIST.tsv

INDEX.tsv locates objects as byte ranges of files under ROOT: a header of label
columns (the first is the key), then path, offset and length. Seal each object
and put it in the bucket. SECRET-FILE holds at least 32 random bytes, the
convergence secret: under the same secret, the same object always seals the
same way. Capabilities already made don't need it; losing it only means new
seals won't match old ones.
LIST.tsv, the capability list, gets the same label columns, then length and a
read capability. It grants read access to every object on it, so it is written
mode 0600.

${S3_ENV_HELP}`;

/**
 * Read byte ranges of files, given a way to open a file by its path under ROOT.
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
  const [indexFile, root, secretFile, listFile] = argv;
  if (!listFile) throw Error(HELP);
  const index = parseIndex(await read(indexFile, 'utf-8'));
  const { rows } = index;
  const sealer = await makeSealer(subtle, new Uint8Array(await read(secretFile)));
  const bucket = makeS3Bucket(fetchBucket, s3ConfigFrom(env));
  const top = path.resolve(root);
  /** @param {string} rel */
  const openRel = (rel) => {
    const full = path.resolve(top, rel);
    if (!full.startsWith(top + path.sep)) throw Error(`outside ROOT: ${rel}`);
    return openFile(full, 'r');
  };
  const progress = (/** @type {number} */ done) => {
    if (done % 500 === 0 || done === rows.length) report(`${done}/${rows.length}\r`);
  };
  const list = await sealRows(index, { readSlice: makeSliceReader(openRel), sealer, bucket, progress });
  await write(listFile, list, { mode: 0o600 });
  report(`\nsealed ${rows.length} objects; capabilities in ${listFile}\n`);
};

main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});

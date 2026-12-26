#!/usr/bin/env node
// @ts-check
/** @file Check that every capability on a list reads back exactly the bytes its index points to. */
import { open, readFile } from 'node:fs/promises';
import path from 'node:path';
import { openCap } from '../src/chk.js';
import { makeS3Bucket, s3ConfigFrom, S3_ENV_HELP } from '../src/bucket.js';
import { parseIndex, parseList, mapLimit } from '../src/list.js';

const HELP = `usage: verify.js INDEX.tsv ROOT LIST.tsv

For each row of INDEX.tsv and the row in the same place on LIST.tsv (as seal.js
wrote it from that index), fetch and decrypt the capability's object and compare
it with the byte range under ROOT. Prints a count, and each mismatch; exits 1 if
any.

${S3_ENV_HELP} Reading needs only read access.`;

/**
 * @param {object} [io]
 * @param {string[]} [io.argv]
 * @param {Record<string, string | undefined>} [io.env]
 * @param {typeof readFile} [io.read]
 * @param {typeof open} [io.open]
 * @param {typeof fetch} [io.fetch]
 * @param {SubtleCrypto} [io.subtle]
 * @param {(text: string) => void} [io.write]
 * @returns {Promise<number>} the exit status
 */
const main = async ({
  argv = process.argv.slice(2),
  env = process.env,
  read = readFile,
  open: openFile = open,
  fetch: fetchBucket = fetch,
  subtle = crypto.subtle,
  write = (text) => process.stdout.write(text),
} = {}) => {
  const [indexFile, root, listFile] = argv;
  if (!listFile) throw Error(HELP);
  const index = parseIndex(await read(indexFile, 'utf-8'));
  const list = parseList(await read(listFile, 'utf-8'));
  if (index.rows.length !== list.rows.length) {
    throw Error(`${indexFile} has ${index.rows.length} rows, ${listFile} ${list.rows.length}`);
  }
  const bucket = makeS3Bucket(fetchBucket, s3ConfigFrom(env));
  const top = path.resolve(root);
  const results = await mapLimit(index.rows.map((r, i) => /** @type {const} */ ([r, list.rows[i]])), 16, async ([r, c]) => {
    const full = path.resolve(top, r.path);
    if (!full.startsWith(top + path.sep)) throw Error(`outside ROOT: ${r.path}`);
    const fh = await openFile(full, 'r');
    const want = new Uint8Array(r.length);
    try {
      await fh.read(want, 0, r.length, r.offset);
    } finally {
      await fh.close();
    }
    const got = await openCap(subtle, c.cap, bucket.get);
    const same = got.length === want.length && got.every((b, j) => b === want[j]);
    return same ? undefined : Object.values(r.labels)[0];
  });
  const bad = results.filter((x) => x !== undefined);
  for (const key of bad) write(`mismatch: ${key}\n`);
  write(`${index.rows.length - bad.length}/${index.rows.length} read back identical\n`);
  return bad.length === 0 ? 0 : 1;
};

main().then(
  (status) => {
    process.exitCode = status;
  },
  (err) => {
    console.error(err.message);
    process.exitCode = 2;
  },
);

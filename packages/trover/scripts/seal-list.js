#!/usr/bin/env node
// @ts-check
/** @file Seal a capability list itself into the bucket, and print the list's own capability. */
import { readFile } from 'node:fs/promises';
import { makeSealer } from '../src/chk.js';
import { makeS3Bucket, s3ConfigFrom, S3_ENV_HELP } from '../src/bucket.js';
import { parseList } from '../src/list.js';

const HELP = `usage: seal-list.js LIST.tsv SECRET-FILE > LIST.cap

Seal the capability list LIST.tsv (as seal.js writes it, or a subset of it) into
the bucket, and print its capability: one capability that reaches every object
on the list, such as the attach name for the 9P server.

${S3_ENV_HELP}`;

/**
 * @param {object} [io]
 * @param {string[]} [io.argv]
 * @param {Record<string, string | undefined>} [io.env]
 * @param {typeof readFile} [io.read]
 * @param {typeof fetch} [io.fetch]
 * @param {SubtleCrypto} [io.subtle]
 * @param {(text: string) => void} [io.write]
 */
const main = async ({
  argv = process.argv.slice(2),
  env = process.env,
  read = readFile,
  fetch: fetchBucket = fetch,
  subtle = crypto.subtle,
  write = (text) => process.stdout.write(text),
} = {}) => {
  const [listFile, secretFile] = argv;
  if (!secretFile) throw Error(HELP);
  const list = new Uint8Array(await read(listFile));
  parseList(new TextDecoder().decode(list)); // refuse anything that isn't a capability list
  const sealer = await makeSealer(subtle, new Uint8Array(await read(secretFile)));
  const bucket = makeS3Bucket(fetchBucket, s3ConfigFrom(env));
  const { cap, storageIndex, ciphertext } = await sealer.seal(list);
  await bucket.put(storageIndex, ciphertext);
  write(`${cap}\n`);
};

main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});

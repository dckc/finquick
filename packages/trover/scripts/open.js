#!/usr/bin/env node
// @ts-check
/** @file Print the object a read capability designates. */
import { openCap } from '../src/chk.js';
import { makeS3Bucket, s3ConfigFrom, S3_ENV_HELP } from '../src/bucket.js';

const HELP = `usage: open.js < CAP-FILE

Fetch the object that the capability on stdin (tv2.…) designates from the
bucket, decrypt it, and write it to stdout. The capability is read from stdin,
never from the command line, where ps would show it.

${S3_ENV_HELP} Reading needs only read access.`;

/**
 * @param {object} [io]
 * @param {string[]} [io.argv]
 * @param {Record<string, string | undefined>} [io.env]
 * @param {AsyncIterable<Uint8Array>} [io.stdin]
 * @param {typeof fetch} [io.fetch]
 * @param {SubtleCrypto} [io.subtle]
 * @param {(chunk: Uint8Array) => void} [io.write]
 */
const main = async ({
  argv = process.argv.slice(2),
  env = process.env,
  stdin = process.stdin,
  fetch: fetchBucket = fetch,
  subtle = crypto.subtle,
  write = (chunk) => process.stdout.write(chunk),
} = {}) => {
  if (argv.length > 0) throw Error(HELP);
  /** @type {Uint8Array[]} */
  const chunks = [];
  for await (const chunk of stdin) chunks.push(chunk);
  const cap = Buffer.concat(chunks).toString('utf-8').trim();
  if (!cap) throw Error(HELP);
  const bucket = makeS3Bucket(fetchBucket, s3ConfigFrom(env));
  write(await openCap(subtle, cap, bucket.get));
};

main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});

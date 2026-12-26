#!/usr/bin/env node
// @ts-check
/** @file Print the message a read capability designates. */
import { openCap } from '../src/chk.js';
import { makeS3Bucket, s3ConfigFrom, S3_ENV_HELP } from '../src/bucket.js';

const HELP = `usage: open.js CAP

Fetch the message that CAP (mc1.…) designates from the bucket, decrypt it, and
write it to stdout. To keep CAP out of the process table, pass - and give it on
stdin instead.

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
  let [cap] = argv;
  if (!cap) throw Error(HELP);
  if (cap === '-') {
    /** @type {Uint8Array[]} */
    const chunks = [];
    for await (const chunk of stdin) chunks.push(chunk);
    cap = Buffer.concat(chunks).toString('utf-8').trim();
  }
  const bucket = makeS3Bucket(fetchBucket, s3ConfigFrom(env));
  write(await openCap(subtle, cap, bucket.get));
};

main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});

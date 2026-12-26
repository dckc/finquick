#!/usr/bin/env node
// @ts-check
/** @file ls, cat and grep over the messages a capability list designates. */
import { readFile } from 'node:fs/promises';
import { openCap } from '../src/chk.js';
import { makeS3Bucket, s3ConfigFrom, S3_ENV_HELP } from '../src/bucket.js';
import { parseCaps, filterRows, rowsWithId, listing, grepLines, mapLimit } from '../src/caps.js';

const HELP = `usage:
  mailcaps.js ls CAPS.tsv [TERM...]
  mailcaps.js cat CAPS.tsv MESSAGE-ID...
  mailcaps.js grep [-i] CAPS.tsv PATTERN [TERM...]

CAPS.tsv is a capability list, as seal.js writes it, or any subset of its lines
under the same header: it reaches those messages and no others.

ls     prints Message-ID, Date, From and Subject of each message whose headers
       contain every TERM (ignoring case). It fetches nothing.
cat    fetches, decrypts and prints the messages with these Message-IDs,
       with or without their <angle brackets>.
grep   fetches and decrypts each message that the TERMs select, and prints the
       lines that match the regular expression PATTERN, after its Message-ID.

${S3_ENV_HELP} Reading needs only read access.`;

/** Messages fetched at once by grep. */
const PARALLEL = 16;

/**
 * @param {object} [io]
 * @param {string[]} [io.argv]
 * @param {Record<string, string | undefined>} [io.env]
 * @param {(path: string, encoding: 'utf-8') => Promise<string>} [io.read]
 * @param {typeof fetch} [io.fetch]
 * @param {SubtleCrypto} [io.subtle]
 * @param {(chunk: string | Uint8Array) => void} [io.write]
 * @returns {Promise<number>} the exit status
 */
const main = async ({
  argv = process.argv.slice(2),
  env = process.env,
  read = readFile,
  fetch: fetchBucket = fetch,
  subtle = crypto.subtle,
  write = (chunk) => process.stdout.write(chunk),
} = {}) => {
  const [command, ...rest] = argv;
  /** @param {string} file */
  const readCaps = async (file) => parseCaps(await read(file, 'utf-8'));
  const makeOpener = () => {
    const bucket = makeS3Bucket(fetchBucket, s3ConfigFrom(env));
    return (/** @type {string} */ cap) => openCap(subtle, cap, bucket.get);
  };

  switch (command) {
    case 'ls': {
      const [capsFile, ...terms] = rest;
      if (!capsFile) throw Error(HELP);
      for (const row of filterRows(await readCaps(capsFile), terms)) write(`${listing(row)}\n`);
      return 0;
    }
    case 'cat': {
      const [capsFile, ...ids] = rest;
      if (!capsFile || ids.length === 0) throw Error(HELP);
      const rows = await readCaps(capsFile);
      const open = makeOpener();
      for (const id of ids) {
        const found = rowsWithId(rows, id);
        if (found.length === 0) throw Error(`not in this capability list: ${id}`);
        // A message filed in two folders has one row in each, with the same capability.
        for (const cap of new Set(found.map((r) => r.cap))) write(await open(cap));
      }
      return 0;
    }
    case 'grep': {
      const ignoreCase = rest[0] === '-i';
      const [capsFile, pattern, ...terms] = ignoreCase ? rest.slice(1) : rest;
      if (!capsFile || pattern === undefined) throw Error(HELP);
      const re = new RegExp(pattern, ignoreCase ? 'i' : '');
      const rows = filterRows(await readCaps(capsFile), terms);
      const open = makeOpener();
      const dec = new TextDecoder('utf-8');
      const hits = await mapLimit(rows, PARALLEL, async (row) =>
        grepLines(row.message_id, dec.decode(await open(row.cap)), re));
      for (const lines of hits) for (const line of lines) write(`${line}\n`);
      return hits.some((lines) => lines.length > 0) ? 0 : 1;
    }
    default:
      throw Error(HELP);
  }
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

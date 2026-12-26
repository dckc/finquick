// @ts-check
/** @file ls, cat and grep over the objects a capability list designates, given the powers to do so. */
import { openCap } from './chk.js';
import { makeS3Bucket, s3ConfigFrom, S3_ENV_HELP } from './bucket.js';
import { parseList, filterRows, listing, grepLines, mapLimit } from './list.js';

/** @param {string} prog */
export const listUsage = (prog) => `usage:
  ${prog} ls LIST.tsv [TERM...]
  ${prog} cat LIST.tsv KEY...
  ${prog} grep [-i] LIST.tsv PATTERN [TERM...]

LIST.tsv is a capability list, as seal.js writes it, or any subset of its lines
under the same header: it reaches those objects and no others.

ls     prints the label columns of each row whose labels contain every TERM
       (ignoring case). It fetches nothing.
cat    fetches, decrypts and prints the objects whose key (the first column) is KEY.
grep   fetches and decrypts each object that the TERMs select, and prints the
       lines that match the regular expression PATTERN, after its key.

${S3_ENV_HELP} Reading needs only read access.`;

/** Objects fetched at once by grep. */
const PARALLEL = 16;

/**
 * Run one list command.
 *
 * @param {string[]} argv
 * @param {object} io
 * @param {(path: string, encoding: 'utf-8') => Promise<string>} io.read
 * @param {Record<string, string | undefined>} io.env
 * @param {typeof fetch} io.fetch
 * @param {SubtleCrypto} io.subtle
 * @param {(chunk: string | Uint8Array) => void} io.write
 * @param {object} [opts]
 * @param {string} [opts.prog]
 * @param {(key: string, wanted: string) => boolean} [opts.keyMatches] for cat; exact by default
 * @returns {Promise<number>} the exit status
 */
export const runListCommand = async (argv, io, { prog = 'trover', keyMatches = (key, wanted) => key === wanted } = {}) => {
  const { read, env, fetch: fetchBucket, subtle, write } = io;
  const help = listUsage(prog);
  const [command, ...rest] = argv;
  /** @param {string} file */
  const readList = async (file) => parseList(await read(file, 'utf-8'));
  const makeOpener = () => {
    const bucket = makeS3Bucket(fetchBucket, s3ConfigFrom(env));
    return (/** @type {string} */ cap) => openCap(subtle, cap, bucket.get);
  };

  switch (command) {
    case 'ls': {
      const [listFile, ...terms] = rest;
      if (!listFile) throw Error(help);
      const { columns, rows } = await readList(listFile);
      for (const row of filterRows(rows, terms)) write(`${listing(columns, row)}\n`);
      return 0;
    }
    case 'cat': {
      const [listFile, ...keys] = rest;
      if (!listFile || keys.length === 0) throw Error(help);
      const { columns, rows } = await readList(listFile);
      const open = makeOpener();
      for (const wanted of keys) {
        const found = rows.filter((r) => keyMatches(r.labels[columns[0]], wanted));
        if (found.length === 0) throw Error(`not in this capability list: ${wanted}`);
        // An object filed in two places has a row in each, with the same capability.
        for (const cap of new Set(found.map((r) => r.cap))) write(await open(cap));
      }
      return 0;
    }
    case 'grep': {
      const ignoreCase = rest[0] === '-i';
      const [listFile, pattern, ...terms] = ignoreCase ? rest.slice(1) : rest;
      if (!listFile || pattern === undefined) throw Error(help);
      const re = new RegExp(pattern, ignoreCase ? 'i' : '');
      const { columns, rows } = await readList(listFile);
      const open = makeOpener();
      const dec = new TextDecoder('utf-8');
      const hits = await mapLimit(filterRows(rows, terms), PARALLEL, async (row) =>
        grepLines(row.labels[columns[0]], dec.decode(await open(row.cap)), re));
      for (const lines of hits) for (const line of lines) write(`${line}\n`);
      return hits.some((lines) => lines.length > 0) ? 0 : 1;
    }
    default:
      throw Error(help);
  }
};

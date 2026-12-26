// @ts-check
/** @file Capability lists: parse, filter by header terms, and grep the messages they designate. */
import { CAPS_COLUMNS } from './archive.js';

const { freeze } = Object;

/**
 * @typedef {{ message_id: string, date: string, from: string, subject: string, length: number, cap: string }} CapRow
 */

/**
 * @param {string} text a capability list, as `sealRows` writes it
 * @returns {CapRow[]}
 */
export const parseCaps = (text) => {
  const [header, ...lines] = text.split('\n').filter((line) => line !== '');
  if (header !== CAPS_COLUMNS.join('\t')) throw Error(`capability list: unexpected header: ${header}`);
  return lines.map((line, i) => {
    const cells = line.split('\t');
    if (cells.length !== CAPS_COLUMNS.length) throw Error(`capability list line ${i + 2}: ${cells.length} columns`);
    const [message_id, date, from, subject, length, cap] = cells;
    return freeze({ message_id, date, from, subject, length: Number(length), cap });
  });
};

/**
 * The rows whose Message-ID, Date, From or Subject contain every term, ignoring case. With no
 * terms, every row.
 *
 * @param {CapRow[]} rows
 * @param {string[]} terms
 */
export const filterRows = (rows, terms) => {
  const needles = terms.map((t) => t.toLowerCase());
  return rows.filter((r) => {
    const hay = [r.message_id, r.date, r.from, r.subject].join('\t').toLowerCase();
    return needles.every((n) => hay.includes(n));
  });
};

/**
 * The rows with this Message-ID, given with or without its angle brackets.
 *
 * @param {CapRow[]} rows
 * @param {string} id
 */
export const rowsWithId = (rows, id) => {
  const bare = (/** @type {string} */ s) => s.trim().replace(/^<(.*)>$/, '$1');
  const want = bare(id);
  return rows.filter((r) => bare(r.message_id) === want);
};

/**
 * One line for `ls`: the header columns, without the capability.
 *
 * @param {CapRow} row
 */
export const listing = (row) => [row.message_id, row.date, row.from, row.subject].join('\t');

/**
 * The lines of a message that match, as `grep` would print them with a file name.
 *
 * @param {string} name
 * @param {string} text
 * @param {RegExp} pattern without the g flag
 * @returns {string[]}
 */
export const grepLines = (name, text, pattern) =>
  text.split(/\r?\n/).filter((line) => pattern.test(line)).map((line) => `${name}:${line}`);

/**
 * Apply `f` to each item with at most `limit` calls in flight; results in input order.
 *
 * @template T, U
 * @param {T[]} items
 * @param {number} limit
 * @param {(item: T) => Promise<U>} f
 * @returns {Promise<U[]>}
 */
export const mapLimit = async (items, limit, f) => {
  /** @type {U[]} */
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next;
      next += 1;
      results[i] = await f(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
};

// @ts-check
/** @file A capability list as a read-only tree: /YYYY/MM/<date>-<subject>-<id>.eml, and /index.tsv. */
import { listing } from './caps.js';

const { freeze } = Object;
const utf8 = new TextEncoder();

/**
 * @typedef {import('./caps.js').CapRow} CapRow
 * @typedef {import('./ninep.js').Node} Node
 * @typedef {import('./ninep.js').DirNode} DirNode
 */

/** @param {string} s */
const slug = (s) =>
  s.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'untitled';

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/**
 * Where a message goes in the tree: by the date its Date header gives, as the sender wrote it
 * (so a letter sent the evening of Nov 30 in Kansas City is filed on Nov 30, not on Dec 1 in
 * UTC). A message with no date that parses goes under `undated`.
 *
 * @param {CapRow} row
 * @returns {{ dir: string[], stem: string, mtime: number }}
 */
export const placeOf = (row) => {
  const subject = slug(row.subject);
  const m = /(\d{1,2})\s+([A-Za-z]{3})[a-z]*\s+(\d{2,4})/.exec(row.date);
  const month = m ? MONTHS.indexOf(m[2].toLowerCase()) + 1 : 0;
  if (!m || month === 0) return { dir: ['undated'], stem: subject, mtime: 0 };
  const y = Number(m[3]);
  // Two-digit years: 70–99 are 19xx, the rest 20xx, as RFC 2822 §4.3 reads them.
  const year = String(y >= 100 ? y : y >= 70 ? 1900 + y : 2000 + y);
  const mm = String(month).padStart(2, '0');
  const dd = m[1].padStart(2, '0');
  const ms = Date.parse(row.date.replace(/\s*\([^)]*\)\s*$/, ''));
  return { dir: [year, mm], stem: `${year}-${mm}-${dd}-${subject}`, mtime: Number.isNaN(ms) ? 0 : ms / 1000 };
};

/**
 * Build the tree. Each file reads its message through `open` when first read, and keeps it while
 * this tree lives.
 *
 * @param {CapRow[]} rows
 * @param {(cap: string) => Promise<Uint8Array>} open
 * @returns {DirNode}
 */
export const makeTree = (rows, open) => {
  let nextPath = 1n;
  /** @param {number} mtime @returns {DirNode & { children: Map<string, Node> }} */
  const dir = (mtime) => {
    /** @type {Map<string, Node>} */
    const children = new Map();
    const path = nextPath;
    nextPath += 1n;
    return { kind: 'dir', path, mtime, children, entries: async () => new Map([...children].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) };
  };
  const root = dir(0);

  /** @type {Set<string>} */
  const seen = new Set();
  for (const row of rows) {
    // The same message filed in two folders has one capability; it gets one file.
    if (seen.has(row.cap)) continue;
    seen.add(row.cap);
    const { dir: parts, stem, mtime } = placeOf(row);
    let d = root;
    for (const part of parts) {
      let next = d.children.get(part);
      if (!next) {
        next = dir(0);
        d.children.set(part, next);
      }
      if (next.kind !== 'dir') throw Error(`${part}: a file where a directory belongs`);
      d = /** @type {typeof root} */ (next);
    }
    // A hash of the capability tells apart messages with the same date and subject, and reveals nothing.
    const id = row.cap.slice(4, 12).replace(/[^A-Za-z0-9]/g, 'x');
    /** @type {Promise<Uint8Array> | undefined} */
    let body;
    const { cap } = row;
    d.children.set(`${stem}-${id}.eml`, freeze({
      kind: 'file',
      path: nextPath,
      mtime,
      size: row.length,
      read: async (offset, count) => {
        body ||= open(cap);
        return (await body).subarray(offset, offset + count);
      },
    }));
    nextPath += 1n;
  }

  const index = utf8.encode(`${['message_id', 'date', 'from', 'subject'].join('\t')}\n${rows.map((r) => `${listing(r)}\n`).join('')}`);
  root.children.set('index.tsv', freeze({
    kind: 'file',
    path: nextPath,
    mtime: 0,
    size: index.length,
    read: async (offset, count) => index.subarray(offset, offset + count),
  }));
  nextPath += 1n;
  return root;
};

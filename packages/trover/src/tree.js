// @ts-check
/** @file A capability list as a read-only tree of files, placed by a function of each row. */
import { listing } from './list.js';

const { freeze } = Object;
const utf8 = new TextEncoder();

/**
 * @typedef {import('./list.js').CapRow} CapRow
 * @typedef {import('./list.js').CapList} CapList
 * @typedef {import('./ninep.js').Node} Node
 * @typedef {import('./ninep.js').DirNode} DirNode
 * @typedef {{ dir: string[], stem: string, ext: string, mtime: number }} Place
 *   where a row's file goes: `dir/stem-ID.ext`, where ID is a few characters of its capability
 */

/**
 * Make a file name part from text: letters and digits, with runs of anything else as `-`.
 *
 * @param {string} s
 * @param {string} [fallback]
 */
export const slug = (s, fallback = 'untitled') =>
  s.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || fallback;

/**
 * Place each row under `all/`, named by its key column.
 *
 * @param {CapRow} row
 * @param {readonly string[]} columns
 * @returns {Place}
 */
export const placeByKey = (row, columns) => ({ dir: ['all'], stem: slug(row.labels[columns[0]]), ext: '', mtime: 0 });

/**
 * Build the tree: a file per object, where `placeOf` puts it, and `/index.tsv` of the label
 * columns. Sizes and times come from the list, so listing fetches nothing. Each file reads its
 * object through `open` when first read, and keeps it while this tree lives.
 *
 * @param {CapList} list
 * @param {(cap: string) => Promise<Uint8Array>} open
 * @param {(row: CapRow, columns: readonly string[]) => Place} placeOf
 * @returns {DirNode}
 */
export const makeTree = ({ columns, rows }, open, placeOf) => {
  let nextPath = 1n;
  /** @returns {DirNode & { children: Map<string, Node> }} */
  const dir = () => {
    /** @type {Map<string, Node>} */
    const children = new Map();
    const path = nextPath;
    nextPath += 1n;
    const sorted = () => new Map([...children].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
    return { kind: 'dir', path, mtime: 0, children, entries: async () => sorted() };
  };
  const root = dir();

  /** @type {Set<string>} */
  const seen = new Set();
  for (const row of rows) {
    // An object filed twice has one capability; it gets one file.
    if (seen.has(row.cap)) continue;
    seen.add(row.cap);
    const { dir: parts, stem, ext, mtime } = placeOf(row, columns);
    let d = root;
    for (const part of parts) {
      let next = d.children.get(part);
      if (!next) {
        next = dir();
        d.children.set(part, next);
      }
      if (next.kind !== 'dir') throw Error(`${part}: a file where a directory belongs`);
      d = /** @type {typeof root} */ (next);
    }
    // A few characters of the capability tell apart objects with the same stem, and reveal nothing useful.
    const id = row.cap.slice(4, 12).replace(/[^A-Za-z0-9]/g, 'x');
    /** @type {Promise<Uint8Array> | undefined} */
    let body;
    const { cap } = row;
    d.children.set(`${stem}-${id}${ext}`, freeze({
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

  const index = utf8.encode(`${columns.join('\t')}\n${rows.map((r) => `${listing(columns, r)}\n`).join('')}`);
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

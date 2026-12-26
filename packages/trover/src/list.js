// @ts-check
/**
 * @file Indexes of objects in files, and capability lists: TSV with a header, whose label
 * columns are free.
 *
 * An index locates each object as a byte range of a file: label columns, then `path`, `offset`
 * and `length`. Sealing it gives a capability list: the same label columns, then `length` and
 * `cap`. The first label column is the list's key.
 */

const { freeze } = Object;

/** The columns an index ends with. */
export const INDEX_TAIL = freeze(['path', 'offset', 'length']);
/** The columns a capability list ends with. */
export const LIST_TAIL = freeze(['length', 'cap']);

/**
 * @typedef {{ labels: Readonly<Record<string, string>>, path: string, offset: number, length: number }} IndexRow
 * @typedef {{ labels: Readonly<Record<string, string>>, length: number, cap: string }} CapRow
 * @typedef {{ columns: readonly string[], rows: CapRow[] }} CapList
 */

/**
 * @param {string} text
 * @param {readonly string[]} tail
 * @param {string} what
 */
const parseTsv = (text, tail, what) => {
  const [header, ...lines] = text.split('\n').filter((line) => line !== '');
  const names = header.split('\t');
  const columns = names.slice(0, names.length - tail.length);
  if (columns.length < 1 || names.slice(columns.length).join('\t') !== tail.join('\t')) {
    throw Error(`${what}: header must be label columns, then ${tail.join(', ')}: ${header}`);
  }
  const rows = lines.map((line, i) => {
    const cells = line.split('\t');
    if (cells.length !== names.length) throw Error(`${what} line ${i + 2}: ${cells.length} columns, not ${names.length}`);
    /** @type {Record<string, string>} */
    const labels = {};
    columns.forEach((c, j) => {
      labels[c] = cells[j];
    });
    return { labels: freeze(labels), rest: cells.slice(columns.length) };
  });
  return { columns: freeze(columns), rows };
};

/**
 * @param {string} text an index: label columns, then path, offset, length
 * @returns {{ columns: readonly string[], rows: IndexRow[] }}
 */
export const parseIndex = (text) => {
  const { columns, rows } = parseTsv(text, INDEX_TAIL, 'index');
  return {
    columns,
    rows: rows.map(({ labels, rest: [path, offset, length] }) =>
      freeze({ labels, path, offset: Number(offset), length: Number(length) })),
  };
};

/**
 * @param {string} text a capability list: label columns, then length, cap
 * @returns {CapList}
 */
export const parseList = (text) => {
  const { columns, rows } = parseTsv(text, LIST_TAIL, 'capability list');
  return freeze({
    columns,
    rows: rows.map(({ labels, rest: [length, cap] }) => freeze({ labels, length: Number(length), cap })),
  });
};

/**
 * @param {readonly string[]} columns
 * @param {CapRow[]} rows
 * @returns {string}
 */
export const formatList = (columns, rows) =>
  [[...columns, ...LIST_TAIL].join('\t'), ...rows.map((r) => [...columns.map((c) => r.labels[c]), String(r.length), r.cap].join('\t'))]
    .map((line) => `${line}\n`)
    .join('');

/**
 * Seal each object an index locates and put it in the bucket.
 *
 * @param {{ columns: readonly string[], rows: IndexRow[] }} index
 * @param {object} io
 * @param {(path: string, offset: number, length: number) => Promise<Uint8Array<ArrayBuffer>>} io.readSlice
 * @param {{ seal: (m: Uint8Array<ArrayBuffer>) => Promise<{ cap: string, storageIndex: string, ciphertext: Uint8Array<ArrayBuffer> }> }} io.sealer
 * @param {{ put: (name: string, body: Uint8Array<ArrayBuffer>) => Promise<void> }} io.bucket
 * @param {(done: number) => void} [io.progress]
 * @returns {Promise<string>} the capability list, as TSV
 */
export const sealRows = async ({ columns, rows }, { readSlice, sealer, bucket, progress = () => {} }) => {
  /** @type {CapRow[]} */
  const out = [];
  /** @type {Set<string>} */
  const stored = new Set();
  for (const [i, row] of rows.entries()) {
    const body = await readSlice(row.path, row.offset, row.length);
    const { cap, storageIndex, ciphertext } = await sealer.seal(body);
    // The same object filed in two places seals to the same object.
    if (!stored.has(storageIndex)) {
      await bucket.put(storageIndex, ciphertext);
      stored.add(storageIndex);
    }
    out.push(freeze({ labels: row.labels, length: row.length, cap }));
    progress(i + 1);
  }
  return formatList(columns, out);
};

/**
 * The rows whose label columns contain every term, ignoring case. With no terms, every row.
 *
 * @param {CapRow[]} rows
 * @param {string[]} terms
 */
export const filterRows = (rows, terms) => {
  const needles = terms.map((t) => t.toLowerCase());
  return rows.filter((r) => {
    const hay = Object.values(r.labels).join('\t').toLowerCase();
    return needles.every((n) => hay.includes(n));
  });
};

/**
 * One line for `ls`: the label columns, without the capability.
 *
 * @param {readonly string[]} columns
 * @param {CapRow} row
 */
export const listing = (columns, row) => columns.map((c) => row.labels[c]).join('\t');

/**
 * The lines of a text that match, as `grep` prints them after a file name.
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

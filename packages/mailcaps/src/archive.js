// @ts-check
/** @file Rows of a mail archive's index.tsv, and sealing the messages they point to. */

const { freeze } = Object;

/** The columns of index.tsv, in order. */
export const INDEX_COLUMNS = freeze(['message_id', 'date', 'from', 'subject', 'path', 'offset', 'length']);

/**
 * @typedef {{ message_id: string, date: string, from: string, subject: string, path: string, offset: number, length: number }} IndexRow
 */

/**
 * Parse index.tsv: a header, then a line per message, with the message's file and its byte
 * range in that file.
 *
 * @param {string} text
 * @returns {IndexRow[]}
 */
export const parseIndex = (text) => {
  const [header, ...lines] = text.split('\n').filter((line) => line !== '');
  if (header !== INDEX_COLUMNS.join('\t')) throw Error(`index.tsv: unexpected header: ${header}`);
  return lines.map((line, i) => {
    const cells = line.split('\t');
    if (cells.length !== INDEX_COLUMNS.length) throw Error(`index.tsv line ${i + 2}: ${cells.length} columns`);
    const [message_id, date, from, subject, path, offset, length] = cells;
    return freeze({ message_id, date, from, subject, path, offset: Number(offset), length: Number(length) });
  });
};

/** The columns of a capability list: the index's own columns, except where the message is, which the capability replaces. */
export const CAPS_COLUMNS = freeze(['message_id', 'date', 'from', 'subject', 'length', 'cap']);

/**
 * Seal each message the rows point to and put it in the bucket.
 *
 * @param {IndexRow[]} rows
 * @param {object} io
 * @param {(path: string, offset: number, length: number) => Promise<Uint8Array<ArrayBuffer>>} io.readSlice
 * @param {{ seal: (m: Uint8Array<ArrayBuffer>) => Promise<{ cap: string, storageIndex: string, ciphertext: Uint8Array<ArrayBuffer> }> }} io.sealer
 * @param {{ put: (name: string, body: Uint8Array<ArrayBuffer>) => Promise<void> }} io.bucket
 * @param {(done: number) => void} [io.progress]
 * @returns {Promise<string>} the capability list, as TSV
 */
export const sealRows = async (rows, { readSlice, sealer, bucket, progress = () => {} }) => {
  const out = [CAPS_COLUMNS.join('\t')];
  /** @type {Set<string>} */
  const stored = new Set();
  for (const [i, row] of rows.entries()) {
    const message = await readSlice(row.path, row.offset, row.length);
    const { cap, storageIndex, ciphertext } = await sealer.seal(message);
    // The same message filed in two folders seals to the same object.
    if (!stored.has(storageIndex)) {
      await bucket.put(storageIndex, ciphertext);
      stored.add(storageIndex);
    }
    out.push([row.message_id, row.date, row.from, row.subject, String(row.length), cap].join('\t'));
    progress(i + 1);
  }
  return `${out.join('\n')}\n`;
};

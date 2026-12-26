// @ts-check
/**
 * @file Gmail-style searches over a mail capability list.
 * @see {@link parseQuery}
 */
import { placeMessage } from './place.js';
import { decodeWords } from './mime.js';

const { freeze } = Object;

/** Field names that stand for a list's columns. */
const ALIASES = freeze({ id: 'message_id' });

/** Header fields searched by fetching each message, when the list has no column for them. */
const FETCHED_HEADERS = freeze(['to', 'cc']);

/**
 * @typedef {{ text: string, negate: boolean }} Term
 * @typedef {{ column: string } & Term} FieldTerm
 * @typedef {{
 *   words: Term[], fields: FieldTerm[], headers: FieldTerm[], body: Term[],
 *   after?: string, before?: string, errors: string[],
 * }} Query
 */

/** @param {string} s */
const dayOf = (s) => {
  const m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(s);
  return m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : undefined;
};

/**
 * Parse a search, as typed into the search bar:
 *
 * - `word`, `"a phrase"`: in any label (from, subject, date, Message-ID), ignoring case
 * - `from:tim`, `subject:"html 4"`, `id:1164934539`: in that label; any label column works as a
 *   field (`message_id:` too, `id:` for short)
 * - `after:2006-11-20`, `before:2006/11/25`: sent on or after, or before, that day, by the date
 *   as the sender wrote it
 * - `body:word`, `body:"a phrase"`: in the text of the message; `to:` and `cc:` likewise, in
 *   those headers. These take fetching and decrypting each message that the label terms leave,
 *   newest first.
 * - `-term`, `-from:x`, `-body:x`: excludes
 *
 * Terms all must hold; there's no OR. A field the list has no column for is an error, not
 * ignored.
 *
 * @param {string} q
 * @param {readonly string[]} columns the list's label columns
 * @returns {Query}
 */
export const parseQuery = (q, columns) => {
  /** @type {Query} */
  const out = { words: [], fields: [], headers: [], body: [], errors: [] };
  for (const m of q.matchAll(/(-?)(?:([a-z_]+):)?(?:"([^"]*)"?|(\S+))/gi)) {
    const [, minus, field, quoted, bare] = m;
    const text = (quoted ?? bare ?? '').toLowerCase();
    const negate = minus === '-';
    if (text === '') continue;
    const name = field?.toLowerCase();
    if (name === undefined) out.words.push({ text, negate });
    else if (name === 'body') out.body.push({ text, negate });
    else if (name === 'after' || name === 'before') {
      const day = dayOf(text);
      if (!day || negate) out.errors.push(`${name}: takes a date, as YYYY-MM-DD: ${m[0]}`);
      else out[name] = day;
    } else {
      const column = /** @type {Record<string, string>} */ (ALIASES)[name] ?? name;
      if (columns.includes(column)) out.fields.push({ column, text, negate });
      else if (FETCHED_HEADERS.includes(column)) out.headers.push({ column, text, negate });
      else out.errors.push(`no such field: ${name}: (fields: ${[...columns, 'id', ...FETCHED_HEADERS, 'body', 'after', 'before'].join(', ')})`);
    }
  }
  return out;
};

/** @param {string} haystack @param {Term} term */
const holds = (haystack, { text, negate }) => haystack.includes(text) !== negate;

/**
 * The day a message was sent, YYYY-MM-DD, as its sender wrote it; '' if its date doesn't parse.
 *
 * @param {import('trover/src/list.js').CapRow} row
 */
export const sentDay = (row) => {
  const { dir, stem } = placeMessage(row);
  return dir[0] === 'undated' ? '' : stem.slice(0, 10);
};

/**
 * Does a row's labels satisfy a search? (Its fetched terms are for {@link messageMatches}.)
 *
 * @param {import('trover/src/list.js').CapRow} row
 * @param {Query} q
 */
export const labelsMatch = (row, q) => {
  const label = (/** @type {string} */ c) => decodeWords(row.labels[c] ?? '').toLowerCase();
  const all = Object.keys(row.labels).map(label).join('\t');
  const day = sentDay(row);
  return (
    q.words.every((t) => holds(all, t)) &&
    q.fields.every((t) => holds(label(t.column), t)) &&
    (q.after === undefined || (day !== '' && day >= q.after)) &&
    (q.before === undefined || (day !== '' && day < q.before))
  );
};

/** Does a search need each message fetched, for `body:`, `to:` or `cc:`? @param {Query} q */
export const needsFetch = (q) => q.body.length > 0 || q.headers.length > 0;

/**
 * Does a fetched message satisfy a search's `body:`, `to:` and `cc:` terms?
 *
 * @param {import('./mime.js').ReadMessage} message
 * @param {Query} q
 */
export const messageMatches = ({ headers, text }, q) => {
  const lower = text.toLowerCase();
  return (
    q.body.every((t) => holds(lower, t)) &&
    q.headers.every((t) => holds((headers[t.column] ?? '').toLowerCase(), t))
  );
};

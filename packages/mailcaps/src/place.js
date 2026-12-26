// @ts-check
/** @file Where a message goes in a mail capability list's tree, and how its Message-ID is matched. */
import { slug } from 'trover/src/tree.js';

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/**
 * File a message by the date its Date header gives, as the sender wrote it (so a letter sent the
 * evening of Nov 30 in Kansas City is filed on Nov 30, not on Dec 1 in UTC):
 * `YYYY/MM/YYYY-MM-DD-<subject>`. A message whose date doesn't parse goes under `undated`.
 *
 * @param {import('trover/src/list.js').CapRow} row with `date` and `subject` labels
 * @returns {import('trover/src/tree.js').Place}
 * @see https://www.rfc-editor.org/rfc/rfc5322#section-3.3 the Date header's syntax
 * @see https://www.rfc-editor.org/rfc/rfc5322#section-4.3 two-digit years, in older mail
 */
export const placeMessage = ({ labels }) => {
  const subject = slug(labels.subject || '');
  const m = /(\d{1,2})\s+([A-Za-z]{3})[a-z]*\s+(\d{2,4})/.exec(labels.date || '');
  const month = m ? MONTHS.indexOf(m[2].toLowerCase()) + 1 : 0;
  if (!m || month === 0) return { dir: ['undated'], stem: subject, ext: '.eml', mtime: 0 };
  const y = Number(m[3]);
  // Two-digit years: 50–99 are 19xx, the rest 20xx, as RFC 5322 §4.3 reads them.
  const year = String(y >= 100 ? y : y >= 50 ? 1900 + y : 2000 + y);
  const mm = String(month).padStart(2, '0');
  const dd = m[1].padStart(2, '0');
  const ms = Date.parse(labels.date.replace(/\s*\([^)]*\)\s*$/, ''));
  return { dir: [year, mm], stem: `${year}-${mm}-${dd}-${subject}`, ext: '.eml', mtime: Number.isNaN(ms) ? 0 : ms / 1000 };
};

/**
 * Does a list's Message-ID match the one asked for? Either may have its angle brackets.
 *
 * @param {string} key
 * @param {string} wanted
 */
export const messageIdMatches = (key, wanted) => {
  const bare = (/** @type {string} */ s) => s.trim().replace(/^<(.*)>$/, '$1');
  return bare(key) === bare(wanted);
};

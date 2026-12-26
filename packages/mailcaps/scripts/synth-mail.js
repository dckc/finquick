#!/usr/bin/env node
// @ts-check
/** @file Write a small synthetic mail archive: an mbox, a copy of one message elsewhere, and an index.tsv. */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const HELP = `usage: synth-mail.js DIR

Write DIR/inbox.mbox, DIR/sent/copy.eml and DIR/index.tsv: made-up messages
with the cases mailcaps must handle (a time zone that changes the UTC date,
a two-digit year, a date that doesn't parse, a message filed twice), indexed
by Message-ID, Date, From, Subject, path, offset and length. The same DIR
always gets the same bytes.`;

/** @type {[string, string, string, string, string][]} id, date, from, subject, body */
const MESSAGES = [
  ['<letter@example.org>', 'Thu, 30 Nov 2006 18:55:39 -0600', 'Ann <ann@example.org>', 'an annual letter', 'It is Thursday afternoon here.\nThe ChristmasCardRitual begins.\n'],
  ['<spec@example.org>', 'Tue, 1 Dec 1998 10:00:00 +0000', 'Bob <bob@example.org>', 'HTML 4.0 decision', 'The decision is in.\n'],
  ['<old@example.org>', 'Sun, 01 Oct 95 23:37:12 -0700', 'Cy <cy@example.org>', 'two-digit year', 'From the nineties.\n'],
  ['<nodate@example.org>', 'sometime', 'Di <di@example.org>', 'no date to speak of', 'Undated.\n'],
];

/** @param {[string, string, string, string, string]} m */
const message = ([id, date, from, subject, body]) =>
  `From ${from.replace(/.*<|>.*/g, '')} Mon Jan  1 00:00:00 2001\nMessage-ID: ${id}\nDate: ${date}\nFrom: ${from}\nSubject: ${subject}\n\n${body}`;

/**
 * @param {object} [io]
 * @param {string[]} [io.argv]
 * @param {(p: string, opts: { recursive: true }) => Promise<unknown>} [io.mkdir]
 * @param {(p: string, data: string) => Promise<void>} [io.writeFile]
 */
const main = async ({ argv = process.argv.slice(2), mkdir: mk = mkdir, writeFile: write = writeFile } = {}) => {
  const [dir] = argv;
  if (!dir) throw Error(HELP);
  const enc = new TextEncoder();
  const rows = [['message_id', 'date', 'from', 'subject', 'path', 'offset', 'length']];
  let mbox = '';
  for (const m of MESSAGES) {
    const text = message(m);
    rows.push([m[0], m[1], m[2], m[3], 'inbox.mbox', String(enc.encode(mbox).length), String(enc.encode(text).length)]);
    mbox += text;
  }
  // The letter again, filed elsewhere: it seals to the same object.
  const copy = message(MESSAGES[0]);
  rows.push([MESSAGES[0][0], MESSAGES[0][1], MESSAGES[0][2], MESSAGES[0][3], 'sent/copy.eml', '0', String(enc.encode(copy).length)]);
  await mk(path.join(dir, 'sent'), { recursive: true });
  await write(path.join(dir, 'inbox.mbox'), mbox);
  await write(path.join(dir, 'sent', 'copy.eml'), copy);
  await write(path.join(dir, 'index.tsv'), rows.map((r) => `${r.join('\t')}\n`).join(''));
};

main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});

#!/usr/bin/env node
// @ts-check
/** @file Print the rows of a mail index whose messages are filed under one month. */
import { readFile } from 'node:fs/promises';
import { parseIndex } from 'trover/src/list.js';
import { placeMessage } from '../src/place.js';

const HELP = `usage: select-month.js INDEX.tsv YYYY-MM > MONTH.index.tsv

Print the header of INDEX.tsv and its rows whose Date header puts them in
YYYY-MM, as mailcaps files them: by the date the sender wrote.`;

/**
 * @param {object} [io]
 * @param {string[]} [io.argv]
 * @param {(path: string, encoding: 'utf-8') => Promise<string>} [io.read]
 * @param {(text: string) => void} [io.write]
 */
const main = async ({
  argv = process.argv.slice(2),
  read = readFile,
  write = (text) => process.stdout.write(text),
} = {}) => {
  const [indexFile, month] = argv;
  if (!month || !/^\d{4}-\d{2}$/.test(month)) throw Error(HELP);
  const text = await read(indexFile, 'utf-8');
  const lines = text.split('\n').filter((line) => line !== '');
  const { rows } = parseIndex(text);
  write(`${lines[0]}\n`);
  rows.forEach((row, i) => {
    const { dir } = placeMessage({ labels: row.labels, length: row.length, cap: '' });
    if (dir.join('-') === month) write(`${lines[i + 1]}\n`);
  });
};

main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});

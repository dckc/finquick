// @ts-check
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseList, parseIndex, formatList, filterRows, listing, grepLines, mapLimit } from '../src/list.js';

const text = [
  ['key', 'date', 'from', 'subject', 'length', 'cap'].join('\t'),
  ['<a@w3.org>', 'Tue, 1 Dec 1998', 'Tim <timbl@w3.org>', 'HTML 4.0 decision', '10', 'tv1.A'].join('\t'),
  ['<b@w3.org>', 'Wed, 2 Dec 1998', 'Dan <connolly@w3.org>', 'Re: HTML 4.0 decision', '20', 'tv1.B'].join('\t'),
  ['<c@w3.org>', 'Thu, 3 Dec 1998', 'Dan <connolly@w3.org>', 'office purge', '30', 'tv1.C'].join('\t'),
].join('\n');

test('parseList takes any label columns; formatList writes it back', () => {
  const list = parseList(text);
  assert.deepEqual(list.columns, ['key', 'date', 'from', 'subject']);
  assert.equal(list.rows[1].cap, 'tv1.B');
  assert.equal(list.rows[2].length, 30);
  assert.equal(formatList(list.columns, list.rows), `${text}\n`);
});

test('a list or index without its tail columns, or a short line, is refused', () => {
  assert.throws(() => parseList('a\tb\n'), /label columns, then length, cap/);
  assert.throws(() => parseList('length\tcap\n'), /label columns/);
  assert.throws(() => parseIndex('k\tlength\tcap\n'), /path, offset, length/);
  assert.throws(() => parseList('k\tlength\tcap\nx\t1\n'), /line 2: 2 columns/);
});

test('filterRows: every term must appear in some label, ignoring case', () => {
  const { rows } = parseList(text);
  assert.equal(filterRows(rows, []).length, 3);
  assert.deepEqual(filterRows(rows, ['html']).map((r) => r.cap), ['tv1.A', 'tv1.B']);
  assert.deepEqual(filterRows(rows, ['html', 'connolly']).map((r) => r.cap), ['tv1.B']);
  assert.equal(filterRows(rows, ['tv1']).length, 0, 'the capability is not searched');
});

test('listing leaves the capability out', () => {
  const { columns, rows } = parseList(text);
  assert.equal(listing(columns, rows[0]), '<a@w3.org>\tTue, 1 Dec 1998\tTim <timbl@w3.org>\tHTML 4.0 decision');
});

test('grepLines prints matching lines after the name', () => {
  const body = 'Subject: hi\r\n\r\nthe ChristmasCardRitual\nand more\n';
  assert.deepEqual(grepLines('<x>', body, /ritual/i), ['<x>:the ChristmasCardRitual']);
});

test('mapLimit keeps order and never exceeds the limit', async () => {
  let inFlight = 0;
  let most = 0;
  const out = await mapLimit([5, 1, 4, 2, 3], 2, async (n) => {
    inFlight += 1;
    most = Math.max(most, inFlight);
    await new Promise((r) => setTimeout(r, n));
    inFlight -= 1;
    return n * 10;
  });
  assert.deepEqual(out, [50, 10, 40, 20, 30]);
  assert.equal(most, 2);
});

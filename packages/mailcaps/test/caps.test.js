// @ts-check
import test from 'node:test';
import assert from 'node:assert/strict';
import { CAPS_COLUMNS } from '../src/archive.js';
import { parseCaps, filterRows, rowsWithId, listing, grepLines, mapLimit } from '../src/caps.js';

const list = [
  CAPS_COLUMNS.join('\t'),
  ['<a@w3.org>', 'Tue, 1 Dec 1998', 'Tim <timbl@w3.org>', 'HTML 4.0 decision', '10', 'mc1.A'].join('\t'),
  ['<b@w3.org>', 'Wed, 2 Dec 1998', 'Dan <connolly@w3.org>', 'Re: HTML 4.0 decision', '20', 'mc1.B'].join('\t'),
  ['<c@w3.org>', 'Thu, 3 Dec 1998', 'Dan <connolly@w3.org>', 'office purge', '30', 'mc1.C'].join('\t'),
].join('\n');

test('parseCaps reads a capability list; a wrong header is refused', () => {
  const rows = parseCaps(list);
  assert.equal(rows.length, 3);
  assert.equal(rows[1].cap, 'mc1.B');
  assert.equal(rows[2].length, 30);
  assert.throws(() => parseCaps('a\tb\n'), /unexpected header/);
});

test('filterRows: every term must appear in some header column, ignoring case', () => {
  const rows = parseCaps(list);
  assert.deepEqual(filterRows(rows, []).length, 3);
  assert.deepEqual(filterRows(rows, ['html']).map((r) => r.message_id), ['<a@w3.org>', '<b@w3.org>']);
  assert.deepEqual(filterRows(rows, ['html', 'connolly']).map((r) => r.message_id), ['<b@w3.org>']);
  assert.deepEqual(filterRows(rows, ['mc1']).length, 0, 'the capability is not searched');
});

test('listing leaves the capability out', () => {
  assert.ok(!listing(parseCaps(list)[0]).includes('mc1.'));
});

test('grepLines prints matching lines after the name', () => {
  const text = 'Subject: hi\r\n\r\nthe ChristmasCardRitual\nand more\n';
  assert.deepEqual(grepLines('<x>', text, /ritual/i), ['<x>:the ChristmasCardRitual']);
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

test('rowsWithId takes a Message-ID with or without angle brackets', () => {
  const rows = parseCaps(list);
  assert.deepEqual(rowsWithId(rows, '<b@w3.org>').map((r) => r.cap), ['mc1.B']);
  assert.deepEqual(rowsWithId(rows, 'b@w3.org').map((r) => r.cap), ['mc1.B']);
  assert.deepEqual(rowsWithId(rows, 'w3.org'), []);
});

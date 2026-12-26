// @ts-check
import test from 'node:test';
import assert from 'node:assert/strict';
import { mboxEntry } from '../src/mbox.js';

const enc = new TextEncoder();
const dec = { decode: (/** @type {Uint8Array} */ b) => String.fromCharCode(...b) };

test('a message cut from an mbox keeps its From line; a blank line follows', () => {
  const m = 'From ann Mon Jan  1 00:00:00 2001\nSubject: hi\n\nbody\n';
  assert.equal(dec.decode(mboxEntry(enc.encode(m))), `${m}\n`);
});

test('a message without a From line gets one, and its From lines are quoted', () => {
  const m = 'Subject: hi\n\nFrom here on.\n>From there.\nfine';
  assert.equal(
    dec.decode(mboxEntry(enc.encode(m))),
    'From mailcaps Thu Jan  1 00:00:00 1970\nSubject: hi\n\n>From here on.\n>>From there.\nfine\n\n',
  );
});

test('8-bit bytes pass through unchanged', () => {
  const m = new Uint8Array([...enc.encode('From x\n\n'), 0x80, 0x93, 0x9f, 0xe9, 0xff, 10]);
  const out = mboxEntry(m);
  assert.deepEqual(out.slice(0, m.length), m);
});

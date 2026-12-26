// @ts-check
import test from 'node:test';
import assert from 'node:assert/strict';
import { placeMessage, messageIdMatches } from '../src/place.js';

/** @param {Record<string, string>} labels */
const row = (labels) => ({ labels, length: 1, cap: 'tv1.x' });

test('a message is filed by the date its sender wrote, not UTC', () => {
  assert.deepEqual(placeMessage(row({ date: 'Thu, 30 Nov 2006 18:55:39 -0600', subject: 'an annual Christmas letter' })), {
    dir: ['2006', '11'], stem: '2006-11-30-an-annual-Christmas-letter', ext: '.eml', mtime: 1164934539,
  });
});

test('two-digit years, and dates that do not parse', () => {
  assert.deepEqual(placeMessage(row({ date: 'Sun, 01 Oct 95 23:37:12 -0700', subject: 'x' })).dir, ['1995', '10']);
  assert.deepEqual(placeMessage(row({ date: '28 Nov 06 10:00:00 +0000', subject: 'x' })).dir, ['2006', '11']);
  assert.deepEqual(placeMessage(row({ date: '1 Jan 50 00:00:00 +0000', subject: 'x' })).dir, ['1950', '01']);
  assert.deepEqual(placeMessage(row({ date: '1 Jan 49 00:00:00 +0000', subject: 'x' })).dir, ['2049', '01']);
  assert.deepEqual(placeMessage(row({ date: 'not a date', subject: '' })), { dir: ['undated'], stem: 'untitled', ext: '.eml', mtime: 0 });
});

test('a Message-ID matches with or without its angle brackets', () => {
  assert.ok(messageIdMatches('<b@w3.org>', 'b@w3.org'));
  assert.ok(messageIdMatches('<b@w3.org>', '<b@w3.org>'));
  assert.ok(!messageIdMatches('<b@w3.org>', 'w3.org'));
});

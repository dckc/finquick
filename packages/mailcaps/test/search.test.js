// @ts-check
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseQuery, labelsMatch, messageMatches, needsFetch } from '../src/search.js';

const columns = ['message_id', 'date', 'from', 'subject'];
const row = (/** @type {string[]} */ [message_id, date, from, subject]) => ({
  labels: { message_id, date, from, subject },
  length: 1,
  cap: 'tv2.x',
});
const rows = [
  row(['<1@w3.org>', 'Thu, 30 Nov 2006 18:55:39 -0600', 'Dan Connolly <connolly@w3.org>', 'an annual Christmas letter']),
  row(['<2@w3.org>', 'Tue, 1 Dec 1998 09:00:00 -0500', 'Tim <timbl@w3.org>', 'HTML 4.0 decision']),
  row(['<3@x.org>', 'Mon, 20 Nov 2006 10:00:00 +0000', '=?iso-8859-1?Q?Andr=E9?= <a@x.org>', 'Re: HTML 4.0']),
];
const ids = (/** @type {string} */ q) => {
  const query = parseQuery(q, columns);
  assert.deepEqual(query.errors, []);
  return rows.filter((r) => labelsMatch(r, query)).map((r) => r.labels.message_id.slice(1, 2)).join('');
};

test('words match any label, ignoring case; all must hold', () => {
  assert.equal(ids(''), '123');
  assert.equal(ids('html'), '23');
  assert.equal(ids('HTML w3'), '2');
  assert.equal(ids('"html 4.0 decision"'), '2');
  assert.equal(ids('-html'), '1');
});

test('fields: from:, subject:, id:, by column; encoded words decoded first', () => {
  assert.equal(ids('from:connolly'), '1');
  assert.equal(ids('from:andré'), '3');
  assert.equal(ids('subject:"re: html"'), '3');
  assert.equal(ids('-from:tim html'), '3');
  assert.equal(ids('id:2@'), '2');
});

test('after: and before:, by the date as the sender wrote it', () => {
  // Sent Nov 30 in Kansas City, Dec 1 in UTC: Nov 30 it is.
  assert.equal(ids('after:2006-11-30'), '1');
  assert.equal(ids('before:2006-12-01 after:2006/11/30'), '1');
  assert.equal(ids('before:2006-11-30'), '23');
  assert.equal(ids('after:2006-11-01 before:2006-11-30'), '3');
});

test('to:, cc: and body: wait for the message; unknown fields are errors', () => {
  const q = parseQuery('html body:"lait" -body:tea to:w3c', columns);
  assert.ok(needsFetch(q));
  assert.ok(!needsFetch(parseQuery('from:x', columns)));
  const msg = (/** @type {string} */ to, /** @type {string} */ text) => ({ headers: { to }, type: 'text/plain', text });
  assert.ok(messageMatches(msg('www-html@w3c.org', 'Café au LAIT'), q));
  assert.ok(!messageMatches(msg('www-html@w3c.org', 'lait and tea'), q));
  assert.ok(!messageMatches(msg('x@y', 'lait'), q));
  assert.match(parseQuery('label:inbox', columns).errors[0], /no such field: label/);
  assert.match(parseQuery('after:yesterday', columns).errors[0], /YYYY-MM-DD/);
});

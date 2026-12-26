// @ts-check
import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeWords, readMessage } from '../src/mime.js';

const enc = new TextEncoder();
const latin1 = (/** @type {string} */ s) => Uint8Array.from(s, (c) => c.charCodeAt(0));

test('decodeWords: Q and B encoded words, in several charsets', () => {
  assert.equal(decodeWords('=?iso-8859-1?Q?Andr=E9_Dupont?= <a@x>'), 'André Dupont <a@x>');
  assert.equal(decodeWords('=?utf-8?B?w6ljaGVj?= =?utf-8?Q?_=C3=A0?= x'), 'échec à x');
  assert.equal(decodeWords('=?windows-1251?B?z/Do4uXy?='), 'Привет');
  assert.equal(decodeWords('plain'), 'plain');
  assert.equal(decodeWords('a =?utf-8?Q?x?= b'), 'a x b');
});

test('decodeWords: a character split across adjacent words', () => {
  // 简 is E7 AE 80 in UTF-8; the sender split it between two words.
  assert.equal(decodeWords('=?utf-8?B?5pu05w==?= =?utf-8?B?roA=?='), '更简');
});

test('readMessage: a plain message, with folded and encoded headers', () => {
  const m = readMessage(enc.encode('From a Thu Nov 30 2006\nSubject: one\n two =?iso-8859-1?Q?caf=E9?=\nTo: b@x\n\nhello\n'));
  assert.equal(m.headers.subject, 'one two café');
  assert.equal(m.headers.to, 'b@x');
  assert.equal(m.type, 'text/plain');
  assert.equal(m.text, 'hello\n');
});

test('readMessage: the text/plain part of a multipart message, quoted-printable, in its charset', () => {
  const raw = [
    'Content-Type: multipart/mixed; boundary="B1"',
    '',
    'preamble',
    '--B1',
    'Content-Type: multipart/alternative; boundary=B2',
    '',
    '--B2',
    'Content-Type: text/html',
    '',
    '<p>html</p>',
    '--B2',
    'Content-Type: text/plain; charset=iso-8859-1',
    'Content-Transfer-Encoding: quoted-printable',
    '',
    'caf=E9 au l=',
    'ait',
    '--B2--',
    '--B1',
    'Content-Type: application/pdf',
    'Content-Transfer-Encoding: base64',
    '',
    'JVBERi0=',
    '--B1--',
    'epilogue',
  ].join('\r\n');
  const m = readMessage(latin1(raw));
  assert.equal(m.type, 'text/plain');
  assert.equal(m.text.trim(), 'café au lait');
});

test('readMessage: html only; base64; 8-bit UTF-8 headers', () => {
  const body = btoa('<b>hi</b>');
  const m = readMessage(enc.encode(`Subject: é\nContent-Type: text/html\nContent-Transfer-Encoding: base64\n\n${body}\n`));
  assert.equal(m.headers.subject, 'é');
  assert.deepEqual([m.type, m.text], ['text/html', '<b>hi</b>']);
});

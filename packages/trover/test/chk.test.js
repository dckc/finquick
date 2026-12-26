// @ts-check
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { makeSealer, openCap, parseCap } from '../src/chk.js';
import { makeMemoryBucket } from '../src/bucket.js';
import { parseIndex, parseList, sealRows } from '../src/list.js';

const { subtle } = crypto;
const enc = new TextEncoder();
const secret = new Uint8Array(32).fill(7);
const msg = enc.encode('From: a@example\nSubject: hi\n\nhello\n');

test('a capability opens the message it was sealed from', async () => {
  const sealer = await makeSealer(subtle, secret);
  const bucket = makeMemoryBucket();
  const { cap, storageIndex, ciphertext } = await sealer.seal(msg);
  await bucket.put(storageIndex, ciphertext);
  assert.deepEqual(await openCap(subtle, cap, bucket.get), msg);
  assert.equal(parseCap(cap).readKey.length, 32);
});

test('the bucket sees neither the message nor the key', async () => {
  const { cap, storageIndex, ciphertext } = await (await makeSealer(subtle, secret)).seal(msg);
  const text = new TextDecoder('latin1').decode(ciphertext);
  assert.ok(!text.includes('hello'));
  assert.ok(!storageIndex.includes(cap.slice(4, 47)));
});

test('sealing is repeatable under one secret, and differs under another', async () => {
  const a = await (await makeSealer(subtle, secret)).seal(msg);
  const b = await (await makeSealer(subtle, secret)).seal(msg);
  const c = await (await makeSealer(subtle, new Uint8Array(32).fill(8))).seal(msg);
  assert.equal(a.cap, b.cap);
  assert.deepEqual(a.ciphertext, b.ciphertext);
  assert.notEqual(a.cap, c.cap);
});

test('a ciphertext moved to another name, or altered, is refused (checked by hash)', async () => {
  const sealer = await makeSealer(subtle, secret);
  const one = await sealer.seal(msg);
  const two = await sealer.seal(enc.encode('another message'));
  await assert.rejects(openCap(subtle, two.cap, async () => one.ciphertext));
  const bad = one.ciphertext.slice();
  bad[0] ^= 1;
  await assert.rejects(openCap(subtle, one.cap, async () => bad));
});

test('openssl opens a capability, and sha256sum checks it', async (t) => {
  const { cap, ciphertext } = await (await makeSealer(subtle, secret)).seal(msg);
  const { readKey, hash } = parseCap(cap);
  const hex = (/** @type {Uint8Array} */ b) => Buffer.from(b).toString('hex');
  const args = ['enc', '-d', '-aes-256-ctr', '-K', hex(readKey), '-iv', '0'.repeat(32)];
  const out = spawnSync('openssl', args, { input: ciphertext });
  if (out.error) return t.skip('no openssl');
  assert.deepEqual(new Uint8Array(out.stdout), msg);
  const sum = spawnSync('sha256sum', { input: out.stdout });
  assert.equal(sum.stdout.toString().split(' ')[0], hex(hash));
});

test('a capability of another kind, or a short key, is refused', () => {
  assert.throws(() => parseCap('xx.AAAA'), /not a trover capability/);
  assert.throws(() => parseCap(`tv1.${'A'.repeat(43)}`), /not a trover capability/);
  assert.throws(() => parseCap('tv2.AAAA'), /32-byte key/);
});

test('sealRows: a capability per index row; an object filed twice is stored once', async () => {
  const one = 'From x\nSubject: one\n\n1\n';
  const two = 'From y\nSubject: two\n\n2\n';
  const file = enc.encode(one + two);
  const [n1, n2] = [String(one.length), String(two.length)];
  const index = [
    ['id', 'title', 'path', 'offset', 'length'].join('\t'),
    ['<1@x>', 'one', 'box', '0', n1].join('\t'),
    ['<2@y>', 'two', 'box', n1, n2].join('\t'),
    ['<1@x>', 'one', 'copy', '0', n1].join('\t'),
  ].join('\n');
  const bucket = makeMemoryBucket();
  const text = await sealRows(parseIndex(index), {
    readSlice: async (_path, offset, length) => file.slice(offset, offset + length),
    sealer: await makeSealer(subtle, secret),
    bucket,
  });
  const list = parseList(text);
  assert.deepEqual(list.columns, ['id', 'title']);
  assert.equal(list.rows.length, 3);
  assert.equal(bucket.names().length, 2);
  assert.equal(list.rows[0].cap, list.rows[2].cap);
  assert.deepEqual(list.rows[1].labels, { id: '<2@y>', title: 'two' });
  const second = await openCap(subtle, list.rows[1].cap, bucket.get);
  assert.equal(new TextDecoder().decode(second), two);
});

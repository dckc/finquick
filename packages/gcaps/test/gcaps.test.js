// gcaps.test.js -- run with: make test
// The story from gcaps.js: a roof claim, told with a made-up Webkeys sheet and mail.
// A grant is reached as a guest's stub reaches it: table.grant(id).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import vm from 'node:vm';
import { loadSrc } from './load.js';

// plain objects of this realm, for deepEqual
const plain = x => JSON.parse(JSON.stringify(x));

// The owner's mailbox: two threads with the adjuster, labeled agent; the
// roofer's estimate, not labeled; and an order that has nothing to do with it.
const message = (id, threadId, date, from, subject) => ({ id, threadId, date, from, subject });
const mailbox = [
  message('a1', 't1', 'Tue, 2 Jun 2026 09:00:00 -0500', 'adjuster@acme-mutual.example', 'Claim 0042: inspection'),
  message('a2', 't1', 'Tue, 2 Jun 2026 10:15:00 -0500', 'dan@example.org', 'Re: Claim 0042: inspection'),
  message('b1', 't2', 'Mon, 6 Jul 2026 14:00:00 -0500', 'adjuster@acme-mutual.example', 'Claim 0042: payment issued'),
  message('c1', 't3', 'Fri, 29 May 2026 08:00:00 -0500', 'estimates@roofer.example', 'Your roof estimate'),
  message('d1', 't4', 'Sat, 11 Jul 2026 08:00:00 -0500', 'orders@shop.example', 'Bidet seat shipped'),
];
// what Gmail finds for each query, most recent thread first
const searches = {
  'label:agent roof claim': ['t2', 't1'],
  '(label:agent roof claim) after:2026/07/01': ['t2'],
  roof: ['t2', 't1', 't3'],
};

const fakeGmail = calls => ({
  Users: {
    Threads: {
      list: (_me, { q, maxResults }) => {
        calls.push(`search ${q}`);
        const ids = searches[q] || [];
        return {
          threads: ids.slice(0, maxResults).map(id => ({ id })),
          ...(ids.length > maxResults ? { nextPageToken: 'p2' } : {}),
        };
      },
      get: (_me, id) => ({
        id,
        messages: mailbox.filter(m => m.threadId === id).map(m => ({
          id: m.id,
          payload: { headers: [{ name: 'Date', value: m.date }, { name: 'From', value: m.from }, { name: 'Subject', value: m.subject }] },
        })),
      }),
    },
    Messages: {
      get: (_me, id) => {
        const m = mailbox.find(x => x.id === id);
        calls.push(`get ${id}`);
        return { id, threadId: m.threadId, raw: [...Buffer.from(`Subject: ${m.subject}\r\n\r\nhi\r\n`)] };
      },
    },
  },
});

// The Webkeys sheet, as the owner filled it in: a row for Claude, one
// for the owner, and one not ready yet.
const makeIO = () => {
  const grid = [
    ['id', 'query', 'note', 'created'],
    ['', 'label:agent roof claim', 'for Claude: hail roof', ''],
    ['', 'roof', 'mine', ''],
    ['', '', 'not ready yet', ''],
  ];
  const calls = [];
  let n = 0;
  return {
    grid,
    calls,
    sheet: {
      getDataRange: () => ({ getValues: () => grid.map(row => [...row]) }),
      getRange: (row, col) => ({ setValue: value => (grid[row - 1][col - 1] = value) }),
    },
    digest: s => [...createHash('sha256').update(s).digest()].map(b => (b > 127 ? b - 256 : b)), // signed, as in Java
    random: () => `swiss${(n += 1)}`,
    now: () => new Date('2026-11-13T20:00:00Z'),
    base64: bytes => Buffer.from(bytes).toString('base64'),
    gmail: fakeGmail(calls),
  };
};

const sha256 = s => createHash('sha256').update(s).digest('hex');

const subjects = ({ threads }) => threads.map(t => t.messages.map(m => m.subject));

// gcaps.js, loaded once for them all
test('gcaps', async t => {
  const { makeCapTable_, makeMinter_, makeMailQuery_, invoke_, refineQuery_, mailRevive_, mailPrepare_, mailDescribe_ } =
    await loadSrc({ readFile, readdir, vm }, [
      'makeCapTable_', 'makeMinter_', 'makeMailQuery_', 'invoke_', 'refineQuery_', 'mailRevive_', 'mailPrepare_', 'mailDescribe_',
    ]);
  // the table and the minter, given just the powers each takes; and
  // E(s).method(...args), which does what doPost does
  const story = () => {
    const io = makeIO();
    const { sheet, digest, random, now, gmail, base64 } = io;
    const revive = mailRevive_(query => makeMailQuery_({ gmail, base64 }, query));
    const table = makeCapTable_({ digest, sheets: [{ sheetName: 'Webkeys', sheet, rowType: { revive, describe: mailDescribe_ } }] });
    const minter = makeMinter_({ sheet, sheetName: 'Webkeys', digest, random, now, prepare: mailPrepare_ });
    /** @param {unknown} id a grant's id, as a share names it */
    const E = id =>
      new Proxy({}, {
        get: (_target, method) => (...args) => invoke_(table.grant(/** @type {string} */ (id), 'guest1'), method, args),
      });
    return { ...io, table, minter, E };
  };

  await t.test("a row's id: SHA-256 of a swiss number nobody keeps", () => {
    const { grid, minter, table } = story();
    const id = minter.grantId(2);
    assert.equal(id, sha256('swiss1'));
    assert.deepEqual(grid[1], [id, 'label:agent roof claim', 'for Claude: hail roof', new Date('2026-11-13T20:00:00Z')]);
    assert.ok(!JSON.stringify(grid).includes('"swiss1"'));
    assert.equal(minter.grantId(2), id, 'a row keeps its id');
    assert.throws(() => table.lookup('swiss1'), /no such webkey/, 'a grant is reached only through a guest');
  });

  await t.test("a webkey shows the threads its row's query finds", () => {
    const { minter, E } = story();
    const found = E(minter.grantId(2)).threads();
    assert.equal(found.query, 'label:agent roof claim');
    assert.deepEqual(subjects(found), [
      ['Claim 0042: payment issued'],
      ['Claim 0042: inspection', 'Re: Claim 0042: inspection'],
    ]);
    assert.equal(found.more, false);
  });

  await t.test('raw: a message in a thread it shows, and no other', () => {
    const { minter, E } = story();
    const mail = E(minter.grantId(2));
    const { raw, threadId } = mail.raw('a2');
    assert.equal(threadId, 't1');
    assert.equal(Buffer.from(raw, 'base64').toString(), 'Subject: Re: Claim 0042: inspection\r\n\r\nhi\r\n');
    assert.throws(() => mail.raw('c1'), /not found: c1/); // the query doesn't find it
    assert.throws(() => mail.raw('d1'), /not found: d1/);
  });

  await t.test("the webkey's holder can narrow its query, and see just those threads", () => {
    const { minter, E } = story();
    const mail = E(minter.grantId(2));
    const found = mail.threads('after:2026/07/01');
    assert.equal(found.query, '(label:agent roof claim) after:2026/07/01');
    assert.deepEqual(subjects(found), [['Claim 0042: payment issued']]);
    assert.equal(mail.raw('b1', 'after:2026/07/01').threadId, 't2');
    assert.throws(() => mail.raw('a1', 'after:2026/07/01'), /not found: a1/); // the query finds it; the refinement doesn't
    assert.equal(mail.threads('').query, 'label:agent roof claim');
  });

  await t.test('a refinement adds terms; it never widens', () => {
    const base = 'label:abc';
    const ok = {
      'after:2001/01/01': '(label:abc) after:2001/01/01',
      '  from:adjuster@acme-mutual.example   -is:unread ': '(label:abc) from:adjuster@acme-mutual.example -is:unread',
      'subject:"payment issued" roof': '(label:abc) subject:"payment issued" roof',
      'Label:xyz newer_than:2y': '(label:abc) Label:xyz newer_than:2y',
      '   ': 'label:abc',
    };
    for (const [refine, q] of Object.entries(ok)) assert.equal(refineQuery_(base, refine), q, refine);
    const widen = [
      'x OR in:anywhere', 'x or y', '{x y}', 'x) OR (y', '(x)', 'x | y', '"a OR b"', 'a AROUND b',
      'in:anywhere', 'in:trash', '-in:inbox', 'label:trash', 'is:"Spam"', 'is:spam', 'label:anywhere',
      '--in:trash', 'http://x', 'foo:bar', '"in:trash"', '"x', 'subject:"(x"', 'x'.repeat(201),
    ];
    for (const refine of widen) assert.throws(() => refineQuery_(base, refine), /refine:/, refine);
    assert.throws(() => refineQuery_(base, ['after:2001']), /refine: not a string/);
  });

  await t.test('editing the query steers the webkey; deleting the row revokes it', () => {
    const { grid, minter, E } = story();
    const mail = E(minter.grantId(2));
    grid[1][1] = 'roof';
    assert.equal(mail.threads().threads.length, 3);
    grid[1][1] = ' ';
    assert.throws(() => mail.threads(), /revoked: no such grant/);
    grid[1][1] = 'roof';
    grid.splice(1, 1);
    assert.throws(() => mail.threads(), /revoked: no such grant/);
  });

  await t.test('a guess, or a method the query lacks, gets nothing', () => {
    const io = story();
    const { table, minter, E } = io;
    const id = minter.grantId(2);
    for (const s of [sha256('swiss2'), '', undefined, { toString: () => id }]) {
      assert.throws(() => E(s).threads(), /revoked: no such grant/);
    }
    for (const method of ['constructor', 'toString', '__proto__', 'then']) {
      assert.throws(() => E(id)[method](), /no such method/);
    }
    const mail = table.grant(id, 'guest1');
    assert.throws(() => invoke_(mail, 42, []), /no such method: 42/);
    // a holder can ask what it may call
    assert.deepEqual([...invoke_(mail, '__getMethodNames__', [])], ['raw', 'threads']);
    assert.throws(() => invoke_(mail, 'threads', 'x'), /args: not an array/);
    assert.throws(() => E(id).raw({ id: 'a1' }), /id: not a string/);
    assert.throws(() => E(id).threads('in:anywhere'), /refine: no in: operator/);
    assert.throws(() => E(id).raw('a1', 'x OR y'), /refine: no OR/);
    assert.equal(io.calls.length, 0, 'no mail read');
  });

  await t.test('a row gets an id when it has a query', () => {
    const { minter } = story();
    assert.throws(() => minter.grantId(4), /row 4: no query/);
    assert.throws(() => minter.grantId(1), /row 1: not a Webkeys row/);
    assert.throws(() => minter.grantId(9), /row 9: not a Webkeys row/);
    assert.throws(() => makeCapTable_({ digest: () => [], sheets: [{ sheetName: 'Webkeys', sheet: null, rowType: { revive: () => null } }] }).lookup('x'), /no such webkey/);
    assert.throws(() => makeMinter_({ sheet: null, sheetName: 'Webkeys' }), /no Webkeys sheet/);
  });
});

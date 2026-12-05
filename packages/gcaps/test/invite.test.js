// invite.test.js -- run with: make test
// The story from invite.js: Dan shares his Projects calendar with a
// guest, claude, as "projects"; claude's holder gets an invitation, and
// on accepting it, a channel to Dan. Through it, claude reaches what Dan
// shares by path (["projects"]), until the share expires, or Dan revokes
// the grant, the share, or the guest.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import vm from 'node:vm';
import { loadSrc } from './load.js';
import { MESSAGES, NAMES, makeKeyring } from '../lib/keyring.js';
import { makeGuest } from '../lib/guest.js';
import { give } from '../scripts/give.js';
import { fakeSecretTool } from './fake-secret-tool.js';

const plain = x => JSON.parse(JSON.stringify(x));
const sha256 = s => createHash('sha256').update(s).digest('hex');
const base = 'https://script.google.com/macros/s/DEPLOY/exec';

const sheetOf = grid => ({
  getDataRange: () => ({ getValues: () => grid.map(row => [...row]) }),
  getRange: (row, col) => ({ setValue: value => (grid[row - 1][col - 1] = value) }),
  appendRow: row => grid.push([...row]),
});

const fakeCalendar = calls => ({
  Events: {
    list: calendarId => {
      calls.push(`list ${calendarId}`);
      return { items: [{ id: 'p1', summary: 'Roof balance', start: { date: '2026-12-01' }, end: { date: '2026-12-02' } }] };
    },
    get: (_calendarId, id) => ({ id, summary: 'Roof balance', start: { date: '2026-12-01' }, end: { date: '2026-12-02' } }),
    patch: (patch, _calendarId, id) => {
      calls.push(`patch ${id}`);
      return { id, summary: 'Roof balance', start: { date: '2026-12-01' }, end: { date: '2026-12-02' }, ...plain(patch) };
    },
  },
});

const READ_ONLY = { kind: 'calendar', calendar: 'Projects', projectsStyle: true, write: false };
const WRITE = { ...READ_ONLY, write: true };

test('guests, shares, and invitations', async t => {
  const names = [
    'makeCapTable_', 'makeMinter_', 'makeHost_', 'ensureSheet_', 'invitationRowType_', 'guestRowType_', 'invoke_', 'resolve_', 'daysOf_',
    'calendarPrepare_', 'calendarRevive_', 'calendarDescribe_', 'makeCalendarCap_', 'INVITATIONS', 'GUESTS', 'SHARES', 'CALLS',
  ];
  const src = await loadSrc({ readFile, readdir, vm }, names);

  const story = () => {
    const calendars = [
      ['id', 'calendar', 'write', 'projects style', 'note', 'created', 'calendarId'],
      ['', 'Projects', true, true, 'weekly review', '', ''],
      ['', 'Projects', false, true, 'read only', '', ''],
    ];
    const list = [['name', 'id'], ['Projects', 'proj@group']];
    const invitations = [[...src.INVITATIONS.hd]];
    const guests = [[...src.GUESTS.hd]];
    const shares = [[...src.SHARES.hd]];
    const calls = [[...src.CALLS.hd]];
    const log = [];
    const apiCalls = [];
    const locks = [];
    let n = 0;
    let clock = new Date('2026-12-04T18:00:00Z');
    const now = () => clock;
    const random = () => `swiss${(n += 1)}`;
    const digest = s => [...createHash('sha256').update(s).digest()].map(b => (b > 127 ? b - 256 : b));
    const withLock = fn => {
      locks.push('lock');
      return fn();
    };
    const listSheet = sheetOf(list);
    const powers = {
      calendar: fakeCalendar(apiCalls),
      today: () => '2026-12-04',
      now,
      withLock,
      logSheet: { appendRow: row => log.push(row) },
    };
    const sheets = { invitations: sheetOf(invitations), guests: sheetOf(guests), shares: sheetOf(shares) };
    const table = src.makeCapTable_({
      digest,
      sheets: [
        {
          sheetName: 'Calendars',
          sheet: sheetOf(calendars),
          rowType: {
            revive: src.calendarRevive_(listSheet, row => src.makeCalendarCap_(powers, row)),
            describe: src.calendarDescribe_,
          },
        },
        {
          sheetName: 'Invitations',
          sheet: sheets.invitations,
          rowType: src.invitationRowType_({ ...sheets, digest, random, now, withLock }),
        },
        {
          sheetName: 'Guests',
          sheet: sheets.guests,
          rowType: src.guestRowType_({
            shares: sheets.shares,
            calls: sheetOf(calls),
            now,
          }),
        },
      ],
    });
    const minter = src.makeMinter_({
      sheet: sheetOf(calendars),
      sheetName: 'Calendars',
      digest,
      random,
      now,
      prepare: src.calendarPrepare_(listSheet),
    });
    const host = src.makeHost_({ ...sheets, digest, random, now });
    /** Dan, at the menu: share a Calendars row with a guest, as a name */
    const share = (rowNum, guest, name, days = null) =>
      host.share({ guest, name, grant: minter.grantId(rowNum), days, note: calendars[rowNum - 1][4] });
    // E(s, path).method(...args), as doPost does it; and fetch, as doPost answers it
    const E = (s, path) =>
      new Proxy({}, { get: (_t, method) => (...args) => plain(src.invoke_(src.resolve_(table.lookup(s), path), method, plain(args))) });
    const fetch = async (url, { body }) => {
      assert.equal(url, base);
      const { s, path, method, args } = JSON.parse(body);
      let reply;
      try {
        reply = { ok: E(s, path)[method](...args) };
      } catch (e) {
        reply = { error: e.message };
      }
      return { ok: true, json: async () => plain(reply) };
    };
    const advance = days => (clock = new Date(clock.getTime() + days * 864e5));
    return { calendars, invitations, guests, shares, log, calls, locks, share, E, fetch, advance, src, apiCalls };
  };

  await t.test('an invitation reaches nothing; its holder sees who they would be, and what is shared', () => {
    const { calendars, invitations, guests, shares, share, E } = story();
    const { accepted, swiss: inv } = share(3, 'claude', 'projects', 7);
    assert.equal(accepted, false);
    // the grant row got an id (and its calendarId); sharing it again reuses the id
    assert.equal(calendars[2][0], sha256('swiss1'));
    assert.equal(calendars[2][6], 'proj@group');
    assert.deepEqual(plain(shares.slice(1)), [
      ['claude', 'projects', sha256('swiss1'), '2026-12-11T18:00:00.000Z', 'read only', '2026-12-04T18:00:00.000Z'],
    ]);
    assert.deepEqual(plain(guests.slice(1)), [['', 'claude', 'read only', '2026-12-04T18:00:00.000Z']]);
    assert.deepEqual(invitations[1].slice(0, 3), [sha256(inv), 'claude', '']);
    assert.deepEqual(E(inv).getAmountOf(), {
      brand: 'gcaps invitation',
      value: [{ guest: 'claude', shares: [{ name: 'projects', grant: READ_ONLY }] }],
    });
    assert.throws(() => E(inv).list(), /no such method: list/);
    assert.throws(() => E(inv, ['projects']).list(), /projects: nothing to look it up in/);
  });

  await t.test('claim, then accept: a channel, and two spent invitations', () => {
    const { invitations, guests, apiCalls, locks, share, E } = story();
    const { swiss: inv } = share(3, 'claude', 'projects', 7);
    const { s: claimed } = E(inv).claim();
    assert.deepEqual(invitations[2].slice(0, 3), [sha256(claimed), 'claude', sha256(inv)], 'the claimed one is its child');
    assert.throws(() => E(inv).getAmountOf(), /invitation spent/);
    const { s: key, guest } = E(claimed).accept();
    assert.equal(guest, 'claude');
    assert.match(String(invitations[1][5]), /^claimed 2026-12-04/);
    assert.match(String(invitations[2][5]), /^accepted 2026-12-04/);
    assert.equal(guests[1][0], sha256(key));
    assert.equal(locks.length, 2, 'claim and accept each spend under the lock');
    assert.throws(() => E(claimed).accept(), /invitation spent/);
    // the channel lists what's shared; a path reaches it, read-only
    assert.deepEqual(E(key).list(), [{ name: 'projects', grant: READ_ONLY }]);
    assert.deepEqual(E(key).__getMethodNames__(), ['list', 'lookup']);
    assert.equal(E(key, ['projects']).list().events[0].title, 'Roof balance');
    assert.deepEqual(apiCalls, ['list proj@group']);
    assert.throws(() => E(key, ['projects']).review('p1', { week: '2026-12-13', priority: 'High' }), /no such method: review/);
  });

  await t.test('more for a guest who has accepted: no new invitation', () => {
    const { invitations, share, E } = story();
    const { s: key } = E(share(3, 'claude', 'projects').swiss).accept();
    assert.deepEqual(plain(share(2, 'claude', 'review')), { accepted: true });
    assert.equal(invitations.length, 2);
    assert.deepEqual(E(key).list(), [
      { name: 'projects', grant: READ_ONLY },
      { name: 'review', grant: WRITE },
    ]);
    assert.throws(() => share(2, 'claude', 'review'), /already has a share named review/);
    assert.throws(() => share(2, 'Claude', 'x'), /guest "Claude": lowercase/);
    assert.throws(() => share(2, 'claude', 'a/b'), /name "a\/b": lowercase/);
  });

  await t.test('a path names a share, and only by lookup; a reference is not data', () => {
    const { share, E } = story();
    const { s: key } = E(share(3, 'claude', 'projects').swiss).accept();
    assert.throws(() => E(key, ['nope']).list(), /no such name: nope/);
    assert.throws(() => E(key, ['projects', 'more']).list(), /more: nothing to look it up in/);
    assert.throws(() => E(key).lookup('projects'), /lookup answers a reference, not data; reach it by path/);
    assert.throws(() => E(key, 'projects').list(), /path: not an array/);
  });

  await t.test("a guest's writes are logged as the guest's", () => {
    const { log, share, E } = story();
    const { s: key } = E(share(2, 'claude', 'review').swiss).accept();
    E(key, ['review']).note('p1', 'called the adjuster');
    assert.equal(log.length, 1);
    assert.equal(log[0][1], sha256(key));
    assert.equal(log[0][2], 'note');
  });

  await t.test("Horton's log: every call a guest makes is noted, to its blame, before it's delivered", () => {
    const { calls, log, share, E } = story();
    const { s: key } = E(share(2, 'claude', 'review').swiss).accept();
    const id = sha256(key);
    E(key).list();
    E(key, ['review']).list({ search: 'roof' });
    E(key, ['review']).get('p1');
    E(key, ['review']).note('p1', 'called the adjuster');
    assert.throws(() => E(key, ['review']).review('p1', 'next week'), /review: expected/);
    E(key, ['review']).__getMethodNames__(); // answered by invoke_, not delivered
    assert.throws(() => E(key, ['review']).nonesuch(), /no such method/);
    assert.deepEqual(
      calls.slice(1).map(([when, ...rest]) => [plain(when), ...rest]),
      [
        ['2026-12-04T18:00:00.000Z', 'claude', id, '', 'list', '[]'],
        ['2026-12-04T18:00:00.000Z', 'claude', id, 'review', 'list', '[{"search":"roof"}]'],
        ['2026-12-04T18:00:00.000Z', 'claude', id, 'review', 'get', '["p1"]'],
        ['2026-12-04T18:00:00.000Z', 'claude', id, 'review', 'note', '["p1","called the adjuster"]'],
        ['2026-12-04T18:00:00.000Z', 'claude', id, 'review', 'review', '["p1","next week"]'],
      ],
    );
    assert.equal(log.length, 1, "the write's before and after are in the Log, as before");
    E(key, ['review']).note('p1', 'x'.repeat(2000));
    assert.equal(calls.at(-1)[5].length, 1000, 'args are clipped');
  });

  await t.test('without a Calls sheet, no call of a guest goes through', () => {
    const shares = [[...src.SHARES.hd], ['claude', 'projects', 'g1', '', '', '']];
    const target = { list: () => assert.fail('delivered without a note') };
    const table = { grant: () => target, describe: () => ({ kind: 'calendar' }) };
    const guest = src.guestRowType_({ shares: sheetOf(shares), calls: null, now: () => new Date() })
      .revive(name => ({ guest: 'claude' })[name], 'id1', table);
    assert.throws(() => guest.list(), /no Calls sheet: a guest's calls are noted, so none without it/);
    assert.throws(() => guest.lookup('projects').list(), /no Calls sheet/);
  });

  await t.test('a share ends when it expires, or Dan revokes it, its grant, or the guest', () => {
    const { calendars, guests, shares, share, E, advance } = story();
    const { s: key } = E(share(3, 'claude', 'week', 7).swiss).accept();
    share(3, 'claude', 'projects');
    share(2, 'claude', 'review');
    advance(6);
    assert.ok(E(key, ['week']).list());
    advance(1);
    assert.throws(() => E(key, ['week']).list(), /no such name: week/);
    assert.deepEqual(E(key).list().map(s => s.name), ['projects', 'review']);
    shares[3] = shares[3].map(() => ''); // Dan clears the review share
    assert.throws(() => E(key, ['review']).list(), /no such name: review/);
    calendars[2][0] = ''; // Dan revokes the read-only grant
    assert.throws(() => E(key, ['projects']).list(), /revoked/);
    assert.deepEqual(E(key).list(), [], 'a revoked grant is not listed');
    guests[1][0] = ''; // Dan ends the guest
    assert.throws(() => E(key).list(), /no such webkey/);
  });

  await t.test('an invitation for a guest Dan has removed, or who accepted, is revoked', () => {
    const { guests, share, E } = story();
    const { swiss: inv } = share(3, 'claude', 'projects');
    guests.splice(1, 1);
    assert.throws(() => E(inv).getAmountOf(), /revoked: no such guest/);
    assert.throws(() => E(inv).accept(), /revoked: no such guest/);
    const { swiss: a } = share(3, 'fred', 'projects');
    const { swiss: b } = share(2, 'fred', 'review');
    E(a).accept();
    assert.throws(() => E(b).accept(), /fred has accepted already/);
  });

  await t.test('only a grant can be shared, not a guest or an invitation', () => {
    const { guests, shares, share, E } = story();
    const { s: key } = E(share(3, 'claude', 'projects').swiss).accept();
    share(3, 'claude', 'odd');
    shares[2][2] = guests[1][0]; // as if the grant column named the guest's channel
    assert.throws(() => E(key, ['odd']).list(), /revoked: no such grant/);
    assert.ok(E(key, ['projects']).list());
  });

  await t.test('an expiry that is not a date fails closed', () => {
    const { shares, share, E } = story();
    const { s: key } = E(share(3, 'claude', 'projects').swiss).accept();
    shares[1][3] = 'next tuesday';
    assert.throws(() => E(key, ['projects']).list(), /no such name: projects/);
  });

  await t.test('the agent, through the guest ops: give, adopt as dan, eval dan/projects', async () => {
    const { share, fetch } = story();
    const items = new Map();
    const secretTool = fakeSecretTool(items);
    const names = makeKeyring({ secretTool });
    const inbox = makeKeyring({ secretTool, kind: MESSAGES });
    const sent = [];
    const noted = [];
    const agent = makeGuest({ names, inbox, fetch, outbox: async r => void sent.push(r), note: async r => void noted.push(r) });
    await give(`${base}#s=${share(3, 'claude', 'projects').swiss}`, { inbox, fetch });
    assert.deepEqual((await agent.view()).messages, [
      { number: 1, from: 'host', strings: ['as claude: projects (calendar Projects, read, projects style)'], edgeNames: ['invitation'] },
    ]);
    assert.deepEqual(await agent.adopt({ number: 1, petName: 'dan' }), {
      adopted: 'dan',
      about: "host; you're claude",
      shares: 'as claude: projects (calendar Projects, read, projects style)',
    });
    share(2, 'claude', 'review');
    assert.deepEqual(await agent.view(), {
      names: [
        { name: 'dan', about: "host; you're claude" },
        { name: 'dan/projects', about: 'calendar Projects, read, projects style' },
        { name: 'dan/review', about: 'calendar Projects, review and note, projects style' },
      ],
      messages: [],
    });
    const listed = await agent.eval({ source: 'E(p).list()', codeNames: ['p'], petNames: ['dan/projects'] });
    assert.equal(listed.events[0].title, 'Roof balance');
    const got = await agent.eval({ source: 'E(p).get("p1")', codeNames: ['p'], petNames: [['dan', 'review']] });
    assert.equal(got.id, 'p1');
    await assert.rejects(agent.eval({ source: 'E(p).list()', codeNames: ['p'], petNames: ['dan//x'] }), /not a name or a path/);
    // Horton's log on the agent's side: what it asked of whom
    assert.deepEqual(noted, [
      { asked: 'dan', path: [], method: 'list', args: [] },
      { asked: 'dan', path: ['projects'], method: 'list', args: [] },
      { asked: 'dan', path: ['review'], method: 'get', args: ['p1'] },
    ]);
    await assert.rejects(agent.forget({ name: 'dan/projects' }), /the host's name; ask the host to revoke it, or forget dan/);
    assert.deepEqual(await agent.send({ to: 'dan', strings: ['May I have mail too?'] }), { sent: true });
    await assert.rejects(agent.send({ to: 'fred', strings: ['hi'] }), /not one of your hosts \(dan\)/);
    assert.deepEqual(sent, [{ to: 'dan', strings: ['May I have mail too?'] }]);
    assert.ok(![...items.values()].some(it => it.label.includes('swiss')), 'no label carries a secret');
  });

  await t.test("an Invitations sheet from before guests gets the new columns; its old rows fail closed", () => {
    const old = [
      ['id', 'grant', 'holder', 'days', 'note', 'created', 'spent'],
      [sha256('old1'), sha256('g'), 'claude', 7, 'read only', '2026-12-03', ''],
    ];
    const grids = { Invitations: old };
    const doc = {
      getSheetByName: name => (grids[name] ? { ...sheetOf(grids[name]), getLastColumn: () => grids[name][0]?.length ?? 0 } : null),
      insertSheet: name => sheetOf((grids[name] = [])),
    };
    for (const table of [src.GUESTS, src.SHARES, src.INVITATIONS]) src.ensureSheet_(doc, table);
    assert.deepEqual(old[0], ['id', 'grant', 'holder', 'days', 'note', 'created', 'spent', 'guest', 'parent']);
    assert.deepEqual(grids.Guests, [[...src.GUESTS.hd]]);
    src.ensureSheet_(doc, src.INVITATIONS);
    assert.equal(old[0].length, 9, 'once is enough');
    // the story, on the upgraded sheet
    const { invitations, share, E } = story();
    invitations.splice(0, invitations.length, ...old.map(r => [...r]));
    const { swiss } = share(3, 'claude', 'projects');
    assert.equal(E(swiss).accept().guest, 'claude');
    assert.throws(() => E('old1').getAmountOf(), /revoked: no such guest/);
  });

  await t.test('days: blank, or a positive whole number', () => {
    assert.equal(src.daysOf_(''), null);
    assert.equal(src.daysOf_('30'), 30);
    assert.throws(() => src.daysOf_('1.5'), /not a positive whole number/);
    assert.throws(() => src.daysOf_(0), /not a positive whole number/);
  });
});

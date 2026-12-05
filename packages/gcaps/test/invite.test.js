// invite.test.js -- run with: make test
// The story from invite.js: Dan invites an agent's holder to his Projects
// calendar; the holder claims the invitation, accepts it for a session,
// and the agent works through that session until it expires, or Dan
// revokes the grant.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import vm from 'node:vm';
import { loadSrc } from './load.js';
import { acceptInvitation } from '../scripts/webkey.js';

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

test('invitations and sessions', async t => {
  const names = [
    'makeCapTable_', 'makeMinter_', 'makeInviter_', 'invitationRowType_', 'sessionRowType_', 'invoke_', 'daysOf_',
    'calendarPrepare_', 'calendarRevive_', 'calendarDescribe_', 'makeCalendarCap_', 'INVITATIONS', 'SESSIONS',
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
    const sessions = [[...src.SESSIONS.hd]];
    const log = [];
    const calls = [];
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
      calendar: fakeCalendar(calls),
      today: () => '2026-12-04',
      now,
      withLock,
      logSheet: { appendRow: row => log.push(row) },
    };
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
          sheet: sheetOf(invitations),
          rowType: src.invitationRowType_({
            invitations: sheetOf(invitations),
            sessions: sheetOf(sessions),
            digest,
            random,
            now,
            withLock,
          }),
        },
        { sheetName: 'Sessions', sheet: sheetOf(sessions), rowType: src.sessionRowType_({ now }) },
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
    const inviter = src.makeInviter_({ sheet: sheetOf(invitations), digest, random, now });
    const invite = (rowNum, holder, days = null) =>
      inviter.invite({ grant: minter.grantId(rowNum), holder, days, note: calendars[rowNum - 1][4] }).swiss;
    // E(s).method(...args), as doPost does it; and fetch, as doPost answers it
    const E = s => new Proxy({}, { get: (_t, method) => (...args) => plain(src.invoke_(table.lookup(s), method, plain(args))) });
    const fetch = async (url, { body }) => {
      assert.equal(url, base);
      const { s, method, args } = JSON.parse(body);
      let reply;
      try {
        reply = { ok: E(s)[method](...args) };
      } catch (e) {
        reply = { error: e.message };
      }
      return { ok: true, json: async () => plain(reply) };
    };
    const advance = days => (clock = new Date(clock.getTime() + days * 864e5));
    return { calendars, invitations, sessions, log, calls, locks, invite, E, fetch, advance };
  };

  await t.test('an invitation reaches nothing; its holder sees what it is for', () => {
    const { calendars, invitations, invite, E } = story();
    const inv = invite(3, 'claude', 7);
    // the grant row got an id (and its calendarId); the menu shows no
    // webkey for it, and a second invitation to it reuses the id
    assert.equal(calendars[2][0], sha256('swiss1'));
    assert.equal(calendars[2][6], 'proj@group');
    invite(3, 'fred');
    assert.equal(invitations[2][1], sha256('swiss1'));
    assert.deepEqual(invitations[1].slice(0, 5), [sha256(inv), sha256('swiss1'), 'claude', 7, 'read only']);
    assert.deepEqual(E(inv).getAmountOf(), {
      brand: 'gcaps invitation',
      value: [
        {
          grant: { kind: 'calendar', calendar: 'Projects', projectsStyle: true, write: false },
          holder: 'claude',
          days: 7,
          note: 'read only',
        },
      ],
    });
    assert.throws(() => E(inv).list(), /no such method: list/);
  });

  await t.test('claim, then accept: a session, and two spent invitations', async () => {
    const { invitations, sessions, calls, locks, invite, E, fetch } = story();
    const inv = invite(3, 'claude', 7);
    const seen = [];
    const confirm = async amount => {
      seen.push(amount);
      return true;
    };
    const { session, expires, amount } = await acceptInvitation(`${base}#s=${inv}`, { fetch, confirm });
    assert.equal(seen.length, 1);
    assert.equal(amount.value[0].holder, 'claude');
    assert.equal(expires, '2026-12-11T18:00:00.000Z');
    assert.equal(invitations.length, 3);
    assert.match(String(invitations[1][6]), /^claimed 2026-12-04/);
    assert.match(String(invitations[2][6]), /^accepted 2026-12-04/);
    const key = session.split('#s=')[1];
    assert.deepEqual(plain(sessions.slice(1)), [
      [sha256(key), invitations[1][1], 'claude', '2026-12-11T18:00:00.000Z', '2026-12-04T18:00:00.000Z'],
    ]);
    assert.equal(locks.length, 2, 'claim and accept each spend under the lock');
    // the session reads the calendar; it's read-only
    assert.equal(E(key).list().events[0].title, 'Roof balance');
    assert.deepEqual(calls, ['list proj@group']);
    assert.throws(() => E(key).review('p1', { week: '2026-12-13', priority: 'High' }), /no such method: review/);
    // spent: the first invitation, and the claimed one
    assert.throws(() => E(inv).getAmountOf(), /invitation spent/);
    const claimed = invitations[2][0];
    assert.equal(claimed, sha256('swiss3'));
    assert.throws(() => E('swiss3').accept(), /invitation spent/);
  });

  await t.test('declined: nothing is spent', async () => {
    const { invitations, invite, E, fetch } = story();
    const inv = invite(3, 'claude');
    await assert.rejects(acceptInvitation(`${base}#s=${inv}`, { fetch, confirm: async () => false }), /declined/);
    assert.equal(invitations[1][6], '');
    assert.equal(E(inv).getAmountOf().value[0].days, null);
  });

  await t.test("a session's writes are logged as the session's", () => {
    const { log, invite, E } = story();
    const inv = invite(2, 'claude');
    const { s } = E(inv).accept();
    E(s).note('p1', 'called the adjuster');
    assert.equal(log.length, 1);
    assert.equal(log[0][1], sha256(s));
    assert.equal(log[0][2], 'note');
  });

  await t.test('a session ends when it expires, or when its grant is revoked', () => {
    const { calendars, invite, E, advance } = story();
    const { s: week } = E(invite(3, 'claude', 7)).accept();
    const { s: open } = E(invite(3, 'fred')).accept();
    advance(6);
    assert.ok(E(week).list());
    advance(1);
    assert.throws(() => E(week).list(), /session expired/);
    assert.ok(E(open).list());
    const pending = invite(3, 'bob');
    calendars[2][0] = ''; // Dan revokes the grant
    assert.throws(() => E(open).list(), /revoked/);
    assert.throws(() => E(pending).getAmountOf(), /revoked/);
    assert.throws(() => E(pending).accept(), /revoked/);
  });

  await t.test('only a grant can be pointed at, not a session or an invitation', () => {
    const { invitations, sessions, invite, E } = story();
    const { s } = E(invite(3, 'claude')).accept();
    const inv = invite(3, 'mallory');
    invitations[invitations.length - 1][1] = sessions[1][0]; // as if the grant column named a session
    assert.throws(() => E(inv).getAmountOf(), /revoked: no such grant/);
    assert.ok(E(s).list());
  });

  await t.test('an expiry that is not a date fails closed', () => {
    const { sessions, invite, E } = story();
    const { s } = E(invite(3, 'claude')).accept();
    sessions[1][3] = 'next tuesday';
    assert.throws(() => E(s).list(), /session expired/);
  });

  await t.test('days: blank, or a positive whole number', () => {
    assert.equal(src.daysOf_(''), null);
    assert.equal(src.daysOf_('30'), 30);
    assert.throws(() => src.daysOf_('1.5'), /not a positive whole number/);
    assert.throws(() => src.daysOf_(0), /not a positive whole number/);
  });
});

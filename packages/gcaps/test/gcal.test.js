// gcal.test.js -- run with: make test
// The story from gcal.js: a weekly review of a projects calendar, told
// with made-up sheets and calendars. Today is Friday 2026-12-04; this
// week runs Sunday 11-29 through Saturday 12-05.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import vm from 'node:vm';
import { loadSrc } from './load.js';

const plain = x => JSON.parse(JSON.stringify(x));
const sha256 = s => createHash('sha256').update(s).digest('hex');

const allDay = (id, summary, start, end, more = {}) => ({ id, summary, start: { date: start }, end: { date: end }, ...more });

// The owner's calendars, by id
const makeStore = () => ({
  'proj@group': [
    allDay('p0', 'Old project', '2025-06-03', '2025-06-04'),
    allDay('p3', 'Therapy dog team', '2026-11-26', '2026-11-28'), // Thu, 2 days
    allDay('p1', 'Roof balance', '2026-12-01', '2026-12-02', { description: 'call adjuster' }), // Tue
    allDay('p4', 'Santi wedding: flights', '2026-12-05', '2026-12-06'), // Sat
    allDay('p6_20261208', 'GF music', '2026-12-08', '2026-12-09', { recurringEventId: 'p6' }),
    allDay('p2', 'GF audit report', '2026-12-09', '2026-12-10'), // Wed
    {
      id: 'p5',
      summary: 'dentist',
      start: { dateTime: '2026-12-10T10:00:00-06:00' },
      end: { dateTime: '2026-12-10T11:00:00-06:00' },
    },
    allDay('px', 'cancelled thing', '2026-12-02', '2026-12-03', { status: 'cancelled' }),
  ],
  'wait@group': [allDay('w1', 'Roofer: estimate reply', '2026-12-02', '2026-12-03')],
});

const startDay = ev => ev.start.date || ev.start.dateTime.slice(0, 10);

const fakeCalendar = (store, calls) => ({
  Events: {
    list: (calendarId, { timeMin, timeMax, q, singleEvents, orderBy }) => {
      assert.equal(singleEvents, true);
      assert.equal(orderBy, 'startTime');
      calls.push(`list ${calendarId}${q ? ` q=${q}` : ''}`);
      const words = (q || '').toLowerCase().split(/\s+/).filter(Boolean);
      const items = (store[calendarId] || [])
        .filter(ev => startDay(ev) >= timeMin.slice(0, 10) && startDay(ev) < timeMax.slice(0, 10))
        .filter(ev => words.every(w => `${ev.summary} ${ev.description || ''}`.toLowerCase().includes(w)))
        .sort((a, b) => (startDay(a) < startDay(b) ? -1 : 1));
      return { items: plain(items) };
    },
    get: (calendarId, id) => {
      const ev = (store[calendarId] || []).find(e => e.id === id);
      if (!ev) throw Error('API call to calendar.events.get failed with error: Not Found');
      return plain(ev);
    },
    patch: (patch, calendarId, id) => {
      calls.push(`patch ${id} ${JSON.stringify(patch)}`);
      const ev = store[calendarId].find(e => e.id === id);
      Object.assign(ev, plain(patch));
      return plain(ev);
    },
  },
  CalendarList: {
    list: ({ pageToken }) =>
      pageToken === 'p2'
        ? { items: [{ id: 'wait@group', summary: 'Waiting' }, { id: 'dan@example.org', summary: 'dan@example.org', summaryOverride: 'Dan' }] }
        : { items: [{ id: 'proj@group', summary: 'Projects' }], nextPageToken: 'p2' },
  },
});

const sheetOf = grid => ({
  getDataRange: () => ({ getValues: () => grid.map(row => [...row]) }),
  getRange: (row, col) => ({ setValue: value => (grid[row - 1][col - 1] = value) }),
});

test('gcal', async t => {
  const src = await loadSrc({ readFile, readdir, vm }, [
    'makeCapTable_', 'makeMinter_', 'invoke_', 'calendarListRows_', 'calendarPrepare_', 'calendarRevive_',
    'calendarDescribe_', 'makeCalendarCap_', 'projectStatus_', 'refineEvents_',
  ]);
  const { makeCapTable_, makeMinter_, invoke_, calendarListRows_, calendarPrepare_, calendarRevive_, calendarDescribe_, makeCalendarCap_ } =
    src;

  const story = ({ withLog = true } = {}) => {
    const calendars = [
      ['id', 'calendar', 'write', 'projects style', 'note', 'created', 'calendarId'],
      ['', 'Projects', true, true, 'for Claude: weekly review', '', ''],
      ['', 'Projects', false, true, 'for Claude: read only', '', ''],
      ['', 'Waiting', true, false, 'write, not projects style', '', ''],
      ['', 'Waiting', false, false, 'waiting, plain', '', ''],
      ['', 'Nonesuch', false, false, '', '', ''],
      ['', '', false, false, 'no calendar yet', '', ''],
    ];
    const list = [['name', 'id'], ['Projects', 'proj@group'], ['Waiting', 'wait@group'], ['Dan', 'dan@example.org']];
    const log = [];
    const calls = [];
    const store = makeStore();
    const calendar = fakeCalendar(store, calls);
    const listSheet = sheetOf(list);
    let n = 0;
    const digest = s => [...createHash('sha256').update(s).digest()].map(b => (b > 127 ? b - 256 : b));
    const now = () => new Date('2026-12-04T18:00:00Z');
    const locks = [];
    const powers = {
      calendar,
      today: () => '2026-12-04',
      now,
      withLock: fn => {
        locks.push('lock');
        return fn();
      },
      logSheet: withLog ? { appendRow: row => log.push(row) } : null,
    };
    const table = makeCapTable_({
      digest,
      sheets: [
        { sheetName: 'Webkeys', sheet: null, rowType: { revive: () => null } },
        {
          sheetName: 'Calendars',
          sheet: sheetOf(calendars),
          rowType: { revive: calendarRevive_(listSheet, row => makeCalendarCap_(powers, row)), describe: calendarDescribe_ },
        },
      ],
    });
    const minter = makeMinter_({
      sheet: sheetOf(calendars),
      sheetName: 'Calendars',
      digest,
      random: () => `swiss${(n += 1)}`,
      now,
      prepare: calendarPrepare_(listSheet),
    });
    // E(id).method(...args): a grant, as a guest's stub reaches it (as the grant's own id, for the log)
    const E = id => new Proxy({}, { get: (_t, method) => (...args) => plain(invoke_(table.grant(id, id), method, plain(args))) });
    return { calendars, list, log, calls, store, table, minter, E, locks };
  };

  await t.test('setup lists every calendar, page by page, by the name I see', () => {
    const { calls, store } = { calls: [], store: makeStore() };
    assert.deepEqual(plain(calendarListRows_(fakeCalendar(store, calls))), [
      ['Projects', 'proj@group'],
      ['Waiting', 'wait@group'],
      ['Dan', 'dan@example.org'],
    ]);
  });

  await t.test("a Calendars row's id records its calendar's id", () => {
    const { calendars, table, minter } = story();
    const id = minter.grantId(2);
    assert.equal(id, sha256('swiss1'), 'the swiss number is hashed and dropped');
    assert.deepEqual(calendars[1], [
      id, 'Projects', true, true, 'for Claude: weekly review', new Date('2026-12-04T18:00:00Z'), 'proj@group',
    ]);
    assert.equal(minter.grantId(2), id, 'a row keeps its id');
    assert.throws(() => minter.grantId(4), /row 4: write needs projects style/);
    assert.throws(() => minter.grantId(6), /row 6: no calendar named Nonesuch in the Calendar list/);
    assert.throws(() => minter.grantId(7), /row 7: no calendar/);
    assert.equal(minter.grantId(5), sha256('swiss2'));
    assert.throws(() => table.lookup('swiss1'), /no such webkey/, 'a grant is reached only through a guest');
  });

  await t.test('a read-only projects webkey lists the calendar with each project\'s status', () => {
    const { minter, E, calls } = story();
    const cal = E(minter.grantId(3));
    const found = cal.list();
    assert.equal(found.from, '2025-12-04');
    assert.equal(found.through, '2027-03-05');
    assert.deepEqual(
      found.events.map(({ id, overdue, priority }) => [id, overdue, priority]),
      [
        ['p3', true, 'Low'],
        ['p1', true, 'High'],
        ['p4', true, null], // Saturday: still this week
        ['p6_20261208', false, 'High'],
        ['p2', false, 'Normal'],
        ['p5', false, 'Low'], // a timed event, by its day: Thursday
      ],
    );
    assert.deepEqual(cal.get('p1'), {
      id: 'p1', title: 'Roof balance', start: '2026-12-01', end: '2026-12-02', allDay: true,
      description: 'call adjuster', overdue: true, priority: 'High',
    });
    assert.ok(calls.every(c => c.startsWith('list proj@group')), 'only its calendar');
    assert.throws(() => cal.review('p1', { week: '2026-12-13', priority: 'High' }), /no such method: review/);
    assert.throws(() => cal.note('p1', 'hi'), /no such method: note/);
  });

  await t.test('without projects style: events, no status', () => {
    const { minter, E } = story();
    const cal = E(minter.grantId(5));
    assert.deepEqual(cal.list().events, [
      { id: 'w1', title: 'Roofer: estimate reply', start: '2026-12-02', end: '2026-12-03', allDay: true, description: '' },
    ]);
  });

  await t.test('narrowing: search terms add up; the window only shrinks', () => {
    const { minter, E, calls } = story();
    const cal = E(minter.grantId(3));
    assert.deepEqual(cal.list({ search: 'roof' }).events.map(e => e.id), ['p1']);
    assert.equal(calls.at(-1), 'list proj@group q=roof');
    const soon = cal.list({ from: '2026-12-01', through: '2026-12-09' });
    assert.deepEqual(soon.events.map(e => e.id), ['p1', 'p4', 'p6_20261208', 'p2']);
    const wide = cal.list({ from: '1999-01-01', through: '2099-01-01' });
    assert.deepEqual([wide.from, wide.through], ['2025-12-04', '2027-03-05']);
    for (const [refine, err] of [
      [{ from: '2026-12-09', through: '2026-12-01' }, /refine: from 2026-12-09 is after through 2026-12-01/],
      [{ from: '12/1/2026' }, /refine: from: not a YYYY-MM-DD day/],
      [{ from: '2026-02-30' }, /refine: from: not a YYYY-MM-DD day/],
      [{ calendarId: 'wait@group' }, /refine: no calendarId/],
      [{ search: 42 }, /refine: search: not a string/],
      [{ search: 'x'.repeat(201) }, /refine: search: longer than 200/],
      ['roof', /refine: not an object/],
      [['roof'], /refine: not an object/],
    ]) {
      assert.throws(() => cal.list(refine), err, JSON.stringify(refine));
    }
  });

  await t.test('get: an event on its calendar, and no other', () => {
    const { minter, E } = story();
    const cal = E(minter.grantId(3));
    assert.throws(() => cal.get('w1'), /Not Found/);
    assert.throws(() => cal.get('px'), /not found: px/);
    assert.throws(() => cal.get('../calendars'), /event: not an event id/);
    assert.throws(() => cal.get({ id: 'p1' }), /event: not an event id/);
  });

  await t.test("review moves a project to its priority's weekday in a later week, and logs it first", () => {
    const { minter, E, log, store, locks } = story();
    const id = minter.grantId(2);
    const cal = E(id);
    const moved = cal.review('p1', { week: '2026-12-13', priority: 'Normal' });
    assert.deepEqual([moved.start, moved.end, moved.overdue, moved.priority], ['2026-12-16', '2026-12-17', false, 'Normal']);
    assert.deepEqual(plain(log), [
      ['2026-12-04T18:00:00.000Z', id, 'review', 'p1',
        '{"start":"2026-12-01","end":"2026-12-02"}', '{"start":"2026-12-16","end":"2026-12-17"}'],
    ]);
    // any day of the week will do; a 2-day project stays 2 days
    const p3 = cal.review('p3', { week: '2026-12-10', priority: 'High' });
    assert.deepEqual([p3.start, p3.end], ['2026-12-08', '2026-12-10']);
    assert.equal(store['proj@group'].find(e => e.id === 'p3').start.date, '2026-12-08');
    assert.equal(locks.length, 2);
  });

  await t.test('review refuses this week, the past, timed and recurring events, and odd arguments', () => {
    const { minter, E, log, calls } = story();
    const cal = E(minter.grantId(2));
    for (const [id, opts, err] of [
      ['p1', { week: '2026-12-04', priority: 'Low' }, /review: 2026-12-03 is not after this week/],
      ['p1', { week: '2026-11-01', priority: 'High' }, /review: 2026-11-03 is not after this week/],
      ['p5', { week: '2026-12-13', priority: 'High' }, /review: not an all-day event/],
      ['p6_20261208', { week: '2026-12-13', priority: 'High' }, /review: a recurring event/],
      ['p1', { week: '2026-12-13', priority: 'Urgent' }, /review: priority: one of High, Normal, Low/],
      ['p1', { week: '2026-12-13', priority: 'constructor' }, /review: priority/],
      ['p1', { week: 'next week', priority: 'High' }, /review: week: not a YYYY-MM-DD day/],
      ['p1', 'High', /review: expected \{ week, priority \}/],
      ['w1', { week: '2026-12-13', priority: 'High' }, /Not Found/],
    ]) {
      assert.throws(() => cal.review(id, opts), err, `${id} ${JSON.stringify(opts)}`);
    }
    assert.deepEqual(log, []);
    assert.ok(!calls.some(c => c.startsWith('patch')));
  });

  await t.test('note appends plain text, escaped; what was there stays', () => {
    const { minter, E, log } = story();
    const cal = E(minter.grantId(2));
    const it = cal.note('p1', 'called <adjuster> & left msg\nsee thread');
    assert.equal(it.description, 'call adjuster<br>called &lt;adjuster&gt; &amp; left msg<br>see thread');
    assert.equal(cal.note('p2', 'first').description, 'first');
    assert.deepEqual(plain(log.map(r => r.slice(2))), [
      ['note', 'p1', '"call adjuster"', JSON.stringify(it.description)],
      ['note', 'p2', '""', '"first"'],
    ]);
    assert.throws(() => cal.note('p1', '  '), /note: no text/);
    assert.throws(() => cal.note('p1', 'x'.repeat(2001)), /note: longer than 2000/);
  });

  await t.test('no Log sheet, no writes', () => {
    const { minter, E, calls } = story({ withLog: false });
    const cal = E(minter.grantId(2));
    assert.throws(() => cal.note('p1', 'hi'), /no Log sheet/);
    assert.throws(() => cal.review('p1', { week: '2026-12-13', priority: 'High' }), /no Log sheet/);
    assert.ok(!calls.some(c => c.startsWith('patch')));
    assert.equal(cal.list().events.length, 6, 'reads still work');
  });

  await t.test('the row steers the webkey: change its calendar, and it is refused; uncheck write, and it reads', () => {
    const { calendars, list, minter, E } = story();
    const cal = E(minter.grantId(2));
    calendars[1][2] = false;
    assert.throws(() => cal.note('p1', 'hi'), /no such method: note/);
    assert.equal(cal.get('p1').id, 'p1');
    calendars[1][2] = true;
    calendars[1][3] = false; // write without projects style: read only, no status
    assert.throws(() => cal.note('p1', 'hi'), /no such method: note/);
    assert.equal(cal.get('p1').priority, undefined);
    calendars[1][3] = true;
    calendars[1][1] = 'Waiting';
    assert.throws(() => cal.list(), /revoked: the calendar changed since the row got its id/);
    calendars[1][1] = 'Projects';
    assert.equal(cal.list().events.length, 6);
    list[1][1] = 'proj2@group'; // a new calendar named Projects
    assert.throws(() => cal.list(), /revoked/);
    list[1][1] = 'proj@group';
    list.push(['Projects', 'other@group']); // two named so
    assert.throws(() => cal.list(), /revoked/);
    list.pop();
    calendars[1][0] = '';
    assert.throws(() => cal.list(), /revoked: no such grant/);
  });
});

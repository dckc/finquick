// @ts-check
/**
 * @file The calendar kind of grant: one calendar's events; with write, it reviews and notes projects. See CONTRIBUTING.md.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Calendar grants: a row per grant, one calendar by name (a drop-down of
 * the Calendar list), with `write` and `projects style` checkboxes.
 * `calendarId` (hidden) is recorded when the row gets its id.
 */
const CALENDARS = freeze({
  sheetName: 'Calendars',
  hd: freeze(['id', 'calendar', 'write', 'projects style', 'note', 'created', 'calendarId']),
  projects: 'Projects', // picking this calendar checks projects style
});

const CALENDAR_LIST = freeze({ sheetName: 'Calendar list', hd: freeze(['name', 'id']) });

/**
 * A row per write, made before the write is sent, with the event's
 * before and after, for undo; `webkey` is the caller's id (a guest's).
 * Without this sheet, nothing writes.
 */
const LOG = freeze({
  sheetName: 'Log',
  hd: freeze(['when', 'webkey', 'method', 'event', 'before', 'after']),
});

const EVENTS = freeze({
  max: 250, // one page of Events.list
  pastDays: 365, // the default window: a year back ...
  futureDays: 91, // ... through 13 weeks ahead
  searchMax: 200,
  noteMax: 2000,
  id: /^[A-Za-z0-9_@.-]{1,1024}$/,
  priorities: freeze(['High', 'Normal', 'Low']), // Tuesday, Wednesday, Thursday
});

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * A day, YYYY-MM-DD, as ms since the epoch (UTC midnight).
 * @param {unknown} day
 * @param {string} what for errors
 */
const parseDay_ = (day, what) => {
  const t = typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day) ? Date.parse(`${day}T00:00:00Z`) : NaN;
  if (isNaN(t) || new Date(t).toISOString().slice(0, 10) !== day) throw Error(`${what}: not a YYYY-MM-DD day`);
  return t;
};

/** @param {number} t */
const formatDay_ = t => new Date(t).toISOString().slice(0, 10);

/** @param {string} day @param {number} n */
const addDays_ = (day, n) => formatDay_(parseDay_(day, 'day') + n * DAY_MS);

/**
 * 0 for Sunday
 * @param {string} day
 */
const weekday_ = day => new Date(parseDay_(day, 'day')).getUTCDay();

/** @param {string} day */
const sunday_ = day => addDays_(day, -weekday_(day));

/** @param {string} day */
const saturday_ = day => addDays_(day, 6 - weekday_(day));

/** @param {string} from @param {string} to */
const daysBetween_ = (from, to) => Math.round((parseDay_(to, 'day') - parseDay_(from, 'day')) / DAY_MS);

/**
 * A project's status, as of today. Weeks run Sunday through Saturday: a
 * project is overdue iff it starts on or before this week's Saturday, and
 * its weekday is its priority (Tuesday High, Wednesday Normal, Thursday Low).
 * @param {string} start the event's start day
 * @param {string} today
 */
const projectStatus_ = (start, today) => ({
  overdue: start <= saturday_(today),
  priority: EVENTS.priorities[weekday_(start) - 2] || null,
});

/** @param {string} text */
const escapeHtml_ = text =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** @param {CalendarEvent} ev */
const startDay_ = ev => ev.start.date || (ev.start.dateTime || '').slice(0, 10);

/**
 * The events a list call asks for: the default window, narrowed.
 * Narrowing never widens: from and through only shrink the window.
 *
 * @param {string} today
 * @param {unknown} refine from the webkey's holder: { search?, from?, through? }
 */
const refineEvents_ = (today, refine) => {
  let from = addDays_(today, -EVENTS.pastDays);
  let through = addDays_(today, EVENTS.futureDays);
  let search = '';
  if (refine !== undefined && refine !== null) {
    if (typeof refine !== 'object' || Array.isArray(refine)) throw Error('refine: not an object');
    const r = /** @type {Record<string, unknown>} */ (refine);
    for (const k of Object.keys(r)) if (!['search', 'from', 'through'].includes(k)) throw Error(`refine: no ${k}`);
    if (r.search !== undefined) {
      if (typeof r.search !== 'string') throw Error('refine: search: not a string');
      if (r.search.length > EVENTS.searchMax) throw Error(`refine: search: longer than ${EVENTS.searchMax}`);
      search = r.search.trim();
    }
    if (r.from !== undefined) {
      parseDay_(r.from, 'refine: from');
      if (/** @type {string} */ (r.from) > from) from = /** @type {string} */ (r.from);
    }
    if (r.through !== undefined) {
      parseDay_(r.through, 'refine: through');
      if (/** @type {string} */ (r.through) < through) through = /** @type {string} */ (r.through);
    }
  }
  if (from > through) throw Error(`refine: from ${from} is after through ${through}`);
  return { from, through, search };
};

/**
 * The ids of the calendars the Calendar list sheet names so.
 * @param {Pick<WebkeysSheet, 'getDataRange'> | null} listSheet
 * @param {string} name
 */
const calendarIdsNamed_ = (listSheet, name) => {
  if (!listSheet) return [];
  const { rows, col } = readTable_(listSheet, CALENDAR_LIST.sheetName);
  return rows.filter(r => String(r[col('name')]).trim() === name).map(r => String(r[col('id')]));
};

/**
 * Rows for the Calendar list sheet: [name, id] for each calendar, by the
 * name the owner sees.
 * @param {CalendarLister} calendar
 */
const calendarListRows_ = calendar => {
  /** @type {string[][]} */
  const rows = [];
  /** @type {string | undefined} */
  let pageToken;
  do {
    const { items = [], nextPageToken } = calendar.CalendarList.list(pageToken ? { pageToken } : {});
    for (const c of items) rows.push([c.summaryOverride || c.summary || c.id, c.id]);
    pageToken = nextPageToken;
  } while (pageToken);
  return rows;
};

/**
 * For the minter: a Calendars row's calendar must be named once in the
 * Calendar list; its id goes in the row. Write needs projects style.
 * @param {Pick<WebkeysSheet, 'getDataRange'> | null} listSheet
 * @returns {(field: (name: string) => unknown, rowNum: number) => Record<string, string>}
 */
const calendarPrepare_ = listSheet => (field, rowNum) => {
  const name = String(field('calendar')).trim();
  if (!name) throw Error(`row ${rowNum}: no calendar`);
  const ids = calendarIdsNamed_(listSheet, name);
  if (ids.length === 0) throw Error(`row ${rowNum}: no calendar named ${name} in the ${CALENDAR_LIST.sheetName}`);
  if (ids.length > 1) throw Error(`row ${rowNum}: ${ids.length} calendars named ${name}`);
  if (field('write') === true && field('projects style') !== true) {
    throw Error(`row ${rowNum}: write needs projects style`);
  }
  return { calendarId: ids[0] };
};

/**
 * @typedef {object} CalendarRow_ what a Calendars row grants, as it says now
 * @property {string} calendarId as recorded when the row got its id
 * @property {boolean} projects projects style: status, and (with write) review and note
 * @property {boolean} write
 * @property {string} webkey whose call this is (a guest's id), for the log
 */

/**
 * For the cap table: a Calendars row, revived. If its calendar no longer
 * names the calendar it got its id for, it's refused: clear its id, and
 * share it again.
 * Write without projects style revives read-only.
 * @template T
 * @param {Pick<WebkeysSheet, 'getDataRange'> | null} listSheet
 * @param {(row: CalendarRow_) => T} make
 * @returns {(field: (name: string) => unknown, webkey: string) => T | null}
 */
const calendarRevive_ = (listSheet, make) => (field, webkey) => {
  const calendarId = String(field('calendarId') || '');
  if (!calendarId) return null;
  const ids = calendarIdsNamed_(listSheet, String(field('calendar')).trim());
  if (ids.length !== 1 || ids[0] !== calendarId) throw Error('revoked: the calendar changed since the row got its id');
  const projects = field('projects style') === true;
  return make({ calendarId, projects, write: projects && field('write') === true, webkey });
};

/**
 * For an invitation's amount: what a Calendars row reaches. Write
 * without projects style is read-only, as calendarRevive_ has it.
 * @param {(name: string) => unknown} field
 */
const calendarDescribe_ = field => {
  const projectsStyle = field('projects style') === true;
  return {
    kind: 'calendar',
    calendar: String(field('calendar')).trim(),
    projectsStyle,
    write: projectsStyle && field('write') === true,
  };
};

/**
 * What a Calendars webkey can do: read its calendar's events; with write
 * (projects style), review and note them. Every write is logged first,
 * under a lock, so a Log row may record a write whose send then failed;
 * the reply says so.
 *
 * @param {object} powers
 * @param {CalendarEditor} powers.calendar
 * @param {() => string} powers.today YYYY-MM-DD, in the owner's time zone
 * @param {() => Date} powers.now for the log
 * @param {<T>(fn: () => T) => T} powers.withLock
 * @param {LogSheet | null} powers.logSheet
 * @param {CalendarRow_} row
 */
const makeCalendarCap_ = ({ calendar, today, now, withLock, logSheet }, { calendarId, projects, write, webkey }) => {
  /** @param {CalendarEvent} ev @param {string} t today */
  const view = (ev, t) => {
    const it = {
      id: ev.id,
      title: ev.summary || '',
      start: ev.start.date || ev.start.dateTime || '',
      end: ev.end.date || ev.end.dateTime || '',
      allDay: !!ev.start.date,
      description: ev.description || '',
    };
    return projects ? { ...it, ...projectStatus_(startDay_(ev), t) } : it;
  };

  /** @param {unknown} eventId from the webkey's holder */
  const fetchEvent = eventId => {
    if (typeof eventId !== 'string' || !EVENTS.id.test(eventId)) throw Error('event: not an event id');
    // only an event on this calendar; else the API answers Not Found
    const ev = calendar.Events.get(calendarId, eventId);
    if (!ev || ev.status === 'cancelled') throw Error(`not found: ${eventId}`);
    return ev;
  };

  const read = {
    /**
     * the events in a window, oldest first
     * @param {unknown} [refine] { search?, from?, through? }, from the webkey's holder; see refineEvents_
     */
    list(refine) {
      const t = today();
      const { from, through, search } = refineEvents_(t, refine);
      // a day's slack each way for time zones; then by the event's own start day
      const { items = [], nextPageToken } = calendar.Events.list(calendarId, {
        timeMin: `${addDays_(from, -1)}T00:00:00Z`,
        timeMax: `${addDays_(through, 2)}T00:00:00Z`,
        singleEvents: true,
        orderBy: 'startTime',
        maxResults: EVENTS.max,
        ...(search ? { q: search } : {}),
      });
      const events = items
        .filter(ev => ev.status !== 'cancelled' && startDay_(ev) >= from && startDay_(ev) <= through)
        .map(ev => view(ev, t));
      return { from, through, search, events, more: !!nextPageToken };
    },

    /** @param {unknown} eventId from the webkey's holder */
    get(eventId) {
      return view(fetchEvent(eventId), today());
    },
  };
  if (!write) return freeze(read);

  /**
   * @param {string} method
   * @param {unknown} eventId
   * @param {(ev: CalendarEvent) => { before: unknown, after: unknown, patch: Partial<CalendarEvent> }} change
   */
  const logged = (method, eventId, change) => {
    if (!logSheet) throw Error(`no ${LOG.sheetName} sheet: writes are logged, so none without it`);
    return withLock(() => {
      const ev = fetchEvent(eventId);
      const { before, after, patch } = change(ev);
      logSheet.appendRow([now(), webkey, method, ev.id, JSON.stringify(before), JSON.stringify(after)]);
      return view(calendar.Events.patch(patch, calendarId, ev.id), today());
    });
  };

  return freeze({
    ...read,

    /**
     * Mark a project reviewed: move it to its priority's weekday in a
     * later week, keeping its length.
     * @param {unknown} eventId from the webkey's holder
     * @param {unknown} opts { week: any day of the week, priority: High | Normal | Low }
     */
    review(eventId, opts) {
      if (typeof opts !== 'object' || opts === null) throw Error('review: expected { week, priority }');
      const { week, priority } = /** @type {Record<string, unknown>} */ (opts);
      parseDay_(week, 'review: week');
      const ix = EVENTS.priorities.indexOf(/** @type {string} */ (priority));
      if (typeof priority !== 'string' || ix < 0) throw Error(`review: priority: one of ${EVENTS.priorities.join(', ')}`);
      const t = today();
      const start = addDays_(sunday_(/** @type {string} */ (week)), ix + 2);
      if (start <= saturday_(t)) throw Error(`review: ${start} is not after this week`);
      return logged('review', eventId, ev => {
        if (!ev.start.date || !ev.end.date) throw Error('review: not an all-day event');
        if (ev.recurringEventId || ev.recurrence) throw Error('review: a recurring event');
        const end = addDays_(start, daysBetween_(ev.start.date, ev.end.date));
        return {
          before: { start: ev.start.date, end: ev.end.date },
          after: { start, end },
          patch: { start: { date: start }, end: { date: end } },
        };
      });
    },

    /**
     * Add a line to an event's description; what's there stays.
     * @param {unknown} eventId from the webkey's holder
     * @param {unknown} text plain text; it's escaped, and newlines become <br>
     */
    note(eventId, text) {
      if (typeof text !== 'string' || !text.trim()) throw Error('note: no text');
      if (text.length > EVENTS.noteMax) throw Error(`note: longer than ${EVENTS.noteMax}`);
      const add = escapeHtml_(text.trim()).replace(/\r?\n/g, '<br>');
      return logged('note', eventId, ev => {
        const before = ev.description || '';
        const after = before ? `${before}<br>${add}` : add;
        return { before, after, patch: { description: after } };
      });
    },
  });
};

#!/usr/bin/env node
// @ts-check
/**
 * gcal: use a Calendars webkey. Chain to narrow, then fire, as with
 * toybox's WebApp:
 *
 *   const cal = makeCalendar(makeCall(webkey, fetch));
 *   await cal.search('roof').through('2027-03-01').list();
 *   await cal.event(id).review({ week: '2026-12-13', priority: 'High' });
 *   await cal.event(id).note('called the adjuster');
 *
 * Narrowing goes with each request (search terms add up; the window only
 * shrinks); it mints nothing. review and note answer "no such method"
 * unless the webkey's row has write and projects style.
 *
 *   node scripts/gcal.js WEBKEY_FILE list [SEARCH]
 *   node scripts/gcal.js WEBKEY_FILE get EVENT_ID
 *   node scripts/gcal.js WEBKEY_FILE review EVENT_ID WEEK High|Normal|Low
 *   node scripts/gcal.js WEBKEY_FILE note EVENT_ID TEXT
 *
 * Copyright (C) 2026 by Dan Connolly
 * SPDX-License-Identifier: Apache-2.0
 */
import * as fsp from 'node:fs/promises';
import { makeCall } from './webkey.js';

/**
 * @typedef {{ search?: string, from?: string, through?: string }} Refine
 * @typedef {(method: string, args?: unknown[]) => Promise<any>} Call
 */

/**
 * Narrow a refinement: search terms add up; from only moves later,
 * through only earlier; and a window that's empty throws.
 * @param {Refine} r
 * @param {Refine} more
 * @returns {Refine}
 */
export const narrow = (r, more) => {
  const search = [r.search, more.search].filter(Boolean).join(' ');
  /** @param {string | undefined} a @param {string | undefined} b @param {(a: string, b: string) => boolean} later */
  const pick = (a, b, later) => (a === undefined ? b : b === undefined ? a : later(a, b) ? a : b);
  const from = pick(r.from, more.from, (a, b) => a > b);
  const through = pick(r.through, more.through, (a, b) => a < b);
  if (from !== undefined && through !== undefined && from > through) {
    throw Error(`from ${from} is after through ${through}`);
  }
  return Object.freeze({
    ...(search ? { search } : {}),
    ...(from !== undefined ? { from } : {}),
    ...(through !== undefined ? { through } : {}),
  });
};

/**
 * @param {Call} call
 * @param {Refine} [refine]
 */
export const makeCalendar = (call, refine = {}) => {
  /** @param {Refine} more */
  const narrowed = more => makeCalendar(call, narrow(refine, more));
  return Object.freeze({
    /** @param {string} text */
    search: text => narrowed({ search: text }),
    /** @param {string} day YYYY-MM-DD */
    from: day => narrowed({ from: day }),
    /** @param {string} day YYYY-MM-DD */
    through: day => narrowed({ through: day }),
    list: () => call('list', [refine]),
    /** one event, by id; narrowing doesn't apply to it */
    event: (/** @type {string} */ id) =>
      Object.freeze({
        get: () => call('get', [id]),
        /** @param {{ week: string, priority: 'High' | 'Normal' | 'Low' }} opts */
        review: opts => call('review', [id, opts]),
        /** @param {string} text */
        note: text => call('note', [id, text]),
      }),
  });
};

/**
 * @param {string[]} [argv]
 * @param {{ fs?: typeof fsp, fetch?: typeof fetch, out?: (s: string) => void }} [io]
 */
const main = async (
  argv = process.argv.slice(2),
  { fs = fsp, fetch = globalThis.fetch, out = s => console.log(s) } = {},
) => {
  const [keyFile, cmd, ...rest] = argv;
  const usage = 'usage: gcal.js WEBKEY_FILE list [SEARCH] | get ID | review ID WEEK PRIORITY | note ID TEXT';
  if (!keyFile || !cmd) throw Error(usage);
  const cal = makeCalendar(makeCall(await fs.readFile(keyFile, 'utf8'), fetch));
  const [id, ...more] = rest;
  const result =
    cmd === 'list' ? await (rest.length ? cal.search(rest.join(' ')) : cal).list()
    : cmd === 'get' && id ? await cal.event(id).get()
    : cmd === 'review' && id && more.length === 2
      ? await cal.event(id).review({ week: more[0], priority: /** @type {any} */ (more[1]) })
    : cmd === 'note' && id && more.length ? await cal.event(id).note(more.join(' '))
    : (() => {
        throw Error(usage);
      })();
  out(JSON.stringify(result, null, 2));
};

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch(err => {
    console.error(err.message);
    process.exit(1);
  });
}

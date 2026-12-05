// @ts-check
/**
 * @file Guests: the host shares grants with a guest by name, and notes each call to the guest's blame (Horton). An invitation, spent once, introduces a guest.
 */

/**
 * A row per guest; its `id` is its channel key's hash, once it accepts.
 * Clearing the id ends the guest, and all it was shared.
 */
const GUESTS = freeze({ sheetName: 'Guests', hd: freeze(['id', 'guest', 'note', 'created']) });

/**
 * What the host shares with whom, the DAG's edges: a guest sees a grant
 * as `name`. Clearing the row ends the share; a blank `expires` lasts
 * until then, and one that isn't a date fails closed.
 */
const SHARES = freeze({ sheetName: 'Shares', hd: freeze(['guest', 'name', 'grant', 'expires', 'note', 'created']) });

/**
 * Horton's log, on the host's side: a row per call a guest makes, noted
 * before it's delivered, whatever the method; reads and writes alike.
 * (The Log sheet keeps a write's before and after, for undo.)
 */
const CALLS = freeze({ sheetName: 'Calls', hd: freeze(['when', 'guest', 'id', 'name', 'method', 'args']) });

/** a call's args, as the Calls sheet keeps them: JSON, clipped */
const ARGS_MAX_ = 1000;

/**
 * A row per invitation: the guest it introduces, the one it was claimed
 * from (`parent`), and how and when it was spent.
 */
const INVITATIONS = freeze({
  sheetName: 'Invitations',
  hd: freeze(['id', 'guest', 'parent', 'note', 'created', 'spent']),
});

/** a guest's name, or a share's: plain, as the holder's petnames are */
const NAME_ = /^[a-z0-9][a-z0-9-]{0,63}$/;

const DAY_MS_ = 24 * 60 * 60 * 1000;

/**
 * @param {unknown} name
 * @param {string} what for errors
 */
const checkName_ = (name, what) => {
  if (typeof name !== 'string' || !NAME_.test(name)) {
    throw Error(`${what} ${JSON.stringify(name)}: lowercase letters, digits, and -`);
  }
  return name;
};

/**
 * Add a row, its cells placed by the sheet's header.
 *
 * @param {RowsSheet} sheet
 * @param {string} sheetName
 * @param {Record<string, unknown>} record
 */
const appendRecord_ = (sheet, sheetName, record) => {
  const { hd, col } = readTable_(sheet, sheetName);
  const row = hd.map(() => /** @type {unknown} */ (''));
  for (const [name, value] of Object.entries(record)) row[col(name)] = value;
  sheet.appendRow(row);
};

/**
 * A cell's time, for an expiry: Sheets gives a Date, an owner may type text.
 * @param {unknown} cell
 */
const timeOf_ = cell => {
  const t = /** @type {{ getTime?: unknown }} */ (cell);
  return typeof t.getTime === 'function' ? Number(t.getTime()) : Date.parse(String(cell));
};

/**
 * @param {unknown} cell blank, or a positive whole number of days
 * @returns {number | null}
 */
const daysOf_ = cell => {
  if (cell === '' || cell === null || cell === undefined) return null;
  const n = Number(cell);
  if (!Number.isInteger(n) || n < 1) throw Error(`days: ${String(cell)}: not a positive whole number`);
  return n;
};

/**
 * A guest's shares that are live now: not expired, by name. An expiry
 * that isn't a date fails closed.
 *
 * @param {Pick<WebkeysSheet, 'getDataRange'>} shares
 * @param {string} guest
 * @param {Date} now
 */
const sharesOf_ = (shares, guest, now) => {
  const { rows, col } = readTable_(shares, SHARES.sheetName);
  return rows
    .filter(r => r[col('guest')] === guest && r[col('name')] && r[col('grant')])
    .filter(r => {
      const expires = r[col('expires')];
      return expires === '' || expires === null || expires === undefined || now.getTime() < timeOf_(expires);
    })
    .map(r => ({ name: String(r[col('name')]), grant: String(r[col('grant')]), note: String(r[col('note')]) }));
};

/**
 * For the owner: share a grant with a guest, under a name; and invite a
 * guest who hasn't accepted yet. Invitation swiss numbers aren't kept.
 *
 * @param {object} powers
 * @param {RowsSheet} powers.guests
 * @param {RowsSheet} powers.shares
 * @param {RowsSheet} powers.invitations
 * @param {(s: string) => number[]} powers.digest
 * @param {() => string} powers.random
 * @param {() => Date} powers.now
 */
const makeHost_ = ({ guests, shares, invitations, digest, random, now }) =>
  freeze({
    /**
     * @param {object} it
     * @param {unknown} it.guest
     * @param {unknown} it.name what the guest sees it as
     * @param {string} it.grant the grant row's id
     * @param {number | null} it.days how long the share lasts; null: until revoked
     * @param {string} it.note
     * @returns {{ accepted: boolean, swiss?: string }} a swiss number for an invitation, if the guest hasn't accepted
     */
    share({ guest, name, grant, days, note }) {
      checkName_(guest, 'guest');
      checkName_(name, 'name');
      const t = now();
      const { rows, col } = readTable_(shares, SHARES.sheetName);
      if (rows.some(r => r[col('guest')] === guest && r[col('name')] === name)) {
        throw Error(`${guest} already has a share named ${name}; clear that row to reuse the name`);
      }
      appendRecord_(shares, SHARES.sheetName, {
        guest,
        name,
        grant,
        expires: days ? new Date(t.getTime() + days * DAY_MS_) : '',
        note,
        created: t,
      });
      const g = readTable_(guests, GUESTS.sheetName);
      const row = g.rows.find(r => r[g.col('guest')] === guest);
      if (!row) appendRecord_(guests, GUESTS.sheetName, { guest, note, created: t });
      if (row && row[g.col('id')]) return { accepted: true };
      const swiss = random();
      appendRecord_(invitations, INVITATIONS.sheetName, { id: webkeyId_(digest, swiss), guest, note, created: t });
      return { accepted: false, swiss };
    },
  });

/**
 * Invitations rows, revived: an invitation reaches nothing by itself. Its
 * holder can see what it's for (getAmountOf), swap it for a fresh one
 * that only they hold (claim), and spend it to become the guest (accept),
 * which answers the guest's channel key. Each spends it once, under the
 * lock, as ERTP spends a payment.
 *
 * @param {object} powers
 * @param {RowsSheet | null} powers.invitations
 * @param {RowsSheet | null} powers.guests
 * @param {Pick<WebkeysSheet, 'getDataRange'> | null} powers.shares
 * @param {(s: string) => number[]} powers.digest
 * @param {() => string} powers.random
 * @param {() => Date} powers.now
 * @param {<T>(fn: () => T) => T} powers.withLock
 * @returns {RowType_}
 */
const invitationRowType_ = ({ invitations, guests, shares, digest, random, now, withLock }) =>
  freeze({
    webkey: true,
    revive(field, id, table) {
      if (!invitations || !guests || !shares) return null;
      const [inv, gs, sh] = [invitations, guests, shares];
      if (field('spent')) throw Error('invitation spent');
      const guest = String(field('guest'));
      const note = String(field('note'));

      /** the guest's row, if it's still there and hasn't accepted */
      const pending = () => {
        const g = readTable_(gs, GUESTS.sheetName);
        const ix = g.rows.findIndex(r => r[g.col('guest')] === guest);
        if (ix < 0) throw Error('revoked: no such guest');
        if (g.rows[ix][g.col('id')]) throw Error(`${guest} has accepted already`);
        return { rowNum: ix + 2, col: g.col };
      };

      /**
       * Mark this invitation spent, then do what spending it buys; both
       * under the lock, so it's spent once.
       * @template T
       * @param {string} how
       * @param {() => T} then
       */
      const spend = (how, then) =>
        withLock(() => {
          const { rows, col } = readTable_(inv, INVITATIONS.sheetName);
          const ix = rows.findIndex(r => r[col('id')] === id);
          if (ix < 0) throw Error('no such webkey');
          if (rows[ix][col('spent')]) throw Error('invitation spent');
          const result = then();
          inv.getRange(ix + 2, col('spent') + 1).setValue(`${how} ${now().toISOString()}`);
          return result;
        });

      return freeze({
        /** what it's for, without spending it: the guest, and what's shared with them now */
        getAmountOf() {
          pending();
          const value = sharesOf_(sh, guest, now()).map(({ name, grant }) => ({ name, grant: table.describe(grant) }));
          return { brand: 'gcaps invitation', value: [{ guest, shares: value }] };
        },

        /** a fresh invitation for the same guest; this one stops working */
        claim() {
          pending();
          return spend('claimed', () => {
            const s = random();
            appendRecord_(inv, INVITATIONS.sheetName, { id: webkeyId_(digest, s), guest, parent: id, note, created: now() });
            return { s };
          });
        },

        /** become the guest: answers the channel key, whose hash is the guest's id */
        accept() {
          return spend('accepted', () => {
            const { rowNum, col } = pending();
            const s = random();
            gs.getRange(rowNum, col('id') + 1).setValue(webkeyId_(digest, s));
            return { s, guest };
          });
        },
      });
    },
  });

/**
 * Horton's stub: how a guest reaches a grant, and is held responsible.
 * It has the grant's methods, each noting the call, then delivering it.
 * Answers are data (invoke_ refuses references), so nothing else needs
 * wrapping.
 *
 * @param {(method: string, args: unknown[]) => void} note
 * @param {object} target
 */
const makeStub_ = (note, target) => {
  const methods = /** @type {Record<string, unknown>} */ (target);
  return freeze(
    Object.fromEntries(
      Object.keys(methods).flatMap(method => {
        const fn = methods[method];
        if (typeof fn !== 'function') return [];
        /** @param {unknown[]} args */
        const deliver = (...args) => {
          note(method, args);
          return fn(...args);
        };
        return [[method, deliver]];
      }),
    ),
  );
};

/**
 * Guests rows, revived by the channel key: what the host shares with
 * this guest, by name. Every call is noted in Calls, to the guest's
 * blame, as Horton's stubs do; without a Calls sheet, none goes through.
 * Clearing the guest's id ends it all; clearing a share's row, or its
 * grant's id, ends that one.
 *
 * @param {object} powers
 * @param {Pick<WebkeysSheet, 'getDataRange'> | null} powers.shares
 * @param {LogSheet | null} powers.calls
 * @param {() => Date} powers.now
 * @returns {RowType_}
 */
const guestRowType_ = ({ shares, calls, now }) =>
  freeze({
    webkey: true,
    revive(field, id, table) {
      if (!shares) return null;
      const sh = shares;
      const guest = String(field('guest'));
      /** @param {string} name what the guest called it by; '' for the channel itself */
      const noter = name => /** @param {string} method @param {unknown[]} args */ (method, args) => {
        if (!calls) throw Error(`no ${CALLS.sheetName} sheet: a guest's calls are noted, so none without it`);
        calls.appendRow([now(), guest, id, name, method, JSON.stringify(args).slice(0, ARGS_MAX_)]);
      };
      const list = () =>
        sharesOf_(sh, guest, now()).flatMap(({ name, grant }) => {
          try {
            return [{ name, grant: table.describe(grant) }];
          } catch {
            return []; // its grant was revoked
          }
        });
      return freeze({
        /** the names shared with you, and what each reaches */
        list: makeStub_(noter(''), { list }).list,
        /**
         * what a name designates, as a stub: its calls are noted, and
         * its writes logged, as this guest's
         * @param {unknown} name
         */
        lookup(name) {
          const it = sharesOf_(sh, guest, now()).find(s => s.name === name);
          if (!it) throw Error(`no such name: ${String(name)}`);
          return makeStub_(noter(it.name), table.grant(it.grant, id));
        },
      });
    },
  });

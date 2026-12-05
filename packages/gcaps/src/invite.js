// @ts-check
/**
 * @file Invitations and sessions: an invitation is spent once, like an ERTP payment, for a session whose key goes to its holder and nowhere else.
 */

const INVITATIONS = freeze({
  sheetName: 'Invitations',
  hd: freeze(['id', 'grant', 'holder', 'days', 'note', 'created', 'spent']),
});

const SESSIONS = freeze({ sheetName: 'Sessions', hd: freeze(['id', 'grant', 'holder', 'expires', 'created']) });

const DAY_MS_ = 24 * 60 * 60 * 1000;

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
 * @param {unknown} cell the Invitations row's days: blank, or a positive whole number
 * @returns {number | null}
 */
const daysOf_ = cell => {
  if (cell === '' || cell === null || cell === undefined) return null;
  const n = Number(cell);
  if (!Number.isInteger(n) || n < 1) throw Error(`days: ${String(cell)}: not a positive whole number`);
  return n;
};

/**
 * For the owner: an invitation to a grant row, for a holder. The swiss
 * number is the invitation's secret, so it's not kept.
 *
 * @param {object} powers
 * @param {RowsSheet} powers.sheet the Invitations sheet
 * @param {(s: string) => number[]} powers.digest
 * @param {() => string} powers.random
 * @param {() => Date} powers.now
 */
const makeInviter_ = ({ sheet, digest, random, now }) =>
  freeze({
    /**
     * @param {object} it
     * @param {string} it.grant the grant row's id
     * @param {string} it.holder
     * @param {number | null} it.days session lifetime; null: until revoked
     * @param {string} it.note
     */
    invite({ grant, holder, days, note }) {
      const swiss = random();
      const id = webkeyId_(digest, swiss);
      appendRecord_(sheet, INVITATIONS.sheetName, { id, grant, holder, days: days ?? '', note, created: now() });
      return { swiss, id };
    },
  });

/**
 * Invitations rows, revived: an invitation reaches nothing by itself. Its
 * holder can see what it's for (getAmountOf), swap it for a fresh one
 * that only they hold (claim), and spend it for a session (accept). Each
 * spends it once, under the lock, as ERTP spends a payment.
 *
 * @param {object} powers
 * @param {RowsSheet | null} powers.invitations
 * @param {RowsSheet | null} powers.sessions
 * @param {(s: string) => number[]} powers.digest
 * @param {() => string} powers.random
 * @param {() => Date} powers.now
 * @param {<T>(fn: () => T) => T} powers.withLock
 * @returns {RowType_}
 */
const invitationRowType_ = ({ invitations, sessions, digest, random, now, withLock }) =>
  freeze({
    revive(field, id, table) {
      if (!invitations) return null;
      const sheet = invitations;
      if (field('spent')) throw Error('invitation spent');
      const grant = String(field('grant'));
      const holder = String(field('holder'));
      const days = daysOf_(field('days'));
      const note = String(field('note'));

      /**
       * Mark this invitation spent, then do what spending it buys; both
       * under the lock, so it's spent once.
       * @template T
       * @param {string} how
       * @param {() => T} then
       */
      const spend = (how, then) =>
        withLock(() => {
          const { rows, col } = readTable_(sheet, INVITATIONS.sheetName);
          const ix = rows.findIndex(r => r[col('id')] === id);
          if (ix < 0) throw Error('no such webkey');
          if (rows[ix][col('spent')]) throw Error('invitation spent');
          sheet.getRange(ix + 2, col('spent') + 1).setValue(`${how} ${now().toISOString()}`);
          return then();
        });

      return freeze({
        /** what it's for, without spending it */
        getAmountOf() {
          return { brand: 'gcaps invitation', value: [{ grant: table.describe(grant), holder, days, note }] };
        },

        /** a fresh invitation for the same grant; this one stops working */
        claim() {
          table.describe(grant); // refuse a revoked grant before spending
          return spend('claimed', () => {
            const s = random();
            appendRecord_(sheet, INVITATIONS.sheetName, {
              id: webkeyId_(digest, s),
              grant,
              holder,
              days: days ?? '',
              note,
              created: now(),
            });
            return { s };
          });
        },

        /** a session on the grant, for this invitation's holder */
        accept() {
          if (!sessions) throw Error(`no ${SESSIONS.sheetName} sheet`);
          const to = sessions;
          table.describe(grant);
          return spend('accepted', () => {
            const s = random();
            const t = now();
            const expires = days ? new Date(t.getTime() + days * DAY_MS_) : null;
            appendRecord_(to, SESSIONS.sheetName, {
              id: webkeyId_(digest, s),
              grant,
              holder,
              expires: expires || '',
              created: t,
            });
            return { s, expires: expires ? expires.toISOString() : null };
          });
        },
      });
    },
  });

/**
 * Sessions rows, revived: the grant a session points at, until it
 * expires, or until the grant (or the session's own id) is cleared.
 * Its writes are logged as the session's.
 *
 * @param {object} powers
 * @param {() => Date} powers.now
 * @returns {RowType_}
 */
const sessionRowType_ = ({ now }) =>
  freeze({
    revive(field, id, table) {
      const expires = field('expires');
      if (expires !== '' && expires !== null && expires !== undefined) {
        // an unreadable expiry fails closed: NaN is never later than now
        if (!(now().getTime() < timeOf_(expires))) throw Error('session expired');
      }
      return table.grant(String(field('grant')), id);
    },
  });

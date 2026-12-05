// @ts-check
/**
 * @file gcaps: webkeys for narrow views of Google data, from Apps Script: the capability table and minter that every kind shares. See README.md.
 *
 * Copyright (C) 2026 by Dan Connolly
 * SPDX-License-Identifier: Apache-2.0
 */

/** @param {object} obj @param {PropertyKey} key */
const hasOwn_ = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

/**
 * A webkey's id: the SHA-256 of its swiss number, in hex.
 *
 * @param {(s: string) => number[]} digest
 * @param {string} swiss
 */
const webkeyId_ = (digest, swiss) =>
  digest(swiss)
    .map(b => ((b + 256) % 256).toString(16).padStart(2, '0'))
    .join('');

/**
 * A sheet's rows, and its columns by name (in any order, below a header row).
 *
 * @param {Pick<WebkeysSheet, 'getDataRange'>} sheet
 * @param {string} sheetName for errors
 */
const readTable_ = (sheet, sheetName) => {
  const [hd = [], ...rows] = sheet.getDataRange().getValues();
  /** @param {string} name */
  const col = name => {
    const ix = hd.indexOf(name);
    if (ix < 0) throw Error(`${sheetName}: no ${name} column`);
    return ix;
  };
  return { hd, rows, col };
};

/**
 * A sheet with (at least) these columns: made, if it's missing; if it's
 * there with an older header, the missing columns are added at the end.
 * Its old rows have them blank.
 *
 * @param {{ getSheetByName(name: string): unknown, insertSheet(name: string): unknown }} doc
 * @param {{ sheetName: string, hd: readonly string[] }} table
 */
const ensureSheet_ = (doc, { sheetName, hd }) => {
  const found = /** @type {(RowsSheet & { getLastColumn(): number }) | null} */ (doc.getSheetByName(sheetName));
  if (!found) {
    /** @type {RowsSheet} */ (doc.insertSheet(sheetName)).appendRow([...hd]);
    return;
  }
  const have = found.getLastColumn() ? readTable_(found, sheetName).hd : [];
  const missing = hd.filter(name => !have.includes(name));
  missing.forEach((name, i) => found.getRange(1, have.length + 1 + i).setValue(name));
};

/**
 * What a sheet's rows are, and how a row becomes the authority it
 * designates (null: no such webkey). A grant (mail, calendar) can
 * describe what it reaches; an invitation or a guest can't, since it
 * only points at grants.
 *
 * @typedef {object} RowType_
 * @property {(field: (name: string) => unknown, id: string, table: GrantTable_) => object | null} revive
 *   id: whose request this is, for the log
 * @property {(field: (name: string) => unknown) => object} [describe] what a grant reaches
 * @property {true} [webkey] a webkey reaches its rows: invitations and
 *   guests. A grant's rows are reached only through a guest, by grant().
 */

/**
 * One formula kind, a row: the sheet that holds it, and what its rows are.
 *
 * @typedef {object} TableSheet_
 * @property {string} sheetName
 * @property {Pick<WebkeysSheet, 'getDataRange'> | null} sheet
 * @property {RowType_} rowType
 */

/**
 * For invitations and guests: the grants a row points at.
 *
 * @typedef {object} GrantTable_
 * @property {(grantId: string, as: string) => object} grant the grant's authority, logged as the id given
 * @property {(grantId: string) => object} describe what the grant reaches
 */

/**
 * The capability table, for the web app: from a swiss number to the
 * authority it designates, as its row says now, in whichever sheet has
 * it. Only the owner writes grant rows, so they aren't checked here; what
 * a webkey's holder sends (swiss, method, args) is.
 *
 * @param {object} powers
 * @param {TableSheet_[]} powers.sheets
 * @param {(s: string) => number[]} powers.digest SHA-256, for ids
 */
const makeCapTable_ = ({ sheets, digest }) => {
  /** @param {string} id */
  const find = id => {
    for (const { sheetName, sheet, rowType } of sheets) {
      if (!sheet || !id) continue;
      const { rows, col } = readTable_(sheet, sheetName);
      const row = rows.find(r => r[col('id')] === id);
      if (row) return { rowType, field: /** @param {string} name */ name => row[col(name)] };
    }
    return null;
  };
  /** @param {string} grantId */
  const findGrant = grantId => {
    const hit = find(grantId);
    if (!hit || !hit.rowType.describe) throw Error('revoked: no such grant');
    return { ...hit, describe: hit.rowType.describe };
  };
  /** @type {GrantTable_} */
  const table = freeze({
    grant(grantId, as) {
      const { rowType, field } = findGrant(grantId);
      const cap = rowType.revive(field, as, table);
      if (!cap) throw Error('revoked: no such grant');
      return cap;
    },
    describe(grantId) {
      const { describe, field } = findGrant(grantId);
      return describe(field);
    },
  });
  return freeze({
    /**
     * a grant's authority, as a guest's stub gets it; for code that holds
     * the sheets already (doPost hands a webkey's holder only lookup)
     */
    grant: table.grant,
    /** @param {unknown} swiss from the webkey's holder */
    lookup(swiss) {
      if (typeof swiss !== 'string' || !swiss) throw Error('no such webkey');
      const id = webkeyId_(digest, swiss);
      const hit = find(id);
      // a grant row's id is no webkey: every call to a grant goes through
      // a guest's stub, so it's noted to the guest's blame
      const cap = hit && hit.rowType.webkey && hit.rowType.revive(hit.field, id, table);
      if (!cap) throw Error('no such webkey');
      return cap;
    },
  });
};

/**
 * For the owner: give a grant row its id, for sharing.
 *
 * @param {object} powers
 * @param {WebkeysSheet | null} powers.sheet
 * @param {string} powers.sheetName
 * @param {(s: string) => number[]} powers.digest SHA-256, for ids
 * @param {() => string} powers.random a new swiss number, hashed for an id and dropped
 * @param {() => Date} powers.now
 * @param {(field: (name: string) => unknown, rowNum: number) => Record<string, string>} powers.prepare
 *   checks a row for its kind, and says what else to fill in
 */
const makeMinter_ = ({ sheet, sheetName, digest, random, now, prepare }) => {
  if (!sheet) throw Error(`no ${sheetName} sheet`);
  /** @param {number} rowNum */
  const readRow = rowNum => {
    const { rows, col } = readTable_(sheet, sheetName);
    const row = rowNum >= 2 ? rows[rowNum - 2] : undefined;
    if (!row) throw Error(`row ${rowNum}: not a ${sheetName} row`);
    return { row, col };
  };
  /** @param {number} rowNum */
  const fill = rowNum => {
    const { row, col } = readRow(rowNum);
    const cells = prepare(name => row[col(name)], rowNum);
    const swiss = random();
    const id = webkeyId_(digest, swiss);
    for (const [name, value] of Object.entries(cells)) sheet.getRange(rowNum, col(name) + 1).setValue(value);
    sheet.getRange(rowNum, col('id') + 1).setValue(id);
    sheet.getRange(rowNum, col('created') + 1).setValue(now()); // a Date: Sheets stores a date-time, not text
    return { id };
  };
  return freeze({
    /**
     * the row's id, for shares to point at; a row without one gets one,
     * whose swiss number nobody keeps: no webkey reaches it
     * @param {number} rowNum 1-based, as in the sheet
     */
    grantId(rowNum) {
      const { row, col } = readRow(rowNum);
      const id = String(row[col('id')] || '');
      return id || fill(rowNum).id;
    },
  });
};

/**
 * Call one of an object's own methods, as a webkey's holder asks; or
 * answer their names (`__getMethodNames__`, as Endo's remotables do).
 *
 * @param {object} obj
 * @param {unknown} method from the webkey's holder
 * @param {unknown} args from the webkey's holder
 */
const invoke_ = (obj, method, args) => {
  // what a caller may ask for: an agent asks this, rather than being told
  if (method === '__getMethodNames__') return Object.keys(obj).sort();
  if (typeof method !== 'string' || !hasOwn_(obj, method)) throw Error(`no such method: ${String(method)}`);
  if (!Array.isArray(args)) throw Error('args: not an array');
  const methods = /** @type {Record<string, (...args: unknown[]) => unknown>} */ (obj);
  const answer = methods[method](...args);
  const o = /** @type {Record<string, unknown>} */ (answer);
  if (o && typeof o === 'object' && Object.values(o).some(v => typeof v === 'function')) {
    throw Error(`${method} answers a reference, not data; reach it by path`);
  }
  return answer;
};

/**
 * Follow a path of names from what a webkey designates, each step by
 * the object's own lookup: a guest's channel, then a name it was given.
 *
 * @param {object} obj
 * @param {unknown} path from the webkey's holder; absent: obj itself
 */
const resolve_ = (obj, path) => {
  if (path === undefined) return obj;
  if (!Array.isArray(path)) throw Error('path: not an array');
  let it = obj;
  for (const name of path) {
    if (typeof name !== 'string') throw Error('path: not names');
    const o = /** @type {Record<string, unknown>} */ (it);
    const lookup = hasOwn_(o, 'lookup') ? o.lookup : undefined;
    if (typeof lookup !== 'function') throw Error(`${name}: nothing to look it up in`);
    it = lookup(name);
  }
  return it;
};

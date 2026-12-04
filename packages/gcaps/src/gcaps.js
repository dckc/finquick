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
  return { rows, col };
};

/**
 * One kind of webkey: the sheet that holds its rows, and how a row
 * becomes the authority it designates (null: no such webkey).
 *
 * @typedef {object} CapKind_
 * @property {string} sheetName
 * @property {Pick<WebkeysSheet, 'getDataRange'> | null} sheet
 * @property {(field: (name: string) => unknown, id: string) => object | null} revive
 */

/**
 * The capability table, for the web app: from a swiss number to the
 * authority it designates, as its row says now, in whichever kind's
 * sheet has it. Only the owner writes rows, so rows aren't checked here;
 * what a webkey's holder sends (swiss, method, args) is.
 *
 * @param {object} powers
 * @param {CapKind_[]} powers.kinds
 * @param {(s: string) => number[]} powers.digest SHA-256, for ids
 */
const makeCapTable_ = ({ kinds, digest }) =>
  freeze({
    /** @param {unknown} swiss from the webkey's holder */
    lookup(swiss) {
      if (typeof swiss !== 'string' || !swiss) throw Error('no such webkey');
      const id = webkeyId_(digest, swiss);
      for (const { sheetName, sheet, revive } of kinds) {
        if (!sheet) continue;
        const { rows, col } = readTable_(sheet, sheetName);
        const row = rows.find(r => r[col('id')] === id);
        if (!row) continue;
        const cap = revive(name => row[col(name)], id);
        if (cap) return cap;
        break;
      }
      throw Error('no such webkey');
    },
  });

/**
 * For the owner: give rows of a kind's sheet webkeys.
 *
 * @param {object} powers
 * @param {WebkeysSheet | null} powers.sheet
 * @param {string} powers.sheetName
 * @param {(s: string) => number[]} powers.digest SHA-256, for ids
 * @param {() => string} powers.random a new swiss number
 * @param {() => Date} powers.now
 * @param {(field: (name: string) => unknown, rowNum: number) => Record<string, string>} powers.prepare
 *   checks a row for its kind, and says what else to fill in
 */
const makeMinter_ = ({ sheet, sheetName, digest, random, now, prepare }) => {
  if (!sheet) throw Error(`no ${sheetName} sheet`);
  return freeze({
    /**
     * give a row that's ready (and has no id yet) an id; the swiss number
     * is the webkey's secret, so it's not kept
     * @param {number} rowNum 1-based, as in the sheet
     */
    mint(rowNum) {
      const { rows, col } = readTable_(sheet, sheetName);
      const row = rowNum >= 2 ? rows[rowNum - 2] : undefined;
      if (!row) throw Error(`row ${rowNum}: not a ${sheetName} row`);
      const cells = prepare(name => row[col(name)], rowNum);
      if (row[col('id')]) throw Error(`row ${rowNum} has a webkey; clear its id to make a new one`);
      const swiss = random();
      for (const [name, value] of Object.entries(cells)) sheet.getRange(rowNum, col(name) + 1).setValue(value);
      sheet.getRange(rowNum, col('id') + 1).setValue(webkeyId_(digest, swiss));
      sheet.getRange(rowNum, col('created') + 1).setValue(now()); // a Date: Sheets stores a date-time, not text
      return { swiss };
    },
  });
};

/**
 * Call one of an object's own methods, as a webkey's holder asks.
 *
 * @param {object} obj
 * @param {unknown} method from the webkey's holder
 * @param {unknown} args from the webkey's holder
 */
const invoke_ = (obj, method, args) => {
  if (typeof method !== 'string' || !hasOwn_(obj, method)) throw Error(`no such method: ${String(method)}`);
  if (!Array.isArray(args)) throw Error('args: not an array');
  const methods = /** @type {Record<string, (...args: unknown[]) => unknown>} */ (obj);
  return methods[method](...args);
};

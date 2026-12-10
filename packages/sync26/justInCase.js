/**
 * @file Share a folder if owner is not available to keep it confidential.
 * aka make a [Dead man's switch](https://en.wikipedia.org/wiki/Dead_man%27s_switch).
 *
 * Usage:
 *  - make a menu item for shareJustInCase.
 *  - for monitoring, see justInCaseHeartbeat and README.md.
 *  - make a Triggers sheet with the following columns:
 *
 * @typedef {{
 *   status: boolean;
 *   deadline: Date;
 *   folder: GoogleAppsScript.Drive.Folder; // rich text linked to a GDrive folder
 *   viewersToAdd: string; // comma-separated email addresses
 *   viewers?: string;
 *   note?: 'Disabled' | 'Ready' | 'Pending' | 'Triggered';
 *   triggeredAt?: Date;
 * }} FolderTriggerDetail
 *
 * requires {@link sheetTools.js}
 */
// @ts-check

// import { getHeading, getRowRecord } from './sheetTools.js';

// NonNullish: see syncSvc.js (Apps Script files share one global scope)

/**
 * Add an emailAddress to the viewers of a folder.
 *
 * @param {{ emailAddress: string } & (HasFolder | HasFolderId)} io
 *
 * @typedef {object} HasFolder
 * @property {GoogleAppsScript.Drive.Folder} folder
 * @property {string} [folderId] ignored
 *
 * @typedef {object} HasFolderId
 * @property {string} folderId only used if folder is not present
 * @property {GoogleAppsScript.Drive.Folder} [folder]
 */
function shareFolder(io) {
  const {
    folderId,
    folder = DriveApp.getFolderById(NonNullish(folderId)),
    emailAddress, // TODO: default to fail
  } = io;

  console.log('adding viewer to folder', {
    emailAddress,
    folder: folder.getName(),
    folderId,
  });
  folder.addViewer(emailAddress);
}

function shareFolderTest(io = {}) {
  const {
    doc = SpreadsheetApp.getActive(),
    sheetName = 'Triggers',
    sheet = doc.getSheetByName(sheetName),
    row = 2,
  } = io;

  const hd = getHeading(sheet);
  const detail = getRowRecord(sheet, row, hd);
  const folderCol = hd.indexOf('folder') + 1;
  const { folderId } = getFolderId(sheet.getRange(row, folderCol));
  if (!folderId) throw Error('missing folder');
  const emailAddress = detail.viewersToAdd; // assume just 1 for initial test
  shareFolder({ folderId, emailAddress });
}

/** @param {GoogleAppsScript.Spreadsheet.Range} range */
function getFolderId(range) {
  const url = range?.getRichTextValue()?.getLinkUrl();
  if (!url) return {};
  const folderId = url.split('/').at(-1);
  return { url, folderId };
}

/**
 * Evaluate folder deadlines and, if any are pending, create a
 * [trigger](https://developers.google.com/apps-script/guides/triggers/installable)
 * to run `onSharingTrigger`.
 *
 * @param {object} io
 * @param {string} [io.sheetName]
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} [io.doc]
 * @param {GoogleAppsScript.Spreadsheet.Sheet} [io.sheet]
 * @param {() => Date} [io.clock]
 * @param {typeof DriveApp.getFolderById} [io.getFolderById]
 * @param {typeof ScriptApp.newTrigger} [io.newTrigger]
 */
function shareJustInCase(io = {}) {
  const {
    sheetName = 'Triggers',
    doc = SpreadsheetApp.getActive(),
    sheet = NonNullish(doc.getSheetByName(sheetName)),
    clock = () => new Date(),
    getFolderById = id => DriveApp.getFolderById(id),
  } = io;

  deleteSharingTriggers(); // XXX pass ScriptApp.getProjectTriggers

  const hd = getHeading(sheet);
  /** @param {string} colName */
  const getCell = colName => {
    const colNum = hd.indexOf(colName) + 1;
    /** @param {number} row */
    return row => sheet.getRange(row, colNum, 1, 1);
  };
  /** @type {Date | undefined} */
  let firstDeadline;
  for (let row = sheet.getLastRow(); row > 1; row -= 1) {
    const detail = /** @type {FolderTriggerDetail} */ (
      getRowRecord(sheet, row, hd)
    );

    const { folderId } = getFolderId(getCell('folder')(row));
    if (!folderId) continue;
    const folder = getFolderById(folderId);

    getCell('viewers')(row).setValue(
      folder
        .getViewers()
        .map(u => u.getEmail())
        .join(', '),
    );

    const note = detail.status
      ? clock() >= detail.deadline
        ? 'Ready'
        : 'Pending'
      : 'Disabled';
    console.log({ ...detail, note });
    // TODO: consider a row proxy so we can do rowRecord.note = 'Off';
    getCell('note')(row).setValue(note);
    if (note !== 'Pending') continue;

    const { deadline } = detail;
    if (
      firstDeadline === undefined ||
      deadline.getTime() < firstDeadline.getTime()
    ) {
      firstDeadline = deadline;
      // TODO: capture row; highlight it?
    }
  }
  if (!firstDeadline) return;

  const { newTrigger = (...args) => ScriptApp.newTrigger(...args) } = io;
  const trigger = newTrigger('onSharingTrigger')
    .timeBased()
    .at(firstDeadline)
    .create();
  const triggerId = trigger.getUniqueId();
  console.log('created trigger', { triggerId, at: firstDeadline });
}

function onSharingTrigger(io = {}) {
  const {
    sheetName = 'Triggers',
    doc = SpreadsheetApp.getActive(),
    sheet = doc.getSheetByName(sheetName),
    clock = () => new Date(),
    current = clock(),
    getFolderById = id => DriveApp.getFolderById(id),
  } = io;

  console.log('onSharingTrigger', current);

  const hd = getHeading(sheet);
  const getCell = colName => {
    const colNum = hd.indexOf(colName) + 1;
    return row => sheet.getRange(row, colNum, 1, 1);
  };
  for (let row = sheet.getLastRow(); row > 1; row -= 1) {
    const detail = getRowRecord(sheet, row, hd);

    const { folderId } = getFolderId(getCell('folder')(row));
    if (!folderId) continue;
    const folder = getFolderById(folderId);

    const note = detail.status
      ? current >= detail.deadline
        ? 'Ready'
        : 'Pending'
      : 'Disabled';
    console.log({ note, ...detail });
    getCell('note')(row).setValue(note);
    if (note !== 'Ready') continue;

    const viewersToAdd = detail.viewersToAdd
      .split(',')
      .map(addr => addr.trim());
    for (const emailAddress of viewersToAdd) {
      shareFolder({ folder, emailAddress });
    }
    const viewersPost = [
      ...new Set([
        ...folder.getViewers().map(u => u.getEmail()),
        ...viewersToAdd,
      ]),
    ];
    getCell('viewers')(row).setValue(viewersPost.join(', '));
    getCell('note')(row).setValue(`Shared`);
    getCell('triggeredAt')(row).setValue(current);
  }
}

/**
 * Delete onSharingTrigger triggers, leaving others (e.g. the heartbeat).
 */
function deleteSharingTriggers() {
  for (const trigger of ScriptApp.getProjectTriggers()) {
    if (trigger.getHandlerFunction() !== 'onSharingTrigger') continue;
    console.log('deleting trigger', trigger.getUniqueId());
    ScriptApp.deleteTrigger(trigger);
  }
}

/**
 * What's wrong with the switch, if anything. Messages name rows, not
 * folders or people: they go to healthchecks.io.
 *
 * @param {Array<{ row: number } & Partial<FolderTriggerDetail>>} details
 * @param {string[]} handlers handler functions of the project's triggers
 * @param {Date} now
 * @returns {string[]}
 */
const justInCaseProblems = (details, handlers, now) => {
  /** @type {(x: unknown) => x is Date} */
  const isDate = x => Object.prototype.toString.call(x) === '[object Date]';
  const problems = [];
  const live = details.filter(d => d.status);
  for (const { row, deadline, triggeredAt } of live) {
    if (!isDate(deadline)) {
      problems.push(`row ${row}: deadline is not a date`);
    } else if (now >= deadline && !triggeredAt) {
      problems.push(`row ${row}: deadline passed, not shared`);
    }
  }
  const pending = live.filter(
    d => isDate(d.deadline) && now < d.deadline,
  );
  if (pending.length && !handlers.includes('onSharingTrigger')) {
    problems.push(`${pending.length} pending row(s), no onSharingTrigger`);
  }
  return problems;
};

/**
 * Report to healthchecks.io that the switch is armed, or what's wrong.
 * If the project fails to load (as after the 2026-11-12 push), no ping
 * arrives, and healthchecks.io alerts on that too.
 *
 * Setup: Script Property HC_PING_URL; run installHeartbeat() once.
 *
 * @param {object} io
 * @param {string} [io.sheetName]
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} [io.doc]
 * @param {() => Date} [io.clock]
 * @param {() => string[]} [io.getHandlers]
 * @param {string | null} [io.pingUrl]
 * @param {(url: string, body?: string) => void} [io.ping]
 */
function justInCaseHeartbeat(io = {}) {
  const {
    sheetName = 'Triggers',
    doc = SpreadsheetApp.getActive(),
    clock = () => new Date(),
    getHandlers = () =>
      ScriptApp.getProjectTriggers().map(t => t.getHandlerFunction()),
    pingUrl = PropertiesService.getScriptProperties().getProperty(
      'HC_PING_URL',
    ),
    ping = (url, body) =>
      void UrlFetchApp.fetch(url, { method: 'post', payload: body || '' }),
  } = io;
  const url = NonNullish(pingUrl, 'Script Property HC_PING_URL not set');

  let problems;
  try {
    const sheet = NonNullish(doc.getSheetByName(sheetName));
    const hd = getHeading(sheet);
    const details = [];
    for (let row = sheet.getLastRow(); row > 1; row -= 1) {
      details.push({ row, ...getRowRecord(sheet, row, hd) });
    }
    problems = justInCaseProblems(details, getHandlers(), clock());
  } catch (err) {
    ping(`${url}/fail`, `heartbeat threw: ${err}`);
    throw err;
  }
  if (problems.length) {
    console.warn('justInCase problems', problems);
    ping(`${url}/fail`, problems.join('\n'));
    return;
  }
  ping(url);
}

/**
 * Run once from the editor: a justInCaseHeartbeat trigger every 6 hours.
 */
function installHeartbeat() {
  const handler = 'justInCaseHeartbeat';
  const has = ScriptApp.getProjectTriggers().some(
    t => t.getHandlerFunction() === handler,
  );
  if (has) return;
  ScriptApp.newTrigger(handler).timeBased().everyHours(6).create();
}

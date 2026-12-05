// @ts-check
/** @file The owner's side: a Webkeys menu in the spreadsheet this script is bound to. */

/**
 * @param {unknown} _e
 * @param {{ ui?: GoogleAppsScript.Base.Ui }} io
 */
function onOpen(_e, { ui = SpreadsheetApp.getUi() } = {}) {
  ui.createMenu('Webkeys')
    .addItem('Share the selected row with a guest', 'shareSelectedRow')
    .addItem('Mint webkey for selected row', 'mintSelectedRow')
    .addItem('Set up Calendars sheet', 'setupCalendars')
    .addToUi();
}

/**
 * Give the selected row of the Webkeys or Calendars sheet a webkey, to
 * copy or download, never shown: a robot drawn from the row's id says
 * which it is. Without a Webkeys sheet, make one.
 *
 * @param {unknown} _nonce
 * @param {object} io
 * @param {GoogleAppsScript.Base.Ui} [io.ui]
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} [io.doc]
 * @param {GoogleAppsScript.Utilities.Utilities} [io.utilities]
 * @param {(s: string) => number[]} [io.digest]
 * @param {() => string} [io.random]
 * @param {() => Date} [io.now]
 * @param {GoogleAppsScript.Properties.Properties} [io.props]
 * @param {string | null} [io.webAppUrl] the deployment's /exec URL; not
 *   ScriptApp.getService().getUrl(), which can name another deployment
 * @param {GoogleAppsScript.HTML.HtmlService} [io.html]
 */
function mintSelectedRow(_nonce, {
  ui = SpreadsheetApp.getUi(),
  doc = SpreadsheetApp.getActive(),
  utilities = Utilities,
  digest = s => utilities.computeDigest(utilities.DigestAlgorithm.SHA_256, s, utilities.Charset.UTF_8),
  random = () => (utilities.getUuid() + utilities.getUuid()).replace(/-/g, ''), // v4 UUIDs: 244 random bits
  now = () => new Date(),
  props = PropertiesService.getScriptProperties(),
  webAppUrl = props.getProperty('webAppUrl'),
  html = HtmlService,
} = {}) {
  asOwner_();
  if (!webAppUrl) throw Error("Set script property webAppUrl to the deployment's /exec URL.");
  if (!doc.getSheetByName(WEBKEYS.sheetName)) {
    doc.insertSheet(WEBKEYS.sheetName).appendRow([...WEBKEYS.hd]);
    ui.alert(`Made a ${WEBKEYS.sheetName} sheet. Put a Gmail query and a note in a row, select it, and mint again.`);
    return;
  }
  const { sheet, sheetName, rowNum, prepare } = selectedGrant_(doc);
  props.setProperty('spreadsheet', doc.getId()); // where the web app finds the table
  const minter = makeMinter_({ sheet, sheetName, digest, random, now, prepare });
  const { swiss } = minter.mint(rowNum);
  showSecret_({ ui, html, digest, webAppUrl, swiss, what: 'webkey' });
}

/**
 * Share the selected row of the Webkeys or Calendars sheet with a guest
 * (an agent's holder, say), under a name the guest sees it as. A guest
 * who hasn't accepted yet gets an invitation, to copy or download, never
 * shown; one who has sees the new name in their list. A row without an
 * id gets one, with no webkey of its own.
 *
 * @param {unknown} _nonce
 * @param {object} io
 * @param {GoogleAppsScript.Base.Ui} [io.ui]
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} [io.doc]
 * @param {GoogleAppsScript.Utilities.Utilities} [io.utilities]
 * @param {(s: string) => number[]} [io.digest]
 * @param {() => string} [io.random]
 * @param {() => Date} [io.now]
 * @param {GoogleAppsScript.Properties.Properties} [io.props]
 * @param {string | null} [io.webAppUrl] as for mintSelectedRow
 * @param {GoogleAppsScript.HTML.HtmlService} [io.html]
 */
function shareSelectedRow(_nonce, {
  ui = SpreadsheetApp.getUi(),
  doc = SpreadsheetApp.getActive(),
  utilities = Utilities,
  digest = s => utilities.computeDigest(utilities.DigestAlgorithm.SHA_256, s, utilities.Charset.UTF_8),
  random = () => (utilities.getUuid() + utilities.getUuid()).replace(/-/g, ''), // v4 UUIDs: 244 random bits
  now = () => new Date(),
  props = PropertiesService.getScriptProperties(),
  webAppUrl = props.getProperty('webAppUrl'),
  html = HtmlService,
} = {}) {
  asOwner_();
  if (!webAppUrl) throw Error("Set script property webAppUrl to the deployment's /exec URL.");
  // first, so the sheets are there (Calls, for one) even if you cancel
  for (const table of [GUESTS, SHARES, INVITATIONS, CALLS]) ensureSheet_(doc, table);
  const { sheet, sheetName, rowNum, prepare } = selectedGrant_(doc);
  /** @param {string} question */
  const ask = question => {
    const it = ui.prompt('Share', question, ui.ButtonSet.OK_CANCEL);
    return it.getSelectedButton() === ui.Button.OK ? it.getResponseText().trim() : null;
  };
  const guest = ask('With which guest? (a name: lowercase letters, digits, -)');
  if (!guest) return;
  const name = ask(`What does ${guest} see it as? (a name, such as projects)`);
  if (!name) return;
  const daysText = ask('For how many days? (blank: until revoked)');
  if (daysText === null) return;
  const days = daysOf_(daysText);
  /** @param {string} s */
  const rowsSheet = s => {
    const it = doc.getSheetByName(s);
    if (!it) throw Error(`no ${s} sheet`);
    return it;
  };
  props.setProperty('spreadsheet', doc.getId());
  const grant = makeMinter_({ sheet, sheetName, digest, random, now, prepare }).grantId(rowNum);
  const { rows, col } = readTable_(sheet, sheetName);
  const note = String(rows[rowNum - 2][col('note')]);
  const host = makeHost_({
    guests: rowsSheet(GUESTS.sheetName),
    shares: rowsSheet(SHARES.sheetName),
    invitations: rowsSheet(INVITATIONS.sheetName),
    digest,
    random,
    now,
  });
  const { accepted, swiss } = host.share({ guest, name, grant, days, note });
  if (accepted || !swiss) {
    ui.alert(`Shared: ${guest} sees it as ${name}.`);
    return;
  }
  showSecret_({ ui, html, digest, webAppUrl, swiss, what: 'invitation' });
}

/**
 * The one selected row of the Webkeys or Calendars sheet, and how to
 * check it before it gets an id.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} doc
 */
const selectedGrant_ = doc => {
  const selected = doc.getActiveRange();
  const sheetName = selected ? selected.getSheet().getName() : '';
  const prepare =
    sheetName === WEBKEYS.sheetName ? mailPrepare_
    : sheetName === CALENDARS.sheetName ? calendarPrepare_(doc.getSheetByName(CALENDAR_LIST.sheetName))
    : null;
  if (!selected || !prepare || selected.getNumRows() !== 1) {
    throw Error(`Select one row of the ${WEBKEYS.sheetName} or ${CALENDARS.sheetName} sheet.`);
  }
  return { sheet: selected.getSheet(), sheetName, rowNum: selected.getRow(), prepare };
};

/**
 * The dialog that hands over a secret: copy or download, never shown; a
 * robot drawn from its id says which it is.
 * @param {object} it
 * @param {GoogleAppsScript.Base.Ui} it.ui
 * @param {GoogleAppsScript.HTML.HtmlService} it.html
 * @param {(s: string) => number[]} it.digest
 * @param {string} it.webAppUrl
 * @param {string} it.swiss
 * @param {'webkey' | 'invitation'} it.what
 */
const showSecret_ = ({ ui, html, digest, webAppUrl, swiss, what }) => {
  const page = html.createTemplateFromFile('mint');
  page.webkey = `${webAppUrl}#s=${swiss}`;
  page.base = webAppUrl;
  page.id = webkeyId_(digest, swiss);
  page.what = what;
  page.hashicon = html.createHtmlOutputFromFile('hashicon').getContent();
  ui.showModalDialog(page.evaluate().setWidth(520).setHeight(200), what === 'webkey' ? 'Webkey' : 'Invitation');
};

/**
 * List my calendars in the Calendar list sheet, and make the Calendars
 * sheet (a drop-down of those names, and checkboxes) and the Log sheet,
 * if they're missing. Run it again to list calendars made since; that
 * leaves the Calendars rows as they are.
 *
 * @param {unknown} _nonce
 * @param {object} io
 * @param {GoogleAppsScript.Base.Ui} [io.ui]
 * @param {GoogleAppsScript.Spreadsheet.SpreadsheetApp} [io.sheets]
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} [io.doc]
 * @param {CalendarLister} [io.calendar]
 */
function setupCalendars(_nonce, {
  ui = SpreadsheetApp.getUi(),
  sheets = SpreadsheetApp,
  doc = sheets.getActive(),
  calendar = Calendar,
} = {}) {
  asOwner_();
  const rows = calendarListRows_(calendar);
  const list = doc.getSheetByName(CALENDAR_LIST.sheetName) || doc.insertSheet(CALENDAR_LIST.sheetName);
  list.clearContents();
  list.getRange(1, 1, rows.length + 1, CALENDAR_LIST.hd.length).setValues([[...CALENDAR_LIST.hd], ...rows]);

  let cals = doc.getSheetByName(CALENDARS.sheetName);
  const made = !cals;
  if (!cals) {
    cals = doc.insertSheet(CALENDARS.sheetName);
    cals.appendRow([...CALENDARS.hd]);
  }
  const hd = cals.getRange(1, 1, 1, cals.getLastColumn()).getValues()[0];
  /** @param {string} name */
  const col = name => {
    const ix = hd.indexOf(name);
    if (ix < 0) throw Error(`${CALENDARS.sheetName}: no ${name} column`);
    return ix + 1;
  };
  const n = cals.getMaxRows() - 1;
  const names = list.getRange(2, 1, Math.max(rows.length, 1), 1);
  cals.getRange(2, col('calendar'), n, 1)
    .setDataValidation(sheets.newDataValidation().requireValueInRange(names, true).setAllowInvalid(false).build());
  if (made) {
    // insertCheckboxes unchecks every cell, so only on a new sheet
    cals.getRange(2, col('write'), n, 1).insertCheckboxes();
    cals.getRange(2, col('projects style'), n, 1).insertCheckboxes();
    cals.hideColumns(col('calendarId'));
  }
  if (!doc.getSheetByName(LOG.sheetName)) doc.insertSheet(LOG.sheetName).appendRow([...LOG.hd]);
  ui.alert(`Listed ${rows.length} calendars. In the ${CALENDARS.sheetName} sheet, pick a calendar in a row, select the row, and mint.`);
}

/**
 * Picking the Projects calendar in a Calendars row checks its projects
 * style. (A simple trigger; a visitor calling it by way of
 * google.script.run can pass data, not a Range, so it fails.)
 *
 * @param {GoogleAppsScript.Events.SheetsOnEdit} e
 */
function onEdit(e) {
  const range = e.range;
  if (range.getNumRows() !== 1 || range.getNumColumns() !== 1) return;
  const sheet = range.getSheet();
  if (sheet.getName() !== CALENDARS.sheetName) return;
  const hd = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  if (hd[range.getColumn() - 1] !== 'calendar' || range.getValue() !== CALENDARS.projects) return;
  const projects = hd.indexOf('projects style');
  if (projects >= 0) sheet.getRange(range.getRow(), projects + 1).setValue(true);
}

/**
 * Refuse anyone but the owner. Menu functions call this first, in their
 * bodies; see web.js for why not in a default.
 *
 * XXX This is an ACL check: a necessary evil, not a design choice.
 * Apps Script hands every global function whose name lacks a trailing _
 * to google.script.run, running as the owner, for anyone who can load
 * the web app. Every webkey carries the web app's URL, so that's every
 * webkey's holder, and with it the menu's authority to mint. A menu
 * should be reachable only by those who hold it; here, the only way left
 * is to ask who's calling. (Called that way, the active user is
 * anonymous, '', so it's not the owner.) The cure: the menu in a script
 * of its own, with no web app, so there's nothing to check.
 *
 * @param {object} io
 * @param {Pick<GoogleAppsScript.Base.Session, 'getActiveUser' | 'getEffectiveUser'>} [io.session]
 */
function asOwner_({ session = Session } = {}) {
  const me = session.getEffectiveUser().getEmail();
  if (!me || session.getActiveUser().getEmail() !== me) throw Error('owner only');
}

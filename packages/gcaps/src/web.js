// @ts-check
/**
 * @file The web app's entry points, and where its authority comes from.
 *
 * Any visitor can call a global function whose name doesn't end in _, by
 * way of google.script.run, running as the owner. A visitor can pass data
 * but not functions, so it can't supply authority through the io
 * defaults below; and a check never goes in a default, since a caller who
 * passes that argument skips it. These defaults are the only code that
 * names Apps Script's globals (ambient authority).
 */

/**
 * A page that reads its webkey from the fragment and lists the threads;
 * without one, a box to paste a webkey into, unseen, and check its robot.
 */
function doGet() {
  const page = HtmlService.createTemplateFromFile('page');
  page.hashicon = HtmlService.createHtmlOutputFromFile('hashicon').getContent();
  return page.evaluate().setTitle('Mail query');
}

/**
 * POST { s, path, method, args } (as text/plain; the response comes by
 * way of a redirect) and get { ok } or { error }. path, if given, names
 * what to call from what s designates: ['projects'] from a guest's
 * channel.
 *
 * @param {GoogleAppsScript.Events.DoPost} e
 * @param {Parameters<typeof webCapTable_>[0]} [io]
 */
function doPost(e, io) {
  let reply;
  try {
    const { s, path, method, args = [] } = JSON.parse(e.postData.contents);
    reply = { ok: invoke_(resolve_(webCapTable_(io).lookup(s), path), method, args) };
  } catch (err) {
    reply = { error: err instanceof Error ? err.message : String(err) };
  }
  return ContentService.createTextOutput(JSON.stringify(reply)).setMimeType(ContentService.MimeType.JSON);
}

/**
 * page.html's way in, by way of google.script.run: the same as doPost.
 *
 * @param {unknown} s
 * @param {unknown} method
 * @param {unknown} args
 * @param {Parameters<typeof webCapTable_>[0]} [io]
 */
function invoke(s, method, args, io) {
  return invoke_(webCapTable_(io).lookup(s), method, args || []);
}

/**
 * The capability table over the spreadsheet where mint was (script
 * property spreadsheet): Webkeys rows for mail, Calendars rows for
 * calendars, with what each reaches; Invitations rows, which
 * introduce guests; Guests rows, whose shares name grants. Private (its name ends
 * in _), so google.script.run can't call it.
 *
 * @param {object} io
 * @param {GoogleAppsScript.Utilities.Utilities} [io.utilities]
 * @param {(s: string) => number[]} [io.digest]
 * @param {(bytes: number[]) => string} [io.base64]
 * @param {() => string} [io.random] a new swiss number, for invitations and channels
 * @param {GoogleAppsScript.Properties.Properties} [io.props]
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} [io.doc]
 * @param {GmailReader} [io.gmail]
 * @param {CalendarEditor} [io.calendar]
 * @param {() => Date} [io.now]
 * @param {() => string} [io.today] YYYY-MM-DD in the script's time zone
 * @param {<T>(fn: () => T) => T} [io.withLock] one write at a time
 */
function webCapTable_({
  utilities = Utilities,
  digest = s => utilities.computeDigest(utilities.DigestAlgorithm.SHA_256, s, utilities.Charset.UTF_8),
  base64 = bytes => utilities.base64Encode(bytes),
  random = () => (utilities.getUuid() + utilities.getUuid()).replace(/-/g, ''), // v4 UUIDs: 244 random bits
  props = PropertiesService.getScriptProperties(),
  doc = SpreadsheetApp.openById(props.getProperty('spreadsheet') || ''),
  gmail = Gmail,
  calendar = Calendar,
  now = () => new Date(),
  today = () => utilities.formatDate(now(), Session.getScriptTimeZone(), 'yyyy-MM-dd'),
  withLock = fn => {
    const lock = LockService.getScriptLock();
    lock.waitLock(10000);
    try {
      return fn();
    } finally {
      lock.releaseLock();
    }
  },
} = {}) {
  const powers = { calendar, today, now, withLock, logSheet: doc.getSheetByName(LOG.sheetName) };
  /** @param {string} name */
  const sheet = name => doc.getSheetByName(name);
  return makeCapTable_({
    digest,
    sheets: [
      {
        sheetName: WEBKEYS.sheetName,
        sheet: sheet(WEBKEYS.sheetName),
        rowType: { revive: mailRevive_(query => makeMailQuery_({ gmail, base64 }, query)), describe: mailDescribe_ },
      },
      {
        sheetName: CALENDARS.sheetName,
        sheet: sheet(CALENDARS.sheetName),
        rowType: {
          revive: calendarRevive_(sheet(CALENDAR_LIST.sheetName), row => makeCalendarCap_(powers, row)),
          describe: calendarDescribe_,
        },
      },
      {
        sheetName: INVITATIONS.sheetName,
        sheet: sheet(INVITATIONS.sheetName),
        rowType: invitationRowType_({
          invitations: sheet(INVITATIONS.sheetName),
          guests: sheet(GUESTS.sheetName),
          shares: sheet(SHARES.sheetName),
          digest,
          random,
          now,
          withLock,
        }),
      },
      {
        sheetName: GUESTS.sheetName,
        sheet: sheet(GUESTS.sheetName),
        rowType: guestRowType_({ shares: sheet(SHARES.sheetName), calls: sheet(CALLS.sheetName), now }),
      },
    ],
  });
}

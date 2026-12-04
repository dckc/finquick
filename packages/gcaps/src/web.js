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

/** a page that reads its webkey from the fragment and lists the threads */
function doGet() {
  return HtmlService.createHtmlOutputFromFile('page').setTitle('Mail query');
}

/**
 * POST { s, method, args } (as text/plain; the response comes by way of
 * a redirect) and get { ok } or { error }.
 *
 * @param {GoogleAppsScript.Events.DoPost} e
 * @param {Parameters<typeof webCapTable_>[0]} [io]
 */
function doPost(e, io) {
  let reply;
  try {
    const { s, method, args = [] } = JSON.parse(e.postData.contents);
    reply = { ok: invoke_(webCapTable_(io).lookup(s), method, args) };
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
 * property spreadsheet): Webkeys rows, for mail. Private (its name ends
 * in _), so google.script.run can't call it.
 *
 * @param {object} io
 * @param {GoogleAppsScript.Utilities.Utilities} [io.utilities]
 * @param {(s: string) => number[]} [io.digest]
 * @param {(bytes: number[]) => string} [io.base64]
 * @param {GoogleAppsScript.Properties.Properties} [io.props]
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} [io.doc]
 * @param {GmailReader} [io.gmail]
 */
function webCapTable_({
  utilities = Utilities,
  digest = s => utilities.computeDigest(utilities.DigestAlgorithm.SHA_256, s, utilities.Charset.UTF_8),
  base64 = bytes => utilities.base64Encode(bytes),
  props = PropertiesService.getScriptProperties(),
  doc = SpreadsheetApp.openById(props.getProperty('spreadsheet') || ''),
  gmail = Gmail,
} = {}) {
  return makeCapTable_({
    digest,
    kinds: [
      {
        sheetName: WEBKEYS.sheetName,
        sheet: doc.getSheetByName(WEBKEYS.sheetName),
        revive: mailRevive_(query => makeMailQuery_({ gmail, base64 }, query)),
      },
    ],
  });
}

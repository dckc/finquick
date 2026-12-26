// @ts-check
/**
 * @file The mail page: open the list whose capability is the URL's fragment, show it newest
 * first, search it, and read a message, all decrypted here in the browser.
 */
import { openCap } from 'trover/src/chk.js';
import { parseList, mapLimit } from 'trover/src/list.js';
import { decodeWords, readMessage } from '../src/mime.js';
import { makeKeyring } from './keyring.js';
import { parseQuery, labelsMatch, needsFetch, messageMatches, sentDay } from '../src/search.js';

/** How many rows to show at a time. */
const PAGE = 100;
/** How many messages to fetch at once, searching bodies. */
const FETCHING = 8;

/** @typedef {import('trover/src/list.js').CapRow} CapRow */
/** @typedef {import('../src/mime.js').ReadMessage} ReadMessage */

/**
 * The display name of a From label, or its address if it has none.
 *
 * @param {string} from
 */
const nameOf = (from) => {
  const text = decodeWords(from);
  const m = /^\s*"?([^"<]*?)"?\s*<([^>]*)>/.exec(text);
  return m ? m[1] || m[2] : text;
};

/**
 * @template {HTMLElement} T
 * @param {Document} document
 * @param {string} id
 * @param {new () => T} kind
 * @returns {T}
 */
const byId = (document, id, kind) => {
  const el = document.getElementById(id);
  if (!(el instanceof kind)) throw Error(`#${id}: not a ${kind.name}`);
  return el;
};

/**
 * @param {object} powers
 * @param {Document} powers.document
 * @param {Location} powers.location
 * @param {Window} powers.window
 * @param {ReturnType<typeof makeKeyring>} powers.keyring
 * @param {typeof fetch} powers.fetch
 * @param {SubtleCrypto} powers.subtle
 * @param {(msg: unknown) => void} powers.log
 */
const main = async ({ document, location, window, keyring, fetch, subtle, log }) => {
  const el = {
    search: byId(document, 'search', HTMLFormElement),
    q: byId(document, 'q', HTMLInputElement),
    helpToggle: byId(document, 'help-toggle', HTMLButtonElement),
    help: byId(document, 'help', HTMLElement),
    open: byId(document, 'open', HTMLFormElement),
    openName: byId(document, 'open-name', HTMLInputElement),
    cap: byId(document, 'cap', HTMLInputElement),
    save: byId(document, 'save', HTMLFormElement),
    saveName: byId(document, 'save-name', HTMLInputElement),
    saveNo: byId(document, 'save-no', HTMLButtonElement),
    close: byId(document, 'close', HTMLButtonElement),
    status: byId(document, 'status', HTMLElement),
    list: byId(document, 'list', HTMLElement),
    rows: byId(document, 'rows', HTMLTableElement),
    more: byId(document, 'more', HTMLButtonElement),
    message: byId(document, 'message', HTMLElement),
    back: byId(document, 'back', HTMLButtonElement),
    original: byId(document, 'original', HTMLButtonElement),
    subject: byId(document, 'm-subject', HTMLElement),
    headers: byId(document, 'm-headers', HTMLElement),
    body: byId(document, 'm-body', HTMLElement),
  };

  /** @param {string} text @param {boolean} [error] */
  const status = (text, error = false) => {
    el.status.textContent = text;
    el.status.classList.toggle('error', error);
  };

  el.helpToggle.addEventListener('click', () => {
    el.help.hidden = !el.help.hidden;
    el.helpToggle.setAttribute('aria-expanded', String(!el.help.hidden));
  });

  const taken = await keyring.take();
  if (!taken) {
    el.open.hidden = false;
    el.search.hidden = true;
    el.open.addEventListener('submit', (e) => {
      e.preventDefault();
      keyring.keep(el.cap.value.trim());
      // Where the browser can't be asked to store it, submitting the form lets its password
      // manager offer to.
      keyring.remember(el.openName.value.trim(), el.cap.value.trim())
        .catch(log)
        .finally(() => location.reload());
    });
    return;
  }
  const { cap, fresh } = taken;
  // A capability arriving in the URL later (a link followed in this tab) opens that list.
  window.addEventListener('hashchange', () => location.reload());
  el.close.hidden = false;
  el.close.addEventListener('click', () => {
    keyring.forget().catch(log).finally(() => location.reload());
  });
  if (fresh && keyring.canRemember) {
    el.save.hidden = false;
    el.save.addEventListener('submit', (e) => {
      e.preventDefault();
      el.save.hidden = true;
      keyring.remember(el.saveName.value.trim(), cap).catch((err) => {
        log(err);
        status(`Couldn't save it: ${err.message ?? err}`, true);
      });
    });
    el.saveNo.addEventListener('click', () => {
      el.save.hidden = true;
    });
  }

  /** @param {string} name */
  const getObject = async (name) => {
    const res = await fetch(`o/${name}`);
    if (!res.ok) throw Error(`${name}: ${res.status} ${res.statusText}`);
    return new Uint8Array(await res.arrayBuffer());
  };

  status('Opening the list…');
  const list = parseList(new TextDecoder().decode(await openCap(subtle, cap, getObject)));
  // Last first, each object once, however many times the archive filed it. An archive lists
  // mail as it arrived, so this is newest first, as received: Date headers can't be trusted for
  // that (spam dated years ahead would top the list).
  const seen = new Set();
  const rows = list.rows.filter(({ cap: c }) => !seen.has(c) && seen.add(c)).reverse();

  /** @type {Map<string, Promise<Uint8Array<ArrayBuffer>>>} */
  const fetched = new Map();
  /** @param {CapRow} row */
  const fetchRow = (row) => {
    let p = fetched.get(row.cap);
    if (!p) {
      p = openCap(subtle, row.cap, getObject);
      fetched.set(row.cap, p);
      p.catch(() => fetched.delete(row.cap));
    }
    return p;
  };

  /** @type {CapRow[]} */
  let shown = [];
  const tbody = el.rows.tBodies[0];

  /** @param {CapRow[]} more */
  const appendRows = (more) => {
    for (const row of more) {
      const tr = document.createElement('tr');
      tr.tabIndex = 0;
      for (const [cls, text] of [['from', nameOf(row.labels.from ?? '')], ['subject', decodeWords(row.labels.subject ?? '')], ['date', sentDay(row)]]) {
        const td = document.createElement('td');
        td.className = cls;
        td.textContent = text;
        td.title = text;
        tr.append(td);
      }
      const open = () => showMessage(row).catch((err) => { log(err); status(String(err), true); });
      tr.addEventListener('click', open);
      tr.addEventListener('keydown', (e) => e.key === 'Enter' && open());
      tbody.append(tr);
    }
  };

  /** @param {CapRow[]} results */
  const showResults = (results) => {
    shown = results;
    tbody.replaceChildren();
    appendRows(results.slice(0, PAGE));
    el.more.hidden = results.length <= PAGE;
  };
  el.more.addEventListener('click', () => {
    const n = tbody.rows.length;
    appendRows(shown.slice(n, n + PAGE));
    el.more.hidden = shown.length <= n + PAGE;
  });

  /** A search's number, so that a newer one stops an older one's fetching. */
  let generation = 0;

  /** @param {string} text */
  const search = async (text) => {
    const mine = ++generation;
    const q = parseQuery(text, list.columns);
    if (q.errors.length) return status(q.errors.join('; '), true);
    const byLabel = rows.filter((row) => labelsMatch(row, q));
    if (!needsFetch(q)) {
      showResults(byLabel);
      return status(text.trim() ? `${byLabel.length} of ${rows.length} messages` : `${rows.length} messages, newest first`);
    }
    /** @type {CapRow[]} */
    const found = [];
    showResults(found);
    let done = 0;
    await mapLimit(byLabel, FETCHING, async (row) => {
      if (mine !== generation) return;
      const message = readMessage(await fetchRow(row));
      if (mine !== generation) return;
      done += 1;
      if (messageMatches(message, q)) {
        found.push(row);
        // Keep newest first as results arrive out of order.
        found.sort((a, b) => byLabel.indexOf(a) - byLabel.indexOf(b));
        if (tbody.rows.length < PAGE) showResults(found);
        else el.more.hidden = false;
      }
      status(`${found.length} found; searched ${done} of ${byLabel.length} messages…`);
    });
    if (mine === generation) status(`${found.length} found in ${byLabel.length} messages`);
  };

  /** @param {CapRow} row */
  const showMessage = async (row) => {
    status('Opening…');
    const bytes = await fetchRow(row);
    const { headers, type, text } = readMessage(bytes);
    el.subject.textContent = headers.subject ?? '(no subject)';
    el.headers.replaceChildren();
    for (const name of ['from', 'to', 'cc', 'date', 'message-id']) {
      if (!headers[name]) continue;
      const dt = document.createElement('dt');
      dt.textContent = name;
      const dd = document.createElement('dd');
      dd.textContent = headers[name];
      el.headers.append(dt, dd);
    }
    // HTML mail is shown as its text: parsed, never rendered, so nothing in it runs or loads.
    const readable = type === 'text/html'
      ? new DOMParser().parseFromString(text, 'text/html').body.textContent ?? ''
      : text;
    el.body.textContent = readable || '(no text part)';
    let raw = false;
    el.original.textContent = 'Show original';
    el.original.onclick = () => {
      raw = !raw;
      el.body.textContent = raw ? new TextDecoder('windows-1252').decode(bytes) : readable;
      el.original.textContent = raw ? 'Show message' : 'Show original';
    };
    el.list.hidden = true;
    el.message.hidden = false;
    window.scrollTo(0, 0);
    status('');
  };

  let listScroll = 0;
  const back = () => {
    el.message.hidden = true;
    el.list.hidden = false;
    window.scrollTo(0, listScroll);
  };
  el.back.addEventListener('click', back);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !el.message.hidden) back();
  });
  el.list.addEventListener('click', () => {
    listScroll = window.scrollY;
  }, { capture: true });

  el.search.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!el.message.hidden) back();
    search(el.q.value).catch((err) => {
      log(err);
      status(String(err), true);
    });
  });

  await search('');
};

main({
  document,
  location,
  window,
  keyring: makeKeyring({
    location,
    history,
    session: sessionStorage,
    credentials: navigator.credentials,
    // TypeScript's DOM types leave PasswordCredential out; it's Chromium's alone.
    PasswordCredential: /** @type {{ PasswordCredential?: import('./keyring.js').PasswordCredentialCtor }} */ (
      /** @type {unknown} */ (window)
    ).PasswordCredential,
  }),
  fetch: (...args) => fetch(...args),
  subtle: crypto.subtle,
  log: (msg) => console.error(msg),
}).catch((err) => {
  console.error(err);
  const s = document.getElementById('status');
  if (s) {
    s.textContent = `Couldn't open the list: ${err.message ?? err}`;
    s.classList.add('error');
  }
});

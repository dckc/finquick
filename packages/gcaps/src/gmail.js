// @ts-check
/**
 * @file The mail kind of grant: the threads its row's Gmail query finds. See CONTRIBUTING.md.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Mail grants (named before grants were reached only by guests): a row's
 * Gmail query says which threads it shows. Editing the query steers it;
 * clearing the query, or the id, stops it.
 */
const WEBKEYS = freeze({ sheetName: 'Webkeys', hd: freeze(['id', 'query', 'note', 'created']) });

const MAX_THREADS = 100;

const HEADERS = ['Date', 'From', 'To', 'Cc', 'Subject', 'Message-ID'];

const REFINE = freeze({
  maxLength: 200,
  // Gmail operators a refinement may use; not in:, which can widen
  operators: freeze([
    'from', 'to', 'cc', 'bcc', 'deliveredto', 'list', 'subject', 'label', 'category', 'is', 'has',
    'filename', 'after', 'before', 'older', 'newer', 'older_than', 'newer_than', 'size', 'larger',
    'smaller', 'rfc822msgid',
  ]),
  // Gmail leaves spam and trash out unless a query asks for them
  scopes: freeze(['spam', 'trash', 'anywhere']),
  // a word, a "phrase", or operator:value, each maybe negated with -
  term: String.raw`(-?)(?:([A-Za-z_]+):)?("[^":(){}|]*"|[^\s"():{}|]+)(?:\s+|$)`,
  connective: /(^|[\s"-])(OR|AND|AROUND)(?=$|[\s"])/i,
});

/**
 * A query narrower than base: base, and terms that must all match too.
 *
 * Gmail's query grammar isn't specified, so rather than trust how it
 * groups free text, a refinement gets only plain terms: words,
 * "phrases", and operator:value (maybe negated with -). No ( ) { } |,
 * no OR, AND or AROUND, no colon but an operator's, and no operator
 * that can widen Gmail's default scope (in:, or label: or is: spam,
 * trash, anywhere).
 *
 * @param {string} base the row's query, from the owner
 * @param {unknown} refine from the webkey's holder
 */
const refineQuery_ = (base, refine) => {
  if (refine === undefined) return base;
  if (typeof refine !== 'string') throw Error('refine: not a string');
  if (refine.length > REFINE.maxLength) throw Error(`refine: longer than ${REFINE.maxLength}`);
  if (REFINE.connective.test(refine)) throw Error('refine: no OR, AND, AROUND');
  const text = refine.trim();
  const term = new RegExp(REFINE.term, 'y');
  const terms = [];
  while (term.lastIndex < text.length) {
    const at = term.lastIndex;
    const m = term.exec(text);
    if (!m) throw Error(`refine: can't use ${JSON.stringify(text.slice(at, at + 20))}`);
    const [, neg, op, value] = m;
    if (op) {
      const name = op.toLowerCase();
      if (!REFINE.operators.includes(name)) throw Error(`refine: no ${name}: operator`);
      if (REFINE.scopes.includes(value.replace(/"/g, '').toLowerCase())) throw Error(`refine: no ${name}:${value}`);
    }
    terms.push(`${neg}${op ? `${op}:` : ''}${value}`);
  }
  return terms.length ? `(${base}) ${terms.join(' ')}` : base;
};

/** @param {GmailHeader[] | undefined} list */
const headerMap_ = list => Object.fromEntries((list || []).map(({ name, value }) => [name, value]));

/**
 * The threads a Gmail query finds, and their messages.
 *
 * @param {object} powers
 * @param {GmailReader} powers.gmail
 * @param {(bytes: number[]) => string} powers.base64
 * @param {string} query
 */
const makeMailQuery_ = ({ gmail, base64 }, query) => {
  /** @param {string} q */
  const search = q => {
    const { threads = [], nextPageToken } = gmail.Users.Threads.list('me', { q, maxResults: MAX_THREADS });
    return { ids: threads.map(t => t.id), more: !!nextPageToken };
  };

  return freeze({
    /**
     * the query, and the threads it finds
     * @param {unknown} [refine] more terms, from the webkey's holder; see refineQuery_
     */
    threads(refine) {
      const q = refineQuery_(query, refine);
      const { ids, more } = search(q);
      const threads = ids
        .map(id => gmail.Users.Threads.get('me', id, { format: 'metadata', metadataHeaders: HEADERS }))
        .map(t => ({
          id: t.id,
          messages: t.messages.map(m => {
            const h = headerMap_(m.payload && m.payload.headers);
            return {
              id: m.id,
              date: h.Date,
              from: h.From,
              to: h.To,
              cc: h.Cc,
              subject: h.Subject,
              messageId: h['Message-ID'],
            };
          }),
        }));
      return { query: q, threads, more };
    },

    /**
     * one message as RFC 822 (base64), if its thread is one threads(refine) shows
     * @param {unknown} id from the webkey's holder
     * @param {unknown} [refine] from the webkey's holder
     */
    raw(id, refine) {
      if (typeof id !== 'string') throw Error('id: not a string');
      const q = refineQuery_(query, refine);
      const { threadId, raw } = gmail.Users.Messages.get('me', id, { format: 'raw' });
      if (!threadId || !search(q).ids.includes(threadId) || raw === undefined) throw Error(`not found: ${id}`);
      return { id, threadId, raw: typeof raw === 'string' ? raw : base64(raw) };
    },
  });
};

/**
 * A Webkeys row's authority: its query, if it has one.
 * @param {(query: string) => object} make
 * @returns {RowType_['revive']}
 */
const mailRevive_ = make => field => {
  const query = String(field('query')).trim();
  return query ? make(query) : null;
};

/**
 * For the minter: a Webkeys row needs a query.
 * @param {(name: string) => unknown} field
 * @param {number} rowNum
 * @returns {Record<string, string>}
 */
const mailPrepare_ = (field, rowNum) => {
  if (!String(field('query')).trim()) throw Error(`row ${rowNum}: no query`);
  return {};
};

/**
 * For an invitation's amount: what a Webkeys row reaches.
 * @param {(name: string) => unknown} field
 */
const mailDescribe_ = field => ({ kind: 'mail', query: String(field('query')).trim() });

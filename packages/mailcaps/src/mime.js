// @ts-check
/**
 * @file A message's headers and readable text, for showing and searching it.
 * @see {@link readMessage}
 */

const { freeze } = Object;

/**
 * Bytes as a string of one char per byte. (TextDecoder's 'latin1' is really windows-1252, which
 * maps 0x80–0x9f elsewhere, so it wouldn't round-trip.)
 *
 * @param {Uint8Array} bytes
 */
export const byteString = (bytes) => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return s;
};

/** @param {string} s one char per byte */
const bytesOf = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff);

/**
 * Bytes as text in a charset, falling back to windows-1252 (which decodes any byte) for a
 * charset this platform doesn't know.
 *
 * @param {Uint8Array} bytes
 * @param {string} charset
 */
const decodeText = (bytes, charset) => {
  try {
    return new TextDecoder(charset || 'us-ascii').decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
};

/** @param {string} s one char per byte */
const fromBase64 = (s) => {
  const clean = s.replace(/[^A-Za-z0-9+/]/g, '');
  // Padding back on, as atob wants it; a lone leftover character holds no whole byte.
  const whole = clean.length % 4 === 1 ? clean.slice(0, -1) : clean;
  try {
    return atob(whole.padEnd(Math.ceil(whole.length / 4) * 4, '='));
  } catch {
    return '';
  }
};

/** @param {string} s one char per byte @param {boolean} [underscores] as in an encoded word */
const fromQuotedPrintable = (s, underscores = false) =>
  (underscores ? s.replace(/_/g, ' ') : s)
    .replace(/=\r?\n/g, '')
    .replace(/=([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));

/**
 * Decode a header's encoded words, such as `=?iso-8859-1?Q?Andr=E9?=`. Adjacent words in one
 * charset are decoded together, since senders split multibyte characters across them.
 *
 * @param {string} value
 * @see https://www.rfc-editor.org/rfc/rfc2047 encoded words
 */
export const decodeWords = (value) => {
  const word = /=\?([^?*]+)(?:\*[^?]*)?\?([QqBb])\?([^?]*)\?=/g;
  let out = '';
  let last = 0;
  /** @type {{ charset: string, bytes: string } | undefined} */
  let run;
  const flush = () => {
    if (run) out += decodeText(bytesOf(run.bytes), run.charset);
    run = undefined;
  };
  for (const m of value.matchAll(word)) {
    const [, charset, enc, text] = m;
    const between = value.slice(last, m.index);
    const bytes = /b/i.test(enc) ? fromBase64(text) : fromQuotedPrintable(text, true);
    // Whitespace between two encoded words is not part of the text.
    if (run && /^\s*$/.test(between) && run.charset.toLowerCase() === charset.toLowerCase()) run.bytes += bytes;
    else {
      flush();
      if (!(last > 0 && /^\s*$/.test(between))) out += between;
      run = { charset, bytes };
    }
    last = m.index + m[0].length;
  }
  flush();
  return out + value.slice(last);
};

/**
 * @param {string} block a header block, one char per byte
 * @returns {Record<string, string>} each field's first value, by lowercase name, unfolded
 */
const parseHeaders = (block) => {
  /** @type {Record<string, string>} */
  const headers = {};
  for (const line of block.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) {
    const m = /^([!-9;-~]+):\s*(.*)$/.exec(line);
    if (m && !(m[1].toLowerCase() in headers)) headers[m[1].toLowerCase()] = m[2].trim();
  }
  return headers;
};

/**
 * @param {string} value a Content-Type
 * @returns {{ type: string, params: Record<string, string> }}
 */
const parseContentType = (value) => {
  const [type, ...rest] = value.split(';');
  /** @type {Record<string, string>} */
  const params = {};
  for (const p of rest) {
    const m = /^\s*([^=\s]+)\s*=\s*"?([^"]*)"?\s*$/.exec(p);
    if (m) params[m[1].toLowerCase()] = m[2];
  }
  return { type: (type.trim() || 'text/plain').toLowerCase(), params };
};

/** @param {string} raw one char per byte */
const splitEntity = (raw) => {
  const m = /\r?\n\r?\n/.exec(raw);
  return m ? { head: raw.slice(0, m.index), body: raw.slice(m.index + m[0].length) } : { head: raw, body: '' };
};

/**
 * The first part of an entity, depth first, of a type: text/plain before text/html.
 *
 * @param {string} raw an entity, one char per byte
 * @param {string} want
 * @param {number} depth
 * @returns {{ type: string, text: string } | undefined}
 */
const findPart = (raw, want, depth = 0) => {
  const { head, body } = splitEntity(raw);
  const headers = parseHeaders(head);
  const { type, params } = parseContentType(headers['content-type'] ?? 'text/plain');
  if (type.startsWith('multipart/') && params.boundary && depth < 8) {
    const delim = `--${params.boundary}`;
    // What follows the close delimiter is an epilogue, not a part.
    const close = body.indexOf(`\n${delim}--`);
    const inner = close >= 0 ? body.slice(0, close + 1) : body;
    const parts = inner.split(new RegExp(`^${delim.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[ \\t]*\\r?$\\n?`, 'm')).slice(1);
    for (const part of parts) {
      const found = findPart(part, want, depth + 1);
      if (found) return found;
    }
    return undefined;
  }
  if (type !== want) return undefined;
  const cte = (headers['content-transfer-encoding'] ?? '').toLowerCase();
  const bytes = cte === 'base64' ? fromBase64(body) : cte === 'quoted-printable' ? fromQuotedPrintable(body) : body;
  return { type, text: decodeText(bytesOf(bytes), params.charset ?? 'us-ascii') };
};

/**
 * @typedef {{ headers: Readonly<Record<string, string>>, type: string, text: string }} ReadMessage
 * headers: each field's first value, by lowercase name, with encoded words decoded; type: the
 * MIME type of `text`, text/plain or text/html, or '' if the message has neither.
 */

/**
 * A message's headers and its text: the first text/plain part, else the first text/html part,
 * decoded from its transfer encoding and charset.
 *
 * @param {Uint8Array} message
 * @returns {ReadMessage}
 * @see https://www.rfc-editor.org/rfc/rfc2045 MIME: transfer encodings
 * @see https://www.rfc-editor.org/rfc/rfc2046 MIME: multipart
 */
export const readMessage = (message) => {
  const raw = byteString(message).replace(/^From [^\n]*\n/, '');
  const { head } = splitEntity(raw);
  const headers = parseHeaders(head);
  for (const [name, value] of Object.entries(headers)) {
    // Header bytes that aren't encoded words are often UTF-8 in newer mail.
    let text = value;
    if (/[\x80-\xff]/.test(text)) {
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(bytesOf(text));
      } catch {
        text = new TextDecoder('windows-1252').decode(bytesOf(text));
      }
    }
    headers[name] = decodeWords(text);
  }
  const part = findPart(raw, 'text/plain') ?? findPart(raw, 'text/html');
  return freeze({ headers: freeze(headers), type: part?.type ?? '', text: part?.text ?? '' });
};

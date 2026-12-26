// @ts-check
/**
 * @file Messages as mbox entries, for mail readers such as mutt.
 * @see {@link mboxEntry}
 */

/**
 * Bytes as a string of one char per byte. (TextDecoder's 'latin1' is really windows-1252, which
 * maps 0x80–0x9f elsewhere, so it wouldn't round-trip.)
 *
 * @param {Uint8Array} bytes
 */
const byteString = (bytes) => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return s;
};

/**
 * One message as an mbox entry: its own `From ` line if it has one (as a message cut from an
 * mbox does), else a made-up one, then a blank line after. A message without a `From ` line came
 * from a Maildir or a single file, so `From ` at the start of its lines is quoted as `>From `,
 * as mboxrd does.
 *
 * @param {Uint8Array} message
 * @returns {Uint8Array}
 * @see https://www.loc.gov/preservation/digital/formats/fdd/fdd000385.shtml the mbox family, mboxrd among them
 */
export const mboxEntry = (message) => {
  // One char per byte and back, so 8-bit mail passes through unchanged.
  let text = byteString(message);
  if (!text.startsWith('From ')) {
    text = `From mailcaps Thu Jan  1 00:00:00 1970\n${text.replace(/^(>*From )/gm, '>$1')}`;
  }
  if (!text.endsWith('\n')) text += '\n';
  if (!text.endsWith('\n\n')) text += '\n';
  return Uint8Array.from(text, (c) => c.charCodeAt(0));
};

// @ts-check
/** @file Content-hash-keyed encryption: a message's read key is its capability. */

const { freeze } = Object;
const enc = new TextEncoder();

/** Prefix of a read capability's text form; the version of this format. */
export const CAP_PREFIX = 'mc1.';

/** @param {Uint8Array<ArrayBuffer>} bytes */
const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');

// btoa and atob, not Buffer, so that this module also runs in browsers and Workers.
/** @param {Uint8Array<ArrayBuffer>} bytes */
const toBase64url = (bytes) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** @param {string} text */
const fromBase64url = (text) =>
  Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

/** AES-GCM IV. Each read key encrypts exactly one plaintext, so a fixed IV never repeats under a key. */
const IV = new Uint8Array(12);

/**
 * Where a message's ciphertext is stored: a hash of its read key, so the name reveals neither
 * the key nor the message.
 *
 * @param {SubtleCrypto} subtle
 * @param {Uint8Array<ArrayBuffer>} readKey
 */
export const storageIndexOf = async (subtle, readKey) => {
  const tagged = new Uint8Array([...enc.encode('mailcaps-si-v1:'), ...readKey]);
  return `mc1/${hex(new Uint8Array(await subtle.digest('SHA-256', tagged)))}`;
};

/**
 * @param {Uint8Array<ArrayBuffer>} readKey
 * @returns {string}
 */
export const capOf = (readKey) => `${CAP_PREFIX}${toBase64url(readKey)}`;

/**
 * @param {string} cap
 * @returns {Uint8Array<ArrayBuffer>}
 */
export const readKeyOf = (cap) => {
  if (!cap.startsWith(CAP_PREFIX)) throw Error(`not a mailcaps capability: ${cap.slice(0, 4)}…`);
  const key = fromBase64url(cap.slice(CAP_PREFIX.length));
  if (key.length !== 32) throw Error('a mailcaps capability holds a 32-byte key');
  return key;
};

/**
 * Make a sealer that turns messages into (read key, storage index, ciphertext), as Tahoe-LAFS's
 * CHK does. The read key is HMAC(secret, SHA-256(message)): the same message always seals the
 * same way, so sealing is repeatable and dedupes, while the convergence secret keeps anyone
 * without it from confirming a guess at a message's contents.
 *
 * @param {SubtleCrypto} subtle
 * @param {Uint8Array<ArrayBuffer>} convergenceSecret at least 32 bytes
 */
export const makeSealer = async (subtle, convergenceSecret) => {
  if (convergenceSecret.length < 32) throw Error('convergence secret: need at least 32 bytes');
  const mac = await subtle.importKey('raw', convergenceSecret, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);

  return freeze({
    /** @param {Uint8Array<ArrayBuffer>} message */
    seal: async (message) => {
      const digest = await subtle.digest('SHA-256', message);
      const readKey = new Uint8Array(await subtle.sign('HMAC', mac, digest));
      const storageIndex = await storageIndexOf(subtle, readKey);
      const key = await subtle.importKey('raw', readKey, 'AES-GCM', false, ['encrypt']);
      const ciphertext = new Uint8Array(
        await subtle.encrypt({ name: 'AES-GCM', iv: IV, additionalData: enc.encode(storageIndex) }, key, message),
      );
      return freeze({ cap: capOf(readKey), storageIndex, ciphertext });
    },
  });
};

/**
 * Read the message a capability designates.
 *
 * @param {SubtleCrypto} subtle
 * @param {string} cap
 * @param {(storageIndex: string) => Promise<Uint8Array<ArrayBuffer>>} getObject
 * @returns {Promise<Uint8Array<ArrayBuffer>>}
 */
export const openCap = async (subtle, cap, getObject) => {
  const readKey = readKeyOf(cap);
  const storageIndex = await storageIndexOf(subtle, readKey);
  const ciphertext = await getObject(storageIndex);
  const key = await subtle.importKey('raw', readKey, 'AES-GCM', false, ['decrypt']);
  return new Uint8Array(
    await subtle.decrypt({ name: 'AES-GCM', iv: IV, additionalData: enc.encode(storageIndex) }, key, ciphertext),
  );
};

// @ts-check
/** @file Content-hash-keyed encryption: an object's read key is its capability. */

const { freeze } = Object;
const enc = new TextEncoder();

/** Prefix of a read capability's text form; the version of this format. */
export const CAP_PREFIX = 'tv2.';

/** @param {Uint8Array<ArrayBuffer>} bytes */
const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');

// btoa and atob, not Buffer, so that this module also runs in browsers and Workers.
/** @param {Uint8Array<ArrayBuffer>} bytes */
const toBase64url = (bytes) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** @param {string} text */
const fromBase64url = (text) =>
  Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

/**
 * AES-CTR counter block, all 128 bits of it a big-endian counter from zero, as `openssl enc
 * -aes-256-ctr -iv 0…0` counts. Each read key encrypts exactly one plaintext, so a fixed start
 * never reuses a keystream.
 */
const CTR = freeze({ name: 'AES-CTR', counter: new Uint8Array(16), length: 128 });

/**
 * Where an object's ciphertext is stored: a hash of its read key, so the name reveals neither
 * the key nor the object.
 *
 * @param {SubtleCrypto} subtle
 * @param {Uint8Array<ArrayBuffer>} readKey
 */
export const storageIndexOf = async (subtle, readKey) => {
  const tagged = new Uint8Array([...enc.encode('trover-si-v2:'), ...readKey]);
  return `tv2/${hex(new Uint8Array(await subtle.digest('SHA-256', tagged)))}`;
};

/**
 * @typedef {{ readKey: Uint8Array<ArrayBuffer>, hash: Uint8Array<ArrayBuffer> }} CapParts
 * readKey decrypts the object; hash is the SHA-256 of the object, which checks what it decrypts to.
 */

/**
 * @param {CapParts} parts
 * @returns {string}
 */
export const capOf = ({ readKey, hash }) => `${CAP_PREFIX}${toBase64url(new Uint8Array([...readKey, ...hash]))}`;

/**
 * @param {string} cap
 * @returns {CapParts}
 */
export const parseCap = (cap) => {
  if (!cap.startsWith(CAP_PREFIX)) throw Error(`not a trover capability: ${cap.slice(0, 4)}…`);
  const bytes = fromBase64url(cap.slice(CAP_PREFIX.length));
  if (bytes.length !== 64) throw Error('a trover capability holds a 32-byte key and a 32-byte hash');
  return freeze({ readKey: bytes.slice(0, 32), hash: bytes.slice(32) });
};

/** @param {Uint8Array<ArrayBuffer>} a @param {Uint8Array<ArrayBuffer>} b */
const sameBytes = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * Make a sealer that turns objects into (capability, storage index, ciphertext), as Tahoe-LAFS's
 * CHK does. The read key is HMAC(secret, SHA-256(object)): the same object always seals the
 * same way, so sealing is repeatable and dedupes, while the convergence secret keeps anyone
 * without it from confirming a guess at an object's contents. The ciphertext is AES-256-CTR,
 * and the capability carries the object's SHA-256, so opening takes only stock tools:
 *
 * ```sh
 * openssl enc -d -aes-256-ctr -K $key -iv 00000000000000000000000000000000 -in $obj | sha256sum
 * ```
 *
 * @param {SubtleCrypto} subtle
 * @param {Uint8Array<ArrayBuffer>} convergenceSecret at least 32 bytes
 * @see https://tahoe-lafs.readthedocs.io/en/latest/specifications/file-encoding.html Tahoe-LAFS CHK
 * @see https://nvlpubs.nist.gov/nistpubs/Legacy/SP/nistspecialpublication800-38a.pdf CTR mode, NIST SP 800-38A
 */
export const makeSealer = async (subtle, convergenceSecret) => {
  if (convergenceSecret.length < 32) throw Error('convergence secret: need at least 32 bytes');
  const mac = await subtle.importKey('raw', convergenceSecret, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);

  return freeze({
    /** @param {Uint8Array<ArrayBuffer>} object */
    seal: async (object) => {
      const hash = new Uint8Array(await subtle.digest('SHA-256', object));
      const readKey = new Uint8Array(await subtle.sign('HMAC', mac, hash));
      const storageIndex = await storageIndexOf(subtle, readKey);
      const key = await subtle.importKey('raw', readKey, 'AES-CTR', false, ['encrypt']);
      const ciphertext = new Uint8Array(await subtle.encrypt(CTR, key, object));
      return freeze({ cap: capOf({ readKey, hash }), storageIndex, ciphertext });
    },
  });
};

/**
 * Read the object a capability designates, refusing it unless its SHA-256 is the capability's.
 *
 * @param {SubtleCrypto} subtle
 * @param {string} cap
 * @param {(storageIndex: string) => Promise<Uint8Array<ArrayBuffer>>} getObject
 * @returns {Promise<Uint8Array<ArrayBuffer>>}
 */
export const openCap = async (subtle, cap, getObject) => {
  const { readKey, hash } = parseCap(cap);
  const storageIndex = await storageIndexOf(subtle, readKey);
  const ciphertext = await getObject(storageIndex);
  const key = await subtle.importKey('raw', readKey, 'AES-CTR', false, ['decrypt']);
  const object = new Uint8Array(await subtle.decrypt(CTR, key, ciphertext));
  if (!sameBytes(new Uint8Array(await subtle.digest('SHA-256', object)), hash)) {
    throw Error(`${storageIndex}: does not match its capability`);
  }
  return object;
};

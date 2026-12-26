// @ts-check
/**
 * @file Where the page keeps a list's capability: out of the URL bar, in the tab's session
 * storage while the tab is open, and in the browser's password manager to come back to.
 * @see {@link makeKeyring}
 */

const { freeze } = Object;

/** Session storage key for the open list's capability. */
const SESSION_KEY = 'mailcaps.cap';

/** @param {unknown} s */
const isCap = (s) => typeof s === 'string' && s.startsWith('tv2.');

/**
 * @typedef {new (init: { id: string, password: string, name?: string }) => Credential} PasswordCredentialCtor
 * Chromium's PasswordCredential; TypeScript's DOM types leave it out, and Firefox and Safari
 * don't have it.
 */

/**
 * A keyring for the page's capability. A capability in the URL's fragment is taken from it at
 * once, so it leaves the URL bar (where anyone looking over a shoulder could read it) and the
 * tab's history entry; it is kept in session storage, which only this origin's scripts can read
 * and which ends with the tab. To keep it longer, the page stores it as a password, where the
 * browser keeps it encrypted, and gets it back from there, with the browser's account chooser
 * if there are several.
 *
 * @param {object} powers
 * @param {Location} powers.location
 * @param {History} powers.history
 * @param {Storage} powers.session
 * @param {CredentialsContainer} [powers.credentials]
 * @param {PasswordCredentialCtor} [powers.PasswordCredential] absent where unsupported
 * @see https://w3c.github.io/webappsec-credential-management/ Credential Management
 */
export const makeKeyring = ({ location, history, session, credentials, PasswordCredential }) => {
  const passwords = credentials && PasswordCredential ? { credentials, PasswordCredential } : undefined;
  return freeze({
    /** Whether the browser can store a capability as a password. */
    canRemember: passwords !== undefined,

    /**
     * The capability to open: from the URL fragment (which this removes), else this tab's
     * session, else the password manager, else none.
     *
     * @returns {Promise<{ cap: string, fresh: boolean } | undefined>} fresh: it came in the URL
     */
    take: async () => {
      const fromUrl = decodeURIComponent(location.hash.slice(1));
      if (location.hash) history.replaceState(null, '', location.pathname + location.search);
      if (isCap(fromUrl)) {
        session.setItem(SESSION_KEY, fromUrl);
        return { cap: fromUrl, fresh: true };
      }
      const kept = session.getItem(SESSION_KEY);
      if (isCap(kept) && kept) return { cap: kept, fresh: false };
      if (!passwords) return undefined;
      const got = await passwords.credentials.get(/** @type {CredentialRequestOptions} */ ({ password: true, mediation: 'optional' }));
      const password = got && 'password' in got ? got.password : undefined;
      if (!isCap(password) || typeof password !== 'string') return undefined;
      session.setItem(SESSION_KEY, password);
      return { cap: password, fresh: false };
    },

    /** @param {string} cap */
    keep: (cap) => session.setItem(SESSION_KEY, cap),

    /**
     * Offer to save the capability in the password manager, under a name the user chose.
     *
     * @param {string} name
     * @param {string} cap
     */
    remember: async (name, cap) => {
      if (!passwords) return false;
      await passwords.credentials.store(new passwords.PasswordCredential({ id: name, password: cap, name }));
      return true;
    },

    /** Close the list in this tab, and don't hand it back without asking. */
    forget: async () => {
      session.removeItem(SESSION_KEY);
      await passwords?.credentials.preventSilentAccess();
    },
  });
};

// @ts-check
/**
 * A webkey's holder's side: parse a webkey, and call what it designates.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * @param {string} webkey
 * @returns {{ base: string, s: string }}
 */
export const parseWebkey = webkey => {
  const [base, fragment] = webkey.trim().split('#');
  const s = new URLSearchParams(fragment || '').get('s');
  if (!base.startsWith('https://') || !s) throw Error('expected https://...#s=...');
  return { base, s };
};

/**
 * Where a webkey's web app is deployed: its Google Workspace domain, from
 * its URL (`/a/<domain>/macros/...` or `/a/macros/<domain>/...`), or else
 * its host (script.google.com, for a consumer account's).
 * @param {string} webkey
 * @returns {string}
 */
export const workspaceOf = webkey => {
  const m = /^https:\/\/script\.google\.com\/a\/(?:macros\/([^/#]+)|([^/#]+)\/macros)\//.exec(webkey.trim());
  return m ? m[1] || m[2] : new URL(webkey.trim()).host;
};

/**
 * call(method, args): POST to the web app, with the webkey's secret in the
 * body. With a path, the call goes to what the path names, looked up from
 * what the webkey designates: ['projects'] from a guest's channel.
 *
 * @param {string} webkey
 * @param {typeof fetch} fetch
 * @param {string[]} [path]
 */
export const makeCall = (webkey, fetch, path) => {
  const { base, s } = parseWebkey(webkey);
  /** @param {string} method @param {unknown[]} [args] */
  return async (method, args = []) => {
    // text/plain: Apps Script reads the body as is, and answers by redirect
    const res = await fetch(base, {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: JSON.stringify(path?.length ? { s, path, method, args } : { s, method, args }),
    });
    if (!res.ok) throw Error(`${method}: HTTP ${res.status}`);
    const reply = await res.json();
    if ('error' in reply) throw Error(`${method}: ${reply.error}`);
    return reply.ok;
  };
};

/**
 * What a grant reaches, in a few words.
 * @param {any} grant as the host describes it
 */
export const aboutGrant = grant =>
  grant.kind === 'calendar'
    ? `calendar ${grant.calendar}, ${grant.write ? 'review and note' : 'read'}${grant.projectsStyle ? ', projects style' : ''}`
    : grant.kind === 'mail'
      ? `mail ${grant.query}`
      : String(grant.kind);

/**
 * An invitation's amount, as a keyring label says it: who you'd be to the
 * host, and what it shares with you now.
 * @param {any} amount
 */
export const aboutAmount = amount => {
  const [{ guest, shares }] = amount.value;
  const what = shares.map(/** @param {any} s */ s => `${s.name} (${aboutGrant(s.grant)})`).join(', ');
  return `as ${guest}: ${what || 'nothing yet'}`;
};

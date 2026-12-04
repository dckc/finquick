// @ts-check
/**
 * A webkey's holder's side: parse a webkey, and call what it designates.
 *
 * Copyright (C) 2026 by Dan Connolly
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
 * call(method, args): POST to the web app, with the webkey's secret in the body.
 * @param {string} webkey
 * @param {typeof fetch} fetch
 */
export const makeCall = (webkey, fetch) => {
  const { base, s } = parseWebkey(webkey);
  /** @param {string} method @param {unknown[]} [args] */
  return async (method, args = []) => {
    // text/plain: Apps Script reads the body as is, and answers by redirect
    const res = await fetch(base, {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: JSON.stringify({ s, method, args }),
    });
    if (!res.ok) throw Error(`${method}: HTTP ${res.status}`);
    const reply = await res.json();
    if ('error' in reply) throw Error(`${method}: ${reply.error}`);
    return reply.ok;
  };
};

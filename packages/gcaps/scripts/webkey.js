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
 * A webkey's id, as its row in the sheet has it: SHA-256 of its secret, in hex.
 * @param {string} webkey
 * @param {(s: string) => string} sha256hex
 */
export const webkeyId = (webkey, sha256hex) => sha256hex(parseWebkey(webkey).s);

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

/**
 * Spend an invitation for a session, as its holder: see what it's for,
 * and if confirm says yes, claim it (so the one who passed it along
 * can't use it too), then accept the fresh one. The session's webkey is
 * the answer, for the holder to keep; the invitations are spent.
 *
 * @param {string} invitation a webkey for an Invitations row
 * @param {object} io
 * @param {typeof fetch} io.fetch
 * @param {(amount: unknown) => Promise<boolean>} io.confirm
 */
export const acceptInvitation = async (invitation, { fetch, confirm }) => {
  const { base } = parseWebkey(invitation);
  const call = makeCall(invitation, fetch);
  const amount = await call('getAmountOf');
  if (!(await confirm(amount))) throw Error('declined; the invitation is unspent');
  const { s: claimed } = await call('claim');
  const ours = makeCall(`${base}#s=${claimed}`, fetch);
  let reply;
  try {
    reply = await ours('accept');
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    throw Error(`claimed, but not accepted (${why}); ask for a new invitation`);
  }
  const { s, expires } = reply;
  return { amount, session: `${base}#s=${s}`, expires };
};

/**
 * An invitation's amount, as a keyring label says it.
 * @param {any} amount
 */
export const aboutAmount = amount => {
  const [{ grant, holder, days }] = amount.value;
  const what =
    grant.kind === 'calendar'
      ? `calendar ${grant.calendar}, ${grant.write ? 'review and note' : 'read'}${grant.projectsStyle ? ', projects style' : ''}`
      : `mail ${grant.query}`;
  return `${what}; for ${holder}${days ? `, ${days} days` : ''}`;
};

// mcp.test.js -- run with: make test
// An agent as a guest, over MCP: its holder gives it Dan's invitation;
// it sees what it's for, adopts it, naming Dan as its host, calls what
// Dan shares by path (dan/projects), asks for more in words, and
// forgets the host. It never sees a secret.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MESSAGES, NAMES, makeKeyring } from '../lib/keyring.js';
import { makeGuest, parseCall } from '../lib/guest.js';
import { give } from '../scripts/give.js';
import { main, serve, TOOLS } from '../scripts/mcp.js';
import { fakeSecretTool } from './fake-secret-tool.js';

const base = 'https://script.google.com/macros/s/DEPLOY/exec';

/** the gcaps web app, as far as this story needs: one invitation, then a channel to a host */
const fakeGcaps = () => {
  const spent = new Set();
  const READ = { kind: 'calendar', calendar: 'Projects', projectsStyle: true, write: false };
  const amount = { brand: 'gcaps invitation', value: [{ guest: 'claude', shares: [{ name: 'projects', grant: READ }] }] };
  const projects = {
    list: refine => ({ events: [{ id: 'p1', title: 'Roof balance' }], refine }),
    get: id => ({ id, title: 'Roof balance' }),
  };
  const objects = {
    inv1: () => ({
      getAmountOf: () => amount,
      claim: () => (spent.add('inv1'), { s: 'inv2' }),
    }),
    inv2: () => ({
      getAmountOf: () => amount,
      accept: () => (spent.add('inv2'), { s: 'chan1', guest: 'claude' }),
    }),
    chan1: () => ({
      list: () => [{ name: 'projects', grant: READ }],
      lookup: name => {
        if (name !== 'projects') throw Error(`no such name: ${name}`);
        return projects;
      },
    }),
  };
  const posts = [];
  const fetch = async (url, { body }) => {
    assert.equal(url, base);
    const { s, path = [], method, args } = JSON.parse(body);
    posts.push([...path, method].join('.'));
    let reply;
    try {
      if (spent.has(s)) throw Error('invitation spent');
      if (!objects[s]) throw Error('no such webkey');
      const obj = path.reduce((o, name) => o.lookup(name), objects[s]());
      if (method === '__getMethodNames__') reply = { ok: Object.keys(obj).sort() };
      else if (!Object.hasOwn(obj, method)) throw Error(`no such method: ${method}`);
      else reply = { ok: obj[method](...args) };
    } catch (e) {
      reply = { error: e.message };
    }
    return { ok: true, json: async () => JSON.parse(JSON.stringify(reply)) };
  };
  return { fetch, posts };
};

const SECRETS = ['inv1', 'inv2', 'chan1'];

test('an agent as a guest', async t => {
  const story = () => {
    const items = new Map();
    const secretTool = fakeSecretTool(items);
    const names = makeKeyring({ secretTool });
    const inbox = makeKeyring({ secretTool, kind: MESSAGES });
    const { fetch, posts } = fakeGcaps();
    const sent = [];
    const guest = makeGuest({ names, inbox, fetch, outbox: async r => void sent.push(r), note: async () => {} });
    const tools = Object.fromEntries(TOOLS.map(({ name }) => [name, args => guest[name](args)]));
    /** run the server over these tool calls; answers, in order */
    const mcp = async calls => {
      const out = [];
      async function* lines() {
        for (const [i, [name, args]] of calls.entries()) {
          yield JSON.stringify({ jsonrpc: '2.0', id: i, method: 'tools/call', params: { name, arguments: args } });
        }
      }
      await serve({ lines: lines(), write: line => out.push(JSON.parse(line)), tools });
      for (const s of SECRETS) assert.ok(!JSON.stringify(out).includes(`#s=${s}`), 'no answer carries a webkey');
      return out.map(({ result }) => ({ error: !!result.isError, it: result.isError ? result.content[0].text : JSON.parse(result.content[0].text) }));
    };
    return { items, inbox, names, posts, sent, mcp };
  };

  await t.test('given an invitation, the agent adopts its host, and calls what the host shares', async () => {
    const { items, inbox, posts, mcp } = story();
    const gcaps = fakeGcaps();
    const { number } = await give(`${base}#s=inv1`, { inbox, fetch: gcaps.fetch });
    assert.equal(number, 1);
    // claimed at once: the inbox holds the fresh one; the pasted one is spent
    assert.deepEqual(gcaps.posts, ['getAmountOf', 'claim']);
    assert.equal(items.get(`${MESSAGES.schema}/m1`).secret, `${base}#s=inv2`);
    await assert.rejects(give(`${base}#s=inv1`, { inbox, fetch: gcaps.fetch }), /invitation spent/);
    const about = 'as claude: projects (calendar Projects, read, projects style)';
    const [view1, adopted, view2, methods, listed] = await mcp([
      ['view', {}],
      ['adopt', { number: 1, petName: 'dan' }],
      ['view', {}],
      ['eval', { source: 'E(p).__getMethodNames__()', codeNames: ['p'], petNames: ['dan/projects'] }],
      ['eval', { source: 'await E(p).list({"search": "roof"})', codeNames: ['p'], petNames: ['dan/projects'] }],
    ]);
    assert.deepEqual(view1.it, {
      names: [],
      messages: [{ number: 1, from: 'host', strings: [about], edgeNames: ['invitation'] }],
    });
    assert.deepEqual(adopted.it, { adopted: 'dan', about: "host; you're claude", shares: about });
    assert.deepEqual(view2.it, {
      names: [
        { name: 'dan', about: "host; you're claude" },
        { name: 'dan/projects', about: 'calendar Projects, read, projects style' },
      ],
      messages: [],
    });
    assert.deepEqual(methods.it, ['get', 'list']);
    assert.deepEqual(listed.it, { events: [{ id: 'p1', title: 'Roof balance' }], refine: { search: 'roof' } });
    assert.deepEqual(posts, ['getAmountOf', 'accept', 'list', 'projects.__getMethodNames__', 'projects.list']);
    assert.equal(items.get(`${NAMES.schema}/dan`).secret, `${base}#s=chan1`);
    assert.equal(items.has(`${MESSAGES.schema}/m1`), false);
  });

  await t.test('failures say why, without a secret', async () => {
    const { inbox, mcp } = story();
    await give(`${base}#s=inv1`, { inbox, fetch: fakeGcaps().fetch });
    const answers = await mcp([
      ['eval', { source: 'E(p).list()', codeNames: ['p'], petNames: ['nonesuch'] }],
      ['adopt', { number: 2, petName: 'dan' }],
      ['adopt', { number: 1, edgeName: 'other', petName: 'dan' }],
      ['adopt', { number: 1, petName: 'dan' }],
      ['eval', { source: 'E(p).review("p1", {"week": "2026-12-13", "priority": "High"})', codeNames: ['p'], petNames: ['dan/projects'] }],
      ['eval', { source: 'E(q).list()', codeNames: ['p'], petNames: ['dan/projects'] }],
      ['adopt', { number: 1, petName: 'dan' }],
      ['forget', { name: 'nonesuch' }],
      ['toString', {}],
      ['eval', { source: 'E(p).list()', codeNames: ['p'], petNames: ['dan/mail'] }],
    ]);
    assert.deepEqual(
      answers.map(a => a.error),
      [true, true, true, false, true, true, true, true, true, true],
    );
    assert.match(answers[0].it, /no such name: nonesuch/);
    assert.match(answers[1].it, /no such name: m2/);
    assert.match(answers[2].it, /no edge other/);
    assert.match(answers[4].it, /review: no such method: review/);
    assert.match(answers[5].it, /q is not in codeNames/);
    assert.match(answers[6].it, /taken/);
    assert.match(answers[8].it, /no such tool: toString/);
    assert.match(answers[9].it, /no such name: mail/);
  });

  await t.test('an invitation that is spent or revoked is not given', async () => {
    const { inbox } = story();
    const { fetch } = fakeGcaps();
    await assert.rejects(give(`${base}#s=nonesuch`, { inbox, fetch }), /no such webkey/);
    assert.deepEqual(await inbox.list(), []);
  });

  await t.test('dismiss, forget, and send', async () => {
    const { inbox, sent, items, mcp } = story();
    await give(`${base}#s=inv1`, { inbox, fetch: fakeGcaps().fetch });
    items.set(`${NAMES.schema}/dan`, { label: "gcaps dan: host; you're claude", secret: `${base}#s=chan1`, attrs: { 'xdg:schema': NAMES.schema, petname: 'dan' } });
    const answers = await mcp([
      ['send', { to: 'dan', strings: ['May I review projects too, not just read them?'] }],
      ['send', { to: 'fred', strings: ['hi'] }],
      ['send', { to: 'dan', strings: ['here is'], petNames: ['dan/projects'] }],
      ['dismiss', { number: 1 }],
      ['forget', { name: 'dan/projects' }],
      ['forget', { name: 'dan' }],
      ['view', {}],
    ]);
    assert.deepEqual(sent, [{ to: 'dan', strings: ['May I review projects too, not just read them?'] }]);
    assert.match(answers[1].it, /not one of your hosts \(dan\)/);
    assert.match(answers[2].it, /names can't go to the host yet/);
    assert.match(answers[4].it, /ask the host to revoke it, or forget dan/);
    assert.deepEqual(answers[5].it, { forgot: 'dan' });
    assert.deepEqual(answers[6].it, { names: [], messages: [] });
  });
});

test('mcp: initialize, list tools, refuse an unknown method', async () => {
  const out = [];
  async function* lines() {
    yield JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
    yield JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' });
    yield JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    yield JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'resources/list' });
    yield 'not json';
  }
  await serve({ lines: lines(), write: line => out.push(JSON.parse(line)), tools: {} });
  assert.equal(out[0].result.serverInfo.name, 'gcaps');
  assert.deepEqual(out[1].result.tools.map(x => x.name), ['view', 'eval', 'adopt', 'dismiss', 'forget', 'send']);
  assert.equal(out[2].error.code, -32601);
  assert.equal(out[3].error.code, -32700);
});

test('eval takes one call apart; it evaluates nothing', () => {
  assert.deepEqual(parseCall('E(p).list({"search": "roof"})'), { codeName: 'p', method: 'list', args: [{ search: 'roof' }] });
  assert.deepEqual(parseCall('await E(p).get("p1");'), { codeName: 'p', method: 'get', args: ['p1'] });
  assert.deepEqual(parseCall('E(p).list()'), { codeName: 'p', method: 'list', args: [] });
  for (const source of ['fetch("https://example.org")', 'p.list()', 42]) {
    assert.throws(() => parseCall(source), /the source is one call/);
  }
  assert.throws(() => parseCall('E(p).list().then(x => x)'), /^Error: eval:/);
  assert.throws(() => parseCall('E(p).list({search: "roof"})'), /args aren't JSON/);
  assert.throws(() => parseCall('E(p).x(1); E(q).y()'), /args aren't JSON/);
});

test('main: the server, handed its I/O; nothing ambient', async () => {
  const { Readable } = await import('node:stream');
  const requests = [
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
    { jsonrpc: '2.0', id: 2, method: 'tools/list' },
  ];
  /** @type {string[]} */
  const out = [];
  const refuse = () => {
    throw Error('not in this story');
  };
  await main({
    args: ['--workspace', 'dm93.org'],
    stdin: Readable.from(requests.map(r => `${JSON.stringify(r)}\n`)),
    print: s => out.push(s),
    env: {},
    home: '/nowhere',
    spawn: /** @type {any} */ (refuse),
    fetch: refuse,
    fs: { mkdir: refuse, appendFile: refuse },
    now: () => new Date(0),
  });
  const answers = out.join('').trim().split('\n').map(line => JSON.parse(line));
  assert.equal(answers[0].result.serverInfo.name, 'gcaps');
  assert.deepEqual(
    answers[1].result.tools.map(t => t.name),
    TOOLS.map(t => t.name),
  );
});

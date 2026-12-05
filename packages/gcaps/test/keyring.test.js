// keyring.test.js -- run with: make test
// The holder keeps webkeys in the keyring, by petname; a listing shows
// what each is for, never a secret.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeKeyring } from '../scripts/keyring.js';
import { aboutAmount } from '../scripts/webkey.js';

const base = 'https://script.google.com/macros/s/DEPLOY/exec';
const SECRET = 'sessionswiss';

/** secret-tool, over a map: as the real one answers, secrets and all */
const fakeSecretTool = (items, calls) => async (args, input) => {
  calls.push(args[0]);
  const key = JSON.stringify(args.filter(a => !a.startsWith('--')).slice(1));
  if (args[0] === 'lookup') return items.has(key) ? { code: 0, stdout: `${items.get(key).secret}\n` } : { code: 1, stdout: '' };
  if (args[0] === 'store') {
    const label = args[1].replace(/^--label=/, '');
    items.set(key, { label, secret: input });
    return { code: 0, stdout: '' };
  }
  if (args[0] === 'search') {
    const blocks = [...items.values()].map((it, i) => `[/${i}]\nlabel = ${it.label}\nsecret = ${it.secret}\ncreated = x\n`);
    return { code: blocks.length ? 0 : 1, stdout: blocks.join('') };
  }
  throw Error(`unexpected: ${args}`);
};

test('keyring', async t => {
  await t.test('store, list without secrets, look up', async () => {
    const items = new Map();
    const kr = makeKeyring({ secretTool: fakeSecretTool(items, []) });
    await kr.store('projects-ro', 'calendar Projects, read', `${base}#s=${SECRET}`);
    const listed = await kr.list();
    assert.deepEqual(listed, [{ name: 'projects-ro', about: 'calendar Projects, read' }]);
    assert.ok(!JSON.stringify(listed).includes(SECRET));
    assert.equal(await kr.lookup('projects-ro'), `${base}#s=${SECRET}`);
    await assert.rejects(kr.lookup('nonesuch'), /no such name: nonesuch/);
    await assert.rejects(kr.store('projects-ro', 'again', 'x'), /is taken/);
  });

  await t.test('petnames are plain: no attribute games', async () => {
    const kr = makeKeyring({ secretTool: fakeSecretTool(new Map(), []) });
    await assert.rejects(kr.lookup('Projects RO'), /petname/);
    await assert.rejects(kr.lookup('--all'), /petname/);
    await assert.rejects(kr.store('a b', 'x', 'y'), /petname/);
  });
});

test('a keyring label says what an invitation was for', () => {
  const calendar = { kind: 'calendar', calendar: 'Projects', projectsStyle: true, write: false };
  const mail = { kind: 'mail', query: 'label:roof' };
  const amount = shares => ({ value: [{ guest: 'claude', shares }] });
  assert.equal(
    aboutAmount(amount([{ name: 'projects', grant: calendar }, { name: 'roof', grant: mail }])),
    'as claude: projects (calendar Projects, read, projects style), roof (mail label:roof)',
  );
  assert.equal(aboutAmount(amount([])), 'as claude: nothing yet');
});

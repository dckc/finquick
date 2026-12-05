// keyring.test.js -- run with: make test
// The holder keeps webkeys in the keyring, by petname; a listing shows
// what each is for, never a secret.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MESSAGES, NAMES, makeKeyring } from '../lib/keyring.js';
import { fakeSecretTool } from './fake-secret-tool.js';
import { aboutAmount } from '../lib/webkey.js';

const base = 'https://script.google.com/macros/s/DEPLOY/exec';
const SECRET = 'sessionswiss';

test('keyring', async t => {
  await t.test('store, list without secrets, look up', async () => {
    const items = new Map();
    const kr = makeKeyring({ secretTool: fakeSecretTool(items) });
    await kr.store('projects-ro', 'calendar Projects, read', `${base}#s=${SECRET}`);
    const listed = await kr.list();
    assert.deepEqual(listed, [{ name: 'projects-ro', about: 'calendar Projects, read' }]);
    assert.ok(!JSON.stringify(listed).includes(SECRET));
    assert.equal(await kr.lookup('projects-ro'), `${base}#s=${SECRET}`);
    await assert.rejects(kr.lookup('nonesuch'), /no such name: nonesuch/);
    await assert.rejects(kr.store('projects-ro', 'again', 'x'), /is taken/);
  });

  await t.test('petnames are plain: no attribute games', async () => {
    const kr = makeKeyring({ secretTool: fakeSecretTool(new Map()) });
    await assert.rejects(kr.lookup('Projects RO'), /petname/);
    await assert.rejects(kr.lookup('--all'), /petname/);
    await assert.rejects(kr.store('a b', 'x', 'y'), /petname/);
  });

  await t.test("gcaps' items, by schema; a webkey's workspace, or else its host", async () => {
    const items = new Map();
    const names = makeKeyring({ secretTool: fakeSecretTool(items) });
    const inbox = makeKeyring({ secretTool: fakeSecretTool(items), kind: MESSAGES });
    await names.store('dan', 'host', `https://script.google.com/a/dm93.org/macros/s/DEPLOY/exec#s=${SECRET}`);
    await names.store('pat', 'host', `https://script.google.com/a/macros/example.org/s/DEPLOY/exec#s=${SECRET}`);
    await inbox.store('m1', 'as claude: nothing yet', `${base}#s=${SECRET}`);
    const attrs = name => items.get(name).attrs;
    assert.deepEqual(attrs(`${NAMES.schema}/dan`), { 'xdg:schema': 'com.madmode.gcaps.Name', petname: 'dan', workspace: 'dm93.org' });
    assert.equal(attrs(`${NAMES.schema}/pat`).workspace, 'example.org');
    assert.deepEqual(attrs(`${MESSAGES.schema}/m1`), { 'xdg:schema': 'com.madmode.gcaps.Message', petname: 'm1', workspace: 'script.google.com' });
    assert.deepEqual((await names.list()).map(it => it.name), ['dan', 'pat']);
    assert.deepEqual((await inbox.list()).map(it => it.name), ['m1']);

    const dm93 = makeKeyring({ secretTool: fakeSecretTool(items), workspace: 'dm93.org' });
    assert.deepEqual((await dm93.list()).map(it => it.name), ['dan']);
    assert.match(await dm93.lookup('dan'), /dm93\.org/);
    await assert.rejects(dm93.lookup('pat'), /no such name: pat/);
    await assert.rejects(dm93.store('kim', 'host', `${base}#s=x`), /not a webkey of workspace dm93.org/);
    await assert.rejects(dm93.store('pat', 'host', 'https://script.google.com/a/dm93.org/macros/s/D/exec#s=x'), /pat is taken/);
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

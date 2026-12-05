// webkey.test.js -- run with: make test
// Showing a webkey without showing it: its row id, and a robot drawn from it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { webkeyId } from '../scripts/webkey.js';
import { saveWebkey } from '../scripts/save-webkey.js';

const sha256hex = s => createHash('sha256').update(s).digest('hex');
const webkey = 'https://script.google.com/macros/s/DEPLOY/exec#s=swiss1';

/** src/hashicon.html's script, run against a document that records what it draws */
const loadHashicon = async () => {
  const page = await readFile(new URL('../src/hashicon.html', import.meta.url), 'utf8');
  const script = page.replace(/^\s*<script>/, '').replace(/<\/script>\s*$/, '');
  return vm.runInNewContext(`${script}\n;({ hashicon, hexBytes })`);
};

const fakeDoc = {
  createElementNS: (_ns, name) => {
    const node = { name, attrs: {}, kids: [] };
    return Object.assign(node, {
      setAttribute: (k, v) => (node.attrs[k] = v),
      append: (...kids) => node.kids.push(...kids),
    });
  },
};
const draw = node => `<${node.name} ${JSON.stringify(node.attrs)}>${node.kids.map(draw).join('')}`;

test("a webkey's id is its row's: SHA-256 of its secret", () => {
  assert.equal(webkeyId(webkey, sha256hex), sha256hex('swiss1'));
  assert.throws(() => webkeyId('swiss1', sha256hex), /expected https/);
});

test('the robot is drawn from the id: the same id, the same face; another, another', async () => {
  const { hashicon, hexBytes } = await loadHashicon();
  const id = sha256hex('swiss1');
  assert.deepEqual([...hexBytes('00ff10')], [0, 255, 16]);
  const face = draw(hashicon(fakeDoc, hexBytes(id)));
  assert.match(face, /^<svg .*"viewBox":"0 0 32 32"/);
  assert.equal(draw(hashicon(fakeDoc, hexBytes(id))), face);
  assert.notEqual(draw(hashicon(fakeDoc, hexBytes(sha256hex('swiss2')))), face);
});

test('saveWebkey writes 0600, never over a file, and only a webkey', async () => {
  const files = new Map();
  const fs = {
    writeFile: async (p, data, opts) => {
      if (opts.flag === 'wx' && files.has(p)) throw Error(`EEXIST: ${p}`);
      files.set(p, { data, mode: opts.mode });
    },
  };
  assert.deepEqual(await saveWebkey(`  ${webkey}\n`, 'k.webkey', { fs }), { id8: sha256hex('swiss1').slice(0, 8) });
  assert.deepEqual(files.get('k.webkey'), { data: `${webkey}\n`, mode: 0o600 });
  await assert.rejects(saveWebkey(webkey, 'k.webkey', { fs }), /EEXIST/);
  await assert.rejects(saveWebkey('oops, my password', 'x.webkey', { fs }), /expected https/);
  assert.ok(!files.has('x.webkey'));
});

// webkey.test.js -- run with: make test
// Showing an invitation without showing it: a robot drawn from its row id.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const sha256hex = s => createHash('sha256').update(s).digest('hex');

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

test('the robot is drawn from the id: the same id, the same face; another, another', async () => {
  const { hashicon, hexBytes } = await loadHashicon();
  const id = sha256hex('swiss1');
  assert.deepEqual([...hexBytes('00ff10')], [0, 255, 16]);
  const face = draw(hashicon(fakeDoc, hexBytes(id)));
  assert.match(face, /^<svg .*"viewBox":"0 0 32 32"/);
  assert.equal(draw(hashicon(fakeDoc, hexBytes(id))), face);
  assert.notEqual(draw(hashicon(fakeDoc, hexBytes(sha256hex('swiss2')))), face);
});

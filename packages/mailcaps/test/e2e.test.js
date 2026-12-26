// @ts-check
// End to end, on synthetic mail: seal it into wrangler dev's local R2 over S3, seal the list,
// and read it back over 9P and HTTP from the Worker. Runs when E2E=1 (npm run test:e2e); it starts
// wrangler dev, which listens for 9P on the port in wrangler.jsonc.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFile } from 'node:child_process';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { openCap } from 'trover/src/chk.js';

const run = promisify(execFile);
const here = path.dirname(new URL(import.meta.url).pathname);
const pkg = path.join(here, '..');
const T = path.join(pkg, 'node_modules', 'trover', 'scripts');
const HTTP_PORT = '18797';
const NINEP = '127.0.0.1:15640';
const skip = process.env.E2E !== '1';

const worldP = skip ? undefined : (async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'mailcaps-e2e-'));
  await run(path.join(pkg, 'scripts', 'synth-mail.js'), [path.join(dir, 'mail')]);
  await writeFile(path.join(dir, 'convergence.secret'), crypto.getRandomValues(new Uint8Array(32)), { mode: 0o600 });

  const wrangler = spawn('npx', ['wrangler', 'dev', '--ip', '127.0.0.1', '--port', HTTP_PORT, '--persist-to', path.join(dir, 'state')], {
    cwd: pkg,
    env: { ...process.env, WRANGLER_SEND_METRICS: 'false', XDG_CONFIG_HOME: path.join(dir, 'xdg') },
    stdio: ['ignore', 'pipe', 'pipe'],
    // Its own process group, so that stopping it stops the workerd that npx and wrangler start.
    detached: true,
  });
  let log = '';
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error(`wrangler dev not ready in 60s:\n${log}`)), 60_000);
    const watch = (/** @type {Buffer} */ chunk) => {
      log += chunk;
      if (/Ready on/.test(log)) {
        clearTimeout(timer);
        resolve(undefined);
      }
    };
    wrangler.stdout.on('data', watch);
    wrangler.stderr.on('data', watch);
    wrangler.once('exit', (code) => reject(Error(`wrangler dev exited ${code}:\n${log}`)));
  });
  const env = {
    ...process.env,
    S3_ENDPOINT: `http://127.0.0.1:${HTTP_PORT}/cdn-cgi/local/r2/s3`,
    S3_BUCKET: 'mailcaps',
    S3_REGION: 'auto',
    AWS_ACCESS_KEY_ID: 'local-dev',
    AWS_SECRET_ACCESS_KEY: 'local-dev-secret',
  };
  /** @param {string} script @param {string[]} args @param {string} [input] */
  const trover = async (script, args, input) => {
    const child = execFile(path.join(T, script), args, { env, encoding: 'buffer', maxBuffer: 1 << 24 });
    if (input !== undefined) child.stdin?.end(input);
    else child.stdin?.end();
    /** @type {Buffer[]} */
    const out = [];
    child.stdout?.on('data', (c) => out.push(c));
    const code = await new Promise((resolve) => child.on('exit', resolve));
    return { code, stdout: Buffer.concat(out) };
  };
  return { dir, wrangler, trover };
})();

test.after(async () => {
  const world = await worldP;
  if (!world?.wrangler.pid) return;
  process.kill(-world.wrangler.pid, 'SIGTERM');
  world.wrangler.stdout.destroy();
  world.wrangler.stderr.destroy();
});

test('synthetic mail, sealed and read back over 9P from the Worker', { skip }, async () => {
  const world = await worldP;
  if (!world) throw Error('E2E=1 to run');
  const { dir, trover } = world;
  const mail = path.join(dir, 'mail');
  const list = path.join(dir, 'list.tsv');
  const secret = path.join(dir, 'convergence.secret');

  assert.equal((await trover('seal.js', [path.join(mail, 'index.tsv'), mail, secret, list])).code, 0);
  assert.equal((await trover('verify.js', [path.join(mail, 'index.tsv'), mail, list])).code, 0);
  const capFile = path.join(dir, 'list.cap');
  const sealed = await trover('seal-list.js', [list, secret]);
  assert.equal(sealed.code, 0);
  await writeFile(capFile, sealed.stdout, { mode: 0o600 });

  const ls = async (/** @type {string} */ p) => (await trover('9p.js', [NINEP, capFile, 'ls', p])).stdout.toString().trim().split('\n');
  assert.deepEqual(await ls('/'), ['1995/', '1998/', '2006/', 'index.tsv', 'undated/']);
  const [letter, ...more] = await ls('/2006/11');
  assert.deepEqual(more, [], 'the letter filed twice is one file');
  assert.match(letter, /^2006-11-30-an-annual-letter-.{8}\.eml$/, 'filed by the date its sender wrote');
  assert.match((await ls('/undated'))[0], /^no-date-to-speak-of-/);

  const got = (await trover('9p.js', [NINEP, capFile, 'cat', `/2006/11/${letter}`])).stdout;
  const want = await readFile(path.join(mail, 'sent', 'copy.eml'));
  assert.deepEqual(got, want);

  const index = (await trover('9p.js', [NINEP, capFile, 'cat', '/index.tsv'])).stdout.toString();
  assert.match(index, /^message_id\tdate\tfrom\tsubject\n/);
  assert.ok(!index.includes('tv2.'), 'the index shows no capabilities');

  const bogus = path.join(dir, 'bogus.cap');
  await writeFile(bogus, `tv2.${'A'.repeat(86)}\n`);
  assert.notEqual((await trover('9p.js', [NINEP, bogus, 'ls', '/'])).code, 0, 'a made-up capability is refused');
});

test('the web page, and ciphertext by storage index, over HTTP from the Worker', { skip }, async () => {
  const world = await worldP;
  if (!world) throw Error('E2E=1 to run');
  const { dir, trover } = world;
  const mail = path.join(dir, 'mail');
  const list = path.join(dir, 'web.list.tsv');
  const secret = path.join(dir, 'convergence.secret');
  assert.equal((await trover('seal.js', [path.join(mail, 'index.tsv'), mail, secret, list])).code, 0);
  const cap = (await trover('seal-list.js', [list, secret])).stdout.toString().trim();

  const base = `http://127.0.0.1:${HTTP_PORT}`;
  const page = await fetch(`${base}/`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy') ?? '', /script-src 'self'/);
  assert.match(await page.text(), /<script type="module" src="app.js">/);
  assert.equal((await fetch(`${base}/app.js`)).status, 200, 'the page script is built');

  // What the page does with the capability in its fragment, which the Worker never sees.
  const getObject = async (/** @type {string} */ name) => {
    const res = await fetch(`${base}/o/${name}`);
    assert.equal(res.status, 200, name);
    return new Uint8Array(await res.arrayBuffer());
  };
  const text = new TextDecoder().decode(await openCap(crypto.subtle, cap, getObject));
  assert.equal(text, await readFile(list, 'utf8'));

  assert.equal((await fetch(`${base}/o/tv2/${'0'.repeat(64)}`)).status, 404);
  assert.equal((await fetch(`${base}/o/../wrangler.jsonc`)).status, 404);
});

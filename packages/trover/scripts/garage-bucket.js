#!/usr/bin/env node
// @ts-check
/** @file On a running one-node Garage: give it a layout, make a bucket and a key, and print env.sh for them. */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile } from 'node:fs/promises';

const HELP = `usage: garage-bucket.js GARAGE.toml BUCKET > env.sh

With Garage running from GARAGE.toml (see garage-config.js): assign the node a
layout if it has none, create BUCKET and a key that can read and write it, and
print the S3_* and AWS_* variables the trover scripts read. The output holds a
secret key; keep it mode 0600. Set GARAGE to the garage binary if it isn't on
PATH.`;

/**
 * @param {(args: string[]) => Promise<string>} garage runs the garage CLI against one config
 * @param {(ms: number) => Promise<void>} sleep
 */
const waitForNode = async (garage, sleep) => {
  for (let i = 0; i < 30; i += 1) {
    try {
      return (await garage(['node', 'id', '-q'])).trim().split('@')[0];
    } catch {
      await sleep(1000);
    }
  }
  throw Error('garage did not answer in 30s: is it running (make garage)?');
};

/**
 * @param {object} [io]
 * @param {string[]} [io.argv]
 * @param {Record<string, string | undefined>} [io.env]
 * @param {(file: string, args: string[]) => Promise<{ stdout: string }>} [io.run]
 * @param {typeof readFile} [io.read]
 * @param {(ms: number) => Promise<void>} [io.sleep]
 * @param {(text: string) => void} [io.write]
 */
const main = async ({
  argv = process.argv.slice(2),
  env = process.env,
  run = promisify(execFile),
  read = readFile,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  write = (text) => process.stdout.write(text),
} = {}) => {
  const [config, bucket] = argv;
  if (!bucket) throw Error(HELP);
  const bin = env.GARAGE || 'garage';
  const garage = async (/** @type {string[]} */ args) => (await run(bin, ['-c', config, ...args])).stdout;

  const node = await waitForNode(garage, sleep);
  if (/No nodes currently have a role/.test(await garage(['layout', 'show']))) {
    await garage(['layout', 'assign', '-z', 'local', '-c', '1G', node.slice(0, 16)]);
    await garage(['layout', 'apply', '--version', '1']);
  }
  await garage(['bucket', 'create', bucket]);
  const key = await garage(['key', 'create', `${bucket}-key`]);
  await garage(['bucket', 'allow', '--read', '--write', bucket, '--key', `${bucket}-key`]);
  const field = (/** @type {string} */ name) => {
    const m = new RegExp(`${name}:\\s*(\\S+)`).exec(key);
    if (!m) throw Error(`no ${name} in garage key create output`);
    return m[1];
  };
  const port = /api_bind_addr = "127\.0\.0\.1:(\d+)"/.exec(await read(config, 'utf-8'));
  if (!port) throw Error(`${config}: no s3_api api_bind_addr`);
  write(`export S3_ENDPOINT=http://127.0.0.1:${port[1]} S3_BUCKET=${bucket} S3_REGION=garage
export AWS_ACCESS_KEY_ID=${field('Key ID')} AWS_SECRET_ACCESS_KEY=${field('Secret key')}
`);
};

main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});

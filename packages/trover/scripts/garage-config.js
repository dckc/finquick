#!/usr/bin/env node
// @ts-check
/** @file Print a garage.toml for a one-node Garage on loopback, keeping its data under DIR. */
import { randomBytes } from 'node:crypto';
import path from 'node:path';

const HELP = `usage: garage-config.js DIR [PORT] > DIR/garage.toml

A single-node Garage for local testing: metadata and data under DIR, the S3 API
on 127.0.0.1:PORT (default 13900), RPC and admin on the next ports, and a fresh
RPC secret.`;

/**
 * @param {object} [io]
 * @param {string[]} [io.argv]
 * @param {(n: number) => Uint8Array} [io.random]
 * @param {(text: string) => void} [io.write]
 */
const main = ({
  argv = process.argv.slice(2),
  random = (n) => randomBytes(n),
  write = (text) => process.stdout.write(text),
} = {}) => {
  const [dir, portText = '13900'] = argv;
  if (!dir) throw Error(HELP);
  const top = path.resolve(dir);
  const port = Number(portText);
  const secret = Buffer.from(random(32)).toString('hex');
  write(`metadata_dir = "${top}/meta"
data_dir = "${top}/data"
db_engine = "sqlite"
replication_factor = 1
rpc_bind_addr = "127.0.0.1:${port + 1}"
rpc_public_addr = "127.0.0.1:${port + 1}"
rpc_secret = "${secret}"

[s3_api]
s3_region = "garage"
api_bind_addr = "127.0.0.1:${port}"
root_domain = ".s3.garage.localhost"

[admin]
api_bind_addr = "127.0.0.1:${port + 3}"
`);
};

try {
  main();
} catch (err) {
  console.error(/** @type {Error} */ (err).message);
  process.exitCode = 1;
}

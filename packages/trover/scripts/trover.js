#!/usr/bin/env node
// @ts-check
/** @file ls, cat and grep over the objects a capability list designates; see listUsage in src/cli.js. */
import { readFile } from 'node:fs/promises';
import { runListCommand } from '../src/cli.js';

// Output piped into head or less may close early; that ends the run, not an error.
process.stdout.on('error', (err) => {
  if (/** @type {NodeJS.ErrnoException} */ (err).code === 'EPIPE') process.exit(0);
  throw err;
});

runListCommand(process.argv.slice(2), {
  read: readFile,
  env: process.env,
  fetch,
  subtle: crypto.subtle,
  write: (chunk) => process.stdout.write(chunk),
}).then(
  (status) => {
    process.exitCode = status;
  },
  (err) => {
    console.error(err.message);
    process.exitCode = 2;
  },
);

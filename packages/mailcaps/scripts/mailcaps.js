#!/usr/bin/env node
// @ts-check
/** @file ls, cat and grep over a mail capability list; cat takes a Message-ID with or without its <>. */
import { readFile } from 'node:fs/promises';
import { runListCommand } from 'trover/src/cli.js';
import { messageIdMatches } from '../src/place.js';

// Output piped into head or less may close early; that ends the run, not an error.
process.stdout.on('error', (err) => {
  if (/** @type {NodeJS.ErrnoException} */ (err).code === 'EPIPE') process.exit(0);
  throw err;
});

runListCommand(
  process.argv.slice(2),
  { read: readFile, env: process.env, fetch, subtle: crypto.subtle, write: (chunk) => process.stdout.write(chunk) },
  { prog: 'mailcaps.js', keyMatches: messageIdMatches },
).then(
  (status) => {
    process.exitCode = status;
  },
  (err) => {
    console.error(err.message);
    process.exitCode = 2;
  },
);

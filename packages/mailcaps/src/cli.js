// @ts-check
/** @file mailcaps' commands: trover's ls, cat and grep, keyed by Message-ID, plus mbox. */
import { runListCommand, listUsage } from 'trover/src/cli.js';
import { openCap } from 'trover/src/chk.js';
import { makeS3Bucket, s3ConfigFrom } from 'trover/src/bucket.js';
import { parseList, filterRows, mapLimit } from 'trover/src/list.js';
import { messageIdMatches } from './place.js';
import { mboxEntry } from './mbox.js';

const PROG = 'mailcaps.js';

/** Usage, for the mail commands. */
export const mailUsage = `${listUsage(PROG).replace('  mailcaps.js grep', '  mailcaps.js mbox LIST.tsv [TERM...] > FILE.mbox\n  mailcaps.js grep')}

mbox   fetches and decrypts each message that the TERMs select, and writes them
       as one mbox, for a mail reader: mutt -R -f FILE.mbox. The mbox holds the
       messages in the clear; keep it where you'd keep them.`;

/**
 * @param {string[]} argv
 * @param {Parameters<typeof runListCommand>[1]} io
 * @returns {Promise<number>} the exit status
 */
export const runMailCommand = async (argv, io) => {
  const [command, listFile, ...terms] = argv;
  if (command !== 'mbox') {
    if (!['ls', 'cat', 'grep'].includes(command)) throw Error(mailUsage);
    return runListCommand(argv, io, { prog: PROG, keyMatches: messageIdMatches });
  }
  if (!listFile) throw Error(mailUsage);
  const { rows } = parseList(await io.read(listFile, 'utf-8'));
  const bucket = makeS3Bucket(io.fetch, s3ConfigFrom(io.env));
  const chosen = filterRows(rows, terms);
  // A message filed in two places is one entry.
  const caps = [...new Set(chosen.map((r) => r.cap))];
  const entries = await mapLimit(caps, 16, async (cap) => mboxEntry(await openCap(io.subtle, cap, bucket.get)));
  for (const entry of entries) io.write(entry);
  return 0;
};

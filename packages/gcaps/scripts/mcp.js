#!/usr/bin/env node
// @ts-check
/**
 * @file An MCP server (stdio): the guest ops of toybox's wallet and Endo's, for an agent as a guest of gcaps hosts. The agent holds names; the webkeys stay in the keyring.
 *
 * In Claude Code:
 *   claude mcp add gcaps -- node ~/dmfin/finquick-gcal/packages/gcaps/scripts/mcp.js [--workspace dm93.org]
 *
 * With --workspace, the agent sees only names (and messages) whose
 * webkeys are deployed in that Google Workspace domain (or
 * script.google.com, for a consumer account's); without it, all of them.
 */
import { spawn as spawnAmbient } from 'node:child_process';
import { appendFile, mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import { makeGuest } from '../lib/guest.js';
import { MESSAGES, makeKeyring, makeSecretTool } from '../lib/keyring.js';

const { freeze } = Object;

const number = { type: 'integer', description: 'a message number, from view' };

export const TOOLS = freeze([
  {
    name: 'view',
    description:
      'Your names and your messages. A name is a host; under it, what the host shares with you, as host/name (dan/projects). ' +
      'A message may carry an invitation: adopt it to become a guest of its host.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'eval',
    description:
      "Evaluate source with your names in scope, as Endo's evaluate does: codeNames[i] in the source stands for petNames[i]. " +
      'For now the source is one call, E(name).method(args), args as JSON: ' +
      'source "E(p).list({\\"search\\": \\"roof\\"})", codeNames ["p"], petNames ["dan/projects"]. ' +
      'Ask what a name offers: E(p).__getMethodNames__(). ' +
      'A calendar: list({search, from, through}), get(id); with write, review(id, {week, priority}) and note(id, text). ' +
      'Mail: threads(refine), raw(id).',
    inputSchema: {
      type: 'object',
      properties: {
        source: { type: 'string' },
        codeNames: { type: 'array', items: { type: 'string' } },
        petNames: { type: 'array', items: { type: 'string' }, description: 'your names or paths (host/name), one for each code name' },
      },
      required: ['source', 'codeNames', 'petNames'],
    },
  },
  {
    name: 'adopt',
    description: 'Accept the invitation a message carries: you become the guest of its host, and petName is your name for the host.',
    inputSchema: {
      type: 'object',
      properties: { number, edgeName: { type: 'string', enum: ['invitation'] }, petName: { type: 'string' } },
      required: ['number', 'petName'],
    },
  },
  {
    name: 'dismiss',
    description: 'Drop a message; an invitation in it goes unspent.',
    inputSchema: { type: 'object', properties: { number }, required: ['number'] },
  },
  {
    name: 'forget',
    description: 'Drop one of your hosts. What it shared stays until it revokes it; a host/name is the host\'s to revoke.',
    inputSchema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
  },
  {
    name: 'send',
    description: 'A message to one of your hosts, in words: to ask for something you need, say what and why.',
    inputSchema: {
      type: 'object',
      properties: { to: { type: 'string', description: 'one of your hosts' }, strings: { type: 'array', items: { type: 'string' } } },
      required: ['to', 'strings'],
    },
  },
]);

/**
 * Answer MCP's JSON-RPC, a message a line: initialize, ping, tools/list,
 * tools/call. A tool's failure is its answer, marked isError.
 *
 * @param {object} io
 * @param {AsyncIterable<string>} io.lines
 * @param {(line: string) => void} io.write
 * @param {Record<string, (args: any) => Promise<unknown>>} io.tools
 */
export const serve = async ({ lines, write, tools }) => {
  for await (const line of lines) {
    if (!line.trim()) continue;
    /** @type {{ id?: string | number, method?: string, params?: any }} */
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } }));
      continue;
    }
    const { id, method, params = {} } = msg;
    if (id === undefined) continue; // a notification, such as notifications/initialized
    /** @param {object} result */
    const answer = result => write(JSON.stringify({ jsonrpc: '2.0', id, result }));
    if (method === 'initialize') {
      answer({
        protocolVersion: params.protocolVersion || '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'gcaps', version: '0.3.0' },
      });
    } else if (method === 'ping') {
      answer({});
    } else if (method === 'tools/list') {
      answer({ tools: TOOLS });
    } else if (method === 'tools/call') {
      const tool = Object.hasOwn(tools, params.name) ? tools[params.name] : null;
      try {
        if (!tool) throw Error(`no such tool: ${params.name}`);
        const result = await tool(params.arguments || {});
        answer({ content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] });
      } catch (e) {
        answer({ content: [{ type: 'text', text: e instanceof Error ? e.message : String(e) }], isError: true });
      }
    } else {
      write(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32601, message: `no such method: ${method}` } }));
    }
  }
};

/**
 * The server, its authority as arguments; the defaults are this
 * process's own, for when it runs as a program.
 *
 * @param {object} io
 * @param {string[]} [io.args] --workspace <domain>, or none
 * @param {NodeJS.ReadableStream} [io.stdin] where MCP's requests come in
 * @param {(s: string) => void} [io.print] where its answers go
 * @param {Record<string, string | undefined>} [io.env] for XDG_STATE_HOME
 * @param {string} [io.home]
 * @param {typeof spawnAmbient} [io.spawn] to run secret-tool
 * @param {typeof fetch} [io.fetch] to reach hosts
 * @param {Pick<typeof import('node:fs/promises'), 'mkdir' | 'appendFile'>} [io.fs] for the outbox and Horton's log
 * @param {() => Date} [io.now]
 */
export const main = async ({
  args = process.argv.slice(2),
  stdin = process.stdin,
  print = s => process.stdout.write(s),
  env = process.env,
  home = homedir(),
  spawn = spawnAmbient,
  fetch = globalThis.fetch,
  fs = { mkdir, appendFile },
  now = () => new Date(),
} = {}) => {
  const { values } = parseArgs({ args, options: { workspace: { type: 'string' } } });
  const { workspace } = values;
  const secretTool = makeSecretTool(spawn);
  const dir = `${env.XDG_STATE_HOME || `${home}/.local/state`}/gcaps`;
  /** @param {string} file */
  const appendTo = file => async (/** @type {object} */ record) => {
    await fs.mkdir(dir, { recursive: true });
    await fs.appendFile(`${dir}/${file}`, `${JSON.stringify({ at: now().toISOString(), ...record })}\n`);
  };
  const guest = makeGuest({
    names: makeKeyring({ secretTool, workspace }),
    inbox: makeKeyring({ secretTool, kind: MESSAGES, workspace }),
    fetch,
    outbox: appendTo('outbox.jsonl'),
    note: appendTo('calls.jsonl'),
  });
  await serve({
    lines: createInterface({ input: stdin, crlfDelay: Infinity }),
    write: line => print(`${line}\n`),
    tools: {
      view: () => guest.view(),
      eval: args => guest.eval(args),
      adopt: args => guest.adopt(args),
      dismiss: args => guest.dismiss(args),
      forget: args => guest.forget(args),
      send: args => guest.send(args),
    },
  });
};

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch(e => {
    console.error(e.message);
    process.exit(1);
  });
}

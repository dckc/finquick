# Contributing to gcaps

What no one file says: how the pieces fit, who holds what, and how to
test and deploy. What each piece does is in its JSDoc. To get gcaps
running, see the [README](README.md).

## Rows are capabilities

An Apps Script web app runs as you and holds the Gmail and Calendar
authority. A row of a sheet is a **grant**, one narrow view: a Gmail
query, one calendar. A grant's `id` is the SHA-256 of a secret nobody
keeps; shares name it by id. A **webkey** reaches only invitations and
guests:

```
https://script.google.com/macros/s/<deployment>/exec#s=<swiss number>
```

Browsers don't send the fragment, so the secret stays out of logs;
programs POST `{ s, path, method, args }` in the body. A webkey row's
`id` is the SHA-256 of its swiss number, which isn't stored.

The row kinds are one formula kind, parameterized by sheet and row
type, as Endo's formulas are: invitations and guests point at grants,
a DAG. A guest reaches a grant through a Horton stub, which notes each
call to the guest's blame before delivering it.

## Who holds what

- **The script** holds Gmail read-only, Calendar read-write (events on
  any of my calendars, and the list of them), plus Sheets and the
  spreadsheet's menu UI. Its manifest asks for no more.
- **The spreadsheet's editors** can share grants, revoke them, and
  change what they find. Edit access is sharing authority: keep the
  spreadsheet unshared.
- **An invitation's holder** can see who it's for and what's shared
  with them, and spend it, once, to become that guest.
- **A guest** (whoever holds its channel key) can list what's shared
  with it, by name, and call each, until the share expires or the
  owner clears it, its grant's id, or the guest's id.
- **The agent** holds petnames; the MCP server holds the keyring's
  secrets (but see the README's caveat about a shell).

## Where to look

In `src/`, Apps Script (one global scope, files loaded in name order;
`base.js` comes first):

- `gcaps.js`: the capability table (`makeCapTable_`), and how a call
  is made (`resolve_`, `invoke_`)
- `gmail.js`, `gcal.js`: the mail and calendar kinds of grant
- `invite.js`: guests, shares, invitations, and the Horton stub
  (`makeStub_`)
- `web.js`: `doPost`, the web app's entry point; `menu.js`: the
  owner's menu. Only their defaults name Apps Script's globals.
- `types/`: what `src/` uses that `@types/google-apps-script` lacks

The agent's side, in node. In `lib/`:

- `guest.js`: Endo's guest ops over the keyring (`makeGuest`)
- `keyring.js`: names in the XDG Secret Service, by `xdg:schema`
  (`com.madmode.gcaps.Name`, `.Message`), petname, and `workspace`:
  where the webkey is deployed (`dm93.org`, or `script.google.com`)
- `webkey.js`: parse a webkey, and call what it designates

In `scripts/`, the programs, each a `main()` whose defaults are the
process's own authority:

- `mcp.js`: the MCP server (`--workspace dm93.org` to see only that
  workspace's names); its `TOOLS` descriptions are what the agent reads.
  Its state goes under `~/.local/state/gcaps/`.
- `give.js`: `make give`; `keys.js`: `make keys`

## Testing

`make test` runs the stories (mail, a weekly review, guests and
invitations, the MCP server) with node's test runner, loading `src/`
as Apps Script does (`test/load.js`). `make typecheck` checks `src/`
against `types/`; from a worktree without node_modules, pass
`NODE_MODULES=~/projects/finquick/node_modules`.

## Deploying

`make deploy DEPLOYMENT_ID=…` keeps the URL that webkeys carry. The
menu runs the pushed code (`make push`); `doPost` runs the deployed
version. Sharing sets script property `spreadsheet`, which is how the
web app finds the sheets; until the first share, its replies aren't
JSON.

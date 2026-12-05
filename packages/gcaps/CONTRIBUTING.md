# Contributing to gcaps

How gcaps works, what's in each sheet, and how to test it. To get it
running, see the [README](README.md).

## Rows are capabilities

An Apps Script web app runs as you and holds the Gmail and Calendar
authority. A row of a sheet is a **grant**, one narrow view. Its `id`
is the SHA-256 of a secret that nobody keeps, so no webkey reaches it;
shares name it by id. A **webkey** reaches only invitations and guests:

```
https://script.google.com/macros/s/<deployment>/exec#s=<swiss number>
```

Browsers don't send the fragment, so the secret stays out of logs;
programs POST `{ s, path, method, args }` in the body. An invitation's
or guest's `id` is the SHA-256 of its swiss number, which isn't stored.

The row kinds are one formula kind, parameterized by sheet and row
type (`makeCapTable_` in `src/gcaps.js`), as Endo's formulas are:
invitations and guests point at grants, a DAG.

Who holds what:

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

The menu functions check that the caller is the owner (`asOwner_` in
`src/menu.js`): an ACL, a necessary evil while the menu and the web app
share a script.

## Grants

### Mail: the Webkeys sheet

Columns `id`, `query`, `note`, `created`, in any order below a header
row; sharing makes the sheet if it's missing. `threads(refine)` shows
the threads the query finds (at most 100), and `raw(id, refine)` a
message in one, as raw RFC 822. Editing the query steers what it sees;
to keep it to mail you've picked out, put a label in it. Clearing the
query stops it.

`refine` narrows: its terms must all match, along with the row's query.
So that they can only narrow it, they're plain: words, `"phrases"`, and
Gmail operators such as `from:`, `subject:`, `label:`, `after:`,
`older_than:`, maybe negated with `-`. No `OR`, grouping, or `in:`; see
`refineQuery_` in `src/gcaps.js`.

### Calendars

**Webkeys > Set up Calendars sheet** makes three sheets (the manifest
asks for Calendar: after `make push`, run `onOpen` again and grant it):

- **Calendar list**: my calendars, `name` and `id`. Setup is the only
  time the script lists them; run it again for calendars made since.
- **Calendars**: one row per grant. `calendar` is a drop-down of those
  names; `write` and `projects style` are checkboxes. Then `note`, `id`,
  `created`, and (hidden) `calendarId`.
- **Log**: a row per write, made before the write is sent: `when`,
  `webkey` (the guest's id), `method`, `event`, `before`, `after`.
  Without it, nothing writes.

A Calendars row records its calendar's id when it gets its own; if the
row's calendar later names another calendar, it's refused (clear its
id, and share it again). Unchecking write steers it to read-only. Write
needs projects style.

`list({ search, from, through })` and `get(id)`. Search terms add up,
and the window (by default, a year back through 13 weeks ahead) only
shrinks.

**Projects style:** each project is an all-day event, and its start
date is the next review. Weeks run Sunday through Saturday; a project
is **overdue** iff it starts on or before this week's Saturday, and its
**priority** is by weekday: Tuesday High, Wednesday Normal, Thursday
Low. `review(id, { week, priority })` moves it to that priority's
weekday in the week of `week`, keeping its length; it refuses a day not
after this week, a timed event, or a recurring one. `note(id, text)`
adds a line to the description, escaped.

## Guests, invitations, and the Calls sheet

**Webkeys > Share the selected row with a guest** gives the row an id,
if it hasn't one, and adds a share. A guest that hasn't accepted gets
an invitation; the dialog offers Copy or Download, never shows it, and
draws a robot from its id to say which it is. Sharing also sets script
property `spreadsheet`, which is how the web app finds the sheets;
until the first share, the web app's replies aren't JSON.

- **Guests**: a row per guest; its `id` is its channel key's hash, once
  it accepts. Clearing it ends the guest.
- **Shares**: a row per name a guest sees: the grant it names, and when
  it expires. Clearing the row ends that share; clearing the grant's id
  ends all its shares.
- **Invitations**: each invitation's guest, the one it was claimed from
  (`parent`), and when it was spent. An invitation answers as ERTP does
  for a payment: `getAmountOf()`, `claim()`, and `accept()`, the last
  two spending it, under the lock.
- **Calls**: a row per call a guest makes, noted before it's delivered,
  whatever the method: when, the guest, its id, the name it called by,
  the method, the args. What a guest's `lookup` answers is a Horton
  stub (`makeStub_` in `src/invite.js`); without a Calls sheet, no
  guest's call goes through.

A channel answers `list()`, and a path's names are looked up in it;
`invoke_` refuses an answer that is a reference rather than data, so a
share is reached only by path.

## The agent's side

`scripts/mcp.js` is an MCP server (stdio) with Endo's guest ops:
`view`, `eval`, `adopt`, `dismiss`, `forget`, `send`; their
descriptions, in `TOOLS`, are what the agent reads. A name in the
keyring (`service gcaps`) is a host; what it shares is a path under it,
as on endo-but-for-bots (`dan/projects`). `eval` follows Endo's
`evaluate(source, codeNames, petNames)`; the source is one call,
`E(p).method(args)` with JSON args, taken apart, not evaluated
(`parseCall` in `scripts/guest.js`).

`make give` (`scripts/give.js`) claims a pasted invitation at once, so
the pasted copy stops working, and puts the fresh one in the agent's
inbox (`service gcaps-inbox`) for it to adopt or dismiss. `make keys`
lists the keyring's names and labels, never secrets.

Under `~/.local/state/gcaps/`, `calls.jsonl` is the agent's side of the
Horton log (each call, before it's sent), and `outbox.jsonl` holds what
it `send`s to a host.

## Testing

`make test` runs the stories (mail, a weekly review, guests and
invitations, the MCP server) with node's test runner, loading `src/`
as Apps Script does: one global scope, files in name order
(`test/load.js`). `make typecheck` checks `src/` against `types/`;
from a worktree without node_modules, pass
`NODE_MODULES=~/projects/finquick/node_modules`.

`make deploy DEPLOYMENT_ID=…` keeps the URL that webkeys carry.

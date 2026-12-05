# gcaps - webkeys for narrow views of Google data, from Apps Script

Gmail's narrowest OAuth scope, `gmail.readonly`, reads the whole
mailbox. To let an agent (or anyone) see some threads and nothing more,
the narrowing has to happen in code. Here it happens inside Google: an
Apps Script web app runs as you and holds the Gmail authority, and each
**webkey** it hands out names one row of the **Webkeys** sheet:

```
https://script.google.com/macros/s/<deployment>/exec#s=<swiss number>
```

Browsers don't send the fragment, so the secret stays out of logs;
programs POST it in the body.

A row's webkey shows the threads its Gmail query finds, and their
messages as raw RFC 822 (`.eml`). Editing the query steers what the
webkey sees without minting a new one; to keep a webkey to mail you've
picked out, put a label in its query (`label:agent roof claim`). See
`src/gcaps.js` for the design.

Calendars are the second kind: a webkey for a row of the **Calendars**
sheet sees one calendar. With write and projects style checked, it can
also review and annotate projects, the way I keep my GTD projects
calendar; see [Calendars](#calendars) and `src/gcal.js`.

Who holds what:

- **The script** holds Gmail read-only, Calendar read-write (events on
  any of my calendars, and the list of them), plus Sheets and the
  spreadsheet's menu UI. Its manifest asks for no more.
- **The spreadsheet's editors** can mint webkeys, revoke them, and
  change what they find. Edit access is minting authority: keep the
  spreadsheet unshared.
- **A mail webkey's holder** can list what its query shows and fetch
  those messages, and narrow the query with more terms
  (`after:2001/01/01`). Nothing else; not the sheet, not other webkeys.
- **A calendar webkey's holder** can list and get its calendar's events,
  narrowed by search and date; and, if its row allows, review and note
  them. Nothing else: not other calendars, not the list of them.
- **An invitation's holder** can see who it's for and what's shared
  with them, and spend it, once, to become that guest. It reaches
  nothing else.
- **A guest** (whoever holds its channel key) can list what's shared
  with it, by name, and use each, until the share expires or the
  owner clears it, its grant's id, or the guest's id.

## Set up

With `clasp login` done (it's in the repo's devDependencies):

1. `make create`: a new spreadsheet, **Agent webkeys**, with this script
   bound to it.
2. `make push`, then in the script editor run `onOpen` once and grant
   the permissions it asks for.
3. `make deploy`. Note the deployment id; later deploys need it
   (`make deploy DEPLOYMENT_ID=AKf...`) to keep the URL that webkeys carry.
4. In the script editor's Project Settings, add script property
   `webAppUrl`: the deployment's `/exec` URL,
   `https://script.google.com/macros/s/<deployment id>/exec` (on Google
   Workspace, `.../a/<domain>/macros/s/...`). Minting won't guess it:
   `ScriptApp.getService().getUrl()` can name another deployment.

## Mint a webkey

The Webkeys sheet has columns `id`, `query`, `note`, `created` (in any
order, below a header row). The first **Webkeys > Mint webkey for
selected row** makes the sheet if it's missing.

1. In a new row, put a Gmail query, e.g. `label:agent roof claim`, and a
   note, e.g. `for Claude: hail roof`.
2. Select the row and pick **Webkeys > Mint webkey for selected row**.
   The row gets an `id` (the SHA-256 of the webkey's secret) and a
   `created` time. The dialog doesn't show the webkey, so no one can
   read it over your shoulder: **Copy** or **Download** it, now; it
   isn't offered again. A robot's face drawn from the `id`, and the
   id's first 8 hex digits, say which row it's for.
4. Paste it where it goes, unseen:
   - `make key KEY=~/dmfin/.tmp/keys/fin-agent.webkey` reads it without
     echoing, saves it mode 0600 (never over a file), and prints the
     id's first 8 hex digits.
   - The web app's page, opened without a webkey (the bare `/exec` URL),
     takes one in a hidden box, draws its robot, and downloads it.
     Opened with one, it draws that webkey's robot.
5. To revoke it, delete the row, or clear its `id` (then you can mint
   the row again, for a new webkey). Clearing the query also stops it.

Minting also sets script property `spreadsheet` to this spreadsheet's
id; that's how the web app finds the sheet. Until the first mint, the
web app's replies aren't JSON.

## Use it

- In a browser, the webkey shows the threads, with an `.eml` button per
  message.
- `make cache WEBKEY=<file> OUT=<dir>` saves each message once as
  `<date>-<subject>-<id>.eml`, and the query's results as `threads.json`.
  Keep the webkey file mode 0600.

A query finds at most 100 threads. To see others, narrow it: in the
page's box, or `make cache ... REFINE='after:2001/01/01 before:2002/01/01'`.
The terms must all match, along with the row's query. So that they can
only narrow it, they're plain: words, `"phrases"`, and Gmail operators
such as `from:`, `subject:`, `label:`, `after:`, `older_than:`, maybe
negated with `-`. No `OR`, grouping, or `in:`; see `refineQuery_` in
`src/gcaps.js`.

## Calendars

### Set up

The manifest now asks for Calendar too: after `make push`, run `onOpen`
in the script editor again and grant it. Then **Webkeys > Set up
Calendars sheet** makes three sheets:

- **Calendar list**: my calendars, `name` and `id`. Setup is the only
  time the script lists them; run it again for calendars made since.
- **Calendars**: one row per webkey. `calendar` is a drop-down of those
  names; `write` and `projects style` are checkboxes; picking Projects
  checks projects style. Then `note`, `id`, `created`, and (hidden)
  `calendarId`.
- **Log**: a row per write, made before the write is sent: `when`, which
  `webkey` (its id), `method`, `event`, `before`, `after`. Without it,
  webkeys can't write.

Mint a Calendars row as for mail. Minting records the calendar's id; if
the row's calendar later names another calendar, its webkey is refused
(mint again). Unchecking write steers the webkey to read-only. Write
needs projects style: minting refuses write without it.

### Projects style

Each project is an all-day event, and its start date is the next review.
Weeks run Sunday through Saturday:

- **overdue** iff it starts on or before this week's Saturday
- **priority** by its weekday: Tuesday High, Wednesday Normal, Thursday
  Low; else none

`review(id, { week, priority })` moves a project to that priority's
weekday in the week of `week` (any day of it), keeping its length. It
refuses a day not after this week, a timed event, or a recurring one.
`note(id, text)` adds a line to the description; text is escaped, and
what was there stays.

### Use it

`scripts/gcal.js` chains to narrow, then fires, as toybox's WebApp does:

```js
const cal = makeCalendar(makeCall(webkey, fetch));
await cal.search('roof').through('2027-03-01').list();
await cal.event(id).review({ week: '2026-12-13', priority: 'High' });
await cal.event(id).note('called the adjuster');
```

Narrowing goes with each request: search terms add up, and the window
(by default, a year back through 13 weeks ahead) only shrinks. From the
shell, with the webkey in a 0600 file:

```
node scripts/gcal.js KEY list [SEARCH]
node scripts/gcal.js KEY get EVENT_ID
node scripts/gcal.js KEY review EVENT_ID 2026-12-13 High
node scripts/gcal.js KEY note EVENT_ID 'called the adjuster'
```

## Guests

A webkey goes wherever it's copied, and works until revoked. So
rather than copy a grant's webkey to an agent, share the grant with a
**guest**, by a name of your choosing; this spreadsheet is the guest's
**host**. A guest accepts an **invitation**, once, for a channel key
that only its holder keeps (an agent's holder, say: the program that
keeps secrets so the agent needn't). Through the channel, the guest
reaches what's shared with it by path: `["projects"]`.

1. Select a row of Webkeys or Calendars, and pick **Webkeys > Share the
   selected row with a guest**. Name the guest (`claude`), the name it
   will see the row as (`projects`), and how many days, or none. If the
   guest has accepted already, that's all: it sees the new name at
   once. If not, you get an invitation: Copy or Download it; it isn't
   shown.
2. The holder runs `make give` and pastes it; see below.

The **Guests** sheet has a row for each guest: its channel key's id,
once it accepts. The **Shares** sheet has a row for each name a guest
sees: the grant it names, and when it expires. The **Invitations**
sheet keeps each invitation's guest, the one it was claimed from
(`parent`), and when it was spent. Clearing a share's row ends that
share; clearing a grant row's id ends all its shares; clearing a
guest's id ends the guest.

Every call a guest makes is noted in the **Calls** sheet before it's
delivered, as in Horton ("Who done it?"): when, the guest, its id, the
name it called by, the method, and the args, reads and writes alike.
Without a Calls sheet, no guest's call goes through. The Log keeps a
write's before and after, for undo.

An invitation answers as ERTP does for a payment: `getAmountOf()`,
`claim()`, and `accept()`, the last two spending it. A channel answers
`list()`, and a path's names are looked up in it. See `src/invite.js`.

## An agent as a guest: the MCP server

`scripts/mcp.js` is an MCP server (stdio) that makes an agent a guest
of its hosts, with the guest ops of toybox's wallet and Endo's. The
agent holds names; the webkeys stay in the keyring (the XDG Secret
Service, `service gcaps`):

```
claude mcp add gcaps -- node ~/dmfin/finquick-gcal/packages/gcaps/scripts/mcp.js
```

- **view**: your names and your messages. A name is a host; under it,
  what the host shares with you now, as `dan/projects` (Endo's
  petname paths, as on endo-but-for-bots).
- **eval**(source, codeNames, petNames): as Endo's evaluate, with
  `codeNames[i]` in the source standing for `petNames[i]`, a name or a
  path. For now the source is one call, `E(p).list({"search": "roof"})`,
  args as JSON; it's taken apart, not evaluated.
  `E(p).__getMethodNames__()` says what a name offers.
- **adopt**(number, petName): accept the invitation a message carries,
  becoming its host's guest; petName is your name for the host.
- **dismiss**(number), **forget**(name): drop a message, or a host.
  Forgetting doesn't revoke; a name under a host is the host's to
  revoke.
- **send**(to, strings): ask a host for something, in words. It goes
  to `~/.local/state/gcaps/outbox.jsonl` for now.

The agent's side of the Horton log: each call it asks of a host is
noted in `~/.local/state/gcaps/calls.jsonl` before it's sent.

To give the agent an invitation: `make give`, and paste it. It's
claimed at once, so the pasted copy (in a clipboard's history, say)
stops working; if someone spent it first, `give` says so. The fresh
one waits in the agent's inbox (the keyring, `service gcaps-inbox`) as
a message saying what it's for; the agent adopts it, or dismisses it.
`make keys` lists the keyring's names, and what each is for; `make
import NAME=… KEY=FILE` moves a webkey file into the keyring, after
which the file can go.

An agent with a shell as you can still run `secret-tool lookup` itself:
this keeps secrets off the easy path, but doesn't confine the agent.

## Test

`make test` runs the stories (mail, a weekly review, guests and
invitations, and the MCP server) with node's test runner; `make typecheck` checks `src/`.

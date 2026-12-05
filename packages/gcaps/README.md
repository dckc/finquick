# gcaps - narrow views of Google data, from Apps Script, for agents as guests

Gmail's narrowest OAuth scope, `gmail.readonly`, reads the whole
mailbox. To let an agent (or anyone) see some threads and nothing more,
the narrowing has to happen in code. Here it happens inside Google: an
Apps Script web app runs as you and holds the Gmail and Calendar
authority. A row of a sheet is a **grant**, one narrow view: the
threads a Gmail query finds (the **Webkeys** sheet), or one calendar's
events (the **Calendars** sheet). See `src/gcaps.js` for the design.

You share a grant with a **guest**, under a name of your choosing; the
spreadsheet is the guest's **host**. An agent becomes a guest by
accepting an **invitation**, a **webkey** that works once:

```
https://script.google.com/macros/s/<deployment>/exec#s=<swiss number>
```

Accepting it gets a channel key, which only the agent's holder keeps;
through it, the guest reaches what's shared by name: `dan/projects`.
Every call a guest makes is noted, to its blame, before it's delivered.
Browsers don't send the fragment, so the secret stays out of logs;
programs POST it in the body.

Who holds what:

- **The script** holds Gmail read-only, Calendar read-write (events on
  any of my calendars, and the list of them), plus Sheets and the
  spreadsheet's menu UI. Its manifest asks for no more.
- **The spreadsheet's editors** can share grants, revoke them, and
  change what they find. Edit access is sharing authority: keep the
  spreadsheet unshared.
- **An invitation's holder** can see who it's for and what's shared
  with them, and spend it, once, to become that guest. It reaches
  nothing else.
- **A guest** (whoever holds its channel key) can list what's shared
  with it, by name, and call each, until the share expires or the
  owner clears it, its grant's id, or the guest's id:
  - a **mail** grant lists what its query shows and fetches those
    messages, and its query can be narrowed with more terms
    (`after:2001/01/01`);
  - a **calendar** grant lists and gets its calendar's events, narrowed
    by search and date; and, if its row allows, reviews and notes them.

  Nothing else: not the sheet, not other grants, not other calendars.
  A grant's own id is no webkey; only a guest reaches it.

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
   Workspace, `.../a/<domain>/macros/s/...`). Sharing won't guess it:
   `ScriptApp.getService().getUrl()` can name another deployment.

Sharing sets script property `spreadsheet` to this spreadsheet's id;
that's how the web app finds the sheets. Until the first share, the web
app's replies aren't JSON.

## Grants

### Mail

The Webkeys sheet has columns `id`, `query`, `note`, `created` (in any
order, below a header row); sharing makes the sheet if it's missing. In
a row, put a Gmail query, e.g. `label:agent roof claim`, and a note,
e.g. `for Claude: hail roof`.

A mail grant's `threads(refine)` shows the threads its query finds, and
`raw(id, refine)` a message in one, as raw RFC 822 (`.eml`). Editing the
query steers what it sees; to keep it to mail you've picked out, put a
label in its query. Clearing the query stops it.

A query finds at most 100 threads. To see others, narrow it with
`refine`, e.g. `after:2001/01/01 before:2002/01/01`. The terms must all
match, along with the row's query. So that they can only narrow it,
they're plain: words, `"phrases"`, and Gmail operators such as `from:`,
`subject:`, `label:`, `after:`, `older_than:`, maybe negated with `-`.
No `OR`, grouping, or `in:`; see `refineQuery_` in `src/gcaps.js`.

### Calendars

The manifest asks for Calendar too: after `make push`, run `onOpen` in
the script editor again and grant it. Then **Webkeys > Set up Calendars
sheet** makes three sheets:

- **Calendar list**: my calendars, `name` and `id`. Setup is the only
  time the script lists them; run it again for calendars made since.
- **Calendars**: one row per grant. `calendar` is a drop-down of those
  names; `write` and `projects style` are checkboxes; picking Projects
  checks projects style. Then `note`, `id`, `created`, and (hidden)
  `calendarId`.
- **Log**: a row per write, made before the write is sent: `when`,
  `webkey` (the guest's id), `method`, `event`, `before`, `after`. Without it,
  nothing writes.

A Calendars row gets its calendar's id when it's first shared; if the
row's calendar later names another calendar, it's refused (clear its id,
and share it again). Unchecking write steers it to read-only. Write
needs projects style: sharing refuses write without it.

`list({ search, from, through })` and `get(id)`. Narrowing goes with
each request: search terms add up, and the window (by default, a year
back through 13 weeks ahead) only shrinks.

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

## Guests

1. Select a row of Webkeys or Calendars, and pick **Webkeys > Share the
   selected row with a guest**. Name the guest (`claude`), the name it
   will see the row as (`projects`), and how many days, or none. The row
   gets an `id` (the SHA-256 of a secret nobody keeps) and a `created`
   time, if it hasn't one. If the guest has accepted already, that's
   all: it sees the new name at once. If not, you get an invitation.
   The dialog doesn't show it, so no one can read it over your
   shoulder: **Copy** or **Download** it, now; it isn't offered again.
   A robot's face drawn from its id says which it is.
2. The agent's holder runs `make give` and pastes it; see below.

The **Guests** sheet has a row for each guest: its channel key's id,
once it accepts. The **Shares** sheet has a row for each name a guest
sees: the grant it names, and when it expires. The **Invitations**
sheet keeps each invitation's guest, the one it was claimed from
(`parent`), and when it was spent. Clearing a share's row ends that
share; clearing a grant row's id (or deleting the row) ends all its
shares; clearing a guest's id ends the guest.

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
`make keys` lists the keyring's names, and what each is for.

An agent with a shell as you can still run `secret-tool lookup` itself:
this keeps secrets off the easy path, but doesn't confine the agent.

## Test

`make test` runs the stories (mail, a weekly review, guests and
invitations, and the MCP server) with node's test runner; `make
typecheck` checks `src/`.

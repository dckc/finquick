# gcaps - let an agent see some of your Gmail and Calendar, and no more

Google's OAuth scopes are coarse: `gmail.readonly` reads the whole
mailbox. gcaps narrows inside Google. An Apps Script web app holds the
authority, each row of a spreadsheet is a narrow **grant** (a Gmail
query, one calendar), and an agent reaches the grants you share with it
as a **guest**, by petname (`dan/projects`), holding no secrets, with
every call noted to its blame.

## Getting started

With `clasp login` done (it's in the repo's devDependencies):

```
make create    # a spreadsheet, Agent webkeys, with this script bound to it
make push      # then, in the script editor, run onOpen once and grant what it asks
make deploy    # note the deployment id: later, make deploy DEPLOYMENT_ID=AKf...
```

In the script editor's Project Settings, add script property
`webAppUrl`: the deployment's `/exec` URL.

Then share something:

1. For mail, put a Gmail query (`label:agent roof claim`) and a note in
   a row of the **Webkeys** sheet. For a calendar, pick **Webkeys > Set
   up Calendars sheet** and pick a calendar in a row of **Calendars**.
2. Select the row and pick **Webkeys > Share the selected row with a
   guest**: the guest (`claude`), the name it sees (`projects`), and
   days, or none. Copy the invitation; it isn't shown.
3. Give it to the agent, and let the agent in:

   ```
   make give      # paste the invitation, unseen
   claude mcp add gcaps -- node ~/dmfin/finquick-gcal/packages/gcaps/scripts/mcp.js
   ```

4. Ask the agent to `view` and adopt the invitation, naming you
   (`dan`). Then `view` shows `dan/projects`, and
   `eval E(p).list()` with `p` as `dan/projects` lists the calendar.

## What a guest can reach, and no more

- **Mail:** the threads its row's query finds, and their messages as
  `.eml`; it can narrow the query, never widen it.
- **A calendar:** its events, by search and date; with write and
  projects style, it can review and note projects.
- **Nothing else:** not the sheet, not other grants, not other
  calendars. You revoke a share, a grant, or a guest by clearing a
  cell; a share can expire on its own.
- **Accountable:** each call a guest makes is a row in the **Calls**
  sheet before it's delivered, as in Horton ("Who done it?"); each
  write, with its before and after, in the **Log**.

The agent holds petnames; the secrets stay in the XDG Secret Service.
An agent with a shell as you can still run `secret-tool lookup`
itself: this keeps secrets off the easy path, but doesn't confine it.

How it fits together, and how to test it: [CONTRIBUTING.md](CONTRIBUTING.md).

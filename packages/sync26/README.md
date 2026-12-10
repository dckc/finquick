# sync26: Apps Script for the finSync sheet

Transaction sync, rules, and [justInCase](justInCase.js), a dead man's switch that shares Drive folders if the owner stops postponing the deadline.

## Deploy: `make push`

Git is the source; don't edit in the Apps Script editor.

```sh
make push
```

`make push` runs `make check` first: [check-load.mjs](check-load.mjs) compiles all the `.js` files as one script. Apps Script loads every file into one global scope, so a top-level name declared in two files (`const NonNullish`, 2026-11-12) breaks the whole project, and nothing says so until something runs.

## justInCase monitoring with healthchecks.io

`justInCaseHeartbeat` runs every 6 hours. It pings a healthchecks.io check when the switch is armed, or pings `/fail` with what's wrong (by row number, no folders or addresses). If the project doesn't load, no ping arrives, and healthchecks.io alerts on that.

To set it up:

1. In healthchecks.io, create a check: period 6 hours, grace 1 hour.
2. In Apps Script **Project Settings → Script Properties**, set `HC_PING_URL` to the check's ping URL. Keep it out of git: anyone with it can send pings that mask a failure.
3. `make push`
4. In the Apps Script editor, run `installHeartbeat` once.
5. From the sheet's menu, run **Share Just In Case**. It should re-arm the switch and leave the heartbeat trigger in place (Apps Script **Triggers** page).

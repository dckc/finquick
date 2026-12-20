# gc-sync1 - Categorize Splits from GnuCash UI

**STATUS: WIP**. see [finquick issue
#51](https://github.com/dckc/finquick/issues/51).

After importing transactions, these help empty Imbalance-USD. Each is
an item in the **Reports > Finquick** menu (GnuCash 5 puts every
Scheme menu extension under Reports; see `finquick-menu.scm`), once
GnuCash is [configured](#load-gnucash-menu-handlers). Each shows what
it would change and asks first.

## Group charges by merchant

**Clean Descriptions** strips payment-processor prefixes (`TST*`,
`SQ *`, `DDA PUR `, ...) from uncategorized descriptions, so sorting
the register by description groups by merchant. The prefixes are a
list in `clean-desc-lib.scm`.

## Say what Amazon charges were for

First, download your order history as CSV with the
[azad](https://github.com/philipmulcahy/azad) browser extension,
covering the dates of the charges.

Then **Match Amazon Orders**, and pick the CSV.[^zenity] Each
uncategorized Amazon charge it can match to an order gets a memo with
the order's items and id, and a document link to the order's page.

## Categorize with an LLM agent

The agent proposes; you decide. Ask it to categorize Imbalance, and
give it what it needs: the book (read-only), receipts, your answers.
It writes a proposal file: for each split, by GUID, how it looks now
and what to set (account, description, memo), with a reason.

Then **Apply Proposed Changes**, and pick the file.[^zenity] Uncheck
any change you don't want; the rest are applied if their splits still
look as expected. What was applied, declined, or skipped (and why)
goes in `NAME.outcome.scm` beside the proposal. Proposals can't split
a transaction or change an amount; do those in the register.

For the agent: the format is in `propose-lib.scm`; it's read as data,
never evaluated. Write each batch to a new file, since an outcome
reports on its proposal as applied. Check that a file parses before
handing it over, from this directory:

```sh
guile -L . -c '(use-modules (propose-lib)) (display (length (read-proposal (open-input-file (cadr (command-line))))))' FILE.scm
```

## Deprecated

 - **Push Uncat Txs** and **Pull Categories** (`sync-uncat.scm`) sent
   uncategorized transactions to a Google Sheet and pulled categories
   back. Pull never worked; proposals replace both.
 - **Link Amazon Orders** and **Shorten Amazon Memos** fix up charges
   matched before Match set links and wrote short memos itself.

[^zenity]: The file chooser is `zenity`. For proposals it starts in
    the folder of the last one picked, else `$FINQUICK_PROPOSALS`, else
    home; without zenity, Apply can't pick a file. Without zenity,
    Match reads `~/Downloads/amazon_order_history.csv`.

## Load GnuCash Menu Handlers

Following conventions for [loading a custom
report](https://wiki.gnucash.org/wiki/Custom_Reports#Loading_Your_Report),
put something like this in `~/.config/gnucash/config-user.scm`:

```scm
(load (gnc-build-userdata-path "clean-desc.scm"))
(load (gnc-build-userdata-path "amazon-match.scm"))
(load (gnc-build-userdata-path "propose.scm"))
```

Then `make install` symlinks the `.scm` files in this dir into
`~/.local/share/gnucash/`, and restart GnuCash.

## Testing

`make test` runs the tests of the pure parts (`clean-desc-lib.scm`,
`amazon-match-lib.scm`, `propose-lib.scm`) with plain guile. For
trying a menu item on a copy of the book, see
[CONTRIBUTING.md](CONTRIBUTING.md).

# mailcaps: a mail archive as a filesystem you hold by capability

A mail archive, sealed with [trover](../trover/README.md), served read-only over [9P](https://en.wikipedia.org/wiki/9P_(protocol)) ([9P2000.L](https://github.com/chaos/diod/blob/master/protocol.md)) from a [Worker](https://developers.cloudflare.com/workers/)'s [`connect()` handler](https://developers.cloudflare.com/workers/runtime-apis/handlers/connect/): the attach name is the capability of a list of messages, and the tree is `/YYYY/MM/<date>-<subject>-<id>.eml`, filed by the date the sender wrote, plus `/index.tsv` of Message-ID, Date, From and Subject. The same Worker serves a web page that lists and searches the mail, decrypting it in the browser. Plans: [finquick#86](https://github.com/dckc/finquick/issues/86).

## Getting started

`wrangler dev` listens for 9P on port 15640, and serves its local [R2](https://developers.cloudflare.com/r2/) bucket over [S3](https://developers.cloudflare.com/r2/local-development/#serve-buckets-over-the-s3-api) so trover's scripts can fill it. With an archive index (`message_id`, `date`, `from`, `subject`, then `path`, `offset`, `length`) and the files it points to under `ROOT`:

```sh
npm install
npx wrangler dev &
export S3_ENDPOINT=http://127.0.0.1:18787/cdn-cgi/local/r2/s3 S3_BUCKET=mailcaps S3_REGION=auto
export AWS_ACCESS_KEY_ID=local-dev AWS_SECRET_ACCESS_KEY=local-dev-secret
t=node_modules/trover/scripts
$t/seal.js index.tsv ROOT convergence.secret list.tsv
$t/seal-list.js list.tsv convergence.secret > list.cap; chmod 600 list.cap
$t/9p.js 127.0.0.1:15640 list.cap ls /2006/11
```

Or mount it with the kernel's 9P client; the attach name then shows in `/proc/mounts`, readable by every local user:

```sh
sudo mount -t 9p -o ro,trans=tcp,port=15640,version=9p2000.L,aname=$(cat list.cap) 127.0.0.1 /mnt/mail
```

`./scripts/mailcaps.js` is trover's `ls`/`cat`/`grep`, where `cat` takes a Message-ID with or without its `<>`, plus `mbox`, for reading with a mail reader:

```sh
./scripts/mailcaps.js mbox list.tsv connolly@w3.org > mine.mbox   # TERMs select, as for ls
mutt -R -f mine.mbox
```

The mbox holds the messages in the clear, so keep it where you'd keep them.

Over 9P, the Worker decrypts what it serves, so it sees the messages it is asked for; run it where you'd keep them. It uses only R2, `connect()` and [static assets](https://developers.cloudflare.com/workers/static-assets/), which self-hosted [workerd](https://github.com/cloudflare/workerd) can serve too.

## Read it in a browser, decrypted there

With `wrangler dev` running, open <http://127.0.0.1:18787/> and paste the list's capability (`cat list.cap`) into the form, as a password: your browser's password manager can then keep it, encrypted, and fill it in next time. While the tab is open the page keeps it in [session storage](https://developer.mozilla.org/en-US/docs/Web/API/Window/sessionStorage), so a reload doesn't ask again; **Close** forgets it there. In Chromium, the page stores and gets it back with the [Credential Management API](https://w3c.github.io/webappsec-credential-management/), offering to save it, and the browser's account chooser picks among several lists.

A link with the capability as its [fragment](https://www.rfc-editor.org/rfc/rfc3986#section-3.5), `http://127.0.0.1:18787/#tv2.…`, opens the list too; browsers don't send a fragment, and the page takes it out of the URL bar at once. But the browser's history has already recorded the URL (Chromium's does, fragment and all) and may suggest it as you type, so a link is for handing a list on, not for opening it every day.

It lists the mail newest first, as it arrived (the list's order, last first), with a search bar on top; a message opens as its headers and text, HTML mail as its text. The Worker serves only the page and ciphertext (`GET /o/<storage index>`); the page opens the list and each message with [WebCrypto](https://www.w3.org/TR/WebCryptoAPI/). A [Content-Security-Policy](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CSP) lets the page load only its own script and fetch only from its own origin, and HTML mail is parsed for its text, never rendered, so nothing in a message runs or loads.

A search is a list of terms, all of which must hold (no OR); matching ignores case and finds text anywhere in a field:

| term | matches messages |
|---|---|
| `html`, `"html 4.0"` | with it in any label: From, Subject, Date, Message-ID |
| `from:tim`, `subject:"re: html"`, `id:1164934539` | with it in that label; any column of the list works as a field |
| `after:2006-11-20`, `before:2006-12-01` | sent on or after, or before, that day, as the sender dated it |
| `to:www-html`, `cc:timbl` | with it in that header |
| `body:"style sheets"` | with it in the text: the first text/plain part, else text/html |
| `-word`, `-from:x`, `-body:x` | without it |

The list holds only From, Subject, Date and Message-ID, so searches on those are instant. `to:`, `cc:` and `body:` fetch and decrypt each message the other terms leave, eight at a time, showing matches as they're found; over a local Worker, searching the bodies of a whole month, 7,242 messages and 92 MB, took 16 seconds, or 5 once the browser had cached them (sealed objects never change, so they're cached for good). An unknown field, such as Gmail's `label:` or `has:attachment`, is reported, not ignored.

## Testing

- `npm test`: the unit tests.
- `npm run test:e2e`: synthetic mail (`scripts/synth-mail.js`), sealed into `wrangler dev`'s local R2 and read back from the Worker, over 9P and over HTTP as the page reads it.
- `make trial`: the same mail sealed into the bucket that `ENV` names (by default trover's local Garage), then every capability verified. For a month of a real archive, `make extract SQFS=… MONTH=YYYY-MM` reads it from a squashfs with `unsquashfs`, without mounting it, and says what to pass to `make trial`. What it extracts stays under `.work/`, mode 0700.

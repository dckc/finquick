# mailcaps: a mail archive as a filesystem you hold by capability

A mail archive, sealed with [trover](../trover/README.md), served read-only over [9P](https://en.wikipedia.org/wiki/9P_(protocol)) ([9P2000.L](https://github.com/chaos/diod/blob/master/protocol.md)) from a [Worker](https://developers.cloudflare.com/workers/)'s [`connect()` handler](https://developers.cloudflare.com/workers/runtime-apis/handlers/connect/): the attach name is the capability of a list of messages, and the tree is `/YYYY/MM/<date>-<subject>-<id>.eml`, filed by the date the sender wrote, plus `/index.tsv` of Message-ID, Date, From and Subject. Plans: [finquick#86](https://github.com/dckc/finquick/issues/86).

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

The Worker decrypts what it serves, so it sees the messages it is asked for; run it where you'd keep them. It uses only R2 and `connect()`, which self-hosted [workerd](https://github.com/cloudflare/workerd) runs too.

## Testing

- `npm test`: the unit tests.
- `npm run test:e2e`: synthetic mail (`scripts/synth-mail.js`), sealed into `wrangler dev`'s local R2 and read back over 9P from the Worker.
- `make trial`: the same mail sealed into the bucket that `ENV` names (by default trover's local Garage), then every capability verified. For a month of a real archive, `make extract SQFS=… MONTH=YYYY-MM` reads it from a squashfs with `unsquashfs`, without mounting it, and says what to pass to `make trial`. What it extracts stays under `.work/`, mode 0700.

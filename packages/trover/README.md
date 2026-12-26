# trover: durable objects you hold by capability

Each object (a mail message, a photo, a statement) becomes one encrypted object in any S3-compatible bucket: R2, Garage, AWS. The key that decrypts it is its capability: whoever holds `tv1.…` can read that object and no other, and the bucket's host sees only ciphertext under names that reveal nothing. A capability list, a TSV of labels and capabilities, is a grant of everything on it, and can itself be sealed, served as a read-only filesystem over 9P, or narrowed by handing on fewer lines. Plans: [finquick#86](https://github.com/dckc/finquick/issues/86).

## Getting started

With an index that locates objects as byte ranges of files under `ROOT` (a header of label columns, the first being the key, then `path`, `offset` and `length`), and a bucket:

```sh
npm install
head -c 32 /dev/urandom > convergence.secret; chmod 600 convergence.secret
export S3_ENDPOINT=http://127.0.0.1:3900 S3_BUCKET=trove S3_REGION=garage
export AWS_ACCESS_KEY_ID=… AWS_SECRET_ACCESS_KEY=…
node scripts/seal.js index.tsv ROOT convergence.secret list.tsv
node scripts/trover.js ls list.tsv christmas            # labels only; fetches nothing
```

`list.tsv` has the index's label columns, then each object's `length` and `cap`. It grants read access to all of them, so it's written mode 0600.

## ls, cat and grep over a capability list

```sh
node scripts/trover.js cat list.tsv KEY                    # by the first column
node scripts/trover.js grep -i list.tsv PATTERN TERM...    # TERMs narrow by label first
(head -1 list.tsv; grep -i 'html 4' list.tsv) > html4.list.tsv   # a narrower list to hand on
```

## A capability list as a filesystem, over 9P

`serveLists` in `src/serve.js` speaks 9P2000.L on a socket, such as a Worker's `connect()` handler. The attach name is the capability of a sealed list, so one attach is one grant. The tree is that list, placed by a function of each row, plus `/index.tsv` of the labels. Listing and `stat` fetch nothing; a file is fetched and decrypted when read. [mailcaps](../mailcaps/README.md) is one such server.

```sh
node scripts/seal-list.js list.tsv convergence.secret > list.cap; chmod 600 list.cap
node scripts/9p.js 127.0.0.1:15640 list.cap ls /         # a userspace client; no mount
```

Whatever serves 9P decrypts what it serves, so run it where you'd keep the objects.

## How an object is sealed

As in Tahoe-LAFS's CHK:

- **read key** = HMAC-SHA-256(convergence secret, SHA-256(object)). The same object always seals the same way, so sealing is repeatable and an object filed twice is stored once. Without the secret, nobody can confirm a guess at an object's contents.
- **object name** = `tv1/` + hex SHA-256(`trover-si-v1:` + read key).
- **ciphertext** = AES-256-GCM under the read key, with the object name as associated data, so a ciphertext moved to another name is refused.
- **capability** = `tv1.` + base64url(read key).

`src/chk.js` uses only WebCrypto, so the same code opens a capability in Node, a browser or a Worker.

## Testing

`npm test` runs the unit tests. To include the test against a real S3 service, set the `S3_*` and `AWS_*` variables above, for example for a local [Garage](https://garagehq.deuxfleurs.fr/).

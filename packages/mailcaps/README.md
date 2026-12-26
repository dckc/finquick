# mailcaps: a mail archive as encrypted objects, read by capability

Each message of a mail archive becomes one encrypted object in any S3-compatible bucket (R2, Garage, AWS). The key that decrypts a message is its capability: whoever holds `mc1.…` can read that message and no other, and the bucket's host sees only ciphertext under names that reveal nothing. Plans: [finquick#86](https://github.com/dckc/finquick/issues/86).

## Getting started

With an archive index (`index.tsv`: Message-ID, Date, From, Subject, path, byte offset, length), the files it points to under `ROOT`, and a bucket:

```sh
npm install
head -c 32 /dev/urandom > convergence.secret; chmod 600 convergence.secret
export S3_ENDPOINT=http://127.0.0.1:3900 S3_BUCKET=mail S3_REGION=garage
export AWS_ACCESS_KEY_ID=… AWS_SECRET_ACCESS_KEY=…
node scripts/seal.js index.tsv ROOT convergence.secret caps.tsv
cut -f6 caps.tsv | sed -n 2p | node scripts/open.js -
```

`caps.tsv` has a line per message: its index columns, with its capability in place of where it was. It grants read access to all of them, so it's written mode 0600.

## ls, cat and grep over a capability list

A capability list reaches the messages on it and no others, so a subset of its lines (under the same header) is a narrower grant:

```sh
node scripts/mailcaps.js ls caps.tsv christmas            # headers only; fetches nothing
node scripts/mailcaps.js cat caps.tsv '<1164934539.3997.1616.camel@dirk>'
node scripts/mailcaps.js grep -i caps.tsv cardritual connolly      # PATTERN, then header TERMs
(head -1 caps.tsv; grep -i 'html 4' caps.tsv) > html4.caps.tsv     # a narrower list to hand on
```

## How a message is sealed

As in Tahoe-LAFS's CHK:

- **read key** = HMAC-SHA-256(convergence secret, SHA-256(message)). The same message always seals the same way, so sealing is repeatable and a message filed twice is stored once. Without the secret, nobody can confirm a guess at a message's contents.
- **object name** = `mc1/` + hex SHA-256(`mailcaps-si-v1:` + read key).
- **ciphertext** = AES-256-GCM under the read key, with the object name as associated data, so a ciphertext moved to another name is refused.
- **capability** = `mc1.` + base64url(read key).

`src/chk.js` uses only WebCrypto, so the same code opens a capability in Node, a browser or a Worker.

## Testing

`npm test` runs the unit tests. To include the test against a real S3 service, set the `S3_*` and `AWS_*` variables above, for example for a local [Garage](https://garagehq.deuxfleurs.fr/).

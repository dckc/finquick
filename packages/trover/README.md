# trover: durable objects you hold by capability

Each object (a mail message, a photo, a statement) becomes one encrypted object in any [S3](https://docs.aws.amazon.com/AmazonS3/latest/API/Welcome.html)-compatible bucket: [R2](https://developers.cloudflare.com/r2/), [Garage](https://garagehq.deuxfleurs.fr/), AWS. The key that decrypts it is its [capability](https://en.wikipedia.org/wiki/Capability-based_security): whoever holds `tv2.…` can read that object and no other, and the bucket's host sees only ciphertext under names that reveal nothing. A capability list, a TSV of labels and capabilities, is a grant of everything on it, and can itself be sealed, served as a read-only filesystem over [9P](https://en.wikipedia.org/wiki/9P_(protocol)), or narrowed by handing on fewer lines. Plans: [finquick#86](https://github.com/dckc/finquick/issues/86).

## Getting started

With an index that locates objects as byte ranges of files under `ROOT` (a header of label columns, the first being the key, then `path`, `offset` and `length`), and a bucket:

```sh
npm install
head -c 32 /dev/urandom > convergence.secret; chmod 600 convergence.secret
export S3_ENDPOINT=http://127.0.0.1:3900 S3_BUCKET=trove S3_REGION=garage
export AWS_ACCESS_KEY_ID=… AWS_SECRET_ACCESS_KEY=…
./scripts/seal.js index.tsv ROOT convergence.secret list.tsv
./scripts/trover.js ls list.tsv christmas            # labels only; fetches nothing
```

`list.tsv` has the index's label columns, then each object's `length` and `cap`. It grants read access to all of them, so it's written mode 0600.

## What to copy, and what to guard

Three things matter, and they need opposite care:

| | if lost | if leaked | so |
|---|---|---|---|
| **the bucket's objects** | lost, unless copied | nothing readable: ciphertext under meaningless names | copy freely: several buckets, an annex |
| **capability lists** | the objects are noise | everything on them is readable | seal them into the trove too, down to one root list |
| **the convergence secret** | nothing already sealed; new seals won't match old ones | someone with the bucket can confirm you hold a file they already have | keep it private; losing it is an inconvenience |

So a trove comes down to one small secret: the capability of its root list, a list of the other lists, about 48 characters. Treat it like a master password: in a password manager, on paper somewhere safe, and, so that someone can carry on if you can't, split among people you trust with [Shamir's secret sharing](https://en.wikipedia.org/wiki/Shamir%27s_secret_sharing) (such as `ssss`), so that no one of them alone can read it.

Lists are immutable like everything else here, so adding to a trove means sealing a new root list, whose capability is new too. Keep the latest; a root that stays put as lists are added is still to do ([finquick#86](https://github.com/dckc/finquick/issues/86)).

## ls, cat and grep over a capability list

```sh
./scripts/trover.js cat list.tsv KEY                    # by the first column
./scripts/trover.js grep -i list.tsv PATTERN TERM...    # TERMs narrow by label first
(head -1 list.tsv; grep -i 'html 4' list.tsv) > html4.list.tsv   # a narrower list to hand on
```

## A capability list as a filesystem, over 9P

`serveLists` in `src/serve.js` speaks [9P2000.L](https://github.com/chaos/diod/blob/master/protocol.md), the Linux dialect of 9P, on a socket, such as a Worker's [`connect()` handler](https://developers.cloudflare.com/workers/runtime-apis/handlers/connect/). The attach name is the capability of a sealed list, so one attach is one grant. The tree is that list, placed by a function of each row, plus `/index.tsv` of the labels. Listing and `stat` fetch nothing; a file is fetched and decrypted when read. [mailcaps](../mailcaps/README.md) is one such server.

```sh
./scripts/seal-list.js list.tsv convergence.secret > list.cap; chmod 600 list.cap
./scripts/9p.js 127.0.0.1:15640 list.cap ls /         # a userspace client; no mount
```

Whatever serves 9P decrypts what it serves, so run it where you'd keep the objects.

## How an object is sealed

As in [Tahoe-LAFS](https://tahoe-lafs.org/)'s [CHK (content-hash key) encoding](https://tahoe-lafs.readthedocs.io/en/latest/specifications/file-encoding.html) of immutable files, with a [convergence secret](https://tahoe-lafs.readthedocs.io/en/latest/convergence-secret.html):

- **read key** = HMAC-SHA-256(convergence secret, SHA-256(object)). The same object always seals the same way, so sealing is repeatable and an object filed twice is stored once. Without the secret, nobody can confirm a guess at an object's contents.
- **object name** = `tv2/` + hex SHA-256(`trover-si-v2:` + read key).
- **ciphertext** = [AES-256-CTR](https://nvlpubs.nist.gov/nistpubs/Legacy/SP/nistspecialpublication800-38a.pdf) under the read key, counting from a zero counter block. Each key encrypts one object only, so no keystream is used twice.
- **capability** = `tv2.` + base64url(read key + SHA-256(object)). Opening checks that the object decrypts to that hash, so an altered ciphertext, or one moved to another name, is refused.

Opening a capability takes nothing but stock tools, so an archive outlives this code:

```bash
c=$(cat cap)    # tv2.…
b=$(printf %s "${c#tv2.}==" | tr -- '-_' '+/' | base64 -d 2>/dev/null | od -An -tx1 | tr -d ' \n')
openssl enc -d -aes-256-ctr -K ${b:0:64} -iv 00000000000000000000000000000000 -in obj > obj.out
sha256sum obj.out    # must equal ${b:64}
```

`-K` puts the key on the command line, where `ps` shows it to other users of the machine; do this where you're the only one.

`src/chk.js` uses only [WebCrypto](https://www.w3.org/TR/WebCryptoAPI/), so the same code opens a capability in Node, a browser or a Worker.

## Testing

`npm test` runs the unit tests. To include the test against a real S3 service, run a local [Garage](https://garagehq.deuxfleurs.fr/) (from nixpkgs: `nix shell nixpkgs#garage_2`; Garage 1 and 2 both work):

```sh
make garage              # in one terminal: Garage in the foreground
make .garage/env.sh      # in another: a bucket and a key, for . .garage/env.sh
make test
```

`./scripts/verify.js INDEX ROOT LIST` checks that every capability on a list reads back exactly the bytes it was sealed from.

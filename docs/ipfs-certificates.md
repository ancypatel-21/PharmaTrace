# IPFS certificates

Store a batch's approval certificate (for example a GMP or quality certificate PDF) on IPFS and
let anyone check it from the public verify page. Added in V7. **No contract change**: it uses the
existing `approveBatch(batchId, certificateHash)`.

## How it works

1. The Regulator uploads the certificate to IPFS as a **single raw block** (CIDv1, `raw` codec,
   `sha2-256`). For such a block the IPFS address (CID) is a fixed prefix plus the **SHA-256 of
   the file**.
2. The Regulator approves the batch with that SHA-256 as `certificateHash`. It is stored in the
   batch and emitted in `BatchApproved`, like any certificate hash.
3. The verify page turns the on-chain hash back into the CID, shows a **View certificate on
   IPFS** link, and **Check certificate** downloads the file from an IPFS gateway and re-hashes
   it in the browser. A match proves the file is exactly the one the Regulator approved; the
   gateway does not have to be trusted.

Because the CID depends only on the file, the certificate can be uploaded before or after
approval, to any IPFS node or pinning service that stores it as one raw block
(`--cid-version=1 --raw-leaves` with a chunk size of at least the file size).

Limits and choices:

- **1 MiB per certificate**, the largest single block Kubo's chunker produces. Compress larger
  PDFs.
- The existing "hash a file" option on the Regulator page still uses keccak256 and does not
  involve IPFS. Batches approved that way, or with a pasted hash, show "not available on IPFS"
  when checked; the hash is still anchored on-chain.
- Certificates on IPFS are public. Don't upload anything confidential.

## Setup (local demo)

Install [Kubo](https://docs.ipfs.tech/install/command-line/), the reference IPFS node, once:

```bash
brew install ipfs          # macOS; other systems: see the link above
ipfs init                  # first time only
```

Start it next to the demo, in its own terminal:

```bash
ipfs daemon                # API on 127.0.0.1:5001, gateway on 127.0.0.1:8080
npm run demo               # or: cd web && npm run dev
```

No IPFS CORS configuration is needed: the web app's dev server forwards `/ipfs-api/*` to the
node's API and `/ipfs/*` to its gateway (`web/vite.config.js`). This also lets a phone on the
same Wi-Fi (`npm run demo -- --lan`) read certificates through the laptop.

## Using it

**In the browser (Regulator):** on `/regulator`, open a batch that needs approval and choose
the file under **or upload it to IPFS**. The page uploads it, checks the node returned the
expected CID, and fills in the certificate hash. Click **Approve batch**. If the IPFS node is
not running, you can use the file's hash anyway and upload the file later.

**From the command line:**

```bash
node scripts/ipfs-certificate.js certificate.pdf            # print hash and CID only
node scripts/ipfs-certificate.js certificate.pdf --upload   # also add and pin it on the local node
```

Then approve with the printed hash on the Regulator page.

**On the verify page:** an approved batch shows **View certificate on IPFS** and **Check
certificate** under "Regulator approval". The check tries the local gateway first (in
development), then `ipfs.io` and `dweb.link`.

## Settings (`web/.env.local`, optional)

| Variable | Default | Purpose |
| --- | --- | --- |
| `VITE_IPFS_API_URL` | `/ipfs-api` (proxied to `127.0.0.1:5001`) | Kubo HTTP API used for uploads |
| `VITE_IPFS_GATEWAYS` | dev: `/ipfs`, `https://ipfs.io/ipfs`, `https://dweb.link/ipfs`; build: the two public ones | Gateways the verify page tries, in order |

A certificate stored only on your local node is reachable through public gateways only while
that node is online and reachable from the internet. For a lasting public copy, also pin it with
a pinning service that keeps raw-leaf CIDv1 blocks.

## Tests

```bash
npx hardhat test test/ipfs-certificate.test.js       # anchor via approveBatch, derive CID, detect tampering
cd web && npx vitest run src/lib/ipfs.test.js        # CID encoding, upload, gateway check, settings
```

CIDs in the tests were cross-checked against the reference `multiformats` library.

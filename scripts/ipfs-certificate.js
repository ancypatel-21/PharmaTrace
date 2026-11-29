// IPFS certificate helper (V7). Prints a certificate's SHA-256 (the bytes32 to pass to
// approveBatch) and its IPFS address, and with --upload adds it to a local IPFS (Kubo) node.
//
//   node scripts/ipfs-certificate.js path/to/certificate.pdf
//   node scripts/ipfs-certificate.js path/to/certificate.pdf --upload
//   node scripts/ipfs-certificate.js path/to/certificate.pdf --upload --api http://127.0.0.1:5001
//
// The IPFS address is derived from the SHA-256, so a certificate anchored on-chain can be
// uploaded before or after approval. See docs/ipfs-certificates.md.

const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");

const DEFAULT_API = process.env.IPFS_API_URL || "http://127.0.0.1:5001";

function parseArgs(argv) {
  const opts = { upload: false, api: DEFAULT_API, file: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--upload") opts.upload = true;
    else if (arg === "--api") opts.api = argv[++i];
    else if (arg.startsWith("--")) throw new Error(`Unknown option ${arg}. Options: --upload, --api <url>`);
    else if (!opts.file) opts.file = arg;
    else throw new Error(`Unexpected argument "${arg}".`);
  }
  if (!opts.file) throw new Error("Usage: node scripts/ipfs-certificate.js <file> [--upload] [--api <url>]");
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  // Shared with the web app, so the browser and this script always agree on hash and CID.
  const ipfs = await import(pathToFileURL(path.join(__dirname, "..", "web", "src", "lib", "ipfs.js")).href);

  const bytes = new Uint8Array(fs.readFileSync(opts.file));
  ipfs.assertCertificateSize(bytes);
  const hash = ipfs.certificateHash(bytes);
  const cid = ipfs.cidFromCertificateHash(hash);

  console.log(`File               ${opts.file} (${bytes.length} bytes)`);
  console.log(`Certificate hash   ${hash}`);
  console.log(`IPFS address       ${cid}`);
  console.log(`Public gateway     ${ipfs.gatewayUrl("https://ipfs.io/ipfs", cid)}`);

  if (opts.upload) {
    await ipfs.uploadCertificate(bytes, { apiUrl: opts.api, fileName: path.basename(opts.file) });
    console.log(`Uploaded and pinned on the IPFS node at ${opts.api}`);
  } else {
    console.log("Not uploaded (add --upload to add it to the local IPFS node).");
  }
  console.log("\nApprove with this certificate hash on the Regulator page, or:");
  console.log(`  tracker.approveBatch(<batchId>, "${hash}")`);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});

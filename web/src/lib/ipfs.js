// IPFS certificates (V7), without any contract change.
//
// A certificate of up to 1 MiB, added to IPFS as a single raw block (CIDv1, raw codec,
// sha2-256), has a CID that is just a fixed prefix plus the SHA-256 of the file. So the
// Regulator anchors sha256(file) through the existing approveBatch(batchId, certificateHash),
// and anyone can turn that on-chain hash back into the CID, fetch the file from any IPFS
// gateway and check it by re-hashing it locally: the gateway does not have to be trusted.
//
// Pure module (no Vite or browser globals) so scripts/ipfs-certificate.js can reuse it.

import { sha256 } from "ethers";

/** Largest certificate that fits one raw IPFS block with Kubo's largest chunker (1 MiB). */
export const MAX_CERTIFICATE_BYTES = 1024 * 1024;

// CIDv1 = <version 0x01><codec raw 0x55><multihash sha2-256 0x12><digest length 0x20><digest>
const CID_PREFIX = [0x01, 0x55, 0x12, 0x20];
const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";

/** RFC 4648 base32, lower case, no padding (the "b" multibase IPFS uses). */
function base32(bytes) {
  let out = "";
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(buffer >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(buffer << (5 - bits)) & 31];
  return out;
}

function hexToBytes(hex) {
  const clean = hex.slice(2);
  const bytes = new Uint8Array(clean.length / 2);
  for (let i = 0; i < bytes.length; i += 1) bytes[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

/** SHA-256 of the certificate file, as the 0x-prefixed bytes32 approveBatch takes. */
export function certificateHash(bytes) {
  return sha256(bytes);
}

/** The IPFS CID (bafkrei…) of a certificate whose SHA-256 is `hash`, or null if not a bytes32. */
export function cidFromCertificateHash(hash) {
  if (!/^0x[0-9a-fA-F]{64}$/.test(String(hash ?? ""))) return null;
  if (/^0x0{64}$/.test(hash)) return null;
  return `b${base32([...CID_PREFIX, ...hexToBytes(hash)])}`;
}

/** Throws a readable error if the file can't be stored as one raw IPFS block. */
export function assertCertificateSize(bytes) {
  if (!bytes.length) throw new Error("The certificate file is empty.");
  if (bytes.length > MAX_CERTIFICATE_BYTES) {
    throw new Error(
      `The certificate is ${bytes.length.toLocaleString("en-US")} bytes; the limit is 1 MiB ` +
        `(${MAX_CERTIFICATE_BYTES.toLocaleString("en-US")} bytes). Compress the PDF and try again.`,
    );
  }
}

/** Gateway URL for a CID, e.g. "https://ipfs.io/ipfs/bafkrei…". */
export function gatewayUrl(gateway, cid) {
  return `${String(gateway).replace(/\/+$/, "")}/${cid}`;
}

/**
 * Adds a certificate to an IPFS node through the Kubo HTTP API, as a single raw block, and
 * checks the node returned the CID we expect. Returns { cid, hash }.
 *
 * @param {Uint8Array} bytes
 * @param {{ apiUrl: string, fileName?: string, fetchImpl?: typeof fetch }} options
 */
export async function uploadCertificate(bytes, { apiUrl, fileName = "certificate.pdf", fetchImpl = fetch }) {
  assertCertificateSize(bytes);
  const hash = certificateHash(bytes);
  const expected = cidFromCertificateHash(hash);

  const form = new FormData();
  form.append("file", new Blob([bytes]), fileName);
  const params = "cid-version=1&raw-leaves=true&chunker=size-1048576&pin=true";
  let res;
  try {
    res = await fetchImpl(`${String(apiUrl).replace(/\/+$/, "")}/api/v0/add?${params}`, {
      method: "POST",
      body: form,
    });
  } catch {
    throw new Error("Could not reach the IPFS node. Start it with `ipfs daemon` (see docs/ipfs-certificates.md).");
  }
  if (!res.ok) {
    throw new Error(`The IPFS node refused the upload (HTTP ${res.status}). Is it running? See docs/ipfs-certificates.md.`);
  }
  const lines = (await res.text()).trim().split("\n");
  const added = JSON.parse(lines[lines.length - 1]);
  if (added.Hash !== expected) {
    throw new Error(`The IPFS node returned ${added.Hash}, expected ${expected}. The certificate was not anchored.`);
  }
  return { cid: expected, hash };
}

/**
 * Fetches the certificate for an on-chain hash and checks it by re-hashing, trying gateways in
 * order until one serves the matching file. Never throws.
 *
 * "mismatch" is reported only if no gateway served the matching file and at least one served
 * other bytes. An HTML page that doesn't match (a redirect, an error page or a web app's
 * fallback page) counts as "not served here", so a misconfigured gateway can't produce a
 * false tampering warning.
 *
 * @returns {Promise<{ status: "match" | "mismatch" | "unavailable" | "none", cid: string | null,
 *   url?: string, size?: number }>}
 */
export async function checkCertificate(hash, { gateways, fetchImpl = fetch, timeoutMs = 10_000 }) {
  const cid = cidFromCertificateHash(hash);
  if (!cid) return { status: "none", cid: null };

  let mismatch = null;
  for (const gateway of gateways) {
    const url = gatewayUrl(gateway, cid);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchImpl(url, { signal: controller.signal });
      if (!res.ok) continue;
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (certificateHash(bytes).toLowerCase() === hash.toLowerCase()) {
        return { status: "match", cid, url, size: bytes.length };
      }
      const isHtml = (res.headers?.get?.("content-type") ?? "").includes("text/html");
      if (!isHtml) mismatch ??= { status: "mismatch", cid, url, size: bytes.length };
    } catch {
      // Unreachable gateway or timeout: try the next one.
    } finally {
      clearTimeout(timer);
    }
  }
  return mismatch ?? { status: "unavailable", cid };
}

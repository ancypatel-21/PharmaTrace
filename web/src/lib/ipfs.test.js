import { describe, expect, it, vi } from "vitest";
import { sha256 } from "ethers";
import { ipfsApiUrl, ipfsGateways, linkGateway } from "./ipfs-config.js";
import {
  MAX_CERTIFICATE_BYTES,
  assertCertificateSize,
  certificateHash,
  checkCertificate,
  cidFromCertificateHash,
  gatewayUrl,
  uploadCertificate,
} from "./ipfs.js";

const enc = (s) => new TextEncoder().encode(s);
const CERT = enc("PharmaTrace certificate");
const CERT_HASH = sha256(CERT);
// Reference CIDs computed with the multiformats library (CIDv1, raw, sha2-256).
const CID_EMPTY = "bafkreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku";
const CID_HELLO = "bafkreifzjut3te2nhyekklss27nh3k72ysco7y32koao5eei66wof36n5e";
const CID_CERT = "bafkreibhksubjqrxo4w5i2dymn7rnxlpgunscriymwffbj66wlblywzeca";

describe("certificate hash and CID", () => {
  it("hashes with SHA-256 and derives the IPFS raw-block CID from the hash alone", () => {
    expect(certificateHash(CERT)).toBe(CERT_HASH);
    expect(cidFromCertificateHash(CERT_HASH)).toBe(CID_CERT);
    expect(cidFromCertificateHash(sha256(enc("hello world")))).toBe(CID_HELLO);
    expect(cidFromCertificateHash(sha256(new Uint8Array()))).toBe(CID_EMPTY);
    expect(cidFromCertificateHash(CERT_HASH.toUpperCase().replace("0X", "0x"))).toBe(CID_CERT);
  });

  it("has no CID for a missing or zero hash", () => {
    expect(cidFromCertificateHash(undefined)).toBeNull();
    expect(cidFromCertificateHash("0x1234")).toBeNull();
    expect(cidFromCertificateHash(`0x${"0".repeat(64)}`)).toBeNull();
  });

  it("limits certificates to one 1 MiB raw block", () => {
    expect(() => assertCertificateSize(new Uint8Array(MAX_CERTIFICATE_BYTES))).not.toThrow();
    expect(() => assertCertificateSize(new Uint8Array(MAX_CERTIFICATE_BYTES + 1))).toThrow(/limit is 1 MiB/);
    expect(() => assertCertificateSize(new Uint8Array())).toThrow(/empty/);
  });

  it("builds gateway URLs", () => {
    expect(gatewayUrl("https://ipfs.io/ipfs/", CID_CERT)).toBe(`https://ipfs.io/ipfs/${CID_CERT}`);
  });
});

describe("uploadCertificate (Kubo HTTP API)", () => {
  it("adds the file as one raw CIDv1 block and checks the returned CID", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ Name: "c.pdf", Hash: CID_CERT, Size: "23" })));
    await expect(uploadCertificate(CERT, { apiUrl: "/ipfs-api/", fetchImpl })).resolves.toEqual({
      cid: CID_CERT,
      hash: CERT_HASH,
    });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe("/ipfs-api/api/v0/add?cid-version=1&raw-leaves=true&chunker=size-1048576&pin=true");
    expect(init.method).toBe("POST");
  });

  it("refuses a CID that doesn't match the file", async () => {
    const fetchImpl = async () => new Response(JSON.stringify({ Hash: "bafybeigdyrzt" }));
    await expect(uploadCertificate(CERT, { apiUrl: "x", fetchImpl })).rejects.toThrow(/expected bafkrei/);
  });

  it("explains an unreachable or failing node", async () => {
    await expect(
      uploadCertificate(CERT, { apiUrl: "x", fetchImpl: async () => Promise.reject(new TypeError("fetch failed")) }),
    ).rejects.toThrow(/ipfs daemon/);
    await expect(
      uploadCertificate(CERT, { apiUrl: "x", fetchImpl: async () => new Response("", { status: 502 }) }),
    ).rejects.toThrow(/HTTP 502/);
  });
});

describe("checkCertificate (verify page)", () => {
  const gateways = ["/ipfs", "https://ipfs.io/ipfs"];

  it("matches when a gateway serves the approved file", async () => {
    const fetchImpl = vi.fn(async () => new Response(CERT));
    const result = await checkCertificate(CERT_HASH, { gateways, fetchImpl });
    expect(result).toEqual({ status: "match", cid: CID_CERT, url: `/ipfs/${CID_CERT}`, size: CERT.length });
  });

  it("falls through to the next gateway when one fails", async () => {
    const fetchImpl = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("down"))
      .mockResolvedValueOnce(new Response(CERT));
    const result = await checkCertificate(CERT_HASH, { gateways, fetchImpl });
    expect(result.status).toBe("match");
    expect(result.url).toBe(`https://ipfs.io/ipfs/${CID_CERT}`);
  });

  it("reports a mismatch only when no gateway serves the approved file", async () => {
    const forged = async () => new Response("forged", { headers: { "content-type": "application/pdf" } });
    expect((await checkCertificate(CERT_HASH, { gateways, fetchImpl: forged })).status).toBe("mismatch");

    const firstForgedThenReal = vi
      .fn()
      .mockResolvedValueOnce(new Response("forged", { headers: { "content-type": "application/pdf" } }))
      .mockResolvedValueOnce(new Response(CERT));
    expect((await checkCertificate(CERT_HASH, { gateways, fetchImpl: firstForgedThenReal })).status).toBe("match");
  });

  it("treats a non-matching HTML page (redirect, app fallback) as not served, not as tampering", async () => {
    const html = async () => new Response("<!doctype html><div id=root>", { headers: { "content-type": "text/html" } });
    expect((await checkCertificate(CERT_HASH, { gateways, fetchImpl: html })).status).toBe("unavailable");
  });

  it("reports unavailable when no gateway has it, and none for an empty hash", async () => {
    const fetchImpl = async () => new Response("not found", { status: 404 });
    expect((await checkCertificate(CERT_HASH, { gateways, fetchImpl })).status).toBe("unavailable");
    expect(await checkCertificate(`0x${"0".repeat(64)}`, { gateways, fetchImpl })).toEqual({ status: "none", cid: null });
  });
});

describe("ipfs-config", () => {
  it("defaults to the dev proxy and local-then-public gateways", () => {
    expect(ipfsApiUrl({})).toBe("/ipfs-api");
    expect(ipfsGateways({ DEV: true })[0]).toBe("/ipfs");
    expect(ipfsGateways({ DEV: false })).not.toContain("/ipfs");
    expect(linkGateway({ DEV: true })).toBe("/ipfs");
    expect(linkGateway({ DEV: false })).toBe("https://ipfs.io/ipfs");
  });

  it("honours overrides", () => {
    expect(ipfsApiUrl({ VITE_IPFS_API_URL: "http://10.0.0.2:5001" })).toBe("http://10.0.0.2:5001");
    expect(ipfsGateways({ VITE_IPFS_GATEWAYS: " https://a/ipfs , https://b/ipfs " })).toEqual([
      "https://a/ipfs",
      "https://b/ipfs",
    ]);
  });
});

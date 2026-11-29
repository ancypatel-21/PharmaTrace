// IPFS certificates (V7) on the real contract: a Regulator anchors a certificate's SHA-256 with
// the existing approveBatch, and the verify page's helpers (web/src/lib/ipfs.js) recover the
// certificate's IPFS address from what getBatchSummary returns. No contract change is involved.

const path = require("path");
const { pathToFileURL } = require("url");
const { expect } = require("chai");
const { ethers } = require("hardhat");
const { loadFixture, time } = require("@nomicfoundation/hardhat-toolbox/network-helpers");
const { deployWithParticipants } = require("./fixtures");

const loadIpfsLib = () =>
  import(pathToFileURL(path.join(__dirname, "..", "web", "src", "lib", "ipfs.js")).href);

describe("IPFS certificates (V7)", function () {
  async function approvedWithCertificate() {
    const f = await deployWithParticipants();
    const ipfs = await loadIpfsLib();
    const certificate = new TextEncoder().encode("%PDF-1.7 PharmaTrace GMP certificate, lot CERT-001");
    const hash = ipfs.certificateHash(certificate);

    const expiry = (await time.latest()) + 365 * 24 * 60 * 60;
    await f.tracker.connect(f.manufacturer).registerBatch("Insulin 10ml", "CERT-001", expiry, ethers.ZeroHash);
    await f.tracker.connect(f.regulator).approveBatch(1, hash);
    return { ...f, ipfs, certificate, hash };
  }

  it("anchors the certificate's SHA-256 through approveBatch", async function () {
    const { tracker, regulator, hash } = await loadFixture(approvedWithCertificate);
    const summary = await tracker.getBatchSummary(1);
    expect(summary.batch.approved).to.equal(true);
    expect(summary.batch.certificateHash).to.equal(hash);
    expect(summary.approvedBy).to.equal(regulator.address);
  });

  it("lets the verify page derive the IPFS address from the on-chain hash alone", async function () {
    const { tracker, ipfs, certificate } = await loadFixture(approvedWithCertificate);
    const onChain = (await tracker.getBatchSummary(1)).batch.certificateHash;
    const cid = ipfs.cidFromCertificateHash(onChain);
    expect(cid).to.match(/^bafkrei[a-z2-7]{52}$/);
    expect(cid).to.equal(ipfs.cidFromCertificateHash(ipfs.certificateHash(certificate)));
  });

  it("accepts the original file and rejects a tampered one when checked against the chain", async function () {
    const { tracker, ipfs, certificate } = await loadFixture(approvedWithCertificate);
    const onChain = (await tracker.getBatchSummary(1)).batch.certificateHash;
    const serve = (bytes) => async () => new Response(bytes);
    const tampered = certificate.slice();
    tampered[tampered.length - 1] ^= 1;

    expect((await ipfs.checkCertificate(onChain, { gateways: ["g"], fetchImpl: serve(certificate) })).status).to.equal(
      "match",
    );
    expect((await ipfs.checkCertificate(onChain, { gateways: ["g"], fetchImpl: serve(tampered) })).status).to.equal(
      "mismatch",
    );
  });
});

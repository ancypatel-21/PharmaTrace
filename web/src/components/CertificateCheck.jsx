import { useState } from "react";
import { ipfsGateways, linkGateway } from "../lib/ipfs-config.js";
import { checkCertificate, cidFromCertificateHash, gatewayUrl } from "../lib/ipfs.js";

/**
 * Certificate link and check on the public verify page (V7). The IPFS address is derived from
 * the certificate hash the Regulator anchored; "Check certificate" downloads the file from IPFS
 * and re-hashes it in the browser, so the result does not depend on trusting the gateway.
 */
export default function CertificateCheck({ certificateHash }) {
  const [state, setState] = useState({ phase: "idle" });
  const cid = cidFromCertificateHash(certificateHash);
  if (!cid) return null;

  const run = async () => {
    setState({ phase: "checking" });
    setState({ phase: "done", ...(await checkCertificate(certificateHash, { gateways: ipfsGateways() })) });
  };

  return (
    <div className="certificate-check small" data-testid="certificate-check">
      <a href={gatewayUrl(linkGateway(), cid)} target="_blank" rel="noreferrer">
        View certificate on IPFS
      </a>
      {" · "}
      <button type="button" className="link-button" onClick={run} disabled={state.phase === "checking"}>
        {state.phase === "checking" ? "Checking…" : "Check certificate"}
      </button>
      {state.phase === "done" && state.status === "match" && (
        <p className="certificate-ok" data-testid="certificate-result">
          ✓ The certificate file matches the hash the Regulator approved on-chain.{" "}
          <a href={state.url} target="_blank" rel="noreferrer">
            Open it
          </a>
        </p>
      )}
      {state.phase === "done" && state.status === "mismatch" && (
        <p className="ipfs-error" data-testid="certificate-result">
          ✗ The file served for this address does not match the approved hash. Do not rely on it.
        </p>
      )}
      {state.phase === "done" && state.status === "unavailable" && (
        <p className="muted" data-testid="certificate-result">
          The certificate file is not available on IPFS right now. The hash is still anchored
          on-chain; the file may be stored elsewhere.
        </p>
      )}
    </div>
  );
}

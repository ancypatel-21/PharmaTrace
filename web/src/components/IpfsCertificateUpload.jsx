import { useState } from "react";
import { ipfsApiUrl, linkGateway } from "../lib/ipfs-config.js";
import { assertCertificateSize, certificateHash, cidFromCertificateHash, gatewayUrl, uploadCertificate } from "../lib/ipfs.js";

/**
 * "Upload the certificate to IPFS" option for the Regulator's approve form (V7).
 *
 * Uploads the file to the IPFS node as one raw block and hands its SHA-256 to `onHash`, which
 * fills the certificate hash approveBatch anchors. The verify page turns that hash back into
 * the IPFS address, so nothing else needs to be stored on-chain.
 *
 *   <IpfsCertificateUpload onHash={(hash) => setHashInput(hash)} />
 */
export default function IpfsCertificateUpload({ onHash, disabled = false }) {
  const [state, setState] = useState({ phase: "idle" });

  const onFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const bytes = new Uint8Array(await file.arrayBuffer());
    try {
      assertCertificateSize(bytes);
    } catch (err) {
      setState({ phase: "error", message: err.message });
      return;
    }
    setState({ phase: "uploading", name: file.name });
    try {
      const { cid, hash } = await uploadCertificate(bytes, { apiUrl: ipfsApiUrl(), fileName: file.name });
      onHash(hash);
      setState({ phase: "done", name: file.name, cid });
    } catch (err) {
      // The address depends only on the file, so it can still be anchored and uploaded later.
      setState({ phase: "failed", name: file.name, message: err.message, bytes });
    }
  };

  const useAnyway = () => {
    const hash = certificateHash(state.bytes);
    onHash(hash);
    setState({ phase: "done", name: state.name, cid: cidFromCertificateHash(hash), notUploaded: true });
  };

  return (
    <div className="ipfs-upload small">
      <label>
        or upload it to IPFS{" "}
        <input
          type="file"
          accept="application/pdf,image/*,.pdf"
          aria-label="Certificate file to upload to IPFS"
          onChange={onFile}
          disabled={disabled || state.phase === "uploading"}
        />
      </label>
      {state.phase === "uploading" && <span className="muted">Uploading {state.name} to IPFS…</span>}
      {state.phase === "error" && <span className="ipfs-error">{state.message}</span>}
      {state.phase === "failed" && (
        <span className="ipfs-error">
          {state.message}{" "}
          <button type="button" className="link-button" onClick={useAnyway}>
            Use its hash anyway and upload it later
          </button>
        </span>
      )}
      {state.phase === "done" && (
        <span className="muted" data-testid="ipfs-cid">
          {state.notUploaded ? "Not uploaded yet. " : `Uploaded ${state.name}. `}
          IPFS address{" "}
          <a href={gatewayUrl(linkGateway(), state.cid)} target="_blank" rel="noreferrer">
            <code>{state.cid}</code>
          </a>
          . Its SHA-256 is filled in above: approving anchors it on-chain.
        </span>
      )}
    </div>
  );
}

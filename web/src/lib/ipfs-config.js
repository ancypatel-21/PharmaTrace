// Where the web app uploads and reads certificates (V7). See docs/ipfs-certificates.md.
//
// In development, Vite proxies /ipfs-api/* to the local Kubo API (127.0.0.1:5001) and /ipfs/*
// to its gateway (127.0.0.1:8080), so no IPFS CORS setup is needed and a phone on the LAN can
// read certificates through the laptop. Public gateways are tried after the local one.

const DEV_GATEWAYS = ["/ipfs", "https://ipfs.io/ipfs", "https://dweb.link/ipfs"];
const PROD_GATEWAYS = ["https://ipfs.io/ipfs", "https://dweb.link/ipfs"];

/** Base URL of the Kubo HTTP API used to upload certificates (Regulator page). */
export function ipfsApiUrl(env = import.meta.env) {
  return env.VITE_IPFS_API_URL || "/ipfs-api";
}

/** Gateways tried in order to read a certificate (verify page). */
export function ipfsGateways(env = import.meta.env) {
  if (env.VITE_IPFS_GATEWAYS) {
    return env.VITE_IPFS_GATEWAYS.split(",")
      .map((g) => g.trim())
      .filter(Boolean);
  }
  return env.DEV ? DEV_GATEWAYS : PROD_GATEWAYS;
}

/** Gateway for "view certificate" links: the first one tried (the local node in development). */
export function linkGateway(env = import.meta.env) {
  return ipfsGateways(env)[0] ?? "https://ipfs.io/ipfs";
}

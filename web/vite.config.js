import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  // "/" locally; the GitHub Pages build sets VITE_BASE=/PharmaTrace/ (project site sub-path).
  base: process.env.VITE_BASE || "/",
  server: {
    // Listen on the LAN too, so the verify page can be opened from a phone during the demo.
    host: true,
    port: 5173,
    // IPFS certificates (V7): reach the local Kubo node through this server, so the browser
    // needs no IPFS CORS setup and a phone on the LAN can read certificates too.
    proxy: {
      "/ipfs-api": {
        target: "http://127.0.0.1:5001",
        rewrite: (path) => path.replace(/^\/ipfs-api/, ""),
        // Kubo rejects API calls whose Origin it does not know, and (0.43+) browser requests that
        // carry neither Origin nor Referer. So drop the browser's Origin and present Kubo's own.
        configure: (proxy) =>
          proxy.on("proxyReq", (req) => {
            req.removeHeader("origin");
            req.setHeader("referer", "http://127.0.0.1:5001/");
          }),
      },
      // changeOrigin: Kubo redirects requests addressed to "localhost" to a subdomain gateway
      // (<cid>.ipfs.localhost), which would land back on this server; 127.0.0.1 is served as is.
      "/ipfs/": { target: "http://127.0.0.1:8080", changeOrigin: true },
    },
  },
  test: {
    environment: "node",
  },
});

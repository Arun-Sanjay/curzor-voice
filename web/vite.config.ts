// The web app. In development `npm run dev` serves it on :5173 and proxies
// /api to the server on :3000; in production the server serves web/dist.
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  base: "/",
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    // shared/ (protocol, packs, ported Curzor markers and layout) sits next to web/.
    fs: { allow: [".."] },
    proxy: { "/api": "http://localhost:3000" },
  },
  build: { outDir: "dist", emptyOutDir: true, chunkSizeWarningLimit: 6000 },
});

// The web app. In development `npm run dev` serves it on :5173 and proxies
// /api to the server on :3000; in production the server serves web/dist.
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { defineConfig, type Plugin } from "vite";
import { summarizePack, type SkillPack } from "../shared/pack";

/**
 * Ships the skill packs as plain files (dist/packs/index.json + <id>.json),
 * so the app also runs on static hosting with no server (the GitHub Pages
 * live demo). With the server, /api/packs is used and these are unused.
 */
function staticPacks(): Plugin {
  let buildDirectory = path.resolve(__dirname, "dist");
  return {
    name: "curzor-static-packs",
    apply: "build",
    configResolved(config) {
      buildDirectory = path.resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const sourceDirectory = path.resolve(__dirname, "../packs");
      const outputDirectory = path.join(buildDirectory, "packs");
      mkdirSync(outputDirectory, { recursive: true });
      // Sorted like the server's /api/packs: routing gives a tie to the earlier pack.
      const packs: SkillPack[] = readdirSync(sourceDirectory)
        .filter((name) => name.endsWith(".json"))
        .sort()
        .map((name) => JSON.parse(readFileSync(path.join(sourceDirectory, name), "utf8")) as SkillPack);
      for (const pack of packs) writeFileSync(path.join(outputDirectory, `${pack.id}.json`), JSON.stringify(pack));
      writeFileSync(path.join(outputDirectory, "index.json"), JSON.stringify(packs.map(summarizePack)));
    },
  };
}

export default defineConfig({
  base: "/",
  plugins: [react(), tailwindcss(), staticPacks()],
  server: {
    port: 5173,
    // shared/ (protocol, packs, ported Curzor markers and layout) sits next to web/.
    fs: { allow: [".."] },
    proxy: { "/api": "http://localhost:3000" },
  },
  build: { outDir: "dist", emptyOutDir: true, chunkSizeWarningLimit: 6000 },
});

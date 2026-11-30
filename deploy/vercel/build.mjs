// Builds Curzor for Vercel as prebuilt output (Build Output API v3), so the
// deploy needs no build settings on Vercel's side:
//   .vercel/output/static/              the web app (web/dist, packs included as static JSON)
//   .vercel/output/functions/api.func/  the Fastify server as one Node function (+ packs)
//   .vercel/output/config.json          /api/* → the function; everything else → static files
//
//   node deploy/vercel/build.mjs
//   npx vercel deploy --prebuilt --prod
//
// Keys are optional: set ANTHROPIC_API_KEY, SARVAM_API_KEY or ELEVENLABS_API_KEY
// (+ ELEVENLABS_VOICE_ID) in the Vercel project's environment variables to turn
// on the live tutor and Indian voices. Without them it runs keyless, like Docker.

import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const output = path.join(root, ".vercel", "output");
const functionDir = path.join(output, "functions", "api.func");
const staticDir = path.join(output, "static");

const step = (message) => console.log(`▸ ${message}`);

step("building the web app");
execSync("npm run build", { cwd: path.join(root, "web"), stdio: ["ignore", "ignore", "inherit"] });

fs.rmSync(output, { recursive: true, force: true });
fs.mkdirSync(functionDir, { recursive: true });

step("copying static files");
fs.cpSync(path.join(root, "web", "dist"), staticDir, { recursive: true });

step("bundling the server function");
const { build } = await import(pathToFileURL(path.join(root, "server", "node_modules", "esbuild", "lib", "main.js")).href).then((module) => module.default ?? module);
await build({
  entryPoints: [path.join(root, "deploy", "vercel", "handler.ts")],
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  outfile: path.join(functionDir, "index.mjs"),
  nodePaths: [path.join(root, "server", "node_modules")],
  // Only used with CURZOR_USE_CLAUDE_CODE=1 (a local Claude Code login), never on Vercel.
  external: ["@anthropic-ai/claude-agent-sdk"],
  // CommonJS dependencies inside an ES module bundle still call require().
  banner: { js: "import { createRequire as __curzorCreateRequire } from 'node:module'; const require = __curzorCreateRequire(import.meta.url);" },
  legalComments: "none",
  logLevel: "warning",
});

step("adding the skill packs to the function");
fs.mkdirSync(path.join(functionDir, "packs"));
for (const file of fs.readdirSync(path.join(root, "packs")).filter((name) => name.endsWith(".json"))) {
  fs.copyFileSync(path.join(root, "packs", file), path.join(functionDir, "packs", file));
}

fs.writeFileSync(
  path.join(functionDir, ".vc-config.json"),
  JSON.stringify(
    {
      runtime: "nodejs22.x",
      handler: "index.mjs",
      launcherType: "Nodejs",
      shouldAddHelpers: false,
      supportsResponseStreaming: true,
      maxDuration: 60,
    },
    null,
    2,
  ),
);

fs.writeFileSync(
  path.join(output, "config.json"),
  JSON.stringify(
    {
      version: 3,
      routes: [
        { src: "^/assets/(.*)$", headers: { "cache-control": "public, max-age=31536000, immutable" }, continue: true },
        { src: "^/fonts/(.*)$", headers: { "cache-control": "public, max-age=604800" }, continue: true },
        { src: "^/api(?:/.*)?$", dest: "/api" },
        { handle: "filesystem" },
        { src: "^/(.*)$", dest: "/index.html" },
      ],
    },
    null,
    2,
  ),
);

const size = (dir) => fs.readdirSync(dir, { recursive: true }).reduce((total, name) => {
  const file = path.join(dir, name);
  return total + (fs.statSync(file).isFile() ? fs.statSync(file).size : 0);
}, 0);
step(`done: static ${(size(staticDir) / 1048576).toFixed(1)} MB, function ${(size(functionDir) / 1048576).toFixed(1)} MB → ${path.relative(root, output)}`);

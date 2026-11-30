// Finding packs/ and web/dist on disk. The same code runs in three layouts:
//   dev:    cwd = server/, running server/src/main.ts with tsx
//   build:  cwd = server/ or the repo root, running server/dist/server.mjs
//   Docker: cwd = /app, running /app/server/dist/server.mjs, with /app/packs and /app/web/dist
// Both src/ and dist/ sit two levels below the repo root, so "../../packs"
// from this module's own folder works in all of them.

import { existsSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const moduleDirectory = path.dirname(fileURLToPath(import.meta.url));

function isDirectory(candidate: string): boolean {
  try {
    return statSync(candidate).isDirectory();
  } catch {
    return false;
  }
}

function uniqueResolved(candidates: (string | null)[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const candidate of candidates) {
    if (!candidate) continue;
    const resolved = path.resolve(candidate);
    if (!seen.has(resolved)) {
      seen.add(resolved);
      result.push(resolved);
    }
  }
  return result;
}

export type FoundDirectory = { directory: string | null; searched: string[] };

/** The skill packs folder: CURZOR_PACKS_DIR, ./packs, ../packs, next to the bundle, or /app/packs. */
export function findPacksDirectory(override: string | null): FoundDirectory {
  const searched = uniqueResolved([
    override,
    path.join(process.cwd(), "packs"),
    path.join(process.cwd(), "..", "packs"),
    path.join(moduleDirectory, "..", "..", "packs"),
    "/app/packs",
  ]);
  if (override && !isDirectory(path.resolve(override))) {
    console.warn(`[packs] CURZOR_PACKS_DIR=${override} is not a folder; looking in the usual places`);
  }
  return { directory: searched.find(isDirectory) ?? null, searched };
}

/** The built web app (a folder with index.html): CURZOR_WEB_DIST, ../web/dist, ./web/dist, next to the bundle, or /app/web/dist. */
export function findWebDist(override: string | null): FoundDirectory {
  const searched = uniqueResolved([
    override,
    path.join(process.cwd(), "..", "web", "dist"),
    path.join(process.cwd(), "web", "dist"),
    path.join(moduleDirectory, "..", "..", "web", "dist"),
    "/app/web/dist",
  ]);
  return { directory: searched.find((candidate) => existsSync(path.join(candidate, "index.html"))) ?? null, searched };
}

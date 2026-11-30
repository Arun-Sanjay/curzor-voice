// Excalidraw loads its fonts from window.EXCALIDRAW_ASSET_PATH. Ship them in
// public/fonts so the board never reaches for a CDN (works offline, in Docker).
import { cpSync, existsSync } from "node:fs";

const source = "node_modules/@excalidraw/excalidraw/dist/prod/fonts";
if (existsSync(source)) {
  cpSync(source, "public/fonts", { recursive: true });
  console.log("copied Excalidraw fonts to public/fonts");
} else {
  console.warn("Excalidraw fonts not found; the board will use fallback fonts");
}

// Entry point: fonts (Inter, then the Noto Indic families, only their own
// script subsets so Latin text stays Inter), styles, one session controller,
// and the app. With ?mock=1 in development the session uses inline data
// instead of the server (for visual checks).

import "@fontsource-variable/inter";
import "@fontsource/noto-sans-kannada/kannada-400.css";
import "@fontsource/noto-sans-kannada/kannada-500.css";
import "@fontsource/noto-sans-kannada/kannada-600.css";
import "@fontsource/noto-sans-kannada/kannada-700.css";
import "@fontsource/noto-sans-devanagari/devanagari-400.css";
import "@fontsource/noto-sans-devanagari/devanagari-500.css";
import "@fontsource/noto-sans-devanagari/devanagari-600.css";
import "@fontsource/noto-sans-devanagari/devanagari-700.css";
import "@fontsource/noto-sans-tamil/tamil-400.css";
import "@fontsource/noto-sans-tamil/tamil-500.css";
import "@fontsource/noto-sans-tamil/tamil-600.css";
import "@fontsource/noto-sans-tamil/tamil-700.css";
import "@fontsource/noto-sans-telugu/telugu-400.css";
import "@fontsource/noto-sans-telugu/telugu-500.css";
import "@fontsource/noto-sans-telugu/telugu-600.css";
import "@fontsource/noto-sans-telugu/telugu-700.css";
import "./styles.css";

import { createRoot } from "react-dom/client";
import { App } from "./App";
import { apiDataSource, type SessionDataSource } from "./app/modules";
import { SessionController } from "./app/session";

async function chooseDataSource(): Promise<SessionDataSource> {
  if (import.meta.env.DEV && new URLSearchParams(window.location.search).has("mock")) {
    const { createMockDataSource } = await import("./app/devMocks");
    return createMockDataSource();
  }
  return apiDataSource;
}

function showFatal(root: HTMLElement, error: unknown): void {
  console.error("[curzor] could not start", error);
  root.innerHTML = "";
  const box = document.createElement("div");
  box.style.cssText = "height:100%;display:grid;place-items:center;font:15px/1.5 'Inter Variable',system-ui,sans-serif;color:rgba(255,255,255,.8)";
  box.textContent = "Curzor could not start. Reload the page, or check the browser console.";
  root.appendChild(box);
}

async function boot(): Promise<void> {
  const root = document.getElementById("root");
  if (!root) return;
  try {
    const session = new SessionController(await chooseDataSource());
    // For checks and rehearsals from the console (window.__curzor.devJump("practice")).
    // In a production build only with ?debug=1 (the end-to-end checks use it).
    if (import.meta.env.DEV || new URLSearchParams(window.location.search).has("debug")) Object.assign(window, { __curzor: session });
    createRoot(root).render(<App session={session} />);
  } catch (error) {
    showFatal(root, error);
  }
}

void boot();

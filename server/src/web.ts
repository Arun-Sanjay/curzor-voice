// Serves the built web app (web/dist) on the same port as the API:
//   /assets/*   hashed Vite bundles: cached for a year
//   /fonts/*    Excalidraw's fonts (copied into dist by the web build)
//   anything else that isn't a file → index.html (the app routes itself)
// Without a build (a fresh checkout in development) every page is a short
// note saying how to build or where the Vite dev server is.

import fastifyStatic from "@fastify/static";
import type { FastifyInstance, FastifyReply } from "fastify";
import path from "node:path";

const oneYearSeconds = 365 * 24 * 60 * 60;
const oneWeekSeconds = 7 * 24 * 60 * 60;

const notBuiltPage = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Curzor Voice: web app not built</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0a0a0c;color:#e8e8ec;font:16px/1.6 system-ui,sans-serif}
main{max-width:34rem;padding:2rem;border:1px solid rgba(255,255,255,.08);border-radius:18px;background:#141418}
h1{font-size:1.25rem;margin:0 0 .75rem}code{background:rgba(255,255,255,.08);padding:.1rem .35rem;border-radius:6px}a{color:#3b8bff}</style></head>
<body><main><h1>Curzor Voice server is running</h1>
<p>The web app is not built yet. Run <code>npm run build</code> in <code>web/</code> and reload, or use the Vite dev server at <a href="http://localhost:5173">localhost:5173</a>.</p>
<p>The API is up: <a href="/api/health">/api/health</a>, <a href="/api/config">/api/config</a>, <a href="/api/packs">/api/packs</a>.</p></main></body></html>`;

/** Paths that are always files, never app routes: a miss there is a 404, not index.html. */
const fileOnlyPrefixes = ["/assets/", "/fonts/"];

export function isApiPath(url: string): boolean {
  return url === "/api" || url.startsWith("/api/") || url.startsWith("/api?");
}

export async function registerWebApp(app: FastifyInstance, webDist: string | null): Promise<void> {
  if (webDist) {
    await app.register(fastifyStatic, {
      root: webDist,
      prefix: "/",
      // We set Cache-Control ourselves (below), per kind of file.
      cacheControl: false,
      etag: true,
      lastModified: true,
      setHeaders(response, filePath) {
        const relative = path.relative(webDist, filePath).split(path.sep).join("/");
        if (relative.startsWith("assets/")) response.setHeader("cache-control", `public, max-age=${oneYearSeconds}, immutable`);
        else if (relative.startsWith("fonts/")) response.setHeader("cache-control", `public, max-age=${oneWeekSeconds}`);
        else if (relative === "index.html") response.setHeader("cache-control", "no-cache");
        else response.setHeader("cache-control", "public, max-age=3600");
      },
    });
  }

  const sendApp = (reply: FastifyReply) => {
    if (!webDist) return reply.code(200).type("text/html; charset=utf-8").header("cache-control", "no-store").send(notBuiltPage);
    return reply.header("cache-control", "no-cache").type("text/html; charset=utf-8").sendFile("index.html");
  };

  app.setNotFoundHandler((request, reply) => {
    const pathOnly = request.url.split("?")[0];
    if (isApiPath(pathOnly)) {
      return reply.code(404).type("application/json; charset=utf-8").send({ error: "not_found", message: `No API route ${request.method} ${pathOnly}` });
    }
    if ((request.method === "GET" || request.method === "HEAD") && !fileOnlyPrefixes.some((prefix) => pathOnly.startsWith(prefix))) {
      return sendApp(reply);
    }
    return reply.code(404).type("text/plain; charset=utf-8").send("Not found");
  });
}

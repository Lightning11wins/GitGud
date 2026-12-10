// GitGud, a fast client for GitHub issues and pull requests.
// Copyright (C) 2026  LightSys Technology Services, Inc.
//
// This program is free software: you can redistribute it and/or modify
// it under the terms of the GNU General Public License as published by
// the Free Software Foundation, either version 3 of the License, or
// (at your option) any later version.
//
// This program is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU General Public License for more details.
//
// You should have received a copy of the GNU General Public License
// along with this program.  If not, see <https://www.gnu.org/licenses/>.

// Static file server for the built app: SPA fallback, compression, and strict security headers.
// Usage: node server/serve.mjs [--port 4483] [--host 127.0.0.1] [--dir dist] [--cert cert.pem --key key.pem]
// With --cert and --key it serves HTTPS.
import { readFileSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliCompressSync, gzipSync } from "node:zlib";
import { SECURITY_HEADERS } from "./headers.mjs";

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith("--") ? [...acc, [a.slice(2), all[i + 1]]] : acc), []),
);
const PORT = Number(args.port ?? process.env.PORT ?? 4483);
const HOST = args.host ?? process.env.HOST ?? "127.0.0.1";
const ROOT = resolve(args.dir ?? fileURLToPath(new URL("../dist", import.meta.url)));
const CERT = args.cert ?? process.env.TLS_CERT;
const KEY = args.key ?? process.env.TLS_KEY;
if (!CERT !== !KEY) {
  console.error(`Failed to start: --cert and --key must be given together (cert: ${CERT ?? "none"}, key: ${KEY ?? "none"})`);
  process.exit(1);
}
const TLS = CERT ? { cert: readFileSync(CERT), key: readFileSync(KEY) } : null;

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json",
  ".map": "application/json",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
  ".txt": "text/plain; charset=utf-8",
};

const HEADERS = {
  ...SECURITY_HEADERS,
  ...(TLS ? { "Strict-Transport-Security": "max-age=31536000" } : {}),
};

const TEXT_HEADERS = { ...HEADERS, "Content-Type": "text/plain; charset=utf-8" };

const cache = new Map();

async function load(path) {
  let entry = cache.get(path);
  if (entry) return entry;
  const body = await readFile(path);
  const type = TYPES[extname(path)] ?? "application/octet-stream";
  const compressible = /text|javascript|json|svg/.test(type) && body.length > 1024;
  entry = {
    body,
    type,
    br: compressible ? brotliCompressSync(body) : null,
    gz: compressible ? gzipSync(body) : null,
  };
  cache.set(path, entry);
  return entry;
}

/** The file under ROOT that the decoded `path` names, or null when there's none. */
async function resolveFile(path) {
  const safe = normalize(path).replace(/^(\.\.[/\\])+/, "");
  const file = join(ROOT, safe);
  if (!file.startsWith(ROOT + sep)) return null;
  try {
    if ((await stat(file)).isFile()) return file;
  } catch {
    // Fall through to the SPA entry point.
  }
  return null;
}

async function handle(req, res) {
  try {
    const url = new URL(req.url ?? "/", "http://x");
    let path;
    try {
      path = decodeURIComponent(url.pathname);
    } catch {
      res.writeHead(400, TEXT_HEADERS).end(`Failed to serve ${req.url}: malformed percent-encoding`);
      return;
    }
    // Page navigations fall back to the SPA, including repo paths with dots like /vercel/next.js and
    // an owner named "assets". Missing build assets, which browsers request without text/html, don't.
    const isAsset = url.pathname.startsWith("/assets/");
    const wantsHtml = String(req.headers.accept ?? "").includes("text/html");
    const isPage = wantsHtml || (!isAsset && !extname(url.pathname));
    const asset = await resolveFile(path);
    const file = asset ?? (isPage ? join(ROOT, "index.html") : null);
    if (!file) {
      res.writeHead(404, TEXT_HEADERS).end("Not found");
      return;
    }
    const entry = await load(file);
    const accept = String(req.headers["accept-encoding"] ?? "");
    const headers = {
      ...HEADERS,
      "Content-Type": entry.type,
      "Cache-Control": asset && isAsset ? "public, max-age=31536000, immutable" : "no-cache",
      Vary: "Accept-Encoding",
    };
    let body = entry.body;
    if (entry.br && accept.includes("br")) {
      body = entry.br;
      headers["Content-Encoding"] = "br";
    } else if (entry.gz && accept.includes("gzip")) {
      body = entry.gz;
      headers["Content-Encoding"] = "gzip";
    }
    res.writeHead(200, headers);
    res.end(req.method === "HEAD" ? undefined : body);
  } catch (e) {
    res.writeHead(500, TEXT_HEADERS).end(`Failed to serve ${req.url}: ${e.message}`);
  }
}

const server = TLS ? createHttpsServer(TLS, handle) : createHttpServer(handle);
server.listen(PORT, HOST, () => console.log(`GitGud serving ${ROOT} on ${TLS ? "https" : "http"}://${HOST}:${PORT}`));

// On SIGTERM (systemd stop, shutdown) or Ctrl+C, finish in-flight responses, then exit.
// Keep-alive connections would hold close() open, so force an exit after a few seconds.
for (const signal of ["SIGTERM", "SIGINT"]) {
  process.once(signal, () => {
    console.log(`GitGud stopping on ${signal}`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  });
}

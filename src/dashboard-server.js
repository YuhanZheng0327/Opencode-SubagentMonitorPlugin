import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { canonicalSource, normalizeHookEvent } from "./normalize.js";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

const SECURITY_HEADERS = {
  "Content-Security-Policy":
    "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Referrer-Policy": "no-referrer",
  "Cache-Control": "no-store",
};

const MAX_SSE_BUFFER = 1024 * 1024;
const MAX_INGEST_BYTES = 256 * 1024;

function readJsonBody(req, limit = MAX_INGEST_BYTES) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let tooLarge = false;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        tooLarge = true;
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (tooLarge) {
        const error = new Error("payload too large");
        error.statusCode = 413;
        reject(error);
        return;
      }
      const text = Buffer.concat(chunks).toString("utf8");
      if (!text.trim()) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(text));
      } catch {
        const error = new Error("invalid JSON body");
        error.statusCode = 400;
        reject(error);
      }
    });
    req.on("error", reject);
  });
}

function loadStatic(staticDir) {
  const files = new Map();
  let entries = [];
  try {
    entries = fs.readdirSync(staticDir, { withFileTypes: true });
  } catch (error) {
    throw new Error(`static directory not found: ${staticDir} (${error.message})`);
  }
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const ext = path.extname(entry.name).toLowerCase();
    if (!MIME[ext]) continue;
    files.set(`/${entry.name}`, {
      body: fs.readFileSync(path.join(staticDir, entry.name)),
      type: MIME[ext],
    });
  }
  return files;
}

function writeJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

function hostNamesFor(host) {
  const names = new Set(["127.0.0.1", "localhost"]);
  if (host && host !== "0.0.0.0" && host !== "::") {
    names.add(host.includes(":") && !host.startsWith("[") ? `[${host}]` : host);
  }
  return names;
}

/**
 * Starts a tiny loopback-only dashboard server:
 *   GET  /              dashboard UI
 *   GET  /mini          compact dashboard UI
 *   GET  /api/state     full JSON snapshot
 *   GET  /api/events    Server-Sent Events stream (snapshot + update events)
 *   GET  /api/health    liveness probe and capabilities
 *   POST /api/floating  open the Windows floating window (same-origin only)
 *
 * The server rejects requests whose Host header is not loopback (DNS rebinding
 * protection) and rejects cross-site POSTs to /api/floating (CSRF protection).
 */
export async function createDashboardServer(options) {
  const { state } = options;
  if (!state) throw new Error("createDashboardServer requires a state instance");
  const host = options.host || "127.0.0.1";
  const port = Number(options.port ?? 43117);
  const staticDir = options.staticDir;
  const name = options.name || "opencode-office";
  const files = loadStatic(staticDir);
  const clients = new Set();
  const floatingAvailable =
    typeof options.onOpenFloating === "function" &&
    (options.floatingAvailable === undefined ? process.platform === "win32" : Boolean(options.floatingAvailable));
  let closed = false;
  let actualPort = port;
  let allowedHosts = new Set();
  let allowedOrigins = new Set();

  const refreshAllowed = (activePort) => {
    const names = hostNamesFor(host);
    allowedHosts = new Set([...names].map((entry) => `${entry}:${activePort}`.toLowerCase()));
    allowedOrigins = new Set([...names].map((entry) => `http://${entry}:${activePort}`));
    if (activePort === 80) {
      for (const entry of names) allowedHosts.add(entry.toLowerCase());
    }
  };
  refreshAllowed(port);

  const writeEvent = (res, event, data) => {
    try {
      if (res.writableLength > MAX_SSE_BUFFER) return false;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      return res.writableLength <= MAX_SSE_BUFFER;
    } catch {
      return false;
    }
  };

  const broadcast = (snapshot) => {
    if (closed) return;
    for (const client of [...clients]) {
      if (!writeEvent(client, "update", snapshot)) {
        clients.delete(client);
        try {
          client.end();
        } catch {
          // ignore
        }
      }
    }
  };

  const unsubscribe = state.subscribe(broadcast);

  const sameOriginPost = (req) => {
    const site = String(req.headers["sec-fetch-site"] || "").toLowerCase();
    if (site && site !== "same-origin" && site !== "none") return false;
    const origin = req.headers.origin;
    if (!origin) return true; // non-browser clients such as curl have no Origin header
    try {
      return allowedOrigins.has(new URL(origin).origin);
    } catch {
      return false;
    }
  };

  const server = http.createServer(async (req, res) => {
    try {
      const hostHeader = String(req.headers.host || "").toLowerCase();
      if (!hostHeader || !allowedHosts.has(hostHeader)) {
        writeJson(res, 403, { error: "invalid host" });
        return;
      }

      let pathname;
      try {
        const url = new URL(req.url || "/", "http://localhost");
        pathname = decodeURIComponent(url.pathname);
      } catch {
        writeJson(res, 400, { error: "bad request" });
        return;
      }

      if (pathname === "/api/floating") {
        if (req.method !== "POST") {
          writeJson(res, 405, { error: "method not allowed" });
          return;
        }
        if (!sameOriginPost(req)) {
          writeJson(res, 403, { error: "cross-site request rejected" });
          return;
        }
        if (!floatingAvailable) {
          writeJson(res, 501, { error: "floating window is only available on Windows" });
          return;
        }
        try {
          const result = await options.onOpenFloating(req);
          writeJson(res, 200, { ok: true, ...(result || {}) });
        } catch (error) {
          writeJson(res, 500, { error: error?.message || "failed to open floating window" });
        }
        return;
      }

      if (pathname === "/api/ingest") {
        if (req.method !== "POST") {
          writeJson(res, 405, { error: "method not allowed" });
          return;
        }
        if (!sameOriginPost(req)) {
          writeJson(res, 403, { error: "cross-site request rejected" });
          return;
        }
        let body;
        try {
          body = await readJsonBody(req);
        } catch (error) {
          writeJson(res, error.statusCode || 400, { error: error.message || "bad request" });
          return;
        }
        if (!body || typeof body !== "object" || Array.isArray(body)) {
          writeJson(res, 400, { error: "JSON object body required" });
          return;
        }
        const source = canonicalSource(body.source || "generic");
        const payload = body.payload && typeof body.payload === "object" && !Array.isArray(body.payload) ? body.payload : body;
        const events = normalizeHookEvent(source, payload, body.event);
        for (const event of events) state.applyEvent(event);
        writeJson(res, 200, { ok: true, source, applied: events.length });
        return;
      }

      if (req.method !== "GET" && req.method !== "HEAD") {
        writeJson(res, 405, { error: "method not allowed" });
        return;
      }

      if (pathname === "/api/health") {
        writeJson(res, 200, {
          ok: true,
          name,
          now: Date.now(),
          rev: state.rev,
          floating: floatingAvailable,
          ingest: true,
          platform: process.platform,
        });
        return;
      }

      if (pathname === "/api/state") {
        writeJson(res, 200, state.snapshot());
        return;
      }

      if (pathname === "/api/events") {
        res.writeHead(200, {
          ...SECURITY_HEADERS,
          "Content-Type": "text/event-stream; charset=utf-8",
          Connection: "keep-alive",
          "X-Accel-Buffering": "no",
        });
        res.flushHeaders?.();
        res.write("retry: 2000\n\n");
        const cleanup = () => clients.delete(res);
        req.on("close", cleanup);
        req.on("error", cleanup);
        res.on("error", cleanup);
        if (!writeEvent(res, "snapshot", state.snapshot())) {
          cleanup();
          res.end();
          return;
        }
        clients.add(res);
        return;
      }

      if (pathname === "/favicon.ico") {
        res.writeHead(204, SECURITY_HEADERS);
        res.end();
        return;
      }

      const filePath =
        pathname === "/" ? "/index.html" : pathname === "/mini" || pathname === "/mini/" ? "/mini.html" : pathname;
      const file = files.get(filePath);
      if (!file) {
        res.writeHead(404, { ...SECURITY_HEADERS, "Content-Type": "text/plain; charset=utf-8" });
        res.end("Not found");
        return;
      }
      res.writeHead(200, {
        ...SECURITY_HEADERS,
        "Content-Type": file.type,
        "Content-Length": file.body.length,
      });
      if (req.method === "HEAD") res.end();
      else res.end(file.body);
    } catch (error) {
      console.error(`[${name}] request failed`, error);
      if (!res.headersSent) writeJson(res, 500, { error: "internal error" });
      else res.end();
    }
  });

  const heartbeat = setInterval(() => {
    for (const client of [...clients]) {
      try {
        if (client.writableLength > MAX_SSE_BUFFER) {
          clients.delete(client);
          client.end();
          continue;
        }
        client.write(": ping\n\n");
      } catch {
        clients.delete(client);
      }
    }
  }, 15000);
  if (typeof heartbeat.unref === "function") heartbeat.unref();

  const listenOnce = () =>
    new Promise((resolve, reject) => {
      const onError = (error) => {
        server.off("listening", onListening);
        reject(error);
      };
      const onListening = () => {
        server.off("error", onError);
        resolve();
      };
      server.once("error", onError);
      server.once("listening", onListening);
      server.listen(port, host);
    });

  // During a plugin hot-reload the previous instance may still be closing its
  // listening socket for a few milliseconds, so retry EADDRINUSE briefly.
  const listenDeadline = Date.now() + 5000;
  for (;;) {
    try {
      await listenOnce();
      break;
    } catch (error) {
      if (error && error.code === "EADDRINUSE" && Date.now() < listenDeadline) {
        await new Promise((resolve) => setTimeout(resolve, 120));
        continue;
      }
      if (error && error.code === "EADDRINUSE") {
        throw new Error(`port ${port} is already in use on ${host}`);
      }
      throw error;
    }
  }

  const address = server.address();
  actualPort = typeof address === "object" && address ? address.port : port;
  refreshAllowed(actualPort);

  return {
    name,
    host,
    port: actualPort,
    floating: floatingAvailable,
    url: `http://${host === "0.0.0.0" ? "127.0.0.1" : host}:${actualPort}/`,
    broadcast,
    async close() {
      if (closed) return;
      closed = true;
      clearInterval(heartbeat);
      unsubscribe();
      for (const client of clients) {
        try {
          client.end();
        } catch {
          // ignore
        }
      }
      clients.clear();
      await new Promise((resolve) => {
        server.close(() => resolve());
        // Do not wait forever for keep-alive sockets.
        const timer = setTimeout(() => {
          try {
            server.closeAllConnections?.();
          } catch {
            // ignore
          }
          resolve();
        }, 500);
        if (typeof timer.unref === "function") timer.unref();
      });
    },
  };
}

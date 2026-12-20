#!/usr/bin/env node
/**
 * Standalone OpenCode Office dashboard for non-OpenCode tools.
 * Useful when you want the office running even when OpenCode is closed.
 *
 *   node bin/office-daemon.mjs [--port 43117] [--host 127.0.0.1]
 */
import http from "node:http";
import { startStandaloneOffice, DEFAULT_PORT } from "../src/standalone.js";

function parseArgs(argv) {
  const args = { port: Number(process.env.OPENCODE_OFFICE_PORT) || DEFAULT_PORT, host: "127.0.0.1" };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--port" && argv[i + 1]) args.port = Number(argv[++i]);
    else if (arg.startsWith("--port=")) args.port = Number(arg.slice(7));
    else if (arg === "--host" && argv[i + 1]) args.host = argv[++i];
    else if (arg.startsWith("--host=")) args.host = arg.slice(7);
    else if (arg === "--help" || arg === "-h") args.help = true;
  }
  return args;
}

function health(port) {
  return new Promise((resolve) => {
    const req = http.get({ host: "127.0.0.1", port, path: "/api/health", timeout: 500 }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => (body += chunk));
      res.on("end", () => {
        try {
          resolve(Boolean(JSON.parse(body).ok));
        } catch {
          resolve(false);
        }
      });
    });
    req.on("error", () => resolve(false));
    req.on("timeout", () => {
      req.destroy();
      resolve(false);
    });
  });
}

const args = parseArgs(process.argv.slice(2));
if (args.help) {
  console.log("Usage: node bin/office-daemon.mjs [--port 43117] [--host 127.0.0.1]");
  process.exit(0);
}
if (!Number.isInteger(args.port) || args.port <= 0 || args.port > 65535) {
  console.error("Invalid port");
  process.exit(2);
}

try {
  const office = await startStandaloneOffice({ port: args.port, host: args.host });
  console.log(`[opencode-office] dashboard ready at ${office.url}`);
  console.log("[opencode-office] standalone mode: hook adapters POST events to /api/ingest");
  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    await office.close();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
} catch (error) {
  if (error && /EADDRINUSE|already in use/.test(String(error.message))) {
    if (await health(args.port)) {
      console.log(`[opencode-office] dashboard already running at http://127.0.0.1:${args.port}/`);
      process.exit(0);
    }
    console.error(`[opencode-office] port ${args.port} is already in use by another process`);
    process.exit(1);
  }
  console.error(`[opencode-office] failed to start: ${error?.message || error}`);
  process.exit(1);
}

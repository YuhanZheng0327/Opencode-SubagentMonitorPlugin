#!/usr/bin/env node
/**
 * Universal hook bridge for OpenCode Office.
 * Reads a hook JSON payload from stdin, sends it to the local office server
 * (auto-starting the standalone daemon when needed), and exits 0 immediately.
 * It never blocks or fails the calling agent.
 *
 *   node bin/office-hook.mjs --source claude [--event PreToolUse] [--port 43117] [--out-json]
 */
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const DEFAULT_PORT = 43117;
const DAEMON_SCRIPT = fileURLToPath(new URL("./office-daemon.mjs", import.meta.url));
const LOG_FILE = path.join(os.tmpdir(), "opencode-office-hook.log");

function parseArgs(argv) {
  const args = {
    source: "generic",
    event: undefined,
    port: Number(process.env.OPENCODE_OFFICE_PORT) || DEFAULT_PORT,
    outJson: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--source" && argv[i + 1]) args.source = argv[++i];
    else if (arg.startsWith("--source=")) args.source = arg.slice(9);
    else if (arg === "--event" && argv[i + 1]) args.event = argv[++i];
    else if (arg.startsWith("--event=")) args.event = arg.slice(8);
    else if (arg === "--port" && argv[i + 1]) args.port = Number(argv[++i]);
    else if (arg.startsWith("--port=")) args.port = Number(arg.slice(7));
    else if (arg === "--out-json") args.outJson = true;
  }
  if (!Number.isInteger(args.port) || args.port <= 0 || args.port > 65535) args.port = DEFAULT_PORT;
  return args;
}

function debugLog(message) {
  if (process.env.OPENCODE_OFFICE_DEBUG !== "1") return;
  try {
    fs.appendFileSync(LOG_FILE, `${new Date().toISOString()} ${message}\n`);
  } catch {
    // ignore logging failures
  }
}

function readStdin(timeoutMs = 1200) {
  return new Promise((resolve) => {
    if (process.stdin.isTTY) {
      resolve("");
      return;
    }
    let data = "";
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(data);
    };
    const timer = setTimeout(finish, timeoutMs);
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => {
      data += chunk;
      if (data.length > 512 * 1024) finish();
    });
    process.stdin.on("end", finish);
    process.stdin.on("error", finish);
  });
}

function requestJson(port, method, requestPath, body, timeoutMs = 1500) {
  return new Promise((resolve) => {
    const payload = body === undefined ? "" : JSON.stringify(body);
    const req = http.request(
      {
        host: "127.0.0.1",
        port,
        path: requestPath,
        method,
        headers: {
          ...(body !== undefined
            ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) }
            : {}),
        },
        timeout: timeoutMs,
      },
      (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => (text += chunk));
        res.on("end", () => {
          let json = null;
          try {
            json = JSON.parse(text);
          } catch {
            // ignore
          }
          resolve({ status: res.statusCode || 0, json, text });
        });
      },
    );
    req.on("error", () => resolve({ status: 0, json: null, text: "" }));
    req.on("timeout", () => {
      req.destroy();
      resolve({ status: 0, json: null, text: "" });
    });
    if (body !== undefined) req.write(payload);
    req.end();
  });
}

async function waitForHealth(port, timeoutMs = 3500) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await requestJson(port, "GET", "/api/health", undefined, 400);
    if (res.status === 200 && res.json && res.json.ok) return true;
    await new Promise((resolve) => setTimeout(resolve, 120));
  }
  return false;
}

function startDaemon(port) {
  try {
    const child = spawn(process.execPath, [DAEMON_SCRIPT, "--port", String(port)], {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
      env: process.env,
    });
    child.on("error", (error) => debugLog(`daemon spawn error: ${error?.message || error}`));
    child.unref();
    debugLog(`started daemon pid=${child.pid} port=${port}`);
    return true;
  } catch (error) {
    debugLog(`daemon spawn failed: ${error?.message || error}`);
    return false;
  }
}

async function send(port, body) {
  let res = await requestJson(port, "POST", "/api/ingest", body, 1200);
  if (res.status > 0) return res;
  // Server is not running: start the standalone daemon (no OpenCode required).
  debugLog("office server unreachable; starting standalone daemon");
  startDaemon(port);
  if (!(await waitForHealth(port))) return res;
  res = await requestJson(port, "POST", "/api/ingest", body, 1500);
  return res;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const raw = await readStdin();
  let payload = {};
  if (raw && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) payload = parsed;
    } catch (error) {
      debugLog(`invalid hook payload: ${error?.message || error}`);
    }
  }
  const eventName = payload.hook_event_name || payload.hookEventName || args.event || payload.event;
  if (!raw.trim() && !args.event) {
    // Nothing to report.
  } else {
    try {
      const res = await send(args.port, {
        source: args.source,
        event: eventName,
        payload,
      });
      if (res.status !== 200) debugLog(`ingest failed status=${res.status} text=${String(res.text).slice(0, 200)}`);
    } catch (error) {
      debugLog(`hook failed: ${error?.message || error}`);
    }
  }
  if (args.outJson) process.stdout.write("{}\n");
}

try {
  await main();
} catch (error) {
  debugLog(`unexpected hook error: ${error?.message || error}`);
  if (process.argv.includes("--out-json")) process.stdout.write("{}\n");
}
process.exitCode = 0;

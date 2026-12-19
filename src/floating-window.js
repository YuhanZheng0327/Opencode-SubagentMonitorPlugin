import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const SCRIPT_PATH = fileURLToPath(new URL("../scripts/floating-window.ps1", import.meta.url));
const LAUNCH_TIMEOUT_MS = 30000;
const COOLDOWN_MS = 1500;

let inflight = null;
let cooldownUntil = 0;

function readLastError() {
  try {
    const file = path.join(os.tmpdir(), "opencode-office-floating.log");
    const lines = fs
      .readFileSync(file, "utf8")
      .split(/\r?\n/)
      .filter(Boolean);
    const last = [...lines].reverse().find((line) => line.includes("ERROR"));
    return last ? last.replace(/^\d{2}:\d{2}:\d{2}\s+ERROR\s+/, "") : "";
  } catch {
    return "";
  }
}

/**
 * Opens the compact /mini dashboard in a dedicated Chrome/Edge app window:
 * bottom-right of the primary working area, always on top, hidden from the taskbar.
 * Windows only. Resolves after the launcher powershell process exits with code 0
 * (meaning the window was positioned), rejects with a readable error otherwise.
 */
export function openFloatingWindow(options = {}) {
  if (process.platform !== "win32") {
    return Promise.reject(new Error("floating window launcher is only available on Windows; open /mini in a browser instead"));
  }
  const baseUrl = options.baseUrl;
  if (!baseUrl) return Promise.reject(new Error("baseUrl is required"));
  if (inflight) return Promise.reject(new Error("浮窗正在打开，请稍候"));
  if (Date.now() < cooldownUntil) return Promise.reject(new Error("浮窗刚刚打开，请稍候"));

  const url = new URL("/mini?floating=1", baseUrl).toString();
  const width = Number.isFinite(Number(options.width)) ? Math.round(Number(options.width)) : 400;
  const height = Number.isFinite(Number(options.height)) ? Math.round(Number(options.height)) : 340;

  inflight = new Promise((resolve, reject) => {
    let settled = false;
    let stderr = "";
    let child;
    const finish = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      inflight = null;
      cooldownUntil = Date.now() + COOLDOWN_MS;
      if (error) reject(error);
      else resolve({ url, width, height });
    };

    try {
      child = spawn(
        "powershell.exe",
        [
          "-NoLogo",
          "-NoProfile",
          "-NonInteractive",
          "-ExecutionPolicy",
          "Bypass",
          "-WindowStyle",
          "Hidden",
          "-File",
          SCRIPT_PATH,
          "-Url",
          url,
          "-Width",
          String(width),
          "-Height",
          String(height),
        ],
        {
          stdio: ["ignore", "ignore", "pipe"],
          windowsHide: true,
        },
      );
    } catch (error) {
      finish(error);
      return;
    }

    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // ignore
      }
      finish(new Error("打开浮窗超时，请查看 %TEMP%\\opencode-office-floating.log"));
    }, LAUNCH_TIMEOUT_MS);
    if (typeof timer.unref === "function") timer.unref();

    child.stderr?.on("data", (chunk) => {
      if (stderr.length < 4000) stderr += chunk.toString();
    });
    child.once("error", (error) => finish(error));
    child.once("close", (code) => {
      if (code === 0) {
        finish(null);
      } else {
        const detail = stderr.trim() || readLastError() || `浮窗启动器退出码 ${code}`;
        finish(new Error(detail));
      }
    });
  });

  return inflight;
}

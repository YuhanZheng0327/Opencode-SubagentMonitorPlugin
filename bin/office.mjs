#!/usr/bin/env node
/**
 * OpenCode Office multi-tool hook installer.
 *
 *   node bin/office.mjs hooks install <claude|codex|antigravity|deepseek|all>
 *   node bin/office.mjs hooks uninstall <claude|codex|antigravity|deepseek|all>
 *   node bin/office.mjs hooks status [target]
 *
 * Optional: --home <dir> (defaults to the current user's home), --port <port>.
 */
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import http from "node:http";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HOOK_SCRIPT = path.join(HERE, "office-hook.mjs").replaceAll("\\", "/");
const NODE_BIN = process.execPath.replaceAll("\\", "/");
const DEFAULT_PORT = 43117;
const MARK_START = "# >>> opencode-office >>>";
const MARK_END = "# <<< opencode-office <<<";

const TARGET_ALIASES = {
  claude: "claude",
  "claude-code": "claude",
  codex: "codex",
  antigravity: "antigravity",
  agy: "antigravity",
  deepseek: "dsh",
  dsh: "dsh",
  "deepseek-harness": "dsh",
  all: "all",
};

const CLAUDE_EVENTS = [
  "SessionStart",
  "UserPromptSubmit",
  "PreToolUse",
  "PermissionRequest",
  "PostToolUse",
  "PostToolUseFailure",
  "SubagentStart",
  "SubagentStop",
  "Stop",
  "StopFailure",
  "Interrupt",
  "SessionEnd",
];

const CODEX_EVENTS = [
  "SessionStart",
  "UserPromptSubmit",
  "PreModelRequest",
  "PreToolUse",
  "PermissionRequest",
  "PostToolUse",
  "PostModelRequest",
  "SubagentStart",
  "SubagentStop",
  "Stop",
  "Interrupt",
  "SessionEnd",
];

const DSH_EVENTS = ["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "SubagentStart", "SubagentStop", "Stop"];

function quote(value) {
  return `"${String(value).replaceAll('"', '\\"')}"`;
}

function hookCommand(source, event, extra = []) {
  return [quote(NODE_BIN), quote(HOOK_SCRIPT), "--source", source, "--event", event, ...extra].join(" ");
}

function isOurCommand(command, source) {
  if (typeof command !== "string") return false;
  if (!command.includes("office-hook.mjs")) return false;
  return !source || new RegExp(`--source[=\\s]+${source}(\\s|$)`).test(command);
}

function readJsonFile(file, fallback) {
  let raw;
  try {
    raw = fs.readFileSync(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return fallback;
    throw error;
  }
  if (!raw.trim()) return fallback;
  try {
    return JSON.parse(raw);
  } catch (error) {
    throw new Error(`${file} is not valid JSON: ${error.message}`);
  }
}

function backupOnce(file) {
  if (!fs.existsSync(file)) return;
  const backup = `${file}.opencode-office.bak`;
  if (!fs.existsSync(backup)) fs.copyFileSync(file, backup);
}

function writeTextAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  backupOnce(file);
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, text, "utf8");
  fs.renameSync(temp, file);
}

function writeJsonAtomic(file, value) {
  writeTextAtomic(file, `${JSON.stringify(value, null, 2)}\n`);
}

function pathsFor(home) {
  const codexHome = process.env.CODEX_HOME || path.join(home, ".codex");
  const dshHome = process.env.DSH_HOME || path.join(home, ".dsh");
  return {
    home,
    claude: { file: path.join(home, ".claude", "settings.json"), dir: path.join(home, ".claude") },
    codex: { file: path.join(codexHome, "hooks.json"), dir: codexHome },
    antigravity: {
      file: path.join(home, ".gemini", "config", "hooks.json"),
      dir: path.join(home, ".gemini"),
    },
    dsh: {
      home: dshHome,
      hooksFile: path.join(home, ".config", "opencode-office", "hooks-dsh.json"),
      patchFile: path.join(dshHome, "cordis.patch.yml"),
      profilesDir: path.join(dshHome, "profiles"),
    },
  };
}

function removeOurHandlersFromHooks(hooks, source) {
  if (!hooks || typeof hooks !== "object") return {};
  const result = {};
  for (const [event, groups] of Object.entries(hooks)) {
    if (!Array.isArray(groups)) {
      result[event] = groups;
      continue;
    }
    const keptGroups = [];
    for (const group of groups) {
      if (!group || typeof group !== "object" || !Array.isArray(group.hooks)) {
        keptGroups.push(group);
        continue;
      }
      const kept = group.hooks.filter((handler) => !isOurCommand(handler?.command, source));
      if (kept.length > 0) keptGroups.push({ ...group, hooks: kept });
    }
    if (keptGroups.length > 0) result[event] = keptGroups;
  }
  return result;
}

function installStandardHooks(file, source, spec, { description } = {}) {
  const original = readJsonFile(file, {});
  if (!original || typeof original !== "object" || Array.isArray(original)) {
    throw new Error(`${file} must contain a JSON object`);
  }
  const next = { ...original };
  if (description && !next.description) next.description = description;
  const hooks = removeOurHandlersFromHooks(next.hooks, source);
  for (const [event, handler] of Object.entries(spec)) {
    const groups = Array.isArray(hooks[event]) ? hooks[event] : [];
    groups.push({ hooks: [handler] });
    hooks[event] = groups;
  }
  next.hooks = hooks;
  writeJsonAtomic(file, next);
  return { file, events: Object.keys(spec) };
}

function uninstallStandardHooks(file, source) {
  if (!fs.existsSync(file)) return { file, changed: false, removed: 0 };
  const original = readJsonFile(file, {});
  if (!original || typeof original !== "object" || Array.isArray(original)) return { file, changed: false, removed: 0 };
  const before = countOurHandlers(original.hooks, source);
  if (before === 0) return { file, changed: false, removed: 0 };
  const next = { ...original, hooks: removeOurHandlersFromHooks(original.hooks, source) };
  if (Object.keys(next.hooks).length === 0) delete next.hooks;
  writeJsonAtomic(file, next);
  return { file, changed: true, removed: before };
}

function countOurHandlers(hooks, source) {
  if (!hooks || typeof hooks !== "object") return 0;
  let count = 0;
  for (const groups of Object.values(hooks)) {
    if (!Array.isArray(groups)) continue;
    for (const group of groups) {
      if (!group || !Array.isArray(group.hooks)) continue;
      count += group.hooks.filter((handler) => isOurCommand(handler?.command, source)).length;
    }
  }
  return count;
}

function installClaude(target) {
  const spec = {};
  for (const event of CLAUDE_EVENTS) {
    spec[event] = { type: "command", command: hookCommand("claude", event), timeout: 5 };
  }
  return installStandardHooks(target.file, "claude", spec);
}

function uninstallClaude(target) {
  return uninstallStandardHooks(target.file, "claude");
}

function installCodex(target) {
  const spec = {};
  for (const event of CODEX_EVENTS) {
    const handler = { type: "command", command: hookCommand("codex", event), timeout: 5 };
    if (event !== "SessionEnd") handler.async = true;
    spec[event] = handler;
  }
  return installStandardHooks(target.file, "codex", spec, {
    description: "OpenCode Office lifecycle hooks (observability only)",
  });
}

function uninstallCodex(target) {
  return uninstallStandardHooks(target.file, "codex");
}

function antigravityGroup() {
  const cmd = (event) => hookCommand("antigravity", event, ["--out-json"]);
  const handler = (event) => ({ type: "command", command: cmd(event), timeout: 5 });
  return {
    enabled: true,
    SessionStart: [handler("SessionStart")],
    PreToolUse: [{ matcher: "", hooks: [handler("PreToolUse")] }],
    PostToolUse: [{ matcher: "", hooks: [handler("PostToolUse")] }],
    PreInvocation: [handler("PreInvocation")],
    PostInvocation: [handler("PostInvocation")],
    Stop: [handler("Stop")],
  };
}

function installAntigravity(target) {
  const original = readJsonFile(target.file, {});
  if (!original || typeof original !== "object" || Array.isArray(original)) {
    throw new Error(`${target.file} must contain a JSON object mapping hook names to configs`);
  }
  const next = { ...original, "opencode-office": antigravityGroup() };
  writeJsonAtomic(target.file, next);
  return { file: target.file, events: ["SessionStart", "PreToolUse", "PostToolUse", "PreInvocation", "PostInvocation", "Stop"] };
}

function uninstallAntigravity(target) {
  if (!fs.existsSync(target.file)) return { file: target.file, changed: false, removed: 0 };
  const original = readJsonFile(target.file, {});
  if (!original || typeof original !== "object" || Array.isArray(original) || !original["opencode-office"]) {
    return { file: target.file, changed: false, removed: 0 };
  }
  const next = { ...original };
  delete next["opencode-office"];
  writeJsonAtomic(target.file, next);
  return { file: target.file, changed: true, removed: 1 };
}

function dshInsertBlock(hooksFile) {
  return [
    MARK_START,
    "- insert:",
    "    - id: opencode-office-hooks",
    "      name: '@deepseek-ai/dsh-hooks-claude-code'",
    "      config:",
    `        configPath: '${hooksFile.replaceAll("'", "''").replaceAll("\\", "/")}'`,
    MARK_END,
    "",
  ].join("\n");
}

function stripDshBlock(text) {
  const lines = String(text || "").split(/\r?\n/);
  const out = [];
  let inside = false;
  let removed = false;
  for (const line of lines) {
    if (line.trim() === MARK_START) {
      inside = true;
      removed = true;
      continue;
    }
    if (inside) {
      if (line.trim() === MARK_END) inside = false;
      continue;
    }
    out.push(line);
  }
  return { text: out.join("\n").replace(/\n{3,}/g, "\n\n").trim(), removed };
}

function listDshProfiles(dshHome) {
  try {
    return fs
      .readdirSync(path.join(dshHome, "profiles"), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
  } catch {
    return [];
  }
}

function installDsh(target) {
  const spec = {};
  for (const event of DSH_EVENTS) {
    spec[event] = { type: "command", command: hookCommand("dsh", event), timeout: 5 };
  }
  installStandardHooks(target.hooksFile, "dsh", spec);
  const existing = fs.existsSync(target.patchFile) ? fs.readFileSync(target.patchFile, "utf8") : "";
  const stripped = stripDshBlock(existing).text;
  const next = `${stripped ? `${stripped}\n` : ""}${dshInsertBlock(target.hooksFile)}`;
  writeTextAtomic(target.patchFile, next);
  const profiles = listDshProfiles(target.home);
  return {
    file: target.patchFile,
    hooksFile: target.hooksFile,
    events: DSH_EVENTS,
    profiles,
    bridgeNote:
      profiles.length > 0
        ? `Install the official bridge in each profile: dsh plugin --profile ${profiles[0]} add @deepseek-ai/dsh-hooks-claude-code@<dsh-version> @deepseek-ai/dsh-hook-protocol@<dsh-version>`
        : "Install the official bridge in your profile: dsh plugin --profile <name> add @deepseek-ai/dsh-hooks-claude-code@<dsh-version> @deepseek-ai/dsh-hook-protocol@<dsh-version>",
  };
}

function uninstallDsh(target) {
  const std = uninstallStandardHooks(target.hooksFile, "dsh");
  let patchChanged = false;
  let patchRemoved = false;
  if (fs.existsSync(target.patchFile)) {
    const existing = fs.readFileSync(target.patchFile, "utf8");
    const stripped = stripDshBlock(existing);
    if (stripped.removed) {
      patchChanged = true;
      if (stripped.text) writeTextAtomic(target.patchFile, `${stripped.text}\n`);
      else {
        fs.rmSync(target.patchFile, { force: true });
        patchRemoved = true;
      }
    }
  }
  if (fs.existsSync(target.hooksFile)) {
    const left = countOurHandlers(readJsonFile(target.hooksFile, {}).hooks, "dsh");
    if (left === 0) fs.rmSync(target.hooksFile, { force: true });
  }
  let patchBackup = `${target.patchFile}.opencode-office.bak`;
  if (patchRemoved && fs.existsSync(patchBackup)) fs.rmSync(patchBackup, { force: true });
  return { file: target.patchFile, hooksFile: target.hooksFile, changed: std.changed || patchChanged, removed: std.removed };
}

function hasCommand(name) {
  const pathEnv = process.env.PATH || "";
  const exts = process.platform === "win32" ? (process.env.PATHEXT || ".EXE;.CMD;.BAT;.COM").split(";") : [""];
  for (const dir of pathEnv.split(path.delimiter)) {
    if (!dir) continue;
    for (const ext of exts) {
      if (fs.existsSync(path.join(dir, name + ext))) return true;
    }
  }
  return false;
}

function detectTargets(paths) {
  return {
    claude: fs.existsSync(paths.claude.dir) || hasCommand("claude"),
    codex: fs.existsSync(paths.codex.dir) || hasCommand("codex"),
    antigravity: fs.existsSync(paths.antigravity.dir) || hasCommand("agy"),
    dsh: fs.existsSync(paths.dsh.home) || hasCommand("dsh"),
  };
}

function resolveTargets(name, paths) {
  const key = TARGET_ALIASES[String(name || "").toLowerCase()];
  if (!key) throw new Error(`Unknown target "${name}". Use claude, codex, antigravity, deepseek, or all.`);
  const detected = detectTargets(paths);
  if (key === "all") {
    const picked = Object.keys(detected).filter((tool) => detected[tool]);
    if (picked.length === 0) {
      throw new Error(
        "No supported tools detected (Claude Code, Codex, Antigravity, DeepSeek Harness). Name a target explicitly: claude, codex, antigravity, or deepseek.",
      );
    }
    return picked;
  }
  return [key];
}

function runInstall(tool, paths) {
  if (tool === "claude") return installClaude(paths.claude);
  if (tool === "codex") return installCodex(paths.codex);
  if (tool === "antigravity") return installAntigravity(paths.antigravity);
  if (tool === "dsh") return installDsh(paths.dsh);
  throw new Error(`Unknown tool ${tool}`);
}

function runUninstall(tool, paths) {
  if (tool === "claude") return uninstallClaude(paths.claude);
  if (tool === "codex") return uninstallCodex(paths.codex);
  if (tool === "antigravity") return uninstallAntigravity(paths.antigravity);
  if (tool === "dsh") return uninstallDsh(paths.dsh);
  throw new Error(`Unknown tool ${tool}`);
}

function runStatus(tool, paths, port) {
  const lines = [];
  if (tool === "claude") {
    const data = fs.existsSync(paths.claude.file) ? readJsonFile(paths.claude.file, {}) : {};
    lines.push(`claude: ${countOurHandlers(data.hooks, "claude")} hook handlers in ${paths.claude.file}`);
  } else if (tool === "codex") {
    const data = fs.existsSync(paths.codex.file) ? readJsonFile(paths.codex.file, {}) : {};
    lines.push(`codex: ${countOurHandlers(data.hooks, "codex")} hook handlers in ${paths.codex.file}`);
  } else if (tool === "antigravity") {
    const data = fs.existsSync(paths.antigravity.file) ? readJsonFile(paths.antigravity.file, {}) : {};
    lines.push(`antigravity: group "opencode-office" ${data["opencode-office"] ? "present" : "absent"} in ${paths.antigravity.file}`);
  } else if (tool === "dsh") {
    const data = fs.existsSync(paths.dsh.hooksFile) ? readJsonFile(paths.dsh.hooksFile, {}) : {};
    const patch = fs.existsSync(paths.dsh.patchFile) ? fs.readFileSync(paths.dsh.patchFile, "utf8") : "";
    lines.push(
      `deepseek: ${countOurHandlers(data.hooks, "dsh")} hook handlers in ${paths.dsh.hooksFile}; bridge row ${patch.includes(MARK_START) ? "present" : "absent"} in ${paths.dsh.patchFile}`,
    );
  }
  return lines.join("\n");
}

function checkHealth(port) {
  return new Promise((resolve) => {
    const req = http.get({ host: "127.0.0.1", port, path: "/api/health", timeout: 800 }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => (body += chunk));
      res.on("end", () => {
        try {
          resolve(JSON.parse(body));
        } catch {
          resolve(null);
        }
      });
    });
    req.on("error", () => resolve(null));
    req.on("timeout", () => {
      req.destroy();
      resolve(null);
    });
  });
}

function printHelp() {
  console.log(`OpenCode Office multi-tool hooks

Usage:
  node bin/office.mjs hooks install <claude|codex|antigravity|deepseek|all> [--home DIR] [--port PORT]
  node bin/office.mjs hooks uninstall <claude|codex|antigravity|deepseek|all> [--home DIR]
  node bin/office.mjs hooks status <claude|codex|antigravity|deepseek|all> [--home DIR] [--port PORT]

  deepseek = DeepSeek Harness (dsh), mounted via the official @deepseek-ai/dsh-hooks-claude-code bridge.
  all      = install for every detected tool (existing config directory or CLI on PATH).

Files touched:
  claude       ~/.claude/settings.json            (hooks key, existing hooks preserved)
  codex        ~/.codex/hooks.json               (or $CODEX_HOME/hooks.json)
  antigravity  ~/.gemini/config/hooks.json       (group "opencode-office")
  deepseek     ~/.dsh/cordis.patch.yml + ~/.config/opencode-office/hooks-dsh.json
Backups: <file>.opencode-office.bak is created before the first modification.
The office dashboard runs at http://127.0.0.1:${DEFAULT_PORT}/ and auto-starts when a hook fires.`);
}

async function main() {
  const argv = process.argv.slice(2);
  const positional = [];
  let home = os.homedir();
  let port = Number(process.env.OPENCODE_OFFICE_PORT) || DEFAULT_PORT;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--home" && argv[i + 1]) home = path.resolve(argv[++i]);
    else if (arg.startsWith("--home=")) home = path.resolve(arg.slice(7));
    else if (arg === "--port" && argv[i + 1]) port = Number(argv[++i]);
    else if (arg.startsWith("--port=")) port = Number(arg.slice(8));
    else if (arg === "--help" || arg === "-h") {
      printHelp();
      return;
    } else if (!arg.startsWith("-")) positional.push(arg);
  }
  const [scope, action, rawTarget] = positional;
  if (scope !== "hooks" || !["install", "uninstall", "status"].includes(action)) {
    printHelp();
    process.exitCode = 1;
    return;
  }
  const paths = pathsFor(home);
  const targets = resolveTargets(rawTarget || "all", paths);
  for (const tool of targets) {
    if (action === "install") {
      const result = runInstall(tool, paths);
      console.log(`[installed] ${tool}: ${result.events.join(", ")} -> ${result.file}`);
      if (tool === "dsh") {
        console.log(`            hooks file: ${result.hooksFile}`);
        console.log(`            ${result.bridgeNote}`);
        console.log("            Restart the dsh profile after installing the bridge package.");
      }
      if (tool === "codex") console.log("            Approve the new hooks once with /hooks in Codex.");
      if (tool === "antigravity") console.log("            Hooks run on the next Antigravity conversation.");
    } else if (action === "uninstall") {
      const result = runUninstall(tool, paths);
      console.log(`[${result.changed ? "removed" : "unchanged"}] ${tool}: ${result.file}`);
    } else if (action === "status") {
      console.log(runStatus(tool, paths, port));
    }
  }
  if (action === "status" || action === "install") {
    const health = await checkHealth(port);
    if (health && health.ok) {
      console.log(`[dashboard] online: http://127.0.0.1:${port}/ (rev ${health.rev}${health.ingest ? ", ingest enabled" : ""})`);
    } else {
      console.log(`[dashboard] not running yet: http://127.0.0.1:${port}/ (auto-starts on the next hook event)`);
    }
  }
}

main().catch((error) => {
  console.error(`error: ${error?.message || error}`);
  process.exitCode = 1;
});

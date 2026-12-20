import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { OfficeState } from "../src/office-state.js";
import { createDashboardServer } from "../src/dashboard-server.js";

const REPO = fileURLToPath(new URL("..", import.meta.url));
const CLI = path.join(REPO, "bin", "office.mjs");
const HOOK = path.join(REPO, "bin", "office-hook.mjs");
const STATIC = path.join(REPO, "public");

function tempHome() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "office-hooks-test-"));
}

function runCli(args, env = {}) {
  return spawnSync(process.execPath, [CLI, ...args], {
    cwd: REPO,
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function countOurHandlers(hooks, source) {
  let count = 0;
  for (const groups of Object.values(hooks || {})) {
    if (!Array.isArray(groups)) continue;
    for (const group of groups) {
      for (const handler of group?.hooks || []) {
        if (
          typeof handler.command === "string" &&
          handler.command.includes("office-hook.mjs") &&
          handler.command.includes(`--source ${source}`)
        ) {
          count += 1;
        }
      }
    }
  }
  return count;
}

async function withOffice(fn) {
  const state = new OfficeState();
  const server = await createDashboardServer({
    state,
    port: 0,
    staticDir: STATIC,
    name: "hooks-test",
    floatingAvailable: false,
  });
  try {
    await fn({ state, server });
  } finally {
    await server.close();
    state.dispose();
  }
}

function runHook(args, payload) {
  // Must be async: the test office server runs in this process's event loop.
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [HOOK, ...args], { cwd: REPO, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error("hook bridge timed out"));
    }, 10000);
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ status: code, stdout, stderr });
    });
    child.stdin.end(JSON.stringify(payload));
  });
}

test("hooks install/uninstall: Claude Code settings.json merge is additive and idempotent", () => {
  const home = tempHome();
  try {
    const file = path.join(home, ".claude", "settings.json");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(
      file,
      JSON.stringify({
        theme: "dark",
        hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "echo existing" }] }] },
      }),
    );
    assert.equal(runCli(["hooks", "install", "claude", "--home", home]).status, 0);
    assert.equal(runCli(["hooks", "install", "claude", "--home", home]).status, 0);
    const data = readJson(file);
    assert.equal(data.theme, "dark");
    assert.ok(fs.existsSync(`${file}.opencode-office.bak`));
    assert.equal(countOurHandlers(data.hooks, "claude"), 12);
    for (const event of [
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
    ]) {
      assert.ok(data.hooks[event], event);
    }
    const commands = data.hooks.PreToolUse.flatMap((group) => group.hooks.map((handler) => handler.command));
    assert.ok(commands.includes("echo existing"));
    assert.ok(commands.some((command) => command.includes("office-hook.mjs") && command.includes("--source claude")));

    assert.equal(runCli(["hooks", "uninstall", "claude", "--home", home]).status, 0);
    const after = readJson(file);
    assert.equal(countOurHandlers(after.hooks, "claude"), 0);
    assert.deepEqual(after.hooks.PreToolUse, [{ matcher: "Bash", hooks: [{ type: "command", command: "echo existing" }] }]);
    assert.equal(after.theme, "dark");
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("hooks install/uninstall: Codex hooks.json uses async observers and keeps SessionEnd sync", () => {
  const home = tempHome();
  const env = { CODEX_HOME: path.join(home, ".codex") };
  try {
    const result = runCli(["hooks", "install", "codex", "--home", home], env);
    assert.equal(result.status, 0, result.stderr);
    const file = path.join(home, ".codex", "hooks.json");
    let data = readJson(file);
    assert.equal(countOurHandlers(data.hooks, "codex"), 12);
    const pre = data.hooks.PreToolUse[0].hooks[0];
    assert.equal(pre.type, "command");
    assert.equal(pre.async, true);
    assert.ok(pre.command.includes("--source codex"));
    assert.ok(data.hooks.PostModelRequest);
    assert.equal(data.hooks.SessionEnd[0].hooks[0].async, undefined);

    assert.equal(runCli(["hooks", "uninstall", "codex", "--home", home], env).status, 0);
    data = readJson(file);
    assert.equal(countOurHandlers(data.hooks, "codex"), 0);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("hooks install/uninstall: Antigravity hooks.json group is managed without touching other groups", () => {
  const home = tempHome();
  try {
    const file = path.join(home, ".gemini", "config", "hooks.json");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(
      file,
      JSON.stringify({
        "my-linter": {
          PostToolUse: [{ matcher: "edit_file", hooks: [{ type: "command", command: "echo lint" }] }],
        },
      }),
    );
    const result = runCli(["hooks", "install", "antigravity", "--home", home]);
    assert.equal(result.status, 0, result.stderr);
    let data = readJson(file);
    assert.ok(data["my-linter"]);
    const group = data["opencode-office"];
    assert.equal(group.enabled, true);
    assert.ok(Array.isArray(group.SessionStart));
    assert.equal(group.PreToolUse[0].matcher, "");
    assert.ok(group.PreToolUse[0].hooks[0].command.includes("--source antigravity"));
    assert.ok(group.PreToolUse[0].hooks[0].command.includes("--out-json"));
    assert.ok(Array.isArray(group.Stop));
    assert.ok(Array.isArray(group.PreInvocation));
    assert.ok(Array.isArray(group.PostInvocation));

    assert.equal(runCli(["hooks", "uninstall", "antigravity", "--home", home]).status, 0);
    data = readJson(file);
    assert.equal(data["opencode-office"], undefined);
    assert.ok(data["my-linter"]);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("hooks install/uninstall: DeepSeek Harness bridge config and patch row are managed idempotently", () => {
  const home = tempHome();
  const dshHome = path.join(home, ".dsh");
  const env = { DSH_HOME: dshHome };
  try {
    fs.mkdirSync(path.join(dshHome, "profiles", "web"), { recursive: true });
    const patchFile = path.join(dshHome, "cordis.patch.yml");
    fs.writeFileSync(patchFile, "- insert:\n    - id: my-existing-plugin\n");
    const hooksFile = path.join(home, ".config", "opencode-office", "hooks-dsh.json");

    const first = runCli(["hooks", "install", "deepseek", "--home", home], env);
    assert.equal(first.status, 0, first.stderr);
    assert.match(first.stdout, /\[installed\] dsh: SessionStart/);
    const data = readJson(hooksFile);
    assert.equal(countOurHandlers(data.hooks, "dsh"), 7);
    assert.equal(data.hooks.PermissionRequest, undefined);

    const patch = fs.readFileSync(patchFile, "utf8");
    assert.ok(patch.includes("my-existing-plugin"));
    assert.ok(patch.includes("opencode-office-hooks"));
    assert.ok(patch.includes("@deepseek-ai/dsh-hooks-claude-code"));
    assert.ok(patch.includes(hooksFile.replaceAll("\\", "/")));
    assert.equal((patch.match(/# >>> opencode-office >>>/g) || []).length, 1);

    const second = runCli(["hooks", "install", "deepseek", "--home", home], env);
    assert.equal(second.status, 0, second.stderr);
    const patchAgain = fs.readFileSync(patchFile, "utf8");
    assert.equal((patchAgain.match(/# >>> opencode-office >>>/g) || []).length, 1);
    assert.ok(patchAgain.includes("my-existing-plugin"));

    const status = runCli(["hooks", "status", "deepseek", "--home", home], env);
    assert.match(status.stdout, /deepseek: 7 hook handlers/);
    assert.match(status.stdout, /bridge row present/);

    assert.equal(runCli(["hooks", "uninstall", "deepseek", "--home", home], env).status, 0);
    assert.equal(fs.existsSync(hooksFile), false);
    const patchAfter = fs.readFileSync(patchFile, "utf8");
    assert.ok(patchAfter.includes("my-existing-plugin"));
    assert.ok(!patchAfter.includes("opencode-office-hooks"));
    assert.ok(!patchAfter.includes("# >>> opencode-office >>>"));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("hook bridge posts to /api/ingest, prints {} for Antigravity --out-json and stays silent otherwise", async () => {
  await withOffice(async ({ state, server }) => {
    const antigravityResult = await runHook(
      ["--source", "antigravity", "--event", "PreToolUse", "--port", String(server.port), "--out-json"],
      {
        hookEventName: "PreToolUse",
        conversationId: "ag-1",
        rootConversationId: "ag-1",
        cwd: "/work/ag",
        toolCall: { id: "t1", name: "run_command", args: { CommandLine: "npm test" } },
      },
    );
    assert.equal(antigravityResult.status, 0);
    assert.equal(antigravityResult.stdout.trim(), "{}");
    let snap = state.snapshot();
    assert.equal(snap.agents.length, 1);
    assert.equal(snap.agents[0].id, "antigravity:ag-1");
    assert.equal(snap.agents[0].activity, "shell");
    assert.equal(snap.agents[0].currentTool.target, "npm test");

    const claudeResult = await runHook(
      ["--source", "claude", "--event", "UserPromptSubmit", "--port", String(server.port)],
      { hook_event_name: "UserPromptSubmit", session_id: "c-1", cwd: "/work/c", prompt: "Fix the bug" },
    );
    assert.equal(claudeResult.status, 0);
    assert.equal(claudeResult.stdout, "");
    snap = state.snapshot();
    const claudeAgent = snap.agents.find((agent) => agent.id === "claude:c-1");
    assert.ok(claudeAgent);
    assert.equal(claudeAgent.source, "claude");
    assert.equal(claudeAgent.activity, "thinking");
    assert.equal(claudeAgent.title, "Fix the bug");
  });
});

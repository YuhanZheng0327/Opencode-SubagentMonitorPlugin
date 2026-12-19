import test from "node:test";
import assert from "node:assert/strict";
import { OfficeState, classifyTool } from "../src/office-state.js";

const MODEL = { providerID: "deepseek", id: "deepseek-v4.1-flash" };

function makeState() {
  return new OfficeState();
}

function emit(state, type, data) {
  state.applyEvent({ type, data });
}

function created(state, sessionID, parentID, title, agent) {
  emit(state, "session.created", {
    sessionID,
    parentID,
    title,
    agent,
    model: MODEL,
    location: { directory: "C:/work/demo" },
    projectID: "p1",
    slug: sessionID,
    version: "2.2.6",
  });
}

function get(state, id) {
  return state.snapshot().agents.find((agent) => agent.id === id);
}

test("session.created creates a root agent with model and directory", () => {
  const state = makeState();
  created(state, "root", undefined, "Test title", "build");
  const snap = state.snapshot();
  assert.equal(snap.agents.length, 1);
  const root = snap.agents[0];
  assert.equal(root.id, "root");
  assert.equal(root.isRoot, true);
  assert.equal(root.depth, 0);
  assert.equal(root.rootID, "root");
  assert.equal(root.title, "Test title");
  assert.equal(root.agent, "build");
  assert.equal(root.model, "deepseek/deepseek-v4.1-flash");
  assert.equal(root.directory, "C:/work/demo");
  assert.equal(root.status, "idle");
  assert.equal(root.activity, "idle");
  assert.equal(snap.stats.total, 1);
});

test("status, reasoning, text and idle flow maps to office activities", () => {
  const state = makeState();
  created(state, "root", undefined, "Task", "build");
  emit(state, "session.status", { sessionID: "root", status: { type: "busy" } });
  assert.equal(get(state, "root").activity, "thinking");

  emit(state, "session.reasoning.started", { sessionID: "root", assistantMessageID: "m", ordinal: 0 });
  emit(state, "session.reasoning.delta", { sessionID: "root", assistantMessageID: "m", ordinal: 0, delta: "abc" });
  assert.equal(get(state, "root").activity, "thinking");

  emit(state, "session.text.started", { sessionID: "root", assistantMessageID: "m", ordinal: 0 });
  emit(state, "session.text.delta", { sessionID: "root", assistantMessageID: "m", ordinal: 0, delta: "Hello " });
  emit(state, "session.text.delta", { sessionID: "root", assistantMessageID: "m", ordinal: 0, delta: "world" });
  let root = get(state, "root");
  assert.equal(root.activity, "typing");
  assert.equal(root.liveText, "Hello world");

  emit(state, "session.text.ended", { sessionID: "root", assistantMessageID: "m", ordinal: 0, text: "Hello world" });
  root = get(state, "root");
  assert.equal(root.activity, "thinking");
  assert.equal(root.lastMessage, "Hello world");

  emit(state, "session.execution.succeeded", { sessionID: "root" });
  emit(state, "session.idle", { sessionID: "root" });
  root = get(state, "root");
  assert.equal(root.status, "idle");
  assert.equal(root.activity, "idle");
  assert.equal(root.lastOutcome.status, "success");
  assert.equal(state.snapshot().stats.idle, 1);
});

test("tool lifecycle: input.started -> called -> progress -> success", () => {
  const state = makeState();
  created(state, "root", undefined, "Task", "build");
  emit(state, "session.status", { sessionID: "root", status: { type: "busy" } });
  emit(state, "session.tool.input.started", { sessionID: "root", assistantMessageID: "m", id: "c1", name: "edit" });
  let root = get(state, "root");
  assert.equal(root.activity, "editing");
  assert.equal(root.currentTool.name, "edit");
  assert.equal(root.currentTool.status, "preparing");

  emit(state, "session.tool.called", {
    sessionID: "root",
    assistantMessageID: "m",
    id: "c1",
    input: { filePath: "src/app.ts" },
    executed: true,
  });
  root = get(state, "root");
  assert.equal(root.currentTool.target, "src/app.ts");
  assert.equal(root.currentTool.status, "running");
  assert.equal(root.recentSteps.length, 1);
  assert.equal(root.recentSteps[0].status, "running");

  emit(state, "session.tool.progress", {
    sessionID: "root",
    assistantMessageID: "m",
    id: "c1",
    metadata: { title: "applying patch" },
  });
  root = get(state, "root");
  assert.equal(root.currentTool.progress, "applying patch");

  emit(state, "session.tool.success", { sessionID: "root", assistantMessageID: "m", id: "c1", content: [] });
  root = get(state, "root");
  assert.equal(root.currentTool, null);
  assert.equal(root.activity, "thinking");
  assert.equal(root.recentSteps[0].status, "success");
  assert.equal(root.lastOutcome.status, "success");
  assert.equal(root.lastOutcome.tool, "edit");
});

test("parallel tool calls keep the latest active tool and clear only the finished one", () => {
  const state = makeState();
  created(state, "root", undefined, "Task", "build");
  emit(state, "session.status", { sessionID: "root", status: { type: "busy" } });
  for (const [id, name] of [
    ["a", "read"],
    ["b", "grep"],
  ]) {
    emit(state, "session.tool.input.started", { sessionID: "root", assistantMessageID: "m", id, name });
    emit(state, "session.tool.called", {
      sessionID: "root",
      assistantMessageID: "m",
      id,
      input: name === "read" ? { path: "README.md" } : { pattern: "TODO" },
      executed: true,
    });
  }
  let root = get(state, "root");
  assert.equal(root.activeToolCount, 2);
  assert.equal(root.currentTool.id, "b");
  emit(state, "session.tool.success", { sessionID: "root", assistantMessageID: "m", id: "b", content: [] });
  root = get(state, "root");
  assert.equal(root.activeToolCount, 1);
  assert.equal(root.currentTool.id, "a");
  assert.equal(root.activity, "reading");
});

test("failed tool shows error, next step recovers", () => {
  const state = makeState();
  created(state, "root", undefined, "Task", "build");
  emit(state, "session.status", { sessionID: "root", status: { type: "busy" } });
  emit(state, "session.tool.input.started", { sessionID: "root", assistantMessageID: "m", id: "s1", name: "shell" });
  emit(state, "session.tool.called", {
    sessionID: "root",
    assistantMessageID: "m",
    id: "s1",
    input: { command: "bun test" },
    executed: true,
  });
  emit(state, "session.tool.failed", {
    sessionID: "root",
    assistantMessageID: "m",
    id: "s1",
    error: { name: "ToolError", message: "Exit code 1" },
    executed: true,
  });
  let root = get(state, "root");
  assert.equal(root.activity, "error");
  assert.match(root.error, /Exit code 1/);
  assert.equal(root.recentSteps[0].status, "error");

  emit(state, "session.step.started", { sessionID: "root", assistantMessageID: "m", agent: "build", model: MODEL, started: 1 });
  root = get(state, "root");
  assert.equal(root.activity, "thinking");
  assert.equal(root.error, null);
});

test("subagent creation links parent/child and computes depth/root", () => {
  const state = makeState();
  created(state, "root", undefined, "Root task", "build");
  emit(state, "session.status", { sessionID: "root", status: { type: "busy" } });
  emit(state, "session.tool.input.started", { sessionID: "root", assistantMessageID: "m", id: "sub1", name: "subagent" });
  emit(state, "session.tool.called", {
    sessionID: "root",
    assistantMessageID: "m",
    id: "sub1",
    input: { agent: "explore", description: "find files" },
    executed: true,
  });
  assert.equal(get(state, "root").activity, "delegating");
  assert.match(get(state, "root").currentTool.target, /explore/);

  created(state, "child", "root", "Explore task", "explore");
  emit(state, "session.status", { sessionID: "child", status: { type: "busy" } });
  created(state, "grandchild", "child", "Nested task", "general");
  let snap = state.snapshot();
  const child = snap.agents.find((a) => a.id === "child");
  const grand = snap.agents.find((a) => a.id === "grandchild");
  assert.equal(child.parentID, "root");
  assert.equal(child.rootID, "root");
  assert.equal(child.depth, 1);
  assert.equal(child.isRoot, false);
  assert.equal(grand.rootID, "root");
  assert.equal(grand.depth, 2);
  assert.equal(snap.stats.roots, 1);
  assert.equal(snap.stats.subagents, 2);
  assert.equal(snap.stats.working, 2);

  emit(state, "session.deleted", { sessionID: "root" });
  snap = state.snapshot();
  assert.equal(snap.agents.length, 0);
});

test("permission.asked overrides activity until permission.replied", () => {
  const state = makeState();
  created(state, "root", undefined, "Task", "build");
  emit(state, "session.status", { sessionID: "root", status: { type: "busy" } });
  emit(state, "session.tool.input.started", { sessionID: "root", assistantMessageID: "m", id: "s1", name: "shell" });
  emit(state, "session.tool.called", {
    sessionID: "root",
    assistantMessageID: "m",
    id: "s1",
    input: { command: "rm -rf dist" },
    executed: true,
  });
  emit(state, "permission.asked", {
    sessionID: "root",
    id: "p1",
    action: "shell",
    resources: ["rm -rf dist"],
    message: "Allow?",
  });
  let root = get(state, "root");
  assert.equal(root.activity, "waiting_permission");
  assert.equal(root.waitingPermission, true);
  assert.equal(root.baseActivity, "shell");
  assert.equal(state.snapshot().stats.waiting, 1);

  emit(state, "permission.replied", { sessionID: "root", requestID: "p1", reply: "once" });
  root = get(state, "root");
  assert.equal(root.activity, "shell");
  assert.equal(root.waitingPermission, false);
  assert.equal(state.snapshot().stats.waiting, 0);
});

test("usage.updated overwrites tokens/cost; step.ended accumulates", () => {
  const state = makeState();
  created(state, "root", undefined, "Task", "build");
  emit(state, "session.step.ended", {
    sessionID: "root",
    assistantMessageID: "m",
    finish: "stop",
    cost: 0.01,
    tokens: { input: 100, output: 20, reasoning: 5, cache: { read: 10, write: 2 } },
  });
  let root = get(state, "root");
  assert.equal(root.tokens.total, 137);
  assert.equal(root.cost, 0.01);
  assert.equal(root.stepCount, 0);

  emit(state, "session.usage.updated", {
    sessionID: "root",
    cost: 0.02,
    tokens: { input: 200, output: 40, reasoning: 10, cache: { read: 20, write: 4 } },
  });
  root = get(state, "root");
  assert.equal(root.tokens.total, 274);
  assert.equal(root.cost, 0.02);
});

test("classifyTool understands OpenCode and custom/MCP tool names", () => {
  assert.equal(classifyTool("read", { filePath: "a.ts" }).activity, "reading");
  assert.equal(classifyTool("grep", { pattern: "x", path: "src" }).activity, "searching");
  assert.equal(classifyTool("edit", { filePath: "a.ts" }).target, "a.ts");
  assert.equal(classifyTool("shell", { command: "bun test" }).activity, "shell");
  assert.equal(classifyTool("subagent", { agent: "general", description: "do it" }).activity, "delegating");
  assert.equal(classifyTool("webfetch", { url: "https://example.com" }).activity, "web");
  assert.equal(classifyTool("mcp_github_search_issues", { query: "bug" }).activity, "working");
  assert.equal(classifyTool("browser_navigate", { url: "https://example.com" }).activity, "browsing");
  assert.equal(classifyTool("todowrite", { todos: [{ content: "ship it", status: "in_progress" }] }).target, "ship it");
});

test("session.hydrate fills metadata for a session first seen mid-run", () => {
  const state = makeState();
  created(state, "child", "root", "Child task", "explore");
  emit(state, "session.hydrate", {
    sessionID: "root",
    title: "Hydrated root",
    agent: "build",
    model: MODEL,
    location: { directory: "C:/work/demo" },
  });
  const snap = state.snapshot();
  const root = snap.agents.find((agent) => agent.id === "root");
  const child = snap.agents.find((agent) => agent.id === "child");
  assert.equal(root.title, "Hydrated root");
  assert.equal(root.agent, "build");
  assert.equal(root.model, "deepseek/deepseek-v4.1-flash");
  assert.equal(root.isRoot, true);
  assert.equal(child.rootID, "root");
  assert.equal(child.depth, 1);
  assert.equal(state.hasAgent("root"), true);
  assert.equal(state.hasAgent("unknown"), false);
});

test("pending permissions are cleared when a session ends, is interrupted or fails", () => {
  const state = makeState();
  created(state, "root", undefined, "Task", "build");
  emit(state, "session.status", { sessionID: "root", status: { type: "busy" } });
  emit(state, "permission.asked", { sessionID: "root", id: "p1", action: "shell", resources: ["bun test"] });
  assert.equal(get(state, "root").waitingPermission, true);
  emit(state, "session.execution.interrupted", { sessionID: "root" });
  let root = get(state, "root");
  assert.equal(root.waitingPermission, false);
  assert.deepEqual(root.pendingPermissions, []);
  assert.equal(root.activity, "idle");

  emit(state, "session.status", { sessionID: "root", status: { type: "busy" } });
  emit(state, "permission.asked", { sessionID: "root", id: "p2", action: "edit", resources: ["a.ts"] });
  emit(state, "session.execution.failed", { sessionID: "root", error: { message: "boom" } });
  root = get(state, "root");
  assert.equal(root.waitingPermission, false);
  assert.deepEqual(root.pendingPermissions, []);
  assert.equal(root.activity, "error");

  emit(state, "permission.asked", { sessionID: "root", id: "p3", action: "edit", resources: ["a.ts"] });
  emit(state, "session.idle", { sessionID: "root" });
  root = get(state, "root");
  assert.equal(root.waitingPermission, false);
  assert.deepEqual(root.pendingPermissions, []);
});

test("hasMetadata distinguishes hydrated sessions from stubs", () => {
  const state = makeState();
  created(state, "root", undefined, "Root", "build");
  assert.equal(state.hasMetadata("root"), true);
  emit(state, "session.tool.called", {
    sessionID: "stub",
    assistantMessageID: "m",
    id: "c1",
    input: { path: "a.ts" },
    executed: true,
  });
  assert.equal(state.hasAgent("stub"), true);
  assert.equal(state.hasMetadata("stub"), false);
  assert.equal(state.hasMetadata("missing"), false);
});

test("idle leaf sessions are evicted by hard cap and TTL, active sessions stay", () => {
  let clock = 1_000_000;
  const state = new OfficeState({ now: () => clock });
  for (let i = 0; i < 210; i += 1) {
    clock += 1;
    created(state, `s${i}`, undefined, `Task ${i}`, "build");
  }
  let snap = state.snapshot();
  assert.equal(snap.stats.total + snap.stats.hidden, 200);

  clock += 10;
  created(state, "busy", undefined, "Active", "build");
  emit(state, "session.status", { sessionID: "busy", status: { type: "busy" } });
  clock += 13 * 60 * 60 * 1000;
  snap = state.snapshot();
  assert.equal(snap.agents.length, 1);
  assert.equal(snap.agents[0].id, "busy");
  assert.equal(snap.stats.total, 1);
  state.dispose();
});

test("duplicate event ids are applied only once (shared state across locations)", () => {
  const state = makeState();
  created(state, "root", undefined, "Task", "build");
  const stepEvent = {
    id: "evt_unique_1",
    type: "session.step.started",
    data: { sessionID: "root", assistantMessageID: "m", agent: "build", model: MODEL, started: 1 },
  };
  state.applyEvent(stepEvent);
  state.applyEvent(stepEvent);
  assert.equal(get(state, "root").stepCount, 1);
  // Events without an id are still applied every time (e.g. synthetic hydrate events).
  state.applyEvent({ type: "session.hydrate", data: { sessionID: "root", title: "Updated title" } });
  state.applyEvent({ type: "session.hydrate", data: { sessionID: "root", title: "Updated title" } });
  assert.equal(get(state, "root").title, "Task");
});

test("subscribers receive coalesced snapshots", async () => {
  const state = makeState();
  const seen = [];
  const unsubscribe = state.subscribe((snapshot) => seen.push(snapshot.rev));
  created(state, "root", undefined, "Task", "build");
  emit(state, "session.status", { sessionID: "root", status: { type: "busy" } });
  emit(state, "session.text.started", { sessionID: "root", assistantMessageID: "m", ordinal: 0 });
  assert.equal(seen.length, 0);
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(seen.length, 1);
  assert.equal(seen[0], state.rev);
  unsubscribe();
  state.dispose();
});

import test from "node:test";
import assert from "node:assert/strict";
import { OfficeState } from "../src/office-state.js";
import { normalizeHookEvent, canonicalSource, canonicalToolName } from "../src/normalize.js";

function apply(state, source, payload, eventArg) {
  const events = normalizeHookEvent(source, payload, eventArg);
  for (const event of events) state.applyEvent(event);
  return events;
}

function get(state, id) {
  return state.snapshot().agents.find((agent) => agent.id === id);
}

test("Claude Code hooks: full lifecycle with permission, failure and subagent", () => {
  const state = new OfficeState();
  const root = "claude:abc";

  apply(state, "claude", { hook_event_name: "SessionStart", session_id: "abc", cwd: "/work/demo" });
  let agent = get(state, root);
  assert.equal(agent.source, "claude");
  assert.equal(agent.agent, "claude");
  assert.equal(agent.title, "demo · Claude Code");
  assert.equal(agent.directory, "/work/demo");

  apply(state, "claude", {
    hook_event_name: "UserPromptSubmit",
    session_id: "abc",
    prompt: "Fix the failing test in auth.ts",
  });
  agent = get(state, root);
  assert.equal(agent.status, "busy");
  assert.equal(agent.activity, "thinking");
  assert.equal(agent.stepCount, 1);
  assert.equal(agent.title, "Fix the failing test in auth.ts");

  apply(state, "claude", {
    hook_event_name: "PreToolUse",
    session_id: "abc",
    tool_name: "Bash",
    tool_input: { command: "npm test", description: "Run tests" },
    tool_use_id: "toolu_1",
  });
  agent = get(state, root);
  assert.equal(agent.activity, "shell");
  assert.equal(agent.currentTool.name, "shell");
  assert.equal(agent.currentTool.target, "npm test");

  apply(state, "claude", {
    hook_event_name: "PermissionRequest",
    session_id: "abc",
    tool_name: "Bash",
    tool_input: { command: "npm test" },
    tool_use_id: "toolu_1",
  });
  agent = get(state, root);
  assert.equal(agent.activity, "waiting_permission");
  assert.equal(agent.waitingPermission, true);

  apply(state, "claude", {
    hook_event_name: "PostToolUse",
    session_id: "abc",
    tool_name: "Bash",
    tool_input: { command: "npm test" },
    tool_use_id: "toolu_1",
    tool_response: "ok",
  });
  agent = get(state, root);
  assert.equal(agent.waitingPermission, false);
  assert.equal(agent.currentTool, null);
  assert.equal(agent.activity, "thinking");
  assert.equal(agent.recentSteps[0].status, "success");

  apply(state, "claude", {
    hook_event_name: "PreToolUse",
    session_id: "abc",
    tool_name: "Edit",
    tool_input: { file_path: "/work/demo/auth.ts" },
    tool_use_id: "toolu_2",
  });
  assert.equal(get(state, root).activity, "editing");

  apply(state, "claude", {
    hook_event_name: "PostToolUseFailure",
    session_id: "abc",
    tool_name: "Edit",
    tool_input: { file_path: "/work/demo/auth.ts" },
    tool_use_id: "toolu_2",
    error: "disk full",
  });
  agent = get(state, root);
  assert.equal(agent.activity, "error");
  assert.match(agent.error, /disk full/);
  assert.equal(agent.recentSteps[agent.recentSteps.length - 1].status, "error");

  // Subagent lifecycle
  apply(state, "claude", {
    hook_event_name: "SubagentStart",
    session_id: "abc",
    agent_id: "sub-1",
    agent_type: "Explore",
  });
  const child = get(state, "claude:abc:sub:sub-1");
  assert.ok(child);
  assert.equal(child.parentID, root);
  assert.equal(child.isRoot, false);
  assert.equal(child.agent, "Explore");
  assert.equal(child.source, "claude");
  assert.equal(child.status, "busy");

  apply(state, "claude", {
    hook_event_name: "PreToolUse",
    session_id: "abc",
    agent_id: "sub-1",
    tool_name: "Grep",
    tool_input: { pattern: "needle", path: "src" },
    tool_use_id: "toolu_3",
  });
  assert.equal(get(state, "claude:abc:sub:sub-1").activity, "searching");

  apply(state, "claude", {
    hook_event_name: "SubagentStop",
    session_id: "abc",
    agent_id: "sub-1",
    agent_type: "Explore",
    last_assistant_message: "Found the needle in src/a.ts",
  });
  const stoppedChild = get(state, "claude:abc:sub:sub-1");
  assert.equal(stoppedChild.status, "idle");
  assert.equal(stoppedChild.lastOutcome.status, "success");
  assert.match(stoppedChild.lastMessage, /Found the needle/);

  apply(state, "claude", {
    hook_event_name: "Stop",
    session_id: "abc",
    last_assistant_message: "Fixed the test and all tests pass.",
  });
  agent = get(state, root);
  assert.equal(agent.status, "idle");
  assert.equal(agent.activity, "idle");
  assert.match(agent.lastMessage, /Fixed the test/);

  apply(state, "claude", { hook_event_name: "SessionEnd", session_id: "abc", reason: "other" });
  assert.equal(state.snapshot().agents.some((item) => item.id === root), false);
  assert.equal(state.snapshot().agents.some((item) => item.id === "claude:abc:sub:sub-1"), false);

  // A late child SessionEnd must not resurrect an archived parent.
  apply(state, "claude", { hook_event_name: "SessionEnd", session_id: "abc", agent_id: "sub-1" });
  assert.equal(state.snapshot().agents.some((item) => item.id === root), false);
  assert.equal(state.snapshot().agents.some((item) => item.id === "claude:abc:sub:sub-1"), false);
});

test("Codex hooks: model, async-style tools, token usage and stop", () => {
  const state = new OfficeState();
  const root = "codex:thr_1";
  apply(state, "codex", { hook_event_name: "SessionStart", session_id: "thr_1", cwd: "C:\\work\\proj" });
  assert.equal(get(state, root).title, "proj · Codex");

  apply(state, "codex", {
    hook_event_name: "UserPromptSubmit",
    session_id: "thr_1",
    model: "gpt-6.2-sol",
    prompt: "Add unit tests",
  });
  let agent = get(state, root);
  assert.equal(agent.model, "gpt-6.2-sol");
  assert.equal(agent.activity, "thinking");
  assert.equal(agent.title, "Add unit tests");

  apply(state, "codex", { hook_event_name: "PreModelRequest", session_id: "thr_1", model: "gpt-6.2-sol" });
  assert.equal(get(state, root).activity, "thinking");

  apply(state, "codex", {
    hook_event_name: "PreToolUse",
    session_id: "thr_1",
    tool_name: "Bash",
    tool_input: { command: "bun test" },
    tool_use_id: "call_1",
  });
  assert.equal(get(state, root).activity, "shell");
  assert.equal(get(state, root).currentTool.target, "bun test");

  apply(state, "codex", {
    hook_event_name: "PostToolUse",
    session_id: "thr_1",
    tool_name: "Bash",
    tool_input: { command: "bun test" },
    tool_use_id: "call_1",
  });
  agent = get(state, root);
  assert.equal(agent.currentTool, null);
  assert.equal(agent.activity, "thinking");
  assert.equal(agent.recentSteps[0].status, "success");

  apply(state, "codex", {
    hook_event_name: "PostModelRequest",
    session_id: "thr_1",
    status: "completed",
    token_usage: {
      input_tokens: 100,
      cached_input_tokens: 40,
      output_tokens: 20,
      reasoning_output_tokens: 5,
      total_tokens: 125,
    },
  });
  agent = get(state, root);
  assert.equal(agent.tokens.total, 125);
  assert.equal(agent.tokens.input, 60);
  assert.equal(agent.tokens.cacheRead, 40);
  assert.equal(agent.tokens.output, 20);
  assert.equal(agent.tokens.reasoning, 5);

  apply(state, "codex", {
    hook_event_name: "PostModelRequest",
    session_id: "thr_1",
    token_usage: { input_tokens: 10, cached_input_tokens: 0, output_tokens: 5, reasoning_output_tokens: 0 },
  });
  assert.equal(get(state, root).tokens.total, 140);

  // Codex apply_patch uses Edit/Write aliases; target is recovered from the patch text.
  apply(state, "codex", {
    hook_event_name: "PreToolUse",
    session_id: "thr_1",
    tool_name: "apply_patch",
    tool_input: { command: "*** Begin Patch\n*** Update File: src/app.ts\n@@\n-old\n+new\n*** End Patch" },
    tool_use_id: "call_2",
  });
  agent = get(state, root);
  assert.equal(agent.activity, "editing");
  assert.equal(agent.currentTool.target, "src/app.ts");

  apply(state, "codex", {
    hook_event_name: "Stop",
    session_id: "thr_1",
    last_assistant_message: "Added tests.",
  });
  assert.equal(get(state, root).status, "idle");

  apply(state, "codex", { hook_event_name: "SessionEnd", session_id: "thr_1" });
  assert.equal(state.snapshot().agents.some((item) => item.id === root), false);
});

test("Antigravity native camelCase hooks: tools, errors and subagent conversations", () => {
  const state = new OfficeState();
  const root = "antigravity:root-1";
  apply(state, "antigravity", {
    hookEventName: "SessionStart",
    conversationId: "root-1",
    rootConversationId: "root-1",
    workspacePaths: ["/work/ag"],
    cwd: "/work/ag",
    modelName: "gemini-3.6-flash-medium",
  });
  let agent = get(state, root);
  assert.equal(agent.source, "antigravity");
  assert.equal(agent.agent, "antigravity");
  assert.equal(agent.model, "gemini-3.6-flash-medium");
  assert.equal(agent.title, "ag · Antigravity");

  apply(state, "antigravity", {
    hookEventName: "PreInvocation",
    conversationId: "root-1",
    rootConversationId: "root-1",
    cwd: "/work/ag",
    modelName: "gemini-3.6-flash-medium",
    lastUserInput: "Fix the failing test",
  });
  assert.equal(get(state, root).activity, "thinking");
  assert.equal(get(state, root).title, "Fix the failing test");

  apply(state, "antigravity", {
    hookEventName: "PreToolUse",
    conversationId: "root-1",
    rootConversationId: "root-1",
    cwd: "/work/ag",
    modelName: "gemini-3.6-flash-medium",
    toolCall: { id: "toolu_1", name: "run_command", args: { CommandLine: "npm test" } },
  });
  agent = get(state, root);
  assert.equal(agent.activity, "shell");
  assert.equal(agent.currentTool.target, "npm test");

  apply(state, "antigravity", {
    hookEventName: "PostToolUse",
    conversationId: "root-1",
    rootConversationId: "root-1",
    toolCall: { id: "toolu_1", name: "run_command", args: { CommandLine: "npm test" } },
    result: "ok",
    error: "",
  });
  agent = get(state, root);
  assert.equal(agent.currentTool, null);
  assert.equal(agent.activity, "thinking");
  assert.equal(agent.recentSteps[0].status, "success");

  // Subagent conversation: own conversationId + rootConversationId becomes a child card.
  apply(state, "antigravity", {
    hookEventName: "PreToolUse",
    conversationId: "child-1",
    rootConversationId: "root-1",
    cwd: "/work/ag",
    modelName: "gemini-3.6-flash-medium",
    toolCall: { id: "toolu_2", name: "edit_file", args: { Path: "src/a.ts", Target: "a", Replacement: "b" } },
  });
  const child = get(state, "antigravity:child-1");
  assert.ok(child);
  assert.equal(child.parentID, root);
  assert.equal(child.rootID, root);
  assert.equal(child.depth, 1);
  assert.equal(child.activity, "editing");
  assert.equal(child.currentTool.target, "src/a.ts");

  apply(state, "antigravity", {
    hookEventName: "PostToolUse",
    conversationId: "child-1",
    rootConversationId: "root-1",
    toolCall: { id: "toolu_2", name: "edit_file", args: { Path: "src/a.ts" } },
    error: "permission denied",
  });
  assert.equal(get(state, "antigravity:child-1").activity, "error");

  // Non-tool PostToolUse fires with toolCall = null in Antigravity; must not crash.
  apply(state, "antigravity", {
    hookEventName: "PostToolUse",
    conversationId: "root-1",
    rootConversationId: "root-1",
    toolCall: null,
  });
  assert.equal(get(state, root).activity, "thinking");

  apply(state, "antigravity", {
    hookEventName: "Stop",
    conversationId: "root-1",
    rootConversationId: "root-1",
    terminationReason: "NO_TOOL_CALL",
    fullyIdle: true,
  });
  assert.equal(get(state, root).status, "idle");
});

test("Antigravity portable snake_case hooks are normalized too", () => {
  const state = new OfficeState();
  apply(state, "antigravity", {
    hook_event_name: "UserPromptSubmit",
    session_id: "conv-9",
    cwd: "/work/p",
    prompt: "Refactor auth",
  });
  const root = "antigravity:conv-9";
  assert.equal(get(state, root).title, "Refactor auth");
  assert.equal(get(state, root).activity, "thinking");
  apply(state, "antigravity", {
    hook_event_name: "PreToolUse",
    session_id: "conv-9",
    tool_use_id: "tu_1",
    tool_name: "read_file",
    tool_input: { Path: "README.md" },
  });
  assert.equal(get(state, root).activity, "reading");
  assert.equal(get(state, root).currentTool.target, "README.md");
  apply(state, "antigravity", {
    hook_event_name: "PostToolUse",
    session_id: "conv-9",
    tool_use_id: "tu_1",
    tool_name: "read_file",
    tool_input: { Path: "README.md" },
    tool_result: "hello",
  });
  assert.equal(get(state, root).currentTool, null);
  apply(state, "antigravity", { hook_event_name: "Stop", session_id: "conv-9" });
  assert.equal(get(state, root).status, "idle");
});

test("DeepSeek Harness via Claude bridge (source deepseek/dsh) works end to end", () => {
  const state = new OfficeState();
  apply(state, "deepseek", {
    hook_event_name: "SessionStart",
    session_id: "dsh-s1",
    cwd: "/work/dsh",
  });
  const root = "dsh:dsh-s1";
  let agent = get(state, root);
  assert.ok(agent);
  assert.equal(agent.source, "dsh");
  assert.equal(agent.agent, "deepseek");
  assert.equal(agent.title, "dsh · DeepSeek Harness");

  apply(state, "deepseek", {
    hook_event_name: "UserPromptSubmit",
    session_id: "dsh-s1",
    prompt: "Add integration tests",
  });
  assert.equal(get(state, root).activity, "thinking");

  apply(state, "deepseek", {
    hook_event_name: "PreToolUse",
    session_id: "dsh-s1",
    tool_name: "bash",
    tool_input: { command: "pnpm test" },
    tool_use_id: "dsh-call-1",
  });
  agent = get(state, root);
  assert.equal(agent.activity, "shell");
  assert.equal(agent.currentTool.target, "pnpm test");

  apply(state, "deepseek", {
    hook_event_name: "PostToolUse",
    session_id: "dsh-s1",
    tool_name: "bash",
    tool_input: { command: "pnpm test" },
    tool_use_id: "dsh-call-1",
  });
  assert.equal(get(state, root).currentTool, null);
  apply(state, "deepseek", { hook_event_name: "Stop", session_id: "dsh-s1", last_assistant_message: "Done" });
  assert.equal(get(state, root).status, "idle");
});

test("generic tools: aliases, unknown events, missing ids and tool name mapping", () => {
  const state = new OfficeState();
  assert.equal(canonicalSource("Claude-Code"), "claude");
  assert.equal(canonicalSource("deepseek_harness"), "dsh");
  assert.equal(canonicalSource("OpenAI Codex"), "codex");
  assert.equal(canonicalSource("some-custom-tool"), "some-custom-tool");
  assert.equal(canonicalToolName("run_command"), "shell");
  assert.equal(canonicalToolName("write_to_file"), "edit");
  assert.equal(canonicalToolName("invoke_subagent"), "subagent");
  assert.equal(canonicalToolName("mcp__github__search"), "mcp__github__search");
  assert.deepEqual(normalizeHookEvent("generic", { hook_event_name: "TotallyUnknown", session_id: "x" }), []);
  assert.deepEqual(normalizeHookEvent("generic", null), []);

  // Missing tool_use_id falls back to a stable per-tool id.
  apply(state, "generic", {
    hook_event_name: "SessionStart",
    session_id: "gen-1",
    cwd: "/tmp/demo",
    agent: "my-agent",
  });
  const root = "generic:gen-1";
  assert.equal(get(state, root).agent, "my-agent");
  apply(state, "generic", {
    hook_event_name: "PreToolUse",
    session_id: "gen-1",
    tool_name: "web_search",
    tool_input: { query: "opencode plugins" },
  });
  let agent = get(state, root);
  assert.equal(agent.activity, "web");
  assert.equal(agent.currentTool.name, "websearch");
  assert.equal(agent.currentTool.target, "opencode plugins");
  apply(state, "generic", {
    hook_event_name: "PostToolUse",
    session_id: "gen-1",
    tool_name: "web_search",
    tool_input: { query: "opencode plugins" },
  });
  agent = get(state, root);
  assert.equal(agent.currentTool, null);
  assert.equal(agent.recentSteps[0].status, "success");

  // Explicit eventArg works for tools whose payload lacks hook_event_name.
  apply(state, "generic", { session_id: "gen-2", prompt: "No event name in payload" }, "UserPromptSubmit");
  assert.equal(get(state, "generic:gen-2").title, "No event name in payload");
});

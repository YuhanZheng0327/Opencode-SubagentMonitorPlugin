/**
 * Translates hook payloads from multiple AI coding tools into normalized
 * OpenCode-style events understood by OfficeState.applyEvent().
 *
 * Supported sources:
 *   claude      Claude Code hooks (settings.json / hooks.json)
 *   codex       OpenAI Codex hooks (~/.codex/hooks.json or inline config.toml)
 *   dsh         DeepSeek Harness via @deepseek-ai/dsh-hooks-claude-code bridge
 *   antigravity Google Antigravity native (camelCase) and portable (snake_case) hooks
 *   generic     Any tool that sends hook-style JSON
 *
 * Pure module: no I/O, safe to unit test.
 */

const DEFAULT_AGENT = {
  claude: "claude",
  codex: "codex",
  antigravity: "antigravity",
  dsh: "deepseek",
  generic: "agent",
};

export const SOURCE_LABELS = {
  opencode: "OpenCode",
  claude: "Claude Code",
  codex: "Codex",
  dsh: "DeepSeek Harness",
  antigravity: "Antigravity",
  generic: "Custom",
};

export function canonicalSource(source) {
  const value = String(source || "generic")
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, "-");
  if (value === "claude" || value === "claude-code" || value === "claudecode") return "claude";
  if (value === "codex" || value === "codex-cli" || value === "openai-codex" || value === "openaicodex") return "codex";
  if (value === "antigravity" || value === "agy" || value === "google-antigravity") return "antigravity";
  if (value === "dsh" || value === "deepseek" || value === "deepseek-harness" || value === "deepseekharness") return "dsh";
  if (value === "opencode") return "opencode";
  const cleaned = value.replace(/[^a-z0-9-]/g, "");
  return cleaned || "generic";
}

export function sourceLabel(source) {
  return SOURCE_LABELS[canonicalSource(source)] || String(source || "Custom");
}

const TOOL_ALIASES = {
  // shell
  bash: "shell",
  shell: "shell",
  powershell: "shell",
  pwsh: "shell",
  exec_command: "shell",
  run_command: "shell",
  runcommand: "shell",
  command: "shell",
  terminal: "shell",
  execute_command: "shell",
  run_terminal_cmd: "shell",
  // read
  read: "read",
  read_file: "read",
  readfile: "read",
  view_file: "read",
  view_file_outline: "read",
  open_file: "read",
  // edit / write
  edit: "edit",
  edit_file: "edit",
  editfile: "edit",
  write: "edit",
  write_file: "edit",
  writefile: "edit",
  write_to_file: "edit",
  replace_file_content: "edit",
  multi_replace_file_content: "edit",
  multi_replace: "edit",
  multiedit: "edit",
  multi_edit: "edit",
  notebookedit: "edit",
  notebook_edit: "edit",
  apply_patch: "edit",
  patch: "edit",
  create_file: "edit",
  // search
  grep: "grep",
  grep_search: "grep",
  greptool: "grep",
  ripgrep: "grep",
  search_files: "grep",
  search_code: "grep",
  codebase_search: "grep",
  glob: "glob",
  find_by_name: "glob",
  find_files: "glob",
  file_search: "glob",
  ls: "list",
  list: "list",
  list_dir: "list",
  list_directory: "list",
  // web
  webfetch: "webfetch",
  web_fetch: "webfetch",
  fetch: "webfetch",
  read_url_content: "webfetch",
  open_url: "webfetch",
  websearch: "websearch",
  web_search: "websearch",
  search_web: "websearch",
  // delegation
  task: "subagent",
  agent: "subagent",
  subagent: "subagent",
  invoke_subagent: "subagent",
  dispatch_agent: "subagent",
  // planning & interaction
  todowrite: "todowrite",
  todo_write: "todowrite",
  update_plan: "todowrite",
  skill: "skill",
  load_skill: "skill",
  use_skill: "skill",
  askuserquestion: "question",
  ask_user_question: "question",
  ask_question: "question",
  question: "question",
  manage_task: "shell",
  schedule: "planning",
  send_message: "subagent",
  manage_subagents: "subagent",
  generate_image: "generate_image",
};

export function canonicalToolName(rawName) {
  const raw = String(rawName || "").trim();
  if (!raw) return "tool";
  const compact = raw.toLowerCase().replace(/\s+/g, "");
  if (TOOL_ALIASES[compact]) return TOOL_ALIASES[compact];
  const lower = raw.toLowerCase();
  if (TOOL_ALIASES[lower]) return TOOL_ALIASES[lower];
  return lower;
}

function firstValue(obj, keys) {
  if (!obj || typeof obj !== "object") return undefined;
  for (const key of keys) {
    const value = obj[key];
    if (value !== undefined && value !== null && value !== "") return value;
  }
  const lowerMap = new Map(Object.keys(obj).map((key) => [key.toLowerCase(), obj[key]]));
  for (const key of keys) {
    const value = lowerMap.get(key.toLowerCase());
    if (value !== undefined && value !== null && value !== "") return value;
  }
  return undefined;
}

function firstString(obj, keys) {
  const value = firstValue(obj, keys);
  if (typeof value === "string") return value.trim();
  if (typeof value === "number") return String(value);
  if (Array.isArray(value)) {
    const joined = value.filter((item) => typeof item === "string" && item.trim()).join(" ");
    return joined.trim();
  }
  return "";
}

function clampText(value, limit) {
  const text = String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (text.length <= limit) return text;
  return text.slice(0, limit - 1) + "…";
}

function safeId(value) {
  return String(value ?? "default")
    .replace(/[^A-Za-z0-9_.:-]/g, "_")
    .slice(0, 100);
}

function num(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

export function normalizeModel(value) {
  if (!value) return "";
  if (typeof value === "string") return value.trim();
  if (typeof value === "object") {
    const provider = value.providerID || value.provider || "";
    const id = value.id || value.modelID || value.model || value.name || "";
    if (provider && id) return `${provider}/${id}`;
    return String(id || provider || "");
  }
  return String(value);
}

/** Normalizes different tools' argument objects into the keys classifyTool expects. */
export function normalizeToolInput(tool, rawInput) {
  let input = rawInput;
  if (typeof input === "string") input = { input };
  if (!input || typeof input !== "object" || Array.isArray(input)) input = {};
  const get = (keys) => firstValue(input, keys);
  const str = (keys) => firstString(input, keys);
  const out = {};

  const command = get(["command", "cmd", "commandline", "command_line", "script", "code"]);
  if (command !== undefined) {
    out.command = Array.isArray(command) ? command.map(String).join(" ") : String(command);
  }
  const path =
    str(["file_path", "filePath", "path", "target_file", "targetFile", "filename", "file", "absolute_path"]) ||
    (tool === "edit" ? str(["target", "directory"]) : "");
  if (path) {
    out.filePath = path;
    out.path = path;
  }
  const pattern = str(["pattern", "query", "regex", "search_term", "search", "glob"]);
  if (pattern) out.pattern = pattern;
  if (str(["include", "include_pattern", "file_pattern"])) out.include = str(["include", "include_pattern", "file_pattern"]);
  if (str(["directory", "dir", "workdir", "cwd"])) out.workdir = str(["directory", "dir", "workdir", "cwd"]);
  const url = str(["url", "uri", "link"]);
  if (url) out.url = url;
  const query = str(["query", "search_query", "q"]);
  if (query) out.query = query;
  const description = str(["description", "title", "summary", "toolSummary", "tool_summary"]);
  if (description) out.description = description;
  const agent = str(["agent", "agent_type", "agentType", "subagent_type", "subagentType", "role", "Role", "TypeName", "type_name", "name"]);
  if (agent) out.agent = agent;
  const prompt = str(["prompt", "Prompts", "message", "instruction", "instructions"]);
  if (prompt && out.agent) out.description = out.description || clampText(prompt, 80);

  if (tool === "edit" && !out.filePath) {
    const patchText = out.command || str(["patch", "patchText", "input", "diff"]);
    const match = /\*\*\* (?:Update|Add|Delete) File:\s*(.+)/.exec(patchText || "");
    if (match) {
      out.filePath = match[1].trim();
      out.path = out.filePath;
    }
  }
  const todos = get(["todos", "plan", "items"]);
  if (Array.isArray(todos)) out.todos = todos;

  // Keep small scalar arguments as a last-resort target for unknown/MCP tools.
  if (!Object.keys(out).length) {
    for (const key of ["file", "path", "name", "id", "query", "url", "prompt", "message"]) {
      const value = str([key]);
      if (value) {
        out[key] = value;
        break;
      }
    }
  }
  return out;
}

function tokenUsageFrom(raw) {
  if (!raw || typeof raw !== "object") return null;
  const input = num(firstValue(raw, ["input_tokens", "input", "prompt_tokens", "inputTokens"]));
  const cached = num(
    firstValue(raw, ["cached_input_tokens", "cache_read_input_tokens", "cached_tokens", "cacheReadTokens", "input_tokens_cached"]),
  );
  const output = num(firstValue(raw, ["output_tokens", "output", "completion_tokens", "outputTokens"]));
  const reasoning = num(
    firstValue(raw, ["reasoning_output_tokens", "reasoning_tokens", "reasoning", "reasoningTokens"]),
  );
  const cacheWrite = num(firstValue(raw, ["cache_write_input_tokens", "cache_creation_input_tokens", "cacheWriteTokens"]));
  if (![input, cached, output, reasoning, cacheWrite].some((value) => value > 0)) return null;
  return {
    input: Math.max(0, input - cached),
    output,
    reasoning,
    cache: { read: cached, write: cacheWrite },
  };
}

function normalizeEventName(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, "");
}

export function isSupportedEventName(eventName) {
  const name = normalizeEventName(eventName);
  return new Set([
    "sessionstart",
    "userpromptsubmit",
    "premodelrequest",
    "postmodelrequest",
    "pretooluse",
    "posttooluse",
    "posttoolusefailure",
    "permissionrequest",
    "permissiondenied",
    "subagentstart",
    "subagentstop",
    "stop",
    "stopfailure",
    "interrupt",
    "sessionend",
    "preinvocation",
    "postinvocation",
  ]).has(name);
}

/**
 * @param {string} source tool identifier ("claude", "codex", "dsh", "antigravity", "generic", ...)
 * @param {object} payload raw hook JSON from stdin
 * @param {string} [eventArg] fallback event name (for hooks whose payload omits hook_event_name)
 * @returns {Array<{type:string,data:object}>} events for OfficeState.applyEvent
 */
export function normalizeHookEvent(source, payload, eventArg) {
  const src = canonicalSource(source);
  const p = payload && typeof payload === "object" && !Array.isArray(payload) ? payload : {};
  const rawEvent = p.hook_event_name || p.hookEventName || eventArg || p.event || "";
  const event = normalizeEventName(rawEvent);
  if (!isSupportedEventName(event)) return [];

  const baseRaw =
    firstString(p, ["session_id", "sessionId", "conversationId", "conversation_id", "thread_id", "threadId"]) || "default";
  const rootRaw = firstString(p, ["rootConversationId", "root_conversation_id", "root_session_id", "rootSessionId"]);
  const subRaw = firstString(p, [
    "agent_id",
    "agentId",
    "subagent_id",
    "subagentId",
    "child_session_id",
    "childSessionId",
    "child_thread_id",
  ]);
  const agentType = firstString(p, [
    "agent_type",
    "agentType",
    "subagent_type",
    "subagentType",
    "agent_name",
    "agentName",
    "subagent_name",
    "role",
    "Role",
    "TypeName",
    "type_name",
    "agent",
  ]);
  const isSubagentEvent = event === "subagentstart" || event === "subagentstop";

  let parentRaw = firstString(p, ["parent_id", "parentId", "parent_session_id", "parentSessionId", "parent_thread_id"]);
  let canonicalRaw = baseRaw;
  if (rootRaw && baseRaw !== rootRaw) {
    // Antigravity native: subagent conversations carry their own conversationId
    // plus the root conversation id.
    parentRaw = rootRaw;
    canonicalRaw = baseRaw;
  } else if (subRaw && subRaw !== baseRaw) {
    canonicalRaw = `${baseRaw}:sub:${subRaw}`;
    parentRaw = baseRaw;
  } else if (isSubagentEvent && !subRaw) {
    // Claude Code style SubagentStart/Stop without an explicit child id: keep a
    // stable per-type child slot so the subagent still appears as its own card.
    canonicalRaw = `${baseRaw}:sub:${agentType || "subagent"}`;
    parentRaw = baseRaw;
  }

  const sessionID = `${src}:${safeId(canonicalRaw)}`;
  const parentID = parentRaw && parentRaw !== canonicalRaw ? `${src}:${safeId(parentRaw)}` : undefined;
  const isChild = Boolean(parentID);

  const cwd =
    firstString(p, ["cwd", "workspace", "working_directory", "workdir"]) ||
    (Array.isArray(p.workspacePaths) && typeof p.workspacePaths[0] === "string" ? p.workspacePaths[0] : "") ||
    (Array.isArray(p.workspace_paths) && typeof p.workspace_paths[0] === "string" ? p.workspace_paths[0] : "");
  const cwdBase = cwd ? cwd.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || "" : "";
  const mainAgent = DEFAULT_AGENT[src] || "agent";
  const label = SOURCE_LABELS[src] || src;
  const model = normalizeModel(p.model ?? p.modelName ?? p.model_name);
  const defaultTitle = isChild ? agentType || "Subagent" : cwdBase ? `${cwdBase} · ${label}` : label;
  const agentName = isChild ? agentType || "subagent" : agentType || mainAgent;

  const location = cwd ? { directory: cwd } : undefined;
  const events = [];
  const hyd = (id, extra = {}) => ({
    type: "session.hydrate",
    data: {
      sessionID: id,
      source: src,
      location,
      ...extra,
    },
  });

  if (parentID && event !== "sessionend") {
    events.push(
      hyd(parentID, {
        title: cwdBase ? `${cwdBase} · ${label}` : label,
        agent: mainAgent,
      }),
    );
  }
  events.push(
    hyd(sessionID, {
      parentID,
      title: defaultTitle,
      agent: agentName,
      model: model || undefined,
      revive: event === "sessionstart",
    }),
  );
  if (model) {
    events.push({ type: "session.model.selected", data: { sessionID, model } });
  }

  const toolOriginal =
    firstString(p, ["tool_name", "toolName", "tool"]) ||
    (p.toolCall && typeof p.toolCall === "object" ? firstString(p.toolCall, ["name"]) : "") ||
    (p.tool_call && typeof p.tool_call === "object" ? firstString(p.tool_call, ["name"]) : "");
  const toolInputRaw =
    firstValue(p, ["tool_input", "toolInput", "tool_args", "toolArgs", "args", "input"]) ??
    (p.toolCall && typeof p.toolCall === "object" ? p.toolCall.args : undefined) ??
    (p.tool_call && typeof p.tool_call === "object" ? p.tool_call.args : undefined) ??
    {};
  const callIdRaw =
    firstString(p, ["tool_use_id", "toolUseId", "tool_call_id", "toolCallId"]) ||
    (p.toolCall && typeof p.toolCall === "object" ? firstString(p.toolCall, ["id"]) : "") ||
    (p.tool_call && typeof p.tool_call === "object" ? firstString(p.tool_call, ["id"]) : "");
  const canonicalTool = canonicalToolName(toolOriginal);
  const callID = callIdRaw ? safeId(callIdRaw) : `auto_${canonicalTool}`;
  const toolInput = normalizeToolInput(canonicalTool, toolInputRaw);
  const assistantMessageID = `hook_${safeId(sessionID)}`;

  const startToolEvents = () => [
    { type: "session.tool.input.started", data: { sessionID, assistantMessageID, id: callID, name: canonicalTool } },
    {
      type: "session.tool.called",
      data: { sessionID, assistantMessageID, id: callID, input: toolInput, executed: true },
    },
  ];
  const permissionID = `perm:${callID}`;

  const lastMessage = firstString(p, [
    "last_assistant_message",
    "lastAssistantMessage",
    "assistant_message",
    "assistantMessage",
    "final_message",
  ]);

  switch (event) {
    case "sessionstart": {
      // Session metadata is already hydrated; wait for the first prompt.
      break;
    }
    case "userpromptsubmit":
    case "userprompt": {
      const prompt = firstString(p, ["prompt", "user_input", "userInput", "lastUserInput", "last_user_input", "message", "text"]);
      if (prompt) {
        events.push({ type: "session.renamed", data: { sessionID, title: clampText(prompt, 56) } });
      }
      events.push({
        type: "session.step.started",
        data: { sessionID, assistantMessageID, agent: agentName, model: model || "unknown", started: Date.now() },
      });
      break;
    }
    case "premodelrequest": {
      events.push({ type: "session.status", data: { sessionID, status: { type: "busy" } } });
      break;
    }
    case "postmodelrequest": {
      const tokens = tokenUsageFrom(p.token_usage ?? p.tokenUsage ?? p.usage);
      if (tokens) {
        const cost = num(p.cost ?? p.cost_usd);
        events.push({ type: "session.usage.delta", data: { sessionID, tokens, cost } });
      }
      events.push({ type: "session.status", data: { sessionID, status: { type: "busy" } } });
      break;
    }
    case "preinvocation": {
      const lastPrompt = firstString(p, ["lastUserInput", "last_user_input", "prompt"]);
      if (lastPrompt) {
        events.push({ type: "session.renamed", data: { sessionID, title: clampText(lastPrompt, 56) } });
      }
      events.push({ type: "session.status", data: { sessionID, status: { type: "busy" } } });
      break;
    }
    case "postinvocation": {
      events.push({ type: "session.status", data: { sessionID, status: { type: "busy" } } });
      break;
    }
    case "pretooluse": {
      if (toolOriginal) events.push(...startToolEvents());
      break;
    }
    case "permissionrequest": {
      if (toolOriginal) {
        const target = firstString(toolInput, ["filePath", "path", "command", "pattern", "query", "url", "description"]);
        const message = firstString(p, ["reason", "message", "permission_reason", "decision_reason"]);
        events.push({
          type: "permission.asked",
          data: {
            sessionID,
            id: permissionID,
            action: toolOriginal,
            resources: target ? [target] : [],
            message: message ? clampText(message, 120) : "Waiting for tool approval",
          },
        });
      }
      break;
    }
    case "permissiondenied": {
      if (toolOriginal) {
        events.push({ type: "permission.replied", data: { sessionID, requestID: permissionID, reply: "reject" } });
      }
      break;
    }
    case "posttooluse":
    case "posttoolusefailure": {
      if (!toolOriginal) {
        events.push({ type: "session.status", data: { sessionID, status: { type: "busy" } } });
        break;
      }
      const errorValue =
        p.error ??
        p.error_message ??
        p.errorMessage ??
        p.tool_error ??
        (p.tool_response && typeof p.tool_response === "object" ? p.tool_response.error : undefined);
      const errorText = typeof errorValue === "string" ? errorValue.trim() : errorValue ? JSON.stringify(errorValue).slice(0, 180) : "";
      const failed =
        event === "posttoolusefailure" || Boolean(errorText) || p.is_error === true || p.isError === true || p.success === false;
      events.push({ type: "permission.replied", data: { sessionID, requestID: permissionID, reply: "once" } });
      events.push(...startToolEvents());
      if (failed) {
        events.push({
          type: "session.tool.failed",
          data: {
            sessionID,
            assistantMessageID,
            id: callID,
            executed: true,
            error: { name: "ToolError", message: errorText || "Tool call failed" },
          },
        });
      } else {
        events.push({
          type: "session.tool.success",
          data: { sessionID, assistantMessageID, id: callID, executed: true, content: [{ type: "text", text: "ok" }] },
        });
      }
      break;
    }
    case "subagentstart": {
      const description = firstString(p, ["description", "title", "prompt", "message"]);
      events.push({ type: "session.status", data: { sessionID, status: { type: "busy" } } });
      events.push({
        type: "session.step.started",
        data: { sessionID, assistantMessageID, agent: agentName, model: model || "unknown", started: Date.now() },
      });
      if (description) {
        events.push({ type: "session.renamed", data: { sessionID, title: clampText(description, 56) } });
      }
      break;
    }
    case "subagentstop": {
      if (lastMessage) events.push({ type: "session.text.ended", data: { sessionID, assistantMessageID, ordinal: 0, text: lastMessage } });
      events.push({ type: "session.execution.succeeded", data: { sessionID } });
      events.push({ type: "session.idle", data: { sessionID } });
      break;
    }
    case "stop": {
      if (lastMessage) events.push({ type: "session.text.ended", data: { sessionID, assistantMessageID, ordinal: 0, text: lastMessage } });
      events.push({ type: "session.execution.succeeded", data: { sessionID } });
      events.push({ type: "session.idle", data: { sessionID } });
      break;
    }
    case "stopfailure": {
      const reason =
        firstString(p, ["error", "error_type", "errorType", "reason", "message"]) || "The turn ended with an error";
      events.push({
        type: "session.execution.failed",
        data: { sessionID, error: { name: "HookError", message: clampText(reason, 180) } },
      });
      break;
    }
    case "interrupt": {
      events.push({ type: "session.execution.interrupted", data: { sessionID, reason: "user" } });
      break;
    }
    case "sessionend": {
      events.push({ type: "session.archived", data: { sessionID } });
      break;
    }
    default:
      break;
  }
  return events;
}

export const __test = { tokenUsageFrom, normalizeEventName, safeId };

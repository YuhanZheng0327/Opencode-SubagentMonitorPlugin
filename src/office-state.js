/**
 * Pure state machine that turns OpenCode server events into an "office" of agents.
 * No OpenCode imports here, so the logic can be unit tested with plain Node.
 */

const MAX_STEPS = 14;
const MAX_EXPOSED_AGENTS = 24;
const MAX_PERMISSIONS = 6;
const MAX_RETAINED_AGENTS = 200;
const AGENT_TTL_MS = 12 * 60 * 60 * 1000;
const PRUNE_INTERVAL_MS = 60 * 1000;

const ZERO_TOKENS = () => ({ input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0, total: 0 });

const TEXT_LIMIT = 220;
const TARGET_LIMIT = 180;

function num(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function clamp(value, limit) {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  if (text.length <= limit) return text;
  return text.slice(0, limit - 3) + "...";
}

function shortModel(model) {
  if (!model) return "";
  if (typeof model === "string") return model;
  const provider = model.providerID || model.provider || "";
  const id = model.id || model.modelID || model.model || "";
  if (provider && id) return `${provider}/${id}`;
  return String(id || provider || "");
}

function extractTarget(toolName, input) {
  const data = input && typeof input === "object" ? input : {};
  const pick = (...keys) => {
    for (const key of keys) {
      const value = data[key];
      if (typeof value === "string" && value.trim()) return value.trim();
      if (Array.isArray(value) && value.length) return value.join(", ");
    }
    return "";
  };

  switch (toolName) {
    case "read":
    case "edit":
    case "write":
    case "multiedit":
    case "apply_patch":
    case "patch":
      return pick("filePath", "path", "file", "target");
    case "grep":
      return [pick("pattern"), pick("path", "include")].filter(Boolean).join("  @ ");
    case "glob":
      return [pick("pattern"), pick("path")].filter(Boolean).join("  @ ");
    case "list":
      return pick("path", "directory");
    case "shell":
    case "bash": {
      const command = pick("command", "cmd");
      const workdir = pick("workdir", "cwd");
      return command + (workdir ? `   (${workdir})` : "");
    }
    case "webfetch":
      return pick("url");
    case "websearch":
      return pick("query");
    case "skill":
      return pick("id", "name", "skill");
    case "question":
      return pick("question", "header", "text");
    case "subagent":
    case "task": {
      const agent = pick("agent", "subagent_type", "subagent", "type");
      const description = pick("description", "title");
      return [agent, description].filter(Boolean).join("  -  ");
    }
    case "todowrite":
      if (Array.isArray(data.todos)) {
        const active = data.todos.find((todo) => todo && todo.status === "in_progress");
        return active ? pickFrom(active, ["content", "title", "text"]) : `${data.todos.length} 项待办`;
      }
      return pick("content", "title");
    case "execute":
    case "code":
      return pick("description", "title", "code");
    case "patch_file":
      return pick("path", "filePath");
    default: {
      const generic = pick("filePath", "path", "command", "query", "url", "description", "title", "name", "id");
      if (generic) return generic;
      if (toolName.startsWith("browser")) return pick("url", "selector", "text");
      return "";
    }
  }
}

function pickFrom(obj, keys) {
  for (const key of keys) {
    if (typeof obj?.[key] === "string" && obj[key].trim()) return obj[key].trim();
  }
  return "";
}

export function classifyTool(toolName, input) {
  const name = String(toolName || "tool");
  const lower = name.toLowerCase();
  const target = clamp(extractTarget(lower, input), TARGET_LIMIT);

  if (lower === "read") return { activity: "reading", target };
  if (lower === "glob" || lower === "grep" || lower === "list" || lower === "ls" || lower === "find") {
    return { activity: "searching", target };
  }
  if (lower === "edit" || lower === "write" || lower === "patch" || lower === "multiedit" || lower === "apply_patch") {
    return { activity: "editing", target };
  }
  if (lower === "shell" || lower === "bash" || lower === "terminal") return { activity: "shell", target };
  if (lower === "webfetch" || lower === "websearch") return { activity: "web", target };
  if (lower === "subagent" || lower === "task") return { activity: "delegating", target };
  if (lower === "skill") return { activity: "skill", target };
  if (lower === "question") return { activity: "question", target };
  if (lower === "todowrite" || lower === "todoread") return { activity: "planning", target };
  if (lower.startsWith("browser") || lower.includes("playwright") || lower.includes("puppeteer")) {
    return { activity: "browsing", target };
  }
  if (lower === "execute" || lower === "code" || lower === "codemode") return { activity: "executing", target };
  if (lower === "generate_image" || lower === "image_generate") return { activity: "drawing", target };
  return { activity: "working", target };
}

function summarizeError(error) {
  if (!error) return "Unknown error";
  if (typeof error === "string") return clamp(error, 200);
  const name = error.name || error.type || "";
  const message = error.message || error.data?.message || error.error?.message || "";
  const text = [name, message].filter(Boolean).join(": ");
  if (text) return clamp(text, 200);
  try {
    return clamp(JSON.stringify(error), 200);
  } catch {
    return "Unknown error";
  }
}

function summarizeProgress(metadata) {
  if (!metadata || typeof metadata !== "object") return "";
  const parts = [];
  for (const key of ["title", "status", "message", "progress", "description", "step"]) {
    const value = metadata[key];
    if (typeof value === "string" || typeof value === "number") parts.push(String(value));
  }
  if (!parts.length) return "";
  return clamp(parts.join(" · "), 120);
}

function emptyTokens() {
  return ZERO_TOKENS();
}

function addTokens(target, source) {
  if (!source || typeof source !== "object") return target;
  target.input += num(source.input);
  target.output += num(source.output);
  target.reasoning += num(source.reasoning);
  target.cacheRead += num(source.cache?.read ?? source.cacheRead);
  target.cacheWrite += num(source.cache?.write ?? source.cacheWrite);
  target.total = target.input + target.output + target.reasoning + target.cacheRead + target.cacheWrite;
  return target;
}

function tokenSum(tokens) {
  return (
    num(tokens.input) + num(tokens.output) + num(tokens.reasoning) + num(tokens.cacheRead) + num(tokens.cacheWrite)
  );
}

export class OfficeState {
  constructor(options = {}) {
    this.now = typeof options.now === "function" ? options.now : () => Date.now();
    this.agents = new Map();
    this.toolNames = new Map();
    this.listeners = new Set();
    this.rev = 0;
    this._callSeq = 0;
    this._dirty = false;
    this._notifyScheduled = false;
    this._notifyTimer = null;
    this._lastPruneAt = 0;
    this._seenEventIDs = new Set();
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  _changed() {
    this.rev += 1;
    this._dirty = true;
    if (this._notifyScheduled) return;
    this._notifyScheduled = true;
    const flush = () => {
      this._notifyScheduled = false;
      this._notifyTimer = null;
      if (!this._dirty) return;
      this._dirty = false;
      const snapshot = this.snapshot();
      for (const listener of this.listeners) {
        try {
          listener(snapshot);
        } catch (error) {
          console.error("[opencode-office] listener failed", error);
        }
      }
    };
    // Coalesce bursts (token deltas, tool progress) into ~8 updates per second.
    this._notifyTimer = setTimeout(flush, 120);
    if (typeof this._notifyTimer.unref === "function") this._notifyTimer.unref();
  }

  dispose() {
    if (this._notifyTimer) clearTimeout(this._notifyTimer);
    this._notifyTimer = null;
    this.listeners.clear();
  }

  reset() {
    this.agents.clear();
    this.toolNames.clear();
    this._seenEventIDs.clear();
    this._changed();
  }

  hasAgent(sessionID) {
    return this.agents.has(String(sessionID || ""));
  }

  hasMetadata(sessionID) {
    const agent = this.agents.get(String(sessionID || ""));
    return Boolean(agent && agent.title && agent.agent && agent.model);
  }

  _prune(now) {
    if (this.agents.size === 0) return;
    const recentlyPruned = now - this._lastPruneAt < PRUNE_INTERVAL_MS;
    if (recentlyPruned && this.agents.size <= MAX_RETAINED_AGENTS) return;
    this._lastPruneAt = now;
    const values = [...this.agents.values()];
    const parents = new Set(values.map((agent) => agent.parentID).filter(Boolean));
    const removable = (agent) =>
      (agent.status === "idle" || agent.archived) &&
      agent.pendingPermissions.length === 0 &&
      !parents.has(agent.id);

    // Drop idle/archived leaf sessions that have been untouched for a long time.
    for (const agent of values) {
      if (removable(agent) && now - agent.lastActiveAt > AGENT_TTL_MS) {
        this.agents.delete(agent.id);
      }
    }

    // Hard cap: evict the least recently active idle leaf sessions first.
    if (this.agents.size > MAX_RETAINED_AGENTS) {
      const idleLeafs = [...this.agents.values()]
        .filter(removable)
        .sort((a, b) => a.lastActiveAt - b.lastActiveAt);
      let excess = this.agents.size - MAX_RETAINED_AGENTS;
      for (const agent of idleLeafs) {
        if (excess <= 0) break;
        this.agents.delete(agent.id);
        excess -= 1;
      }
    }
  }

  _ensureAgent(sessionID, now) {
    const id = String(sessionID || "");
    if (!id) return null;
    let agent = this.agents.get(id);
    if (!agent) {
      agent = {
        id,
        parentID: null,
        rootID: id,
        depth: 0,
        title: "",
        agent: "",
        model: "",
        directory: "",
        source: "opencode",
        status: "idle",
        activity: "idle",
        activeTools: new Map(),
        pendingPermissions: [],
        recentSteps: [],
        lastOutcome: null,
        lastMessage: "",
        liveText: "",
        tokens: emptyTokens(),
        cost: 0,
        stepCount: 0,
        createdAt: now,
        lastActiveAt: now,
        lastEventAt: now,
        endedAt: null,
        error: null,
        retry: null,
        archived: false,
        delegatedAt: 0,
        _textBuffer: "",
        _reasoningChars: 0,
        _seed: 0,
      };
      agent._seed = hashString(id);
      this.agents.set(id, agent);
    }
    agent.lastEventAt = now;
    return agent;
  }

  _recomputeTree() {
    for (const agent of this.agents.values()) {
      let current = agent;
      let depth = 0;
      const seen = new Set([agent.id]);
      while (current.parentID) {
        const parent = this.agents.get(current.parentID);
        if (!parent || seen.has(parent.id)) break;
        seen.add(parent.id);
        current = parent;
        depth += 1;
        if (depth > 12) break;
      }
      agent.rootID = current.id;
      agent.depth = depth;
    }
  }

  _touch(agent, now) {
    if (!agent) return;
    agent.lastActiveAt = now;
    agent.lastEventAt = now;
  }

  _currentTool(agent) {
    let latest = null;
    for (const tool of agent.activeTools.values()) {
      if (!latest || tool.startedAt >= latest.startedAt) latest = tool;
    }
    return latest;
  }

  _pushStep(agent, step) {
    agent.recentSteps.push(step);
    if (agent.recentSteps.length > MAX_STEPS) {
      agent.recentSteps.splice(0, agent.recentSteps.length - MAX_STEPS);
    }
    return step;
  }

  _findStep(agent, callID) {
    for (let i = agent.recentSteps.length - 1; i >= 0; i -= 1) {
      if (agent.recentSteps[i].id === callID) return agent.recentSteps[i];
    }
    return null;
  }

  _startTool(agent, callID, toolName, input, now) {
    const cls = classifyTool(toolName, input);
    let tool = agent.activeTools.get(callID);
    let isNew = false;
    if (!tool) {
      tool = {
        id: callID,
        name: toolName,
        activity: cls.activity,
        target: cls.target,
        status: input ? "running" : "preparing",
        startedAt: now,
        progress: "",
      };
      agent.activeTools.set(callID, tool);
      isNew = true;
    } else {
      tool.activity = cls.activity;
      tool.target = cls.target || tool.target;
      if (input) tool.status = "running";
    }
    agent.status = agent.status === "idle" || agent.status === "error" ? "busy" : agent.status;
    agent.activity = cls.activity;
    agent.error = null;
    this._touch(agent, now);

    if (isNew) {
      this._pushStep(agent, {
        id: callID,
        kind: "tool",
        name: toolName,
        activity: cls.activity,
        target: tool.target,
        status: tool.status,
        at: now,
        endedAt: null,
        detail: "",
        detailKind: "",
      });
    } else {
      const step = this._findStep(agent, callID);
      if (step) {
        step.activity = cls.activity;
        step.target = tool.target;
        step.status = tool.status;
      }
    }
    // If a subagent tool was just called, remember when so the UI can animate the hand-off.
    if (cls.activity === "delegating") agent.delegatedAt = now;
    return tool;
  }

  _finishTool(agent, callID, outcome, raw, now) {
    const tool = agent.activeTools.get(callID);
    const toolName = tool?.name || this.toolNames.get(callID) || "tool";
    const detail = outcome === "error" ? summarizeError(raw) : "";
    agent.activeTools.delete(callID);
    const step = this._findStep(agent, callID);
    if (step) {
      step.status = outcome === "error" ? "error" : "success";
      step.endedAt = now;
      if (detail) {
        step.detail = detail;
        step.detailKind = "error";
      }
    }
    agent.lastOutcome = { status: outcome, tool: toolName, at: now, detail };
    if (outcome === "error") {
      agent.error = detail;
      agent.activity = agent.pendingPermissions.length ? "thinking" : "error";
    } else {
      agent.error = null;
      const current = this._currentTool(agent);
      agent.activity = current ? current.activity : "thinking";
    }
    this._touch(agent, now);
  }

  _setIdle(agent, now, kind = "idle") {
    agent.status = "idle";
    agent.activity = "idle";
    agent.activeTools.clear();
    agent.pendingPermissions = [];
    agent.retry = null;
    agent.endedAt = now;
    agent.liveText = "";
    agent._textBuffer = "";
    this._touch(agent, now);
  }

  applyEvent(event) {
    if (!event || typeof event !== "object") return;
    const type = event.type || event.details?.type;
    const data = event.data || event.details?.data || {};
    if (!type) return;
    // Several plugin instances (one per location) may share one office state and
    // therefore see the same event more than once. Events carry a unique id.
    if (event.id) {
      if (this._seenEventIDs.has(event.id)) return;
      this._seenEventIDs.add(event.id);
      if (this._seenEventIDs.size > 4000) {
        const iterator = this._seenEventIDs.values();
        for (let i = 0; i < 1000; i += 1) {
          const oldest = iterator.next();
          if (oldest.done) break;
          this._seenEventIDs.delete(oldest.value);
        }
      }
    }
    const now = this.now();
    const sessionID = data.sessionID || data.sessionId || data.id;
    let handled = true;

    switch (type) {
      case "session.created": {
        const agent = this._ensureAgent(sessionID, now);
        if (!agent) break;
        agent.parentID = data.parentID || data.parentId || agent.parentID || null;
        agent.title = data.title || agent.title || "";
        agent.agent = data.agent || agent.agent || "";
        agent.model = shortModel(data.model) || agent.model || "";
        agent.directory = data.location?.directory || data.directory || agent.directory || "";
        agent.source = data.source ? String(data.source) : agent.source || "opencode";
        agent.archived = false;
        agent.createdAt = now;
        agent.lastActiveAt = now;
        this._recomputeTree();
        if (agent.parentID) {
          const parent = this.agents.get(agent.parentID);
          if (parent) parent.delegatedAt = now;
        }
        break;
      }
      case "session.hydrate": {
        // Fills in metadata for a session first seen mid-run (e.g. after a plugin reload).
        const agent = this._ensureAgent(sessionID, now);
        if (!agent) break;
        if (!agent.parentID && data.parentID) agent.parentID = data.parentID;
        if (!agent.title && data.title) agent.title = data.title;
        if (!agent.agent && data.agent) agent.agent = data.agent;
        if (!agent.model && data.model) agent.model = shortModel(data.model);
        if (!agent.directory && (data.location?.directory || data.directory)) {
          agent.directory = data.location?.directory || data.directory;
        }
        if (data.source) agent.source = String(data.source);
        if (data.revive) agent.archived = false;
        this._recomputeTree();
        break;
      }
      case "session.agent.selected": {
        const agent = this._ensureAgent(sessionID, now);
        if (agent && data.agent) agent.agent = data.agent;
        break;
      }
      case "session.model.selected": {
        const agent = this._ensureAgent(sessionID, now);
        if (agent && data.model) agent.model = shortModel(data.model);
        break;
      }
      case "session.renamed": {
        const agent = this._ensureAgent(sessionID, now);
        if (agent && typeof data.title === "string") agent.title = data.title;
        break;
      }
      case "session.status": {
        const agent = this._ensureAgent(sessionID, now);
        if (!agent) break;
        const status = data.status?.type || data.status;
        if (status === "idle") {
          this._setIdle(agent, now);
        } else if (status === "retry") {
          agent.status = "retry";
          agent.activity = "retry";
          agent.retry = {
            attempt: num(data.status.attempt) || 1,
            message: clamp(data.status.message || "", 120),
          };
          this._touch(agent, now);
        } else {
          agent.status = "busy";
          agent.retry = null;
          if (agent.activity === "idle" || agent.activity === "error" || agent.activity === "retry") {
            agent.activity = "thinking";
          }
          agent.endedAt = null;
          this._touch(agent, now);
        }
        break;
      }
      case "session.idle": {
        const agent = this._ensureAgent(sessionID, now);
        if (agent) this._setIdle(agent, now);
        break;
      }
      case "session.execution.started": {
        const agent = this._ensureAgent(sessionID, now);
        if (!agent) break;
        agent.status = "busy";
        agent.retry = null;
        agent.error = null;
        agent.endedAt = null;
        if (agent.activity === "idle" || agent.activity === "error" || agent.activity === "success") {
          agent.activity = "thinking";
        }
        this._touch(agent, now);
        break;
      }
      case "session.execution.succeeded": {
        const agent = this._ensureAgent(sessionID, now);
        if (!agent) break;
        agent.pendingPermissions = [];
        agent.lastOutcome = { status: "success", tool: "", at: now, detail: "任务完成" };
        this._setIdle(agent, now);
        break;
      }
      case "session.execution.failed": {
        const agent = this._ensureAgent(sessionID, now);
        if (!agent) break;
        agent.status = "error";
        agent.activity = "error";
        agent.activeTools.clear();
        agent.pendingPermissions = [];
        agent.error = summarizeError(data.error);
        agent.lastOutcome = { status: "error", tool: "", at: now, detail: agent.error };
        agent.endedAt = now;
        this._touch(agent, now);
        break;
      }
      case "session.execution.interrupted": {
        const agent = this._ensureAgent(sessionID, now);
        if (!agent) break;
        agent.activeTools.clear();
        this._setIdle(agent, now);
        break;
      }
      case "session.step.started": {
        const agent = this._ensureAgent(sessionID, now);
        if (!agent) break;
        agent.status = "busy";
        agent.stepCount += 1;
        agent.error = null;
        agent.retry = null;
        agent.endedAt = null;
        if (!this._currentTool(agent)) agent.activity = "thinking";
        this._touch(agent, now);
        break;
      }
      case "session.step.ended": {
        const agent = this._ensureAgent(sessionID, now);
        if (!agent) break;
        if (data.tokens) addTokens(agent.tokens, data.tokens);
        if (Number.isFinite(Number(data.cost))) agent.cost += Number(data.cost);
        this._touch(agent, now);
        break;
      }
      case "session.step.failed": {
        const agent = this._ensureAgent(sessionID, now);
        if (!agent) break;
        agent.error = summarizeError(data.error);
        agent.lastOutcome = { status: "error", tool: "", at: now, detail: agent.error };
        if (data.tokens) addTokens(agent.tokens, data.tokens);
        if (Number.isFinite(Number(data.cost))) agent.cost += Number(data.cost);
        this._touch(agent, now);
        break;
      }
      case "session.reasoning.started": {
        const agent = this._ensureAgent(sessionID, now);
        if (!agent) break;
        agent._reasoningChars = 0;
        if (!this._currentTool(agent)) agent.activity = "thinking";
        this._touch(agent, now);
        break;
      }
      case "session.reasoning.delta": {
        const agent = this._ensureAgent(sessionID, now);
        if (!agent) break;
        agent._reasoningChars += String(data.delta || "").length;
        if (!this._currentTool(agent) && !agent._textBuffer) agent.activity = "thinking";
        this._touch(agent, now);
        break;
      }
      case "session.reasoning.ended": {
        const agent = this._ensureAgent(sessionID, now);
        if (agent) this._touch(agent, now);
        break;
      }
      case "session.text.started": {
        const agent = this._ensureAgent(sessionID, now);
        if (!agent) break;
        agent._textBuffer = "";
        agent.activity = "typing";
        this._touch(agent, now);
        break;
      }
      case "session.text.delta": {
        const agent = this._ensureAgent(sessionID, now);
        if (!agent) break;
        agent._textBuffer += String(data.delta || "");
        // Keep memory bounded on very long answers.
        if (agent._textBuffer.length > 4000) agent._textBuffer = agent._textBuffer.slice(-4000);
        agent.liveText = clamp(agent._textBuffer, TEXT_LIMIT);
        agent.activity = "typing";
        this._touch(agent, now);
        break;
      }
      case "session.text.ended": {
        const agent = this._ensureAgent(sessionID, now);
        if (!agent) break;
        const text = typeof data.text === "string" && data.text ? data.text : agent._textBuffer;
        agent.lastMessage = clamp(text, 260);
        agent.liveText = agent.lastMessage;
        agent._textBuffer = "";
        const current = this._currentTool(agent);
        agent.activity = current ? current.activity : "thinking";
        this._touch(agent, now);
        break;
      }
      case "session.tool.input.started": {
        const agent = this._ensureAgent(sessionID, now);
        if (!agent) break;
        const callID = String(data.id || data.callID || `call_${++this._callSeq}`);
        const toolName = String(data.name || data.tool || "tool");
        this.toolNames.set(callID, toolName);
        this._startTool(agent, callID, toolName, null, now);
        break;
      }
      case "session.tool.input.ended": {
        // Raw JSON text is not needed for visuals; tool.called carries the parsed input.
        break;
      }
      case "session.tool.called": {
        const agent = this._ensureAgent(sessionID, now);
        if (!agent) break;
        const callID = String(data.id || data.callID || data.toolCallID || `call_${++this._callSeq}`);
        const toolName = String(data.name || data.tool || this.toolNames.get(callID) || "tool");
        this.toolNames.set(callID, toolName);
        const input = data.input && typeof data.input === "object" ? data.input : {};
        this._startTool(agent, callID, toolName, input, now);
        break;
      }
      case "session.tool.progress": {
        const agent = this._ensureAgent(sessionID, now);
        if (!agent) break;
        const callID = String(data.id || data.callID || "");
        const tool = agent.activeTools.get(callID);
        if (tool) {
          const progress = summarizeProgress(data.metadata);
          if (progress) tool.progress = progress;
          const step = this._findStep(agent, callID);
          if (step && progress) {
            step.detail = progress;
            step.detailKind = "progress";
          }
        }
        this._touch(agent, now);
        break;
      }
      case "session.tool.success": {
        const agent = this._ensureAgent(sessionID, now);
        if (!agent) break;
        const callID = String(data.id || data.callID || "");
        if (callID) this._finishTool(agent, callID, "success", data, now);
        break;
      }
      case "session.tool.failed": {
        const agent = this._ensureAgent(sessionID, now);
        if (!agent) break;
        const callID = String(data.id || data.callID || "");
        if (callID) this._finishTool(agent, callID, "error", data.error || data, now);
        break;
      }
      case "session.usage.updated": {
        const agent = this._ensureAgent(sessionID, now);
        if (!agent) break;
        if (Number.isFinite(Number(data.cost))) agent.cost = Number(data.cost);
        if (data.tokens && typeof data.tokens === "object") {
          const tokens = emptyTokens();
          addTokens(tokens, data.tokens);
          tokens.total = tokenSum(tokens);
          agent.tokens = tokens;
        }
        break;
      }
      case "session.usage.delta": {
        const agent = this._ensureAgent(sessionID, now);
        if (!agent) break;
        if (data.tokens && typeof data.tokens === "object") addTokens(agent.tokens, data.tokens);
        if (Number.isFinite(Number(data.cost))) agent.cost += Number(data.cost);
        break;
      }
      case "permission.asked": {
        const agent = this._ensureAgent(sessionID, now);
        if (!agent) break;
        const request = {
          id: String(data.id || `perm_${++this._callSeq}`),
          action: String(data.action || "permission"),
          resources: Array.isArray(data.resources) ? data.resources.slice(0, 4).map((r) => clamp(r, 110)) : [],
          message: clamp(data.message || "", 140),
          at: now,
        };
        if (!agent.pendingPermissions.some((p) => p.id === request.id)) {
          agent.pendingPermissions.push(request);
          if (agent.pendingPermissions.length > MAX_PERMISSIONS) agent.pendingPermissions.shift();
        }
        this._touch(agent, now);
        break;
      }
      case "permission.replied": {
        const agent = this.agents.get(String(sessionID || ""));
        if (!agent) break;
        const requestID = String(data.requestID || data.requestId || data.id || "");
        agent.pendingPermissions = agent.pendingPermissions.filter((p) => p.id !== requestID);
        this._touch(agent, now);
        break;
      }
      case "session.archived": {
        const agent = this._ensureAgent(sessionID, now);
        if (!agent) break;
        // Ending a root session also hides all of its subagent descendants.
        const doomed = new Set([agent.id]);
        let grew = true;
        while (grew) {
          grew = false;
          for (const candidate of this.agents.values()) {
            if (candidate.parentID && doomed.has(candidate.parentID) && !doomed.has(candidate.id)) {
              doomed.add(candidate.id);
              grew = true;
            }
          }
        }
        for (const id of doomed) {
          const target = this.agents.get(id);
          if (target) target.archived = true;
        }
        break;
      }
      case "session.unarchived": {
        const agent = this._ensureAgent(sessionID, now);
        if (agent) agent.archived = false;
        break;
      }
      case "session.deleted": {
        const id = String(sessionID || "");
        if (!id) break;
        const doomed = new Set([id]);
        let grew = true;
        while (grew) {
          grew = false;
          for (const agent of this.agents.values()) {
            if (agent.parentID && doomed.has(agent.parentID) && !doomed.has(agent.id)) {
              doomed.add(agent.id);
              grew = true;
            }
          }
        }
        for (const doomedID of doomed) this.agents.delete(doomedID);
        break;
      }
      default:
        handled = false;
    }

    if (handled) {
      if (this.toolNames.size > 400) {
        const first = this.toolNames.keys().next().value;
        this.toolNames.delete(first);
      }
      this._changed();
    }
  }

  _snapshotAgent(agent, now) {
    const current = this._currentTool(agent);
    const waiting = agent.pendingPermissions.length > 0;
    const effectiveActivity = waiting ? "waiting_permission" : agent.activity;
    const effectiveStatus = waiting && agent.status === "idle" ? "busy" : agent.status;
    return {
      id: agent.id,
      parentID: agent.parentID,
      rootID: agent.rootID,
      depth: agent.depth,
      isRoot: !agent.parentID,
      title: agent.title || "未命名会话",
      agent: agent.agent || (agent.parentID ? "subagent" : "build"),
      model: agent.model,
      directory: agent.directory,
      source: agent.source || "opencode",
      status: effectiveStatus,
      activity: effectiveActivity,
      baseActivity: agent.activity,
      waitingPermission: waiting,
      pendingPermissions: agent.pendingPermissions.map((p) => ({ ...p })),
      currentTool: current
        ? {
            id: current.id,
            name: current.name,
            activity: current.activity,
            target: current.target,
            status: current.status,
            startedAt: current.startedAt,
            progress: current.progress,
          }
        : null,
      activeToolCount: agent.activeTools.size,
      recentSteps: agent.recentSteps.map((step) => ({ ...step })),
      lastOutcome: agent.lastOutcome ? { ...agent.lastOutcome } : null,
      lastMessage: agent.lastMessage,
      liveText: agent.liveText,
      tokens: { ...agent.tokens },
      cost: agent.cost,
      stepCount: agent.stepCount,
      createdAt: agent.createdAt,
      lastActiveAt: agent.lastActiveAt,
      endedAt: agent.endedAt,
      error: agent.error,
      retry: agent.retry ? { ...agent.retry } : null,
      delegatedAt: agent.delegatedAt || 0,
      elapsedMs: Math.max(0, now - agent.createdAt),
      activeMs: 0,
    };
  }

  snapshot() {
    const now = this.now();
    this._prune(now);
    const all = [...this.agents.values()].filter((agent) => !agent.archived);
    const rank = (agent) => {
      const waiting = agent.pendingPermissions.length > 0;
      if (waiting) return 3;
      if (agent.status === "busy" || agent.status === "retry" || agent.status === "error") return 2;
      return 1;
    };
    let visible = all;
    let hidden = 0;
    if (all.length > MAX_EXPOSED_AGENTS) {
      const sorted = [...all].sort((a, b) => rank(b) - rank(a) || b.lastActiveAt - a.lastActiveAt);
      const picked = sorted.slice(0, MAX_EXPOSED_AGENTS);
      const pickedIDs = new Set(picked.map((a) => a.id));
      visible = all.filter((a) => pickedIDs.has(a.id));
      hidden = all.length - visible.length;
    }
    const agents = visible
      .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
      .map((agent) => this._snapshotAgent(agent, now));

    const stats = {
      total: agents.length,
      hidden,
      working: agents.filter((a) => a.status === "busy" || a.status === "retry").length,
      idle: agents.filter((a) => a.status === "idle").length,
      waiting: agents.filter((a) => a.waitingPermission).length,
      error: agents.filter((a) => a.status === "error").length,
      subagents: agents.filter((a) => !a.isRoot).length,
      roots: agents.filter((a) => a.isRoot).length,
      cost: agents.reduce((sum, a) => sum + num(a.cost), 0),
      tokens: agents.reduce((sum, a) => sum + num(a.tokens.total), 0),
    };

    return { rev: this.rev, now, agents, stats };
  }
}

function hashString(text) {
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) {
    hash = (hash * 31 + text.charCodeAt(i)) | 0;
  }
  return Math.abs(hash);
}

export const __test = {
  MAX_STEPS,
  MAX_EXPOSED_AGENTS,
  MAX_RETAINED_AGENTS,
  AGENT_TTL_MS,
  classifyTool,
  summarizeError,
};

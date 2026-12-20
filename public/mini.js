import { OfficeScene, TEAM_COLORS } from "/office.js";

const META = {
  idle: { label: "空闲", hint: "等待下一条指令", color: "#86868b" },
  thinking: { label: "思考中", hint: "正在推理下一步", color: "#0071e3" },
  typing: { label: "生成回复", hint: "正在生成回复", color: "#0071e3" },
  reading: { label: "读取文件", hint: "正在读取文件", color: "#0071e3" },
  searching: { label: "搜索代码", hint: "正在搜索代码", color: "#0071e3" },
  editing: { label: "修改文件", hint: "正在修改文件", color: "#ff9500" },
  shell: { label: "执行命令", hint: "正在执行命令", color: "#34c759" },
  web: { label: "检索资料", hint: "正在检索网页资料", color: "#0071e3" },
  delegating: { label: "等待子任务", hint: "等待子任务返回结果", color: "#6e5ae6" },
  skill: { label: "加载技能", hint: "正在加载技能说明", color: "#ff9500" },
  question: { label: "等待回答", hint: "等待回答问题", color: "#ff9500" },
  planning: { label: "更新待办", hint: "正在更新任务清单", color: "#0071e3" },
  browsing: { label: "操作浏览器", hint: "正在操作浏览器", color: "#0071e3" },
  executing: { label: "执行代码", hint: "正在执行代码模式工具", color: "#6e5ae6" },
  drawing: { label: "生成图片", hint: "正在生成图片", color: "#6e5ae6" },
  working: { label: "处理中", hint: "正在处理当前工具调用", color: "#0071e3" },
  waiting_permission: { label: "等待授权", hint: "需要批准权限", color: "#ff3b30" },
  error: { label: "出错", hint: "执行失败，请在 OpenCode 中查看", color: "#ff3b30" },
  retry: { label: "重试中", hint: "请求失败，正在重试", color: "#ff9500" },
  success: { label: "已完成", hint: "任务已完成", color: "#34c759" },
};

if (new URLSearchParams(location.search).has("floating")) {
  document.title = "OpenCode Office - Floating";
}

const SOURCE_LABELS = {
  opencode: "OpenCode",
  claude: "Claude Code",
  codex: "Codex",
  dsh: "DeepSeek Harness",
  antigravity: "Antigravity",
  generic: "Custom",
};

const SPECIAL_NAMES = {
  deepseek: "DeepSeek",
  dsh: "DeepSeek",
  claude: "Claude",
  codex: "Codex",
  antigravity: "Antigravity",
};

function sourceLabel(agent) {
  const key = String(agent?.source || "opencode").toLowerCase();
  return SOURCE_LABELS[key] || String(agent?.source || "OpenCode");
}

const $ = (id) => document.getElementById(id);
const canvas = $("scene");
const wrap = $("canvasWrap");
const emptyHint = $("emptyHint");
const connEl = $("conn");
const connText = $("connText");
const footDot = $("footDot");
const footAgent = $("footAgent");
const footState = $("footState");
const footExtra = $("footExtra");
const footTarget = $("footTarget");

let snapshot = { agents: [], stats: {} };
let teamColors = new Map();
let pinnedId = null;
let shownId = null;
let eventSource = null;

const scene = new OfficeScene(canvas, {
  onSelect(id) {
    pinnedId = id && id === pinnedId ? null : id || null;
    refreshSelection(true);
  },
  onHover() {},
});

function computeTeamColors(agents) {
  const map = new Map();
  const roots = agents
    .filter((a) => a.isRoot)
    .slice()
    .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  roots.forEach((root, index) => map.set(root.id, TEAM_COLORS[index % TEAM_COLORS.length]));
  let extra = 0;
  for (const agent of agents) {
    const rootID = agent.rootID || agent.id;
    if (!map.has(rootID)) {
      map.set(rootID, TEAM_COLORS[(roots.length + extra) % TEAM_COLORS.length]);
      extra += 1;
    }
  }
  return map;
}

function colorFor(agent) {
  if (!agent) return TEAM_COLORS[0];
  return teamColors.get(agent.rootID || agent.id) || TEAM_COLORS[0];
}

function prettyAgent(agent) {
  const raw = String(agent.agent || "").trim();
  if (!raw) return agent.isRoot ? "Lead" : "Subagent";
  const special = SPECIAL_NAMES[raw.toLowerCase()];
  if (special) return special;
  const ascii = /^[a-z][a-z0-9_-]*$/.test(raw);
  if (ascii) return raw.charAt(0).toUpperCase() + raw.slice(1);
  return raw;
}

function metaFor(agent) {
  if (!agent) return META.idle;
  if (agent.activity === "idle" && agent.lastOutcome?.status === "success") {
    if (Date.now() - (agent.lastOutcome.at || 0) < 5000) return META.success;
  }
  return META[agent.activity] || META.working;
}

function isActive(agent) {
  return agent.status === "busy" || agent.status === "retry" || agent.waitingPermission || agent.status === "error";
}

function pickTarget(agents) {
  if (pinnedId) {
    const pinned = agents.find((agent) => agent.id === pinnedId);
    if (pinned) return pinned.id;
    pinnedId = null;
  }
  const active = agents.filter(isActive).sort((a, b) => a.depth - b.depth || b.lastActiveAt - a.lastActiveAt);
  if (active.length) return active[0].id;
  const roots = agents.filter((agent) => agent.isRoot).sort((a, b) => a.createdAt - b.createdAt);
  if (roots.length) return roots[0].id;
  return agents[0]?.id || null;
}

function fitCanvas() {
  const style = getComputedStyle(wrap);
  const availW = wrap.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  const availH = wrap.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
  if (availW <= 0 || availH <= 0) return;
  const scale = Math.max(0.2, Math.min(availW / scene.width, availH / scene.height));
  canvas.style.width = `${Math.floor(scene.width * scale)}px`;
  canvas.style.height = `${Math.floor(scene.height * scale)}px`;
}

function setConn(state, text) {
  connEl.dataset.state = state;
  connText.textContent = text;
}

function refreshSelection(force = false) {
  const agents = snapshot.agents || [];
  const targetId = pickTarget(agents);
  if (force || targetId !== shownId) {
    shownId = targetId;
    scene.setSelected(shownId);
    renderFoot();
  }
}

function applyState(next) {
  if (!next || !Array.isArray(next.agents)) return;
  snapshot = next;
  teamColors = computeTeamColors(next.agents);
  scene.setState(next);
  fitCanvas();
  emptyHint.classList.toggle("hidden", next.agents.length > 0);
  refreshSelection();
}

function renderFoot() {
  const agents = snapshot.agents || [];
  const stats = snapshot.stats || {};
  const agent = agents.find((item) => item.id === shownId) || null;
  if (!agent) {
    footDot.style.background = "#86868b";
    footAgent.textContent = "—";
    footState.textContent = "";
    footExtra.textContent = "";
    footTarget.textContent = "暂无运行中的会话";
    footTarget.classList.add("plain");
    return;
  }
  const meta = metaFor(agent);
  const color = colorFor(agent);
  footDot.style.background = meta.color;
  footDot.title = color.main;
  footAgent.textContent = prettyAgent(agent);
  footState.textContent = meta.label;
  footState.style.color = meta.color === "#86868b" ? "var(--secondary)" : meta.color;
  const extras = [];
  if (agent.waitingPermission) extras.push("需要授权");
  if (agent.source && agent.source !== "opencode") extras.push(sourceLabel(agent));
  if ((stats.subagents || 0) > 0) extras.push(`${stats.subagents} 子 Agent`);
  footExtra.textContent = extras.join(" · ");

  if (agent.currentTool) {
    const parts = [agent.currentTool.name];
    if (agent.currentTool.target) parts.push(agent.currentTool.target);
    footTarget.textContent = parts.join("  →  ");
    footTarget.classList.remove("plain");
    footTarget.title = parts.join("  →  ");
  } else {
    footTarget.textContent = meta.hint;
    footTarget.classList.add("plain");
    footTarget.title = "";
  }
}

function connect() {
  if (eventSource) {
    try {
      eventSource.close();
    } catch {
      // ignore
    }
  }
  setConn("connecting", "连接中");
  eventSource = new EventSource("/api/events");
  eventSource.onopen = () => setConn("live", "在线");
  const onMessage = (event) => {
    try {
      setConn("live", "在线");
      applyState(JSON.parse(event.data));
    } catch (error) {
      console.error("[opencode-office] bad event payload", error);
    }
  };
  eventSource.addEventListener("snapshot", onMessage);
  eventSource.addEventListener("update", onMessage);
  eventSource.onerror = () => setConn("offline", "离线");
}

async function boot() {
  try {
    const response = await fetch("/api/state", { cache: "no-store" });
    if (response.ok) applyState(await response.json());
  } catch {
    // SSE reconnects when the server is available.
  }
  connect();
  scene.start();
  fitCanvas();
  renderFoot();
  if (typeof ResizeObserver === "function") {
    new ResizeObserver(() => fitCanvas()).observe(wrap);
  }
  window.addEventListener("resize", fitCanvas);
  setInterval(() => {
    refreshSelection();
    renderFoot();
  }, 800);
}

window.addEventListener("beforeunload", () => {
  scene.destroy();
  if (eventSource) eventSource.close();
});

void boot();

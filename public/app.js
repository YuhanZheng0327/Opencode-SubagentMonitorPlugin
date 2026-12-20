import { OfficeScene, TEAM_COLORS } from "/office.js";

const ACTIVITY_META = {
  idle: { label: "空闲", hint: "等待下一条指令。", color: "#86868b" },
  thinking: { label: "思考中", hint: "正在推理下一步。", color: "#0071e3" },
  typing: { label: "生成回复", hint: "正在生成回复。", color: "#0071e3" },
  reading: { label: "读取文件", hint: "正在读取文件。", color: "#0071e3" },
  searching: { label: "搜索代码", hint: "正在搜索代码。", color: "#0071e3" },
  editing: { label: "修改文件", hint: "正在修改文件。", color: "#ff9500" },
  shell: { label: "执行命令", hint: "正在执行命令。", color: "#34c759" },
  web: { label: "检索资料", hint: "正在检索网页资料。", color: "#0071e3" },
  delegating: { label: "等待子任务", hint: "等待子任务返回结果。", color: "#6e5ae6" },
  skill: { label: "加载技能", hint: "正在加载技能说明。", color: "#ff9500" },
  question: { label: "等待回答", hint: "等待你回答问题。", color: "#ff9500" },
  planning: { label: "更新待办", hint: "正在更新任务清单。", color: "#0071e3" },
  browsing: { label: "操作浏览器", hint: "正在操作浏览器。", color: "#0071e3" },
  executing: { label: "执行代码", hint: "正在执行代码模式工具。", color: "#6e5ae6" },
  drawing: { label: "生成图片", hint: "正在生成图片。", color: "#6e5ae6" },
  working: { label: "处理中", hint: "正在处理当前工具调用。", color: "#0071e3" },
  waiting_permission: { label: "等待授权", hint: "需要批准权限后才能继续。", color: "#ff3b30" },
  error: { label: "出错", hint: "执行失败，请在 OpenCode 中查看详情。", color: "#ff3b30" },
  retry: { label: "重试中", hint: "请求失败，正在重试。", color: "#ff9500" },
  success: { label: "已完成", hint: "任务已完成。", color: "#34c759" },
};

const EMPTY_DETAIL_HTML = `<p class="empty-detail">选择一个会话<br />查看当前状态与最近操作</p>`;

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
const emptyHint = $("emptyHint");
const tooltip = $("tooltip");
const metricsEl = $("metrics");
const metaLine = $("metaLine");
const teamList = $("teamList");
const detailBody = $("detailBody");
const detailRole = $("detailRole");
const followBtn = $("followBtn");
const floatingBtn = $("floatingBtn");
const connEl = $("conn");
const connText = $("connText");
let floatingResetTimer = null;

let snapshot = { rev: 0, now: Date.now(), agents: [], stats: {} };
let teamColors = new Map();
let selectedId = null;
let follow = true;
let tooltipAgentId = null;
let tooltipPos = { x: 0, y: 0 };
let eventSource = null;
let domScheduled = false;

const scene = new OfficeScene(canvas, {
  onSelect(id) {
    follow = false;
    selectedId = id || null;
    scene.setSelected(selectedId);
    updateFollowButton();
    renderDom();
  },
  onHover(info) {
    if (!info) {
      tooltipAgentId = null;
      tooltip.classList.add("hidden");
      return;
    }
    tooltipAgentId = info.id;
    tooltipPos = { x: info.clientX, y: info.clientY };
    renderTooltip(info);
  },
});

function esc(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function rgba(hex, alpha) {
  const value = String(hex).replace("#", "");
  const full = value.length === 3 ? value.split("").map((c) => c + c).join("") : value;
  const n = parseInt(full, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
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

function agentLabel(agent) {
  const raw = String(agent.agent || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  return raw || (agent.isRoot ? "LEAD" : "SUB");
}

function metaFor(agent) {
  if (!agent) return ACTIVITY_META.idle;
  if (agent.activity === "idle" && agent.lastOutcome?.status === "success") {
    if (Date.now() - (agent.lastOutcome.at || 0) < 5000) return ACTIVITY_META.success;
  }
  return ACTIVITY_META[agent.activity] || ACTIVITY_META.working;
}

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

function formatDuration(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  if (total < 60) return `${total} 秒`;
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  if (minutes < 60) return `${minutes} 分 ${seconds} 秒`;
  const hours = Math.floor(minutes / 60);
  return `${hours} 小时 ${minutes % 60} 分`;
}

function timeAgo(ts) {
  if (!ts) return "";
  const diff = Math.max(0, Date.now() - ts);
  if (diff < 1500) return "刚刚";
  if (diff < 60000) return `${Math.floor(diff / 1000)} 秒前`;
  if (diff < 3600000) return `${Math.floor(diff / 60000)} 分钟前`;
  return `${Math.floor(diff / 3600000)} 小时前`;
}

function formatCompact(n) {
  const value = Number(n) || 0;
  if (value >= 1e6) return `${(value / 1e6).toFixed(1)}M`;
  if (value >= 1e4) return `${(value / 1e3).toFixed(1)}K`;
  return Math.round(value).toLocaleString("en-US");
}

function formatCost(cost) {
  const value = Number(cost) || 0;
  if (value === 0) return "$0.00";
  if (value < 0.01) return `$${value.toFixed(4)}`;
  return `$${value.toFixed(2)}`;
}

function truncate(text, limit) {
  const value = String(text ?? "");
  if (value.length <= limit) return value;
  return value.slice(0, limit - 1) + "…";
}

function scheduleDom() {
  if (domScheduled) return;
  domScheduled = true;
  requestAnimationFrame(() => {
    domScheduled = false;
    renderDom();
  });
}

function fitCanvas() {
  const wrap = canvas.parentElement;
  if (!wrap) return;
  const availW = wrap.clientWidth - 2;
  if (availW <= 0) return;
  const maxH = Math.min(Math.max(300, window.innerHeight - 170), 880);
  const scale = Math.max(0.3, Math.min(availW / scene.width, maxH / scene.height));
  canvas.style.width = `${Math.floor(scene.width * scale)}px`;
  canvas.style.height = `${Math.floor(scene.height * scale)}px`;
}

function pickFollow(agents, currentId) {
  const isActive = (agent) =>
    agent.status === "busy" || agent.status === "retry" || agent.waitingPermission || agent.status === "error";
  const existing = agents.find((agent) => agent.id === currentId);
  if (existing && isActive(existing)) return existing.id;
  const active = agents.filter(isActive).sort((a, b) => a.depth - b.depth || b.lastActiveAt - a.lastActiveAt);
  if (active.length) return active[0].id;
  const roots = agents.filter((agent) => agent.isRoot).sort((a, b) => a.createdAt - b.createdAt);
  if (roots.length) return roots[0].id;
  return agents[0]?.id || null;
}

function updateFollowButton() {
  followBtn.setAttribute("aria-pressed", follow ? "true" : "false");
}

function applyState(next) {
  if (!next || !Array.isArray(next.agents)) return;
  snapshot = next;
  teamColors = computeTeamColors(next.agents);

  if (follow) {
    selectedId = pickFollow(next.agents, selectedId);
  } else if (selectedId && !next.agents.some((agent) => agent.id === selectedId)) {
    selectedId = null;
  }

  scene.setState(next);
  scene.setSelected(selectedId);
  fitCanvas();
  emptyHint.classList.toggle("hidden", next.agents.length > 0);
  scheduleDom();
  if (tooltipAgentId && !next.agents.some((agent) => agent.id === tooltipAgentId)) {
    tooltipAgentId = null;
    tooltip.classList.add("hidden");
  }
}

function setConn(state, text) {
  connEl.dataset.state = state;
  connText.textContent = text;
}

// ----------------------------------------------------------------- DOM render

function setHtmlIfChanged(el, html) {
  if (el._lastHtml === html) return;
  el._lastHtml = html;
  el.innerHTML = html;
}

function setTextIfChanged(el, text) {
  if (el._lastText === text) return;
  el._lastText = text;
  el.textContent = text;
}

function renderDom() {
  const agents = snapshot.agents || [];
  const stats = snapshot.stats || {};
  const selected = agents.find((agent) => agent.id === selectedId) || null;

  // overview metrics
  const metrics = [
    { label: "工作中", value: stats.working ?? 0, color: "var(--text)" },
    { label: "子 Agent", value: stats.subagents ?? 0, color: "var(--text)" },
    { label: "等待授权", value: stats.waiting ?? 0, color: stats.waiting ? "var(--red)" : "var(--text)" },
  ];
  setHtmlIfChanged(
    metricsEl,
    metrics
      .map(
        (item) =>
          `<div class="metric"><span class="metric-value" style="color:${item.color}">${esc(item.value)}</span><span class="metric-label">${esc(item.label)}</span></div>`,
      )
      .join(""),
  );

  const notes = [];
  if (stats.total > 0) {
    notes.push(`空闲 ${stats.idle ?? 0}`);
    notes.push(`${formatCompact(stats.tokens ?? 0)} tokens`);
    notes.push(formatCost(stats.cost ?? 0));
    if (stats.error > 0) notes.push(`${stats.error} 个出错`);
    if (stats.hidden > 0) notes.push(`还有 ${stats.hidden} 个未显示`);
  }
  setTextIfChanged(metaLine, notes.join("  ·  "));

  // team roster
  const roots = agents.filter((agent) => agent.isRoot).sort((a, b) => a.createdAt - b.createdAt);
  if (!roots.length) {
    setHtmlIfChanged(teamList, `<p class="roster-empty">暂无会话</p>`);
  } else {
    const rows = roots.map((root) => {
      const color = colorFor(root);
      const children = agents.filter((agent) => !agent.isRoot && agent.rootID === root.id);
      const activeChildren = children.filter(
        (child) => child.status === "busy" || child.status === "retry" || child.waitingPermission || child.status === "error",
      ).length;
      let stateText = "空闲";
      let stateColor = "var(--tertiary)";
      if (root.waitingPermission) {
        stateText = "等待授权";
        stateColor = "var(--red)";
      } else if (root.status === "error") {
        stateText = "出错";
        stateColor = "var(--red)";
      } else if (root.status === "busy" || root.status === "retry") {
        stateText = "工作中";
        stateColor = "var(--blue)";
      } else if (activeChildren > 0) {
        stateText = "子 Agent 工作中";
        stateColor = "var(--blue)";
      }
      const subtitle = `${truncate(root.title || "未命名会话", 24)}${children.length ? ` · ${children.length} 个子 Agent` : ""}`;
      const selectedClass = selectedId === root.id ? " selected" : "";
      return `
        <button class="roster-row${selectedClass}" type="button" data-root-id="${esc(root.id)}" style="--team-color:${color.main}" title="${esc(root.title)}">
          <span class="roster-dot" aria-hidden="true"></span>
          <span class="roster-main">
            <span class="roster-line">
              <span class="roster-agent">${esc(prettyAgent(root))}</span>
              <span class="roster-state" style="color:${stateColor}">${esc(stateText)}</span>
            </span>
            <span class="roster-title">${esc(subtitle)}</span>
          </span>
        </button>`;
    });
    setHtmlIfChanged(teamList, rows.join(""));
  }

  // detail panel
  if (!selected) {
    setTextIfChanged(detailRole, "");
    setHtmlIfChanged(detailBody, EMPTY_DETAIL_HTML);
  } else {
    setTextIfChanged(detailRole, selected.isRoot ? "主 Agent" : `子 Agent · Lv.${Math.max(1, selected.depth)}`);
    renderDetail(selected);
  }
}

function statePill(agent) {
  if (agent.waitingPermission) return { cls: "wait", text: "等待授权" };
  if (agent.status === "error") return { cls: "error", text: "出错" };
  if (agent.status === "retry") return { cls: "wait", text: "重试中" };
  if (agent.status === "busy") return { cls: "busy", text: "工作中" };
  const outcome = agent.lastOutcome;
  if (outcome && outcome.status === "success" && Date.now() - (outcome.at || 0) < 5000) {
    return { cls: "done", text: "已完成" };
  }
  return { cls: "idle", text: "空闲" };
}

function renderDetail(agent) {
  const meta = metaFor(agent);
  const color = colorFor(agent);
  const pill = statePill(agent);
  const liveText = agent.liveText || agent.lastMessage || "";
  const steps = [...(agent.recentSteps || [])].reverse().slice(0, 5);

  let targetHtml;
  if (agent.currentTool) {
    const parts = [agent.currentTool.name];
    if (agent.currentTool.target) parts.push(agent.currentTool.target);
    targetHtml = `<div class="now-target">${esc(parts.join("  →  "))}</div>`;
    if (agent.currentTool.progress) {
      targetHtml += `<div class="now-progress">${esc(agent.currentTool.progress)}</div>`;
    }
  } else if (agent.activity === "delegating") {
    targetHtml = `<div class="now-target muted">等待子任务返回结果。</div>`;
  } else {
    targetHtml = `<div class="now-target muted">${esc(meta.hint)}</div>`;
  }

  const permHtml = (agent.pendingPermissions || [])
    .slice(0, 2)
    .map(
      (perm) => `
        <div class="alert">
          <strong>需要授权</strong>
          <div class="alert-action">${esc(perm.action)}</div>
          ${perm.resources?.length ? `<code>${esc(perm.resources.join("\n"))}</code>` : ""}
        </div>`,
    )
    .join("");

  const errorHtml = agent.error
    ? `<div class="alert"><strong>执行失败</strong><p>${esc(agent.error)}</p></div>`
    : "";

  const stepsHtml = steps.length
    ? `<ul class="steps">${steps
        .map((step) => {
          const status =
            step.status === "running" || step.status === "preparing" ? "running" : step.status === "error" ? "error" : "success";
          return `
            <li class="step-item">
              <span class="step-state ${status}" aria-hidden="true"></span>
              <span class="step-main">
                <span class="step-head"><span class="step-name">${esc(step.name)}</span><span class="step-time">${esc(timeAgo(step.at))}</span></span>
                ${step.target ? `<div class="step-target">${esc(step.target)}</div>` : ""}
                ${step.detail ? `<div class="step-detail${step.detailKind === "error" ? " is-error" : ""}">${esc(step.detail)}</div>` : ""}
              </span>
            </li>`;
        })
        .join("")}</ul>`
    : `<p class="steps-empty">暂无工具调用</p>`;

  const elapsed = Date.now() - agent.createdAt;
  const tokensTotal = Number(agent.tokens?.total || 0);
  const foot = [
    `已运行 ${formatDuration(elapsed)}`,
    `${agent.stepCount ?? 0} 步`,
    `${tokensTotal.toLocaleString("en-US")} tokens`,
    formatCost(agent.cost || 0),
  ].join("  ·  ");

  const html = `
    <div class="detail-hero">
      <div class="avatar" style="--team-soft:${rgba(color.main, 0.13)};--team-ink:${color.dark}" aria-hidden="true">${esc(agentLabel(agent).slice(0, 2))}</div>
      <div class="hero-main">
        <div class="hero-top">
          <span class="hero-agent">${esc(prettyAgent(agent))}</span>
          <span class="pill ${pill.cls}">${esc(pill.text)}</span>
        </div>
        <div class="hero-title">${esc(agent.title || "未命名会话")}</div>
        <div class="hero-meta">${esc(sourceLabel(agent))} · ${esc(agent.model || "继承主会话模型")}</div>
      </div>
    </div>

    <div class="now-card">
      <div class="now-line">
        <span class="now-dot" style="background:${meta.color}" aria-hidden="true"></span>
        <span class="now-label">${esc(meta.label)}</span>
        <span class="now-time">${esc(timeAgo(agent.lastActiveAt))}更新</span>
      </div>
      ${targetHtml}
    </div>

    ${permHtml}
    ${errorHtml}

    ${
      liveText
        ? `<div class="output"><span class="label">${agent.liveText ? "正在输出" : "最近输出"}</span><p class="output-text">${esc(liveText)}</p></div>`
        : ""
    }

    <div class="section">
      <span class="label">最近操作</span>
      ${stepsHtml}
    </div>

    <p class="detail-foot">${esc(foot)}</p>
  `;
  setHtmlIfChanged(detailBody, html);
}

function renderTooltip(info) {
  const agent = snapshot.agents.find((item) => item.id === info.id);
  if (!agent) {
    tooltip.classList.add("hidden");
    return;
  }
  const meta = metaFor(agent);
  const target = agent.currentTool?.target
    ? `<br /><span>${esc(truncate(agent.currentTool.target, 56))}</span>`
    : "";
  tooltip.innerHTML = `<b>${esc(prettyAgent(agent))}</b> <span>· ${esc(sourceLabel(agent))} · ${esc(meta.label)}</span>${target}`;
  tooltip.classList.remove("hidden");
  const pad = 12;
  const rect = tooltip.getBoundingClientRect();
  let left = info.clientX + 16;
  let top = info.clientY + 16;
  if (left + rect.width + pad > window.innerWidth) left = info.clientX - rect.width - 12;
  if (top + rect.height + pad > window.innerHeight) top = info.clientY - rect.height - 12;
  tooltip.style.left = `${Math.max(8, left)}px`;
  tooltip.style.top = `${Math.max(8, top)}px`;
}

// ----------------------------------------------------------------- events

teamList.addEventListener("click", (event) => {
  const row = event.target.closest("[data-root-id]");
  if (!row) return;
  follow = false;
  selectedId = row.dataset.rootId;
  scene.setSelected(selectedId);
  updateFollowButton();
  renderDom();
});

followBtn.addEventListener("click", () => {
  follow = !follow;
  if (follow) {
    selectedId = pickFollow(snapshot.agents || [], null);
    scene.setSelected(selectedId);
  }
  updateFollowButton();
  renderDom();
});

floatingBtn.addEventListener("click", async () => {
  if (floatingBtn.dataset.busy === "1") return;
  floatingBtn.dataset.busy = "1";
  floatingBtn.disabled = true;
  floatingBtn.classList.remove("error");
  floatingBtn.textContent = "打开中…";
  let resetDelay = 2200;
  try {
    const response = await fetch("/api/floating", { method: "POST" });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "打开悬浮窗失败");
    floatingBtn.textContent = "已打开";
    floatingBtn.title = "悬浮窗已打开：桌面右下角，始终置顶";
  } catch (error) {
    floatingBtn.textContent = "打开失败";
    floatingBtn.classList.add("error");
    floatingBtn.title = error?.message || "打开悬浮窗失败";
    console.error("[opencode-office] floating window failed", error);
    resetDelay = 3200;
  } finally {
    if (floatingResetTimer) clearTimeout(floatingResetTimer);
    floatingResetTimer = setTimeout(() => {
      floatingBtn.textContent = "悬浮窗";
      floatingBtn.title = "在桌面右下角打开置顶悬浮窗";
      floatingBtn.classList.remove("error");
      floatingBtn.disabled = false;
      delete floatingBtn.dataset.busy;
    }, resetDelay);
  }
});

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
  updateFollowButton();
  try {
    const health = await fetch("/api/health", { cache: "no-store" }).then((response) => (response.ok ? response.json() : null));
    if (health && health.floating === false) floatingBtn.classList.add("hidden");
  } catch {
    // Health is optional; keep the default button state if it fails.
  }
  try {
    const response = await fetch("/api/state", { cache: "no-store" });
    if (response.ok) applyState(await response.json());
  } catch {
    // The SSE stream below will reconnect when the server is available.
  }
  connect();
  scene.start();
  fitCanvas();
  window.addEventListener("resize", fitCanvas);
  setInterval(() => renderDom(), 500);
  setInterval(() => {
    if (tooltipAgentId) renderTooltip({ id: tooltipAgentId, clientX: tooltipPos.x, clientY: tooltipPos.y });
  }, 700);
}

window.addEventListener("beforeunload", () => {
  scene.destroy();
  if (eventSource) eventSource.close();
});

void boot();

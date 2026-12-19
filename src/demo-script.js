/**
 * Scripted OpenCode event stream for local preview (`npm run dev`).
 * Uses the same event names and payload shapes as OpenCode v2.2.x.
 */

const MODEL = { providerID: "deepseek", id: "deepseek-v4.1-flash" };
const DIRECTORY = "~/projects/shop-web";

function tokens(input, output, reasoning = 0, read = 0, write = 0) {
  return {
    input,
    output,
    reasoning,
    cache: { read, write },
  };
}

export function runDemo(state, options = {}) {
  const speed = Number(options.speed) > 0 ? Number(options.speed) : 1;
  const loop = options.loop !== false;
  let stopped = false;
  const timers = new Set();

  const sleep = (ms) =>
    new Promise((resolve) => {
      if (stopped) return resolve();
      const timer = setTimeout(() => {
        timers.delete(timer);
        resolve();
      }, Math.max(10, Math.round(ms / speed)));
      timers.add(timer);
    });

  const play = async () => {
    let episode = 0;
    while (!stopped) {
      state.reset();
      await playEpisode(state, episode, sleep, () => stopped);
      if (!loop || stopped) break;
      episode += 1;
      await sleep(9000);
    }
  };

  void play();

  return () => {
    stopped = true;
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
  };
}

async function playEpisode(state, episode, sleep, isStopped) {
  const root = `ses_root_${episode}`;
  const explorer = `ses_explore_${episode}`;
  const builder = `ses_general_${episode}`;
  let callSeq = 0;

  const emit = (type, data) => {
    if (isStopped()) return;
    state.applyEvent({ type, data });
  };
  const nextCallID = (tag) => `call_${episode}_${tag}_${++callSeq}`;
  const statusBusy = (sessionID) => emit("session.status", { sessionID, status: { type: "busy" } });
  const statusIdle = (sessionID) => emit("session.status", { sessionID, status: { type: "idle" } });

  const created = (sessionID, parentID, title, agent) => {
    emit("session.created", {
      sessionID,
      projectID: "proj_demo",
      location: { directory: DIRECTORY },
      parentID,
      slug: sessionID,
      title,
      agent,
      model: MODEL,
      version: "2.2.6",
    });
  };

  const stepStart = (sessionID) => {
    emit("session.step.started", {
      sessionID,
      assistantMessageID: `msg_${sessionID}`,
      agent: sessionID === root ? "build" : sessionID === explorer ? "explore" : "general",
      model: MODEL,
      started: Date.now(),
    });
  };

  const stepEnd = (sessionID, cost, tokenUsage) => {
    emit("session.step.ended", {
      sessionID,
      assistantMessageID: `msg_${sessionID}`,
      finish: "stop",
      cost,
      tokens: tokenUsage,
    });
  };

  const think = async (sessionID, ms) => {
    emit("session.reasoning.started", { sessionID, assistantMessageID: `msg_${sessionID}`, ordinal: 0 });
    statusBusy(sessionID);
    const parts = 4;
    for (let i = 0; i < parts; i += 1) {
      await sleep(ms / parts);
      if (isStopped()) return;
      emit("session.reasoning.delta", {
        sessionID,
        assistantMessageID: `msg_${sessionID}`,
        ordinal: 0,
        delta: "分析文件结构与实现路径。".repeat(2),
      });
    }
    emit("session.reasoning.ended", {
      sessionID,
      assistantMessageID: `msg_${sessionID}`,
      ordinal: 0,
      text: "先定位相关模块，再拆分只读调研与实现任务。",
    });
  };

  const say = async (sessionID, text, ms = 1300) => {
    emit("session.text.started", { sessionID, assistantMessageID: `msg_${sessionID}`, ordinal: 0 });
    const parts = 5;
    const size = Math.ceil(text.length / parts);
    for (let i = 0; i < parts; i += 1) {
      await sleep(ms / parts);
      if (isStopped()) return;
      emit("session.text.delta", {
        sessionID,
        assistantMessageID: `msg_${sessionID}`,
        ordinal: 0,
        delta: text.slice(i * size, (i + 1) * size),
      });
    }
    emit("session.text.ended", {
      sessionID,
      assistantMessageID: `msg_${sessionID}`,
      ordinal: 0,
      text,
    });
  };

  const startTool = (sessionID, id, name, input) => {
    emit("session.tool.input.started", { sessionID, assistantMessageID: `msg_${sessionID}`, id, name });
    return sleep(140).then(() => {
      if (isStopped()) return;
      emit("session.tool.called", {
        sessionID,
        assistantMessageID: `msg_${sessionID}`,
        id,
        input,
        executed: true,
      });
    });
  };

  const finishTool = (sessionID, id, extra = {}) => {
    if (extra.fail) {
      emit("session.tool.failed", {
        sessionID,
        assistantMessageID: `msg_${sessionID}`,
        id,
        error: { name: "ToolError", message: extra.fail },
        executed: true,
      });
    } else {
      emit("session.tool.success", {
        sessionID,
        assistantMessageID: `msg_${sessionID}`,
        id,
        executed: true,
        content: [{ type: "text", text: extra.result || "ok" }],
        metadata: {},
      });
    }
  };

  const tool = async (sessionID, name, input, ms, extra = {}) => {
    const id = nextCallID(name);
    await startTool(sessionID, id, name, input);
    if (extra.progress) {
      await sleep(ms / 2);
      if (isStopped()) return id;
      emit("session.tool.progress", {
        sessionID,
        assistantMessageID: `msg_${sessionID}`,
        id,
        metadata: { title: extra.progress },
      });
      await sleep(ms / 2);
    } else {
      await sleep(ms);
    }
    if (isStopped()) return id;
    finishTool(sessionID, id, extra);
    return id;
  };

  // ----- Main agent starts the task -----
  created(root, undefined, "给结算页加优惠券功能", "build");
  statusBusy(root);
  stepStart(root);
  await think(root, 1500);
  await say(root, "我先看一下结算页和价格计算的现有结构，再让子 AI 分别做调研和实现。");
  await tool(root, "glob", { pattern: "src/**/*{checkout,coupon,price}*" }, 900, { result: "找到 12 个文件" });
  await tool(root, "todowrite", { todos: [{ content: "调研优惠券相关代码", status: "completed" }, { content: "实现优惠券计算与接口", status: "in_progress" }, { content: "补测试并验证", status: "pending" }] }, 650);

  // ----- Hand off to explore subagent -----
  const exploreCall = nextCallID("subagent");
  await startTool(root, exploreCall, "subagent", {
    agent: "explore",
    description: "梳理优惠券相关代码",
    prompt: "找出结算页、价格计算、优惠券模型与现有测试，只读调研。",
  });
  await sleep(350);
  created(explorer, root, "梳理优惠券相关代码", "explore");
  statusBusy(explorer);
  stepStart(explorer);
  await think(explorer, 1000);
  await tool(explorer, "grep", { pattern: "coupon|discount", path: "src" }, 1300, {
    progress: "扫描 18 个文件",
    result: "src/domain/coupon/calculate.ts:12 ...",
  });
  await tool(explorer, "read", { filePath: "src/pages/checkout/CartSummary.tsx" }, 950);
  await tool(explorer, "glob", { pattern: "src/**/*coupon*" }, 850, { result: "4 个匹配文件" });
  await tool(explorer, "read", { filePath: "src/domain/coupon/calculate.ts" }, 1050);
  await tool(explorer, "read", { filePath: "src/domain/coupon/calculate.test.ts" }, 900);
  await say(explorer, "找到 3 个关键文件：Coupon 模型、calculate 价格计算器和 CartSummary。现有测试只覆盖固定金额优惠，缺少百分比与叠加规则。", 1500);
  stepEnd(explorer, 0.0041, tokens(8200, 620, 310, 4200, 180));
  statusIdle(explorer);
  emit("session.execution.succeeded", { sessionID: explorer });
  emit("session.idle", { sessionID: explorer });
  finishTool(root, exploreCall, { result: "调研完成：3 个关键文件，缺少叠加规则测试" });
  await sleep(250);

  // ----- Parent reflects, then hands off implementation to general subagent -----
  stepStart(root);
  await think(root, 900);
  await say(root, "调研结果很清楚。我让 general 子 AI 实现计算逻辑和接口，同时补上单测。");

  const builderCall = nextCallID("subagent");
  await startTool(root, builderCall, "subagent", {
    agent: "general",
    description: "实现优惠券计算与接口",
    prompt: "在 calculate.ts 中实现百分比与固定金额叠加规则，更新 checkout 接口并补测试。",
  });
  await sleep(350);
  created(builder, root, "实现优惠券计算与接口", "general");
  statusBusy(builder);
  stepStart(builder);
  await think(builder, 1000);
  await tool(builder, "read", { filePath: "src/domain/coupon/calculate.ts" }, 900);
  await tool(builder, "edit", { filePath: "src/domain/coupon/calculate.ts" }, 1700, {
    progress: "应用补丁 · +42 -8",
  });
  await tool(builder, "edit", { filePath: "src/server/checkout.ts" }, 1300, {
    progress: "应用补丁 · +18 -3",
  });
  await tool(builder, "write", { filePath: "src/domain/coupon/calculate.test.ts", content: "..." }, 1200, {
    progress: "写入 86 行",
  });

  // First test run fails -> error bubble / smoke in the office.
  const failedShell = nextCallID("shell");
  await startTool(builder, failedShell, "shell", { command: "bun test src/domain/coupon", workdir: "shop-web" });
  await sleep(450);
  emit("session.tool.progress", {
    sessionID: builder,
    assistantMessageID: `msg_${builder}`,
    id: failedShell,
    metadata: { title: "运行 6 个测试" },
  });
  await sleep(750);
  finishTool(builder, failedShell, { fail: "Exit code 1 · expected 90 to be 80" });
  await think(builder, 800);
  await say(builder, "测试发现折扣叠加顺序不对，应该先算百分比再减固定金额。我来修正。");
  await tool(builder, "edit", { filePath: "src/domain/coupon/calculate.ts" }, 1500, {
    progress: "应用补丁 · +6 -4",
  });

  // Second test run needs permission -> raised hand warning bubble until approved.
  const shellCall = nextCallID("shell");
  await startTool(builder, shellCall, "shell", { command: "bun test src/domain/coupon", workdir: "shop-web" });
  await sleep(300);
  const permissionID = `perm_${episode}`;
  emit("permission.asked", {
    sessionID: builder,
    id: permissionID,
    action: "shell",
    resources: ["bun test src/domain/coupon"],
    message: "允许运行测试命令吗？",
  });
  await sleep(3200);
  emit("permission.replied", { sessionID: builder, requestID: permissionID, reply: "once" });
  await sleep(450);
  emit("session.tool.progress", {
    sessionID: builder,
    assistantMessageID: `msg_${builder}`,
    id: shellCall,
    metadata: { title: "8 个测试全部通过" },
  });
  await sleep(900);
  finishTool(builder, shellCall, { result: "8 pass, 0 fail" });
  await say(builder, "优惠券计算、接口和测试都已完成：百分比与固定金额可叠加，8 个单测全部通过。", 1400);
  stepEnd(builder, 0.0068, tokens(13200, 980, 520, 6100, 240));
  statusIdle(builder);
  emit("session.execution.succeeded", { sessionID: builder });
  emit("session.idle", { sessionID: builder });
  finishTool(root, builderCall, { result: "实现完成：calculate.ts、checkout.ts、calculate.test.ts；8 个测试通过" });
  await sleep(300);

  // ----- Parent reviews, runs the full suite, reports back -----
  stepStart(root);
  await think(root, 900);
  await tool(root, "read", { filePath: "src/domain/coupon/calculate.ts" }, 1000);
  await tool(root, "shell", { command: "bun test src", workdir: "shop-web" }, 1700, {
    progress: "运行 42 个测试",
    result: "42 pass, 0 fail",
  });
  await say(root, "已完成：\n1. calculate.ts 支持百分比与固定金额叠加；\n2. checkout 接口返回优惠明细；\n3. 新增 8 个单测，全量 42 个测试通过。", 1500);
  stepEnd(root, 0.0079, tokens(15400, 1150, 640, 7200, 300));
  emit("session.usage.updated", { sessionID: root, cost: 0.0188, tokens: tokens(26800, 2750, 1470, 17500, 720) });
  emit("session.execution.succeeded", { sessionID: root });
  emit("session.idle", { sessionID: root });
  statusIdle(root);
}

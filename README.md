# Opencode-SubagentMonitorPlugin

本地只读的多工具 Agent 监控（插件 ID `opencode-office`，产品名 **OpenCode Office**，也称 Subagent Monitor，当前版本 1.1.0）：既可作为 OpenCode 插件运行，也能通过 hook 桥接与 `POST /api/ingest` 把 Claude Code、Codex、DeepSeek Harness（dsh）、Google Antigravity 及自定义工具汇聚到同一间俯视角像素办公室，实时展示每个会话与子 Agent 的状态、当前工具、Token 与费用。

![OpenCode Office](docs/screenshot.jpg)

## English Overview

**Opencode-SubagentMonitorPlugin** (plugin ID `opencode-office`, product name **OpenCode Office**, v1.1.0) is a local, read-only multi-tool agent monitor: one top-down pixel-art office for OpenCode sessions and subagents plus Claude Code, Codex, DeepSeek Harness (dsh), Google Antigravity, and custom hook tools, with live status, tools, tokens, and cost.

- **Requirements**: OpenCode v2.x (tested on 2.2.6) and `git` for cloning. Deploying/using the OpenCode plugin needs no Node.js; Node.js >= 20 is required for the multi-tool hooks under `bin/` (hooks run `node bin/office-hook.mjs ...`) and for development/tests (`npm test`, `npm run dev`, `npm run check`).
- **Install (Windows)**: `git clone https://github.com/YuhanZheng0327/Opencode-SubagentMonitorPlugin.git; cd Opencode-SubagentMonitorPlugin; .\install.ps1 -WithSkill`
- **Install (macOS / Linux)**: `git clone https://github.com/YuhanZheng0327/Opencode-SubagentMonitorPlugin.git && cd Opencode-SubagentMonitorPlugin && ./install.sh --with-skill`
- **Multi-tool hooks**: from the repo root, `node bin/office.mjs hooks install <claude|codex|antigravity|deepseek|all>` (or POST to `/api/ingest`); one dashboard at <http://127.0.0.1:43117/> shows every source together, and hooks auto-start a standalone daemon when OpenCode is not running.
- **Dashboard & floating window**: open <http://127.0.0.1:43117/> or `/mini`; the floating window is Windows-only and its button is hidden on macOS/Linux.
- **Skill**: `-WithSkill` / `--with-skill` (or copying `SKILL.md`) lets an agent install, start, check, and troubleshoot the monitor and read `/api/state`.
- **License**: MIT © 2026 YuhanZheng0327.

## 功能特性

- **多工具汇聚**：既可作为 OpenCode 原生服务端插件运行，也能通过 hook 桥接与 `POST /api/ingest` 聚合 Claude Code、Codex、DeepSeek Harness（dsh）、Google Antigravity 以及任何自定义工具；OpenCode 插件运行时，所有来源共同显示在 `http://127.0.0.1:43117/` 的同一个办公室中，OpenCode 未运行时由 hook 自动启动后台独立守护进程。
- **会话即角色**：把每个主会话/子 Agent 映射为俯视角像素办公室里的一名角色；子 Agent 按父子关系归属到主会话的小组。
- **来源可辨识**：详情卡片 hero 元信息显示来源标签（`OpenCode` / `Claude Code` / `Codex` / `DeepSeek Harness` / `Antigravity` / `Custom`），`/mini` 底部为非 OpenCode 角色显示来源。
- **细粒度状态**：覆盖思考中、生成回复、读取/搜索文件、修改文件、执行命令、联网检索、委派子任务、等待授权、出错、重试、完成/空闲。
- **过程可观测**：显示当前工具及目标（文件路径、命令、URL、查询词等）、工具进度、最近操作步骤、步数、Token（输入/输出/推理/缓存）与费用。
- **轻量界面**：Apple 风格浅色 UI，连接正常时显示带呼吸动画的绿色“在线”徽标，断线变为“离线”并自动重连。
- **三种视图**：完整仪表盘 `/`、紧凑视图 `/mini`，以及 Windows 桌面右下角的置顶悬浮窗。
- **只读、本地、无外部资源**：仅监听 `127.0.0.1`，不使用 CDN、外部字体、遥测或第三方运行时依赖，页面资源全部来自 `public/`。
- **自动补齐元数据**：对 OpenCode 插件加载前已存在、首次出现在事件中时已运行到一半的会话，通过 `session.get` 补齐标题、Agent、模型与目录。

## 效果/界面说明

- **像素办公室（左侧画布）**：俯视角办公室场景。每个角色脚下有角色名牌，头顶气泡显示当前活动；等待授权（`!`）、重试（`R`）、出错等状态带闪烁提示，子 Agent 围绕所属主会话成组显示。
- **概况与名册（右侧上方）**：展示工作中、子 Agent、等待授权数量，以及空闲数、总 Token、总费用、出错数与未显示会话数；下方按主会话列出名册行，标出状态与子 Agent 数量。
- **详情卡片（右侧下方）**：显示所选会话的角色、标题、来源与模型（hero 元信息中的来源标签为 `OpenCode` / `Claude Code` / `Codex` / `DeepSeek Harness` / `Antigravity` / `Custom`）、状态说明、当前工具与目标、实时/最近输出预览、最近操作，以及已运行时间、步数、Token 与费用；悬停角色的提示同样带来源标签。

顶栏包含：**自动跟随** 开关（默认开启，有会话处于工作/等待授权/重试/出错状态时自动选中它，手动点击角色或名册后关闭）、**在线** 徽标（绿色呼吸圆点；断开时显示“离线”，SSE 约每 2 秒自动重连）。Windows 上顶栏还会显示「悬浮窗」按钮（点击后先显示「打开中…」，成功显示「已打开」，失败显示「打开失败」）；macOS/Linux 下 `/api/health` 返回 `floating: false`，界面自动隐藏该按钮。

紧凑视图 `/mini` 复用同一套像素场景，只保留办公室画布、在线徽标和底部一行信息（当前角色、状态、工具名与目标）；非 OpenCode 角色的来源（如 `Claude Code`、`Codex`、`DeepSeek Harness`）会显示在底部信息中。它适合小窗使用，本身跨平台可用；Windows 悬浮窗打开的是 `/mini?floating=1`。

## 快速开始

环境要求：OpenCode v2.x（已在 2.2.6 上测试）；克隆仓库需要 `git`；一键脚本需要 PowerShell（Windows）或 POSIX shell（macOS/Linux）。**仅部署和使用 OpenCode 插件不需要 Node.js**；**Node.js >= 20 是以下场景的必需项**：(a) 多工具 hooks 安装器与桥接命令（`bin/` 下的 `office.mjs`、`office-hook.mjs`、`office-daemon.mjs`，hook 实际执行 `node bin/office-hook.mjs ...`）；(b) 开发与测试（`npm test`、`npm run dev`、`npm run check`）。项目不通过 npm 发布，安装来源为 GitHub 仓库或 Skill。先获取仓库：

```bash
git clone https://github.com/YuhanZheng0327/Opencode-SubagentMonitorPlugin.git
cd Opencode-SubagentMonitorPlugin
```

### 方式一：一键脚本

Windows（PowerShell）：

```powershell
.\install.ps1              # 仅安装插件
.\install.ps1 -WithSkill   # 插件 + Skill
.\install.ps1 -SkillOnly   # 仅安装 Skill
.\install.ps1 -Uninstall   # 卸载
```

macOS / Linux：

```bash
./install.sh               # 仅安装插件
./install.sh --with-skill  # 插件 + Skill
./install.sh --skill-only  # 仅安装 Skill
./install.sh --uninstall   # 卸载
```

可选目录参数：`-PluginDir <路径>` / `--plugin-dir <路径>` 指定插件目录（默认 `~/.config/opencode/plugins/opencode-office`，Windows 为 `%USERPROFILE%\.config\opencode\plugins\opencode-office`）；`-SkillsDir <路径>` / `--skills-dir <路径>` 指定 Skill 目录（默认 `~/.config/opencode/skills/opencode-office/SKILL.md`）。

覆盖保护：`-Force`（Windows）/ `--force`（macOS/Linux）仅在目标目录非空且无法识别为本插件已有安装时才需要。这类非空目录默认会被拒绝写入或卸载，避免误覆盖其他内容；确认要操作时再加上该参数。

安装后重启（或重新加载）OpenCode，再打开 <http://127.0.0.1:43117/>。若要接入 Claude Code、Codex、DeepSeek Harness、Antigravity 或自定义工具，请继续阅读下文“多工具接入”一节（需要 Node.js >= 20）。

### 方式二：手动部署为插件

将仓库克隆或复制到 OpenCode 的自动发现插件目录，目录名保持 `opencode-office`：

```powershell
# Windows PowerShell
git clone https://github.com/YuhanZheng0327/Opencode-SubagentMonitorPlugin.git "$env:USERPROFILE\.config\opencode\plugins\opencode-office"
```

```bash
# macOS / Linux
git clone https://github.com/YuhanZheng0327/Opencode-SubagentMonitorPlugin.git ~/.config/opencode/plugins/opencode-office
```

重启或重新加载 OpenCode，日志出现 `[opencode-office] dashboard ready at http://127.0.0.1:43117/` 后打开该地址。手动克隆的目录同样包含 `bin/`，可直接在其中运行多工具 hooks 命令（需要 Node.js >= 20）。

> 注意：不要同时把同一插件放在自动发现目录和 `opencode.json(c)` 的 `plugins` 数组里，否则会重复加载并产生告警，二选一即可。

### 方式三：作为 Skill 使用

Skill 让 Agent 自行完成插件的安装、启动、检查与故障排查，并读取 `/api/state` 汇报状态；安装后会被 OpenCode 自动发现。克隆仓库并运行带 Skill 的安装：

```powershell
# Windows（仅安装 Skill 用 -SkillOnly）
git clone https://github.com/YuhanZheng0327/Opencode-SubagentMonitorPlugin.git
cd Opencode-SubagentMonitorPlugin
.\install.ps1 -WithSkill
```

```bash
# macOS / Linux（仅安装 Skill 用 --skill-only）
git clone https://github.com/YuhanZheng0327/Opencode-SubagentMonitorPlugin.git
cd Opencode-SubagentMonitorPlugin
./install.sh --with-skill
```

重启 OpenCode 后即可对 Agent 说，例如：“检查 OpenCode Office 是否正常运行，并告诉我现在有哪些子 Agent 在等待授权”。也可手动复制 `SKILL.md` 到 Skill 目录（Windows 目标为 `%USERPROFILE%\.config\opencode\skills\opencode-office\SKILL.md`）：

```bash
mkdir -p ~/.config/opencode/skills/opencode-office
cp SKILL.md ~/.config/opencode/skills/opencode-office/SKILL.md
```

## 使用说明

### 完整页面 <http://127.0.0.1:43117/>

- **点击角色或名册行**：在右侧“详情”卡片查看该会话的完整状态；悬停角色显示简要提示（角色、来源、当前活动、目标）。
- **自动跟随**：默认开启，自动选中正在工作的会话；点击角色或名册行会停止跟随，点击顶栏“自动跟随”开关可重新开启。
- 初始办公室为空（显示“暂无会话”），收到事件后角色才会出现：OpenCode 会话事件，或来自其他工具经 hook 推送到 `/api/ingest` 的事件。OpenCode 插件启动前已存在的会话会在下一个事件到来时出现并补齐元数据。
- 页面通过 SSE（`/api/events`）接收初始快照与后续更新，右上角显示绿色“在线”即表示连接正常。
- 状态为“等待授权”时需到对应工具（OpenCode、Claude Code、Codex 等）中批准；本面板只读，不会代为批准或控制 Agent。

### 悬浮窗（Windows）

在 Windows 上，顶栏显示「悬浮窗」按钮；点击后按钮显示「打开中…」并调用 `POST /api/floating`（也可直接执行 `curl -X POST http://127.0.0.1:43117/api/floating`）。该请求会等待启动器结束：成功返回 `200`，按钮显示「已打开」；失败返回非 `200` 错误（启动器失败为 `500`，JSON 中带 `error`），按钮显示「打开失败」，悬停可看错误信息，详情写入 `%TEMP%\opencode-office-floating.log`。同一时间只处理一个启动请求，每次请求结束后约 1.5 秒内不接受重复请求；超时为 30 秒。

启动器由 `src/floating-window.js` 调用 `scripts/floating-window.ps1`，查找本机 Chrome 或 Edge，并以 `--app` 模式打开 `/mini?floating=1`：

- 独立应用窗口 400×340，位于主屏工作区右下角，始终置顶并在任务栏中隐藏；
- 使用独立浏览器配置目录 `%TEMP%\opencode-office-floating`，不影响日常浏览器；
- 启动日志写入 `%TEMP%\opencode-office-floating.log`；
- 需要本机安装 Chrome 或 Edge；未找到浏览器、启动器报错或超时都会返回错误，不会报告成功。

macOS/Linux 不支持悬浮窗启动器：`/api/health` 返回 `floating: false`，界面隐藏「悬浮窗」按钮；直接调用 `POST /api/floating` 会返回 `501` 错误。这些平台请在浏览器中打开 `http://127.0.0.1:43117/mini`，`/mini` 本身是跨平台的。

### 紧凑视图 `/mini`

只保留小尺寸像素办公室、在线徽标与底部一行信息（当前角色、状态、提示、工具名与目标）。它自动跟随活动中的会话，点击角色可固定/取消固定查看该角色。Windows 悬浮窗加载的是 `/mini?floating=1`（页面标题为 `OpenCode Office - Floating`）；在各平台浏览器中直接访问 `/mini` 即可。

## 多工具接入（Claude Code / Codex / DeepSeek Harness / Antigravity / 其他）

除 OpenCode 原生插件外，同一间办公室还聚合 Claude Code、Codex、DeepSeek Harness（dsh）、Google Antigravity，以及通过 hook 桥接 + `POST /api/ingest` 接入的任何自定义工具。以下命令需要 **Node.js >= 20**，在仓库根目录（或安装后的插件目录）运行。

- **单一仪表盘**：OpenCode 插件运行时，OpenCode 事件与各工具推送的 hook 事件显示在 `http://127.0.0.1:43117/` 的同一个办公室里。
- **自动守护进程**：OpenCode 未运行（或 office 服务不可达）时，hook 首次触发会自动在后台启动独立守护进程（`bin/office-daemon.mjs`）；也可手动运行 `node bin/office-daemon.mjs [--port 43117]` 让办公室在不打开 OpenCode 时保持常驻。
- **来源标签**：详情卡片 hero 元信息显示 `OpenCode` / `Claude Code` / `Codex` / `DeepSeek Harness` / `Antigravity` / `Custom`；`/mini` 底部为非 OpenCode 角色显示来源。

### 安装与管理 hooks

```bash
node bin/office.mjs hooks install claude        # Claude Code
node bin/office.mjs hooks install codex         # Codex
node bin/office.mjs hooks install antigravity   # Google Antigravity
node bin/office.mjs hooks install deepseek      # DeepSeek Harness（dsh）
node bin/office.mjs hooks install all           # 自动探测已安装的工具
node bin/office.mjs hooks status [target]       # 查看 hook 写入状态与仪表盘健康
node bin/office.mjs hooks uninstall <target|all> # 只移除本插件写入的 handlers
```

- `hooks install all` 按配置目录是否存在或 CLI（`claude`、`codex`、`agy`、`dsh`）是否在 PATH 上自动探测已安装的工具；显式指定的目标总是安装（支持别名 `claude-code`、`agy`、`dsh`、`deepseek-harness`）。若一个也未探测到，会提示未发现受支持工具并退出，此时请显式指定目标（如 `claude`）。
- 可选参数：`--home DIR`（测试/高级用法，覆盖用户主目录）、`--port PORT`（`hooks install` / `hooks status` 探测仪表盘所用端口，默认取 `OPENCODE_OFFICE_PORT` 或 `43117`）。
- 所有修改都是增量的：保留已有 hooks 与其他设置；首次修改已有文件前会创建 `<file>.opencode-office.bak` 备份（保留首次备份，不覆盖）；重复安装是幂等的（替换本插件自己的 handlers，不叠加）；卸载只移除本插件写入的 handlers（Antigravity 删除 `opencode-office` 分组；DeepSeek Harness 移除标记行，并在没有剩余 handlers 时删除 `hooks-dsh.json`）。
- 写入的 hook 命令记录安装时的 `node` 可执行文件与 `bin/office-hook.mjs` 的绝对路径；移动仓库或更换 Node.js 后重新运行 `hooks install` 即可。
- `hooks status` 会附带探测 `/api/health`：在线时显示 `[dashboard] online`，否则提示 `not running yet`（下一个 hook 事件会自动启动）。

### Hook 桥接与独立守护进程

- `bin/office-hook.mjs` 从 stdin 读取 hook JSON，把 `{source, event, payload}` 发送到 `POST /api/ingest`；office 服务不可达时会先在后台启动独立守护进程（`node bin/office-daemon.mjs --port <port>`），等待健康检查通过后重试一次。
- 桥接始终以退出码 0 结束，不会阻塞或导致调用它的 Agent 失败；它只上报状态，不能批准权限或控制 Agent。
- 默认不写日志；只有设置环境变量 `OPENCODE_OFFICE_DEBUG=1` 时，才把调试信息写入系统临时目录下的 `opencode-office-hook.log`（Windows 为 `%TEMP%\opencode-office-hook.log`）。
- `node bin/office-daemon.mjs [--port 43117]` 启动不带 OpenCode 的独立办公室（复用同一 HTTP 服务、静态页面与 `/api/ingest`）；若端口上已有健康的 office 服务，会提示已在运行并直接退出。

### Claude Code

- `hooks install claude` 把 12 个事件写入 `~/.claude/settings.json` 的 `hooks`：`SessionStart`、`UserPromptSubmit`、`PreToolUse`、`PermissionRequest`、`PostToolUse`、`PostToolUseFailure`、`SubagentStart`、`SubagentStop`、`Stop`、`StopFailure`、`Interrupt`、`SessionEnd`。
- 已有 hooks 与其他设置原样保留；新开的 Claude Code 会话会加载这些 hooks。

### Codex

- `hooks install codex` 写入 `~/.codex/hooks.json`（设置了 `CODEX_HOME` 时为 `$CODEX_HOME/hooks.json`），共 12 个事件，包含 `PreModelRequest` / `PostModelRequest`。
- 除 `SessionEnd` 外，观察型 handler 均带 `async: true`。
- 安装后需在 Codex 中通过 `/hooks` 批准一次新 hooks（或使用 `--dangerously-bypass-hook-trust`）。
- `PostModelRequest` 上报的 `token_usage` 会累加到对应角色的 Tokens。

### Google Antigravity

- `hooks install antigravity` 在 `~/.gemini/config/hooks.json` 顶层加入名为 `opencode-office` 的分组（Antigravity 原生格式：`SessionStart`、`PreToolUse`、`PostToolUse`、`PreInvocation`、`PostInvocation`、`Stop`，命令自动带 `--out-json`）。
- 支持 Antigravity 原生 camelCase 载荷（`conversationId`、`rootConversationId`、`toolCall`、`stepIdx` 等）与可移植的 snake_case hooks。
- 带独立 `conversationId` 与 `rootConversationId` 的子 Agent 会话会作为子角色卡片显示在父会话下。
- 修改在下一个 Antigravity 会话生效。

### DeepSeek Harness（dsh）

- `hooks install deepseek` 把 Claude 格式 hooks 写入 `~/.config/opencode-office/hooks-dsh.json`，支持 7 个事件：`SessionStart`、`UserPromptSubmit`、`PreToolUse`、`PostToolUse`、`SubagentStart`、`SubagentStop`、`Stop`。
- 同时在 `$DSH_HOME/cordis.patch.yml`（默认 `~/.dsh/cordis.patch.yml`）追加一段带标记的 `- insert:` 行（id `opencode-office-hooks`），挂载官方桥接 `@deepseek-ai/dsh-hooks-claude-code`，并用绝对 `configPath` 指向该 hooks 文件。
- 桥接包不随本仓库分发，需按 profile 自行安装（版本与 `dsh --version` 保持一致），然后重启该 profile：

```bash
dsh plugin --profile <name> add @deepseek-ai/dsh-hooks-claude-code@<dsh-version> @deepseek-ai/dsh-hook-protocol@<dsh-version>
dsh --profile <name> --dump-config   # 确认桥接已挂载
```

- dsh 目前是 developer preview，存在破坏性变更；本仓库的 dsh 安装器仅通过 fixture 测试验证，尚未针对真实 dsh 安装验证。

### 其他/自定义工具

两种接入方式：

1. **HTTP `POST /api/ingest`**：发送 JSON `{ "source": "generic", "event": "PreToolUse", "payload": { ... } }`；也可省略 `event`，由 payload 中的 `hook_event_name` 或 `hookEventName` 指定事件名。示例：

```bash
curl -X POST http://127.0.0.1:43117/api/ingest \
  -H "Content-Type: application/json" \
  -d '{"source":"generic","event":"PreToolUse","payload":{"session_id":"s1","cwd":"/work/demo","tool_name":"Bash","tool_input":{"command":"npm test"},"tool_use_id":"call-1"}}'
```

成功时返回 `200` 与 `{"ok":true,"source":"generic","applied":N}`，其中 `N` 是归一化后应用到状态机的事件数。

2. **Hook 桥接 CLI**：把 hook JSON 从 stdin 传入：`node bin/office-hook.mjs --source <name> [--event Name] [--port 43117] [--out-json]`。Antigravity 原生 hooks 这类需要 stdout 输出 JSON 的场景加 `--out-json`，桥接会打印 `{}`。

- Payload 使用 hook 风格 snake_case 字段；支持事件：`SessionStart`、`UserPromptSubmit`、`PreToolUse`、`PostToolUse`、`PostToolUseFailure`、`PermissionRequest`、`SubagentStart`、`SubagentStop`、`Stop`、`StopFailure`、`Interrupt`、`SessionEnd`（Codex 与 Antigravity 的额外事件见上文）。
- 工具名会先归一化再分类：如 `bash` / `run_command` / `Bash` → `shell`，`read_file` / `Read` → `read`，`edit_file` / `apply_patch` / `Edit` / `Write` → `edit`，`grep_search` / `Grep` → `grep`，`invoke_subagent` / `Task` → `subagent`，`search_web` / `WebSearch` → `websearch` 等。
- `source` 会被规范化：`claude`、`codex`、`antigravity`、`dsh`、`opencode` 映射到内置来源标签；`generic` 显示为 `Custom`；其他自定义名称转为小写/连字符形式后作为来源名称显示（为空时回退为 `generic` / `Custom`）。
- `/api/ingest` 仅限本机回环访问，校验 `Host` 与 `Origin` / `Sec-Fetch-Site`（跨站请求被拒绝），请求体上限 256 KB；本地 hook 调用不需要 token。

## 从 Agent 查询状态

`/api/state` 返回当前办公室的完整 JSON 快照（`rev`、`now`、`agents[]`、`stats`），覆盖所有已接入来源，只读、无鉴权、仅本机可访问。Agent 或 Skill 可以直接查询：

```bash
curl http://127.0.0.1:43117/api/state
```

Windows PowerShell 中 `curl` 是 `Invoke-WebRequest` 的别名，建议改用 `curl.exe http://127.0.0.1:43117/api/state` 或 `Invoke-RestMethod`。其他接口：

```bash
curl http://127.0.0.1:43117/api/health   # {"ok":true,"name":"opencode-office","now":...,"rev":...,"floating":true,"ingest":true,"platform":"win32"}
curl -N http://127.0.0.1:43117/api/events # SSE：先收到 snapshot，之后是 update，每 15 秒心跳
```

- `/api/health` 中的 `floating` 表示当前平台是否提供悬浮窗启动器：Windows 为 `true`；macOS/Linux 返回 `false`，界面据此隐藏「悬浮窗」按钮。`ingest` 恒为 `true`，表示支持 `POST /api/ingest` 接收 hook 事件。`platform` 为运行平台（如 `win32`、`darwin`、`linux`）。
- `POST /api/ingest`：接收 hook 风格事件并归一化后写入办公室状态（格式见上文“多工具接入”），仅限本机回环，校验 `Host` / `Origin`，请求体上限 256 KB；成功返回 `{"ok":true,"source":...,"applied":N}`。

快照字段节选（有删减）：

```json
{
  "rev": 42, "now": 1760000000000,
  "agents": [{
    "id": "ses_abc123", "parentID": null, "isRoot": true, "depth": 0, "source": "opencode",
    "title": "实现登录页", "agent": "build", "model": "deepseek/deepseek-v4.1-flash", "directory": "~/projects/shop-web",
    "status": "busy", "activity": "editing", "waitingPermission": false, "pendingPermissions": [],
    "currentTool": { "name": "edit", "activity": "editing", "target": "src/login.js", "status": "running", "progress": "" },
    "recentSteps": [{ "kind": "tool", "name": "read", "activity": "reading", "target": "src/app.js", "status": "success" }],
    "tokens": { "input": 12000, "output": 800, "reasoning": 0, "cacheRead": 4000, "cacheWrite": 0, "total": 16800 },
    "cost": 0.01, "stepCount": 3, "error": null, "retry": null
  }],
  "stats": { "total": 1, "hidden": 0, "working": 1, "idle": 0, "waiting": 0, "error": 0, "subagents": 0, "roots": 1, "cost": 0.01, "tokens": 16800 }
}
```

- `source`：`opencode`、`claude`、`codex`、`dsh`、`antigravity`、`generic`（或自定义名称），决定界面中显示的来源标签。
- `status`：`idle`、`busy`、`retry`、`error`。
- `activity`：`idle`、`thinking`、`typing`、`reading`、`searching`、`editing`、`shell`、`web`、`delegating`、`skill`、`question`、`planning`、`browsing`、`executing`、`drawing`、`working`、`waiting_permission`、`error`、`retry`。
- `stats.hidden`：超过同时展示上限（24 个会话）而未出现在 `agents` 中的数量。

## 配置

推荐通过环境变量配置端口：

| 配置项 | 说明 | 默认值 |
| --- | --- | --- |
| 环境变量 `OPENCODE_OFFICE_PORT`（推荐） | 服务端口：OpenCode 插件、独立守护进程（`office-daemon.mjs`）与 hook 桥接（`office-hook.mjs`）默认读取；在启动 OpenCode 或触发 hook 前设置，修改后需重启对应服务 | `43117` |
| 环境变量 `PORT` | `npm run dev` 演示服务器端口 | `43118` |
| 环境变量 `DEMO_SPEED` | `npm run dev` 演示速度倍率 | `1` |
| 环境变量 `OPENCODE_OFFICE_DEBUG` | 设为 `1` 时 hook 桥接把调试日志写入临时目录下的 `opencode-office-hook.log`（Windows 为 `%TEMP%\opencode-office-hook.log`） | 未设置 |

- 端口仅接受 1–65535 的整数，非法值会被忽略并回退到下一来源或默认值。修改端口后需重启/重新加载 OpenCode，并确认访问的 URL 端口一致。
- 多工具场景：`office.mjs`、`office-hook.mjs` 与 `office-daemon.mjs` 都支持 `--port PORT` 或 `OPENCODE_OFFICE_PORT`。写入各工具配置的 hook 命令不固定端口，触发时由 `office-hook.mjs` 读取 `OPENCODE_OFFICE_PORT`（未设置则用 `43117`）；`office.mjs` 的 `--port` 只影响其末尾的仪表盘健康探测，若要改变 hooks 实际发送的端口，请在工具的运行环境中设置 `OPENCODE_OFFICE_PORT`。
- **高级用法（插件选项 `port`）**：仅当通过显式 `opencode.json(c)` 的 `plugins` 条目加载本插件、且插件包放在 `~/.config/opencode/plugins/` 之外时才会生效；不要与同一插件的自动发现同时使用，否则会重复加载。优先级为插件选项 `port` → `OPENCODE_OFFICE_PORT` → `43117`；日常使用请直接设置 `OPENCODE_OFFICE_PORT`。
- 端口被占用时 OpenCode 不会崩溃，日志输出 `[opencode-office] dashboard could not start: port 43117 is already in use on 127.0.0.1` 并放弃本次面板启动；先用 `/api/health` 确认该端口上是否已有本插件或独立守护进程在运行，否则换一个端口并重启即可。
- 其余上限（同时展示 24 个会话、最多保留 200 个会话、闲置叶子会话 12 小时后清理、最近 14 步、最多 6 条待授权请求、实时文本截断）为内置常量，没有独立配置文件；其他工具的 hook 配置由 `bin/office.mjs hooks` 管理。

## 兼容性

- **OpenCode**：面向 OpenCode v2.x 的插件 API（`@opencode/plugin`）与服务端事件流，已在 2.2.6 上测试；v1.x 未适配。
- **其他工具**：Claude Code、Codex、DeepSeek Harness（dsh，developer preview）、Google Antigravity 与通用 hook/HTTP 工具，均通过 hook 事件接入（见上文“多工具接入”）。dsh 的官方桥接包不随仓库分发，其安装器仅经 fixture 测试验证，尚未在真实 dsh 上验证。
- **Node.js**：部署和使用 OpenCode 插件不需要 Node.js，也没有第三方运行时依赖（`@opencode/plugin` 由 OpenCode 运行时提供）。**Node.js >= 20 需要用于**多工具 hooks 安装器与桥接（`bin/`，hook 实际执行 `node bin/office-hook.mjs ...`）以及开发与测试（`npm run dev`、`npm test`、`npm run check`）。
- **操作系统与浏览器**：仪表盘与 `/mini` 在 Windows、macOS、Linux 均可用，需要支持 ES Modules、Canvas 与 EventSource 的现代浏览器；悬浮窗启动器仅支持 Windows，需要本机安装 Chrome 或 Edge。macOS/Linux 下 `/api/health` 返回 `floating: false`，界面隐藏「悬浮窗」按钮，请直接使用 `/mini`。

## 工作原理/事件映射

`src/index.js` 以插件 `opencode-office` 注册：启动仅绑定 `127.0.0.1` 的 HTTP 服务（校验 `Host`/`Origin`），通过 `ctx.event.subscribe()` 读取 OpenCode 事件流并交给纯状态机 `OfficeState` 处理；同一 OpenCode 进程内的多个 location 实例共享同一个按端口注册的仪表盘与状态（重复事件按 id 去重），事件流中断时按指数退避自动重连，状态变化约每 120ms 合并后生成快照并经 SSE 推送给页面。多工具场景下，`bin/office-hook.mjs` 或自定义工具把 hook 载荷 `POST` 到 `/api/ingest`，由 `src/normalize.js` 归一化为同一套内部事件后写入同一个 `OfficeState`；独立守护进程（`src/standalone.js` + `bin/office-daemon.mjs`）复用同一个 HTTP 服务与状态机，因此界面与 API 完全一致。

| OpenCode 事件 | 办公室中的含义 |
| --- | --- |
| `session.created`、`session.hydrate`、`session.agent.selected`、`session.model.selected`、`session.renamed` | 创建角色并记录/更新标题、Agent、模型、目录与父子关系；`hydrate` 由 `session.get` 补齐中途接入会话的元数据 |
| `session.status` | `busy` → 进入工作状态；`retry` → 重试中；`idle` → 空闲 |
| `session.execution.started` / `succeeded` / `failed` / `interrupted` | 开始 → 思考中；成功 → 标记完成并回到空闲；失败 → 出错；中断 → 空闲 |
| `session.step.started` / `ended` / `failed`、`session.usage.updated` | 步数统计；`step.ended` 累计、`usage.updated` 更新 Token 与费用；失败时记录错误摘要 |
| `session.reasoning.started` / `delta` / `ended`、`session.text.started` / `delta` / `ended` | 无活动工具时显示思考中；生成回复并实时预览输出文本 |
| `session.tool.input.started` / `called` | 工具准备/开始，按工具名分类并提取目标 |
| `session.tool.progress` | 更新当前工具进度说明（从 `metadata` 摘要） |
| `session.tool.success` / `failed` | 结束当前工具；失败时记录错误摘要，下一事件恢复 |
| `permission.asked` / `permission.replied` | 覆盖显示“等待授权”及待批准请求；回复后恢复原状态 |
| `session.archived` / `unarchived` / `deleted` | 归档后隐藏；删除会话时连同子会话一并移除 |

多工具 hook 事件（经 `src/normalize.js` 归一化后同样交给 `OfficeState`）：

| Hook 事件 | 归一化后的办公室含义 |
| --- | --- |
| `SessionStart` | 写入会话元数据（来源、目录/默认标题等），等待首个提示 |
| `UserPromptSubmit` | 用提示词更新标题，开始新一轮步骤并进入思考中 |
| `PreModelRequest`、`PostModelRequest`、`PreInvocation`、`PostInvocation` | 标记忙碌/思考中；`PostModelRequest` 的 `token_usage` 累加到 Tokens |
| `PreToolUse` | 开始工具调用：归一化工具名、提取目标并映射为对应活动 |
| `PermissionRequest` | 显示“等待授权”；`PermissionDenied` 或工具完成时解除 |
| `PostToolUse`、`PostToolUseFailure` | 工具成功/失败并解除授权等待，失败时记录错误摘要 |
| `SubagentStart`、`SubagentStop` | 子 Agent 开始工作/完成并回到空闲，作为归属父会话的子角色卡片显示 |
| `Stop`、`StopFailure`、`Interrupt`、`SessionEnd` | 完成并空闲（保留最近输出）/ 出错 / 中断并空闲 / 归档隐藏 |

工具名到活动的映射（OpenCode 原生工具与归一化后的 hook 工具共用；不区分大小写）：

| 工具名 | 活动 |
| --- | --- |
| `read` / `glob`、`grep`、`list`、`ls`、`find` | 读取文件 / 搜索代码 |
| `edit`、`write`、`patch`、`multiedit`、`apply_patch` | 修改文件 |
| `shell`、`bash`、`terminal` | 执行命令 |
| `webfetch`、`websearch` / `subagent`、`task` | 检索资料 / 等待子任务（委派） |
| `skill` / `question` / `todowrite`、`todoread` | 加载技能 / 等待回答 / 更新待办 |
| `browser*`、含 `playwright` / `puppeteer` / `execute`、`code`、`codemode` / `generate_image`、`image_generate` | 操作浏览器 / 执行代码 / 生成图片 |
| 其他 | 处理中 |

## 目录结构

```text
Opencode-SubagentMonitorPlugin/
├── bin/                         # office.mjs 多工具 hooks 安装/状态/卸载 CLI、office-hook.mjs hook 桥接、
│                                # office-daemon.mjs 独立守护进程（无 OpenCode 时使用）
├── src/                         # index.js OpenCode 插件入口、office-state.js 状态机、dashboard-server.js HTTP/SSE 与 /api/ingest 服务、
│                                # normalize.js 多来源 hook 归一化、standalone.js 独立办公室、floating-window.js 悬浮窗启动、
│                                # demo-script.js 演示脚本、dev.js 演示服务器
├── public/                      # index.html/style.css/app.js 仪表盘、mini.html/mini.css/mini.js 紧凑视图、
│                                # office.js/pixel-font.js 像素渲染与像素字体
├── scripts/floating-window.ps1  # Windows 悬浮窗启动脚本
├── tests/                       # office-state.test.js 状态机、dashboard-server.test.js HTTP/SSE/ingest、
│                                # normalize.test.js 多来源归一化、hooks.test.js hooks 安装与桥接端到端
├── docs/screenshot.jpg          # 界面截图
├── install.ps1 / install.sh     # Windows / macOS、Linux 安装脚本
├── SKILL.md                     # OpenCode Skill 说明
├── .github/workflows/ci.yml     # GitHub Actions CI（Node 20/22 × ubuntu/windows/macos，并校验安装脚本）
├── package.json / LICENSE / README.md
```

## 开发与测试

Node.js >= 20 用于多工具 hooks 命令、开发与测试（仅部署和使用 OpenCode 插件本身不需要 Node.js），无需安装依赖。

```bash
npm run dev     # 演示模式，默认 http://127.0.0.1:43118/
npm test        # node --test，当前 32 个测试（状态机、服务安全/SSE/ingest、4 类来源 + 通用归一化、hooks 安装与桥接端到端）
npm run check   # 对 src/、bin/ 与 public/ 的 JS 做语法检查
```

演示模式不需要 OpenCode，循环播放包含主 Agent、子 Agent、工具调用、权限等待与报错的脚本事件；可用环境变量 `PORT` 与 `DEMO_SPEED` 调整端口和速度，例如 `PORT=43119 DEMO_SPEED=2 npm run dev`（PowerShell 中写作 `$env:PORT=43119; $env:DEMO_SPEED=2; npm run dev`）。测试覆盖状态机（`tests/office-state.test.js`）、HTTP 服务安全/SSE/ingest（`tests/dashboard-server.test.js`）、4 类来源 + 通用的归一化（`tests/normalize.test.js`）以及 hooks 安装器与桥接端到端流程（`tests/hooks.test.js`）。

CI（`.github/workflows/ci.yml`）在 push 与 pull request 时运行：测试矩阵为 Node 20 / 22 × `ubuntu-latest` / `windows-latest` / `macos-latest`，执行 `npm run check` 与 `npm test`；另有 `scripts` 任务在 `ubuntu-latest` 上校验 `install.sh`（`bash -n`）以及 `install.ps1`、`scripts/floating-window.ps1`（PowerShell 语法解析）。

## 隐私与安全

- **仅本机回环且只读**：HTTP 服务只绑定 `127.0.0.1`，默认端口 43117，不接受局域网或公网连接；除 `POST /api/floating`（打开本机悬浮窗）与 `POST /api/ingest`（接收本地 hook 事件）外，所有接口只提供读取。插件不会修改会话、文件或向 OpenCode 写入任何内容，也不能批准权限、停止 Agent 或发送提示词。
- **Host/Origin 校验**：服务要求 `Host` 头为 `127.0.0.1:<端口>` 或 `localhost:<端口>`（以及显式绑定的主机），否则返回 `403`（`invalid host`），用于防范 DNS 重绑定；`POST /api/floating` 与 `POST /api/ingest` 还会校验 `Sec-Fetch-Site` 与 `Origin`，跨站页面发起的请求会被拒绝并返回 `403`（`cross-site request rejected`），无 `Origin` 的非浏览器客户端（如 `curl` 与本地 hook 桥接）不受影响。`/api/ingest` 的 JSON 请求体上限为 256 KB（超出返回 `413`），本地 hook 调用不需要 token。
- **Hook 配置与桥接边界**：`hooks install` / `hooks uninstall` 会修改 Claude Code、Codex、Antigravity、DeepSeek Harness 的配置文件；这些 hook 配置可触发本地命令、属于可执行策略，安装前应审阅将写入的内容。首次修改已有文件前会创建 `<file>.opencode-office.bak` 备份，卸载只移除本插件写入的 handlers。hook 桥接只上报状态，不能批准权限、停止 Agent 或控制其他工具。
- **无外部资源**：页面、样式、脚本、字体全部由 `public/` 本地提供，不加载 CDN、外部字体、统计脚本或遥测。
- **严格 CSP 与响应头**：所有响应带 `Content-Security-Policy`（`default-src 'self'`，脚本、连接、图片仅允许自身来源或 `data:`，样式仅允许自身与内联，禁止被 iframe 嵌入），以及 `X-Content-Type-Options: nosniff`、`X-Frame-Options: DENY`、`Cross-Origin-Resource-Policy: same-origin`、`Referrer-Policy: no-referrer`、`Cache-Control: no-store`。
- **仅内存状态**：会话状态保存在内存中，不落盘，OpenCode 或独立守护进程重启后清空。磁盘写入仅包括：悬浮窗使用的临时浏览器配置目录 `%TEMP%\opencode-office-floating` 与日志 `%TEMP%\opencode-office-floating.log`（仅 Windows）；设置 `OPENCODE_OFFICE_DEBUG=1` 时的调试日志 `%TEMP%\opencode-office-hook.log`；以及 `hooks install` 修改的其他工具配置文件及 `.opencode-office.bak` 备份。
- **本机可见性**：任何能访问本机回环端口的进程都可以读取 `/api/state`，其中包含会话标题、文件路径、命令与输出片段。在共享机器上使用时请留意这一点。

## 常见问题

| 问题 | 处理 |
| --- | --- |
| 页面一直显示“暂无会话” | 初始办公室为空是正常现象，收到事件后才会出现角色：在 OpenCode 中发送指令，或在已接入的其他工具中开始一次会话。OpenCode 插件加载前已有的会话会在其下一个事件到来时出现，并经 `session.get` 补齐元数据。仍为空时检查 OpenCode 日志中的 `[opencode-office] dashboard ready at ...` 以及 `/api/health` 是否返回 `ok: true`（多工具场景应同时有 `ingest: true`），并确认 `/api/state` 中出现对应 `source`。 |
| 接入的工具没有出现角色 | 运行 `node bin/office.mjs hooks status` 检查 handlers 是否写入；确认运行该工具的环境有 Node.js >= 20 且 hook 命令中的 `node` 路径有效；Codex 需在 `/hooks` 中批准一次，Antigravity 需开始新的会话，DeepSeek Harness 需按 profile 安装官方桥接包并重启该 profile，Claude Code 需新开会话；设置 `OPENCODE_OFFICE_DEBUG=1` 后查看 `%TEMP%\opencode-office-hook.log`，并确认 hooks 与 office 使用同一端口。 |
| 多工具 hooks 需要 Node.js 吗 | 需要。仅部署和使用 OpenCode 原生插件不需要 Node.js；`bin/` 下的 hooks 安装器、桥接（hook 实际执行 `node bin/office-hook.mjs ...`）与独立守护进程都要求 Node.js >= 20。 |
| 端口 43117 被占用 | 日志会出现 `[opencode-office] dashboard could not start: port 43117 is already in use on 127.0.0.1`。先用 `/api/health` 确认该端口上是否已有本插件或独立守护进程在运行；否则设置环境变量 `OPENCODE_OFFICE_PORT`（例如 `43118`）并重启 OpenCode（见[配置](#配置)）。多个 OpenCode 实例或独立守护进程共用同一端口时会冲突；演示模式使用 `PORT`。 |
| 点击“悬浮窗”没反应或显示“打开失败” | Windows 下需要本机安装 Chrome 或 Edge。`POST /api/floating` 会等待启动器结束，失败时返回非 `200` 错误（通常为 `500`），按钮显示「打开失败」，错误写入 `%TEMP%\opencode-office-floating.log`。macOS/Linux 上该接口返回 `501`、`/api/health` 中 `floating: false`、按钮隐藏，请直接访问 `/mini`。若日志出现 `no new floating window appeared (the browser may have reused an existing window)`，通常是浏览器复用了已有窗口，关闭相关窗口后重试。 |
| 提示插件重复加载 | 同一插件同时存在于自动发现目录（`~/.config/opencode/plugins/opencode-office`）和 `opencode.json(c)` 的 `plugins` 数组。只保留其中一种安装方式；插件选项 `port` 只在显式 `plugins` 条目指向自动发现目录之外的包时可用。 |
| 安装脚本拒绝写入目标目录 | 目标目录非空且无法识别为本插件已有安装时默认拒绝写入或卸载。确认要操作时加 `-Force`（Windows）或 `--force`（macOS/Linux），或用 `-PluginDir` / `--plugin-dir` 换一个空目录。 |
| `.\install.ps1` 提示禁止执行脚本 | 这是 PowerShell 执行策略限制，可改用 `powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1`，附加参数直接跟在后面（例如 `-WithSkill`）。 |

## License

[MIT](LICENSE) © 2026 YuhanZheng0327

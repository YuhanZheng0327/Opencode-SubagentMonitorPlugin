---
name: opencode-office
description: >-
  Install, start, verify, and troubleshoot OpenCode Office (Subagent Monitor), a
  local pixel-art dashboard (127.0.0.1:43117) for main agents and subagents from
  OpenCode, Claude Code, Codex, DeepSeek Harness (dsh), Google Antigravity, and
  generic hook tools. Use to install/open/check/fix it, view agent and subagent
  status, open /mini, launch the Windows floating window, or monitor subagents
  across tools. Triggers: 安装 OpenCode Office, 打开 OpenCode Office, 查看
  OpenCode Office, OpenCode Office 子 Agent 监控, 子 Agent 监控, 悬浮窗, 接入
  Claude Code, 接入 Codex, 接入 Antigravity, 接入 DeepSeek Harness, multi-tool
  monitor, monitor subagents across tools. Not for general office documents or
  for controlling OpenCode permissions/sessions.
metadata:
  "opencode/autoinvoke": true
---

# OpenCode Office (Subagent Monitor)

## Overview

`opencode-office` renders OpenCode sessions and hook events from Claude Code, Codex, DeepSeek
Harness (dsh), Google Antigravity, and generic tools as characters in a pixel-art office. It
binds `127.0.0.1` only and is read-only: it cannot approve permissions, send prompts, or stop agents.

- Dashboard `http://127.0.0.1:43117/`, compact `/mini`, snapshot `/api/state`, SSE `/api/events`
- Also `GET /api/health`, `POST /api/ingest` (hook events), `POST /api/floating` (Windows only)

Use it to install/start/check/troubleshoot OpenCode Office (安装、打开、查看 OpenCode Office、子 Agent
监控), connect other tools (接入 Claude Code / Codex / Antigravity / DeepSeek Harness), run a
multi-tool monitor, report main-agent and subagent status, or open `/mini` or the floating window
(悬浮窗). Not for unrelated office documents; permissions and agent control stay in each tool.

## Deploy

Deploying the OpenCode plugin requires only OpenCode (tested on 2.2.6); `git` is needed only to clone.
Node.js 20+ is required for multi-tool hooks (`node bin/office.mjs ...`), the hook bridge, the standalone
daemon, and dev/tests (`npm test`, `npm run dev`) — not for OpenCode-only use. No `opencode.json` change.

### One-command deploy (from a clone: plugin + skill)

Windows (PowerShell):

```powershell
git clone https://github.com/YuhanZheng0327/Opencode-SubagentMonitorPlugin.git "$env:USERPROFILE\opencode-office-setup"; powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\opencode-office-setup\install.ps1" -WithSkill
```

macOS / Linux:

```bash
git clone https://github.com/YuhanZheng0327/Opencode-SubagentMonitorPlugin.git ~/opencode-office-setup && bash ~/opencode-office-setup/install.sh --with-skill
```

Already cloned? Run `install.ps1` / `install.sh` from the repo root. Omit `-WithSkill` / `--with-skill` for plugin only.

| Purpose | `install.ps1` | `install.sh` |
| --- | --- | --- |
| Plugin + skill | `-WithSkill` | `--with-skill` |
| Skill only | `-SkillOnly` | `--skill-only` |
| Uninstall | `-Uninstall` | `--uninstall` |
| Custom dirs | `-PluginDir <path>` `-SkillsDir <path>` | `--plugin-dir <path>` `--skills-dir <path>` |
| Force non-empty dir | `-Force` | `--force` |

Skill only (from the repo root):

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1 -SkillOnly
```

```bash
bash ./install.sh --skill-only
```

Default targets: plugin `~/.config/opencode/plugins/opencode-office`; skill
`~/.config/opencode/skills/opencode-office/SKILL.md` (Windows: prefix with
`%USERPROFILE%\.config\opencode\...`). Installed skills are advertised automatically.

### Manual deploy

```powershell
git clone https://github.com/YuhanZheng0327/Opencode-SubagentMonitorPlugin.git "$env:USERPROFILE\.config\opencode\plugins\opencode-office"
```

```bash
git clone https://github.com/YuhanZheng0327/Opencode-SubagentMonitorPlugin.git ~/.config/opencode/plugins/opencode-office
```

Optionally copy `SKILL.md` into the skill target above. Do not also register it in `opencode.json`; OpenCode auto-discovers `plugins/*`.

## Connect other AI coding tools (hooks)

Hooks feed Claude Code, Codex, Google Antigravity, DeepSeek Harness (`deepseek`/`dsh`), and generic
tools into the same office. Run from the repo root (clone or installed plugin directory) with Node.js 20+:

```bash
node bin/office.mjs hooks install claude
node bin/office.mjs hooks install codex
node bin/office.mjs hooks install antigravity
node bin/office.mjs hooks install deepseek
node bin/office.mjs hooks install all      # detected tools only; naming a target always installs it
node bin/office.mjs hooks status [target]
node bin/office.mjs hooks uninstall <target|all>
```

- Options: `--home DIR`, `--port PORT` (default `43117` or `OPENCODE_OFFICE_PORT`). Targets: `claude`, `codex`,
  `antigravity`, `deepseek` (alias `dsh`), `all`; `all` installs only detected tools, an explicit target always installs.
- Additive, idempotent merges keep existing hooks, replace our handlers on re-install, and create
  `<file>.opencode-office.bak` before the first edit. Uninstall removes only our handlers and the marked dsh row.
- If no office server runs, the bridge auto-starts `node bin/office-daemon.mjs [--port 43117]` and never
  blocks or fails the calling tool. Dashboard URL stays `http://127.0.0.1:43117/`.

Per-tool notes:

- **Claude Code** (`~/.claude/settings.json`, `hooks`): 12 events including `PermissionRequest`, `PostToolUseFailure`,
  `SubagentStart`/`SubagentStop`, `StopFailure`, `Interrupt`, `SessionEnd`; effective next Claude Code session.
- **Codex** (`~/.codex/hooks.json` or `$CODEX_HOME/hooks.json`): async observers, 12 events including
  `PreModelRequest`/`PostModelRequest`; the user must approve the hooks once via `/hooks` in Codex.
- **Google Antigravity** (`~/.gemini/config/hooks.json`, group `opencode-office`): `SessionStart`,
  `PreToolUse`, `PostToolUse`, `PreInvocation`, `PostInvocation`, `Stop`. Supports native
  camelCase and portable snake_case payloads; takes effect in the next Antigravity conversation.
- **DeepSeek Harness** (`~/.config/opencode-office/hooks-dsh.json` + marked insert row in `$DSH_HOME/cordis.patch.yml`,
  default `~/.dsh/cordis.patch.yml`): mounts official `@deepseek-ai/dsh-hooks-claude-code`. Install the bridge per
  profile (developer preview; match `dsh --version`), verify with `--dump-config`, restart the profile:

  ```bash
  dsh plugin --profile <name> add @deepseek-ai/dsh-hooks-claude-code@<dsh-version> @deepseek-ai/dsh-hook-protocol@<dsh-version>
  dsh --profile <name> --dump-config
  ```

  Only 7 bridge events are supported: `SessionStart`, `UserPromptSubmit`, `PreToolUse`,
  `PostToolUse`, `SubagentStart`, `SubagentStop`, `Stop`.
- **Generic/custom tools**: `POST http://127.0.0.1:43117/api/ingest` with JSON `{source, event, payload}` or
  `{source, payload}`. Hook-style fields: `session_id`/`conversationId`, `hook_event_name`/`hookEventName`, `cwd`,
  `prompt`, `tool_name`, `tool_input`, `tool_use_id`, `error`. Or pipe hook JSON on stdin to
  `node bin/office-hook.mjs --source <name> [--event Name] [--port 43117] [--out-json]`. `/api/ingest` is
  loopback-only with `Origin`/`Host` checks and a 256 KB limit; the bridge prints `{}` only with `--out-json`
  (required for Antigravity native hooks).

## Verify

1. Reload the plugin: it loads at OpenCode startup. Ask the user to restart OpenCode when convenient; never kill it or interrupt running work.
2. Health check (`ok: true`, `name: opencode-office`, `ingest: true`, plus `floating` and `platform`):

```powershell
Invoke-RestMethod http://127.0.0.1:43117/api/health
```

```bash
curl -s http://127.0.0.1:43117/api/health
```

3. Open `http://127.0.0.1:43117/` in a browser. Startup logs also show
   `[opencode-office] dashboard ready at http://127.0.0.1:43117/`.
4. `node bin/office.mjs hooks status` lists each target's handlers and shows `[dashboard] online`
   (or `not running yet`, since the daemon auto-starts on the next hook event).
5. After installing hooks for another tool, use it for a turn and confirm a new agent appears in `/api/state`
   with the matching `source` (`opencode`, `claude`, `codex`, `dsh`, `antigravity`, `generic`) and in the
   dashboard detail meta; no agent yet means the tool has not enabled, approved, or reloaded the hooks.
6. If health fails, see Troubleshooting; do not claim success.

## Inspect live agent status

```bash
curl -s http://127.0.0.1:43117/api/state
```

```powershell
$s = Invoke-RestMethod http://127.0.0.1:43117/api/state
$s.stats | Format-List
$s.agents | Select-Object source, agent, title, status, activity, waitingPermission, cost, @{n='tool';e={$_.currentTool.name}}, @{n='target';e={$_.currentTool.target}} | Format-Table -AutoSize
```

```bash
curl -s http://127.0.0.1:43117/api/state | jq '{stats, agents: [.agents[] | {source, agent, title, model, status, activity, waitingPermission, tool: .currentTool.name, target: .currentTool.target, progress: .currentTool.progress, cost}]}'
```

- `agents[]`: one per session/subagent, with `source`, `agent`, `title`, `model`, `status` (`busy`,
  `idle`, `retry`, `error`), `activity`, `waitingPermission`, `pendingPermissions`,
  `currentTool{name,target,progress}`, `recentSteps[]`, `tokens`, `cost`.
- `stats{working,idle,waiting,subagents,roots,tokens,cost,error,hidden}`: office totals; `hidden` = agents omitted from `agents[]` by the cap.
- `activity` is `waiting_permission` while blocked on approval; tell the user to approve it in the source tool.
- `/api/events` (SSE) streams a snapshot then updates (`curl -N http://127.0.0.1:43117/api/events`); never block a tool call on it.

Summarize `stats` first, then agents ordered: waiting permission, error, working, idle. State only what the snapshot shows.

## Floating window and compact page

`http://127.0.0.1:43117/mini` works in any browser on any OS: connection badge,
compact pixel office (one character per live session), footer with current
agent, state, and tool target.

On Windows, the dashboard header shows a "悬浮窗" button; on other platforms the
server reports `floating: false` and the UI hides it. It calls `POST /api/floating`:

```powershell
Invoke-RestMethod -Method Post http://127.0.0.1:43117/api/floating
```

```bash
curl -s -X POST http://127.0.0.1:43117/api/floating
```

`POST /api/floating` waits for the Windows launcher to finish and returns an error if it
fails (the UI then shows "打开失败"). On success it opens `/mini` in a bottom-right,
always-on-top compact Chrome/Edge app window, so Chrome or Edge must be installed.
Failures are written to `%TEMP%\opencode-office-floating.log`. On non-Windows systems
use `/mini` in a browser; cross-site `POST /api/floating` is rejected.

## Configuration

- Port: default `43117`. Recommended override: set `OPENCODE_OFFICE_PORT` before OpenCode starts
  (hooks also read it, or pass `--port`). The plugin option `port` applies only when the plugin is
  loaded via an explicit `opencode.json` plugin entry; then do not also keep it in the
  auto-discovery directory. Adjust the URLs above when overridden.
- Never register the plugin twice (auto-discovery plus `opencode.json`); edit `opencode.json` only when the user explicitly asks.

## Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| Dashboard unreachable | OpenCode not running; plugin not in `plugins/opencode-office` or not loaded yet; wrong port | Check the folder, ask user to restart OpenCode, retry `/api/health` on the configured port |
| Health OK, office empty | State comes only from live events since load | Send a message in OpenCode; pre-existing idle sessions appear on their next event |
| Hooked tool shows no agent | Hooks not enabled/reloaded (Codex `/hooks`, dsh bridge per profile, Antigravity next conversation); Node.js missing; wrong `--home`/`--port` | Run `hooks status`, review per-tool notes, check `/api/state` `source` values |
| `dashboard could not start: port 43117 is already in use` | Another process or OpenCode/plugin instance owns the port | Check health there first (Office may already run); else set `OPENCODE_OFFICE_PORT` to a free port and restart OpenCode |
| `/api/floating` fails, no window, or button hidden | Not Windows; Chrome/Edge missing; launcher error | Windows only: read `%TEMP%\opencode-office-floating.log`; on any OS use `/mini` in a browser |
| Installer refuses a non-empty destination | Directory not recognized as owned by this plugin | Inspect it, confirm with the user, then rerun with `-Force` (`--force`) |
| Duplicate loading warning | Plugin both auto-discovered and listed in `opencode.json` | With user consent remove the duplicate entry, then restart |

## Safety rules

- Loopback only (`127.0.0.1`); never expose, proxy, or port-forward. Server validates `Host`/`Origin` and rejects cross-site POSTs to `/api/ingest` and `/api/floating`.
- Read-only: never claim to approve permissions, stop agents, or send prompts.
- Hook configs are executable policy: review before installing, do not modify or remove other tools' hooks, and keep the `.opencode-office.bak` backups. Never use `-Force`/`--force` without consent.
- Never claim hooks work in a tool until it is enabled/trusted there: Codex hooks approved via `/hooks`, the dsh bridge package installed per profile, Antigravity hooks active in its next conversation.
- Never claim install, running, or floating success without a passing `/api/health` check; for floating, also require a successful `POST /api/floating`.

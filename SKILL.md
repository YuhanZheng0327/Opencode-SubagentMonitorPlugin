---
name: opencode-office
description: >-
  Install, start, verify, and troubleshoot OpenCode Office (Subagent Monitor),
  a local OpenCode plugin that maps the main agent and subagents to a pixel-art
  office dashboard on 127.0.0.1:43117. Use when asked to install, open, check,
  or fix OpenCode Office / Subagent Monitor, view main-agent or subagent status
  and progress, open the dashboard or /mini page, or launch the Windows
  floating window. Triggers: 安装 OpenCode Office, 打开 OpenCode Office, 查看
  OpenCode Office, OpenCode Office 子 Agent 监控, 子 Agent 监控, 悬浮窗. Not
  for general office documents or for controlling OpenCode permissions/sessions.
metadata:
  "opencode/autoinvoke": true
---

# OpenCode Office (Subagent Monitor)

## Overview

`opencode-office` observes the live OpenCode event stream and renders every main
agent and subagent as a character in a top-down pixel-art office. It binds
`127.0.0.1` only and is read-only: it cannot approve permissions, send prompts,
or stop agents.

- Dashboard `http://127.0.0.1:43117/`, compact `/mini`
- API: `/api/health`, `/api/state`, `/api/events` (SSE), `POST /api/floating` (Windows only)

Use it to install/start/check/troubleshoot OpenCode Office (安装、打开、查看 OpenCode
Office、子 Agent 监控), report main-agent and subagent status, or open the compact page
or floating window (悬浮窗). Not for unrelated office documents; permissions and agent control stay in OpenCode.

## Deploy

Deploying requires only OpenCode (tested on 2.2.6); `git` is needed only to clone from GitHub.
Node.js 20+ is only for development/tests (`npm test`, `npm run dev`), not for deploying or using the plugin. No `opencode.json` change is needed.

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

## Verify

1. Reload: the plugin loads at OpenCode startup. Ask the user to restart OpenCode when convenient; never kill it or interrupt running work.
2. Health check (`ok: true`, name `opencode-office`):

```powershell
Invoke-RestMethod http://127.0.0.1:43117/api/health
```

```bash
curl -s http://127.0.0.1:43117/api/health
```

3. Open `http://127.0.0.1:43117/` in a browser. Startup logs also show
   `[opencode-office] dashboard ready at http://127.0.0.1:43117/`.
4. If health fails, see Troubleshooting; do not claim success.

## Inspect live agent status

```bash
curl -s http://127.0.0.1:43117/api/state
```

```powershell
$s = Invoke-RestMethod http://127.0.0.1:43117/api/state
$s.stats | Format-List
$s.agents | Select-Object agent, title, status, activity, waitingPermission, cost, @{n='tool';e={$_.currentTool.name}}, @{n='target';e={$_.currentTool.target}} | Format-Table -AutoSize
```

```bash
curl -s http://127.0.0.1:43117/api/state | jq '{stats, agents: [.agents[] | {agent, title, model, status, activity, waitingPermission, tool: .currentTool.name, target: .currentTool.target, progress: .currentTool.progress, cost}]}'
```

- `agents[]`: one per session/subagent, with `agent`, `title`, `model`, `status` (`busy`, `idle`, `retry`, `error`),
  `activity`, `waitingPermission`, `pendingPermissions`, `currentTool{name,target,progress}`, `recentSteps[]`, `tokens`, `cost`.
- `stats{working,idle,waiting,subagents,roots,tokens,cost,error,hidden}`: office totals; `hidden` = agents omitted from `agents[]` by the cap.
- `activity` is `waiting_permission` while blocked on approval; tell the user to approve it in OpenCode.
- `/api/events` (SSE) sends a snapshot then updates; for a short check run
  `curl -N http://127.0.0.1:43117/api/events` (never block a tool call on it).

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

- Port: default `43117`. Recommended override: set `OPENCODE_OFFICE_PORT` before
  OpenCode starts. The plugin option `port` applies only when the plugin is loaded
  via an explicit `opencode.json` plugin entry; then do not also keep it in the
  auto-discovery directory. Adjust the URLs above when overridden.
- Never register the plugin twice (auto-discovery plus `opencode.json`); edit `opencode.json` only when the user explicitly asks.

## Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| Dashboard unreachable | OpenCode not running; plugin not in `plugins/opencode-office` or not loaded yet; wrong port | Check the folder, ask user to restart OpenCode, retry `/api/health` on the configured port |
| Health OK, office empty | State comes only from live events since load | Send a message in OpenCode; pre-existing idle sessions appear on their next event |
| `dashboard could not start: port 43117 is already in use` | Another process or OpenCode/plugin instance owns the port | Check health there first (Office may already run); else set `OPENCODE_OFFICE_PORT` to a free port and restart OpenCode |
| `/api/floating` fails, no window, or button hidden | Not Windows; Chrome/Edge missing; launcher error | Windows only: read `%TEMP%\opencode-office-floating.log`; on any OS use `/mini` in a browser |
| Installer refuses a non-empty destination | Directory not recognized as owned by this plugin | Inspect it, confirm with the user, then rerun with `-Force` (`--force`) |
| Duplicate loading warning | Plugin both auto-discovered and listed in `opencode.json` | With user consent remove the duplicate entry, then restart |

## Safety rules

- Loopback only (`127.0.0.1`); never expose, proxy, or port-forward. Server validates `Host`/`Origin` and rejects cross-site `POST /api/floating`.
- Read-only: never claim to approve permissions, stop agents, or send prompts.
- Never kill OpenCode or other processes; never edit `opencode.json` or other
  user config unless the user asks, and never use `-Force`/`--force` without consent.
- Never claim install, running, or floating success without a passing
  `/api/health` check; for floating, also require a successful `POST /api/floating`.

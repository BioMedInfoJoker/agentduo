# AgentDuo

<p align="center">
  <strong>Zero-Dependency Portable Dual-Agent Real-Time Bridge</strong><br/>
  Connect <strong>Antigravity (AG)</strong> or any local CLI script directly to a live <strong>Codex Desktop (CX)</strong> GUI session — with instant streaming visibility and zero restarts
</p>

<p align="center">
  <a href="./README.md">中文文档</a> · <a href="./README.en.md">English</a> · <a href="./.agentduo/README.md">Portable Package Manual (ZH)</a> · <a href="./AGENTS.md">AGENTS.md Template</a>
</p>

<p align="center">
  <img alt="Zero Dependencies" src="https://img.shields.io/badge/dependencies-zero-brightgreen" />
  <img alt="Node.js 20+" src="https://img.shields.io/badge/node-%3E%3D20-339933" />
  <img alt="Platform" src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows-blue" />
  <img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-informational" />
</p>

---

## Why AgentDuo?

When orchestrating multiple AI coding agents on the same repository, two frustrations show up immediately:
- **Context switching & manual copy-paste**: Orchestrating agents (such as Antigravity) cannot directly dispatch tasks into Codex Desktop without you manually pasting specs and copying back results.
- **Headless CLI disconnect**: Running a separate headless Codex CLI leaves your Codex Desktop UI blind to active runs, thread history, and live streaming progress.

**AgentDuo** attaches a lightweight, transparent `CODEX_CLI_PATH` JSON-RPC multiplexer (Mux) between Codex Desktop UI and its underlying `codex app-server`:
- **Zero `npm install` dependencies** — pure Node.js 20+ standard library plus tiny native launchers.
- **Zero hardcoded paths** — copy `.agentduo/` (and optionally `AGENTS.md`) into any project directory and run `--init`.
- **Live GUI sync** — every thread dispatched from Antigravity or your terminal appears and streams live inside Codex Desktop, then returns a structured result to the caller.

---

## Real-World Showcase

All 5 showcase stages below were captured from a live macOS dual-agent session (local paths, temporary project names, account avatar, unrelated workspace names, and session UUIDs have been privacy-redacted):

### 1. Complete Initialization Flow: Offline Detection → Restart & Mux Ready

| ① Send `@README.md 初始化` → detects `MANUAL_START_CX` (Mux offline) with clear instructions | ② Send `帮我重启 --restart` → attaches `agentduo-codex-mux` and verifies `READY / ONLINE` |
| :---: | :---: |
| ![AgentDuo Initial Offline Check](docs/images/01a-init-check.png) | ![AgentDuo Restart and Mux Ready](docs/images/01b-init-ready.png) |

### 2. Real-Time Bidirectional Sync

Antigravity dispatches a connectivity test via `cx-send.mjs`; **Codex Desktop** on the right immediately shows the synced thread and streams `OK`, while Antigravity receives the structured response (status, elapsed time, model, permissions, and reply).

![AgentDuo Real-Time Bidirectional Sync](docs/images/02-realtime-sync.png)

### 3. Complex Task Handoff: AG Plans & Dispatches → CX Receives Full Spec

| ① Antigravity outlines a 5-step orchestration plan and dispatches to Codex | ② Codex Desktop receives the full engineering specification and role split live |
| :---: | :---: |
| ![Antigravity Planning and Dispatch](docs/images/03a-ag-plan-dispatch.png) | ![Codex Desktop Receiving Full Spec](docs/images/03b-cx-receive-spec.png) |

### 4. Multi-Turn `--thread` Iteration: AG Visual Review → CX Applies Fixes

| ① Antigravity reviews source, tests, and 5 verification screenshots, listing 5 refinements | ② Codex Desktop receives the 5-point follow-up in the same thread and applies fixes |
| :---: | :---: |
| ![Antigravity Visual Review Feedback](docs/images/04a-ag-review-feedback.png) | ![Codex Desktop Applying Follow-up Fixes](docs/images/04b-cx-apply-fixes.png) |

### 5. End-to-End Delivery & Dual-Pane Final Verification

Codex Desktop finishes Round 2, rebuilds, and runs automated unit & browser tests; Antigravity verifies every metric and authors the final `README.md` — both panes match line-for-line.

![Dual-Agent Delivery and Final Verification](docs/images/05-dual-agent-delivery.png)

---

## Key Features

- **Live GUI Sync Without Restarting**: Shares the exact `codex app-server` instance used by Codex Desktop so dispatched threads stream live in the desktop UI.
- **Automatic `stateDir` & `cwd` Adaptation**: Both `codex-mux.mjs` and `cx-send.mjs` resolve their own location dynamically via `import.meta.url`. Stale `mux-endpoint.json` or `logs/` copied from another project are automatically detected, skipped, and cleaned during `--init`.
- **Automatic Codex Project Binding**: Queries `project/list` and idempotently invokes `project/create` when needed so dispatched threads are grouped under the current workspace.
- **Cross-Platform Launch & `--restart` (macOS & Windows)**: Includes `.agentduo/start-cx.sh` + POSIX launcher for macOS and `.agentduo/start-cx.cmd` + `src/start-cx.ps1` (detached interactive launch via ephemeral Windows Task Scheduler) + compiled C# launcher (with full source in `src/mux-launcher.cs`) for Windows — allowing both terminals and AI Agents to launch/restart Codex Desktop and wait for Mux readiness.
- **Process-Scoped & Non-Invasive**: Never mutates global OS environment variables or the Codex Desktop installation bundle. Launching Codex Desktop normally disables the bridge cleanly.
- **Agent-Friendly `--json` Output**: Emits structured JSON (`threadId`, `turnId`, `projectId`, `status`, `elapsedMs`, `reply`, etc.) for seamless automation.

---

## Architecture

```mermaid
flowchart LR
    UI["Codex Desktop UI"] <-- "stdio NDJSON" --> Launcher["agentduo-codex-mux\n(macOS sh / Windows exe)"]
    Launcher <-- "stdio" --> Mux["codex-mux.mjs\nTransparent JSON-RPC Mux"]
    Mux <-- "stdio NDJSON" --> Real["Real codex app-server"]
    AG["Antigravity / Local CLI\ncx-send.mjs"] <-- "127.0.0.1:PORT\nOne-time Rotating Token + NDJSON" --> Mux
```

1. The launcher script sets `CODEX_CLI_PATH` (process-scoped) to `.agentduo/bin/agentduo-codex-mux` (`.exe` on Windows) and `AGENTDUO_REAL_CODEX_BIN` to the original `codex` binary.
2. When Codex Desktop spawns `codex app-server`, `codex-mux.mjs` transparently relays stdio JSON-RPC frames while exposing a localhost-only TCP IPC endpoint (`127.0.0.1:<random-port>`) secured with a 256-bit one-time rotating token written to local and global (`~/.agentduo/mux-endpoint.json`) endpoint files.
3. `cx-send.mjs` discovers the live endpoint, authenticates once (triggering immediate token rotation), and multiplexes `project/*`, `thread/*`, and `turn/start` requests directly into the live `app-server`.

---

## Requirements

| Platform | Requirements |
| :--- | :--- |
| **macOS** | macOS, Node.js v20+, Codex Desktop installed (`/Applications/ChatGPT.app` or `/Applications/Codex.app`) |
| **Windows** | Windows 10/11, Node.js v20+, Codex Desktop installed (MSIX `OpenAI.Codex` with `chatgpt-desktop.exe` App Execution Alias enabled) |

---

## Quick Start (3 Steps)

### Step 1: Copy `.agentduo/` into Your Project

```bash
git clone https://github.com/BioMedInfoJoker/agentduo.git
cp -r agentduo/.agentduo agentduo/AGENTS.md /path/to/your-project/
cd /path/to/your-project
```

### Step 2: Launch Codex Desktop with the Mux Bridge

> If Codex Desktop is **already** running with the AgentDuo Mux attached from another project, you do **not** need to restart it — skip straight to Step 3!

- **macOS**:
  ```bash
  # Add --restart to gracefully close an existing unbridged instance and relaunch
  .agentduo/start-cx.sh --restart
  ```
- **Windows**:
  1. *(Optional)* Copy `.agentduo/proxy.env.cmd.example` to `.agentduo/proxy.env.cmd` and set your proxy port if needed.
  2. Run from terminal or directly via an AI Agent:
     ```cmd
     :: First launch
     .agentduo\start-cx.cmd

     :: Gracefully close an existing Codex Desktop (including tray processes) and relaunch with Mux
     .agentduo\start-cx.cmd --restart
     ```
     > Under the hood, `src/start-cx.ps1` registers an ephemeral interactive Windows Scheduled Task (immediately unregistered after handoff) so MSIX Codex Desktop launches detached from the Agent's process tree and waits until Mux reports `ONLINE`. Supports `--no-wait`, `--wait-timeout <seconds>`, and `--no-detach`. If restricted by policy, fully quit Codex Desktop and double-click `.agentduo\start-cx.cmd`.

### Step 3: Initialize & Dispatch Your First Task

```bash
# 1. Initialize the project (adapts paths, cleans stale snapshots, binds CX project)
node .agentduo/src/cx-send.mjs --init

# 2. Verify live bridge status
node .agentduo/src/cx-send.mjs --status

# 3. Send a connectivity test
node .agentduo/src/cx-send.mjs \
  --title "[Test] Connectivity Check" \
  --prompt "This is an AgentDuo connectivity test. Do not modify any files; reply OK."
```

---

## CLI Reference (`cx-send.mjs`)

### Inspection Commands

```bash
node .agentduo/src/cx-send.mjs --init [--project-name "MyApp"] [--json] [--keep-logs]
node .agentduo/src/cx-send.mjs --status [--json]
node .agentduo/src/cx-send.mjs --list-models
node .agentduo/src/cx-send.mjs --list-projects
node .agentduo/src/cx-send.mjs --list-threads --limit 10
node .agentduo/src/cx-send.mjs --read <threadId>
```

### Dispatching & Follow-Ups

```bash
# Synchronous task dispatch
node .agentduo/src/cx-send.mjs \
  --title "[Task] Review API edge cases" \
  --prompt "Audit error handling in src/ without editing files and list improvements."

# Dispatch a full Markdown specification
node .agentduo/src/cx-send.mjs \
  --title "[Task] Implement data pipeline" \
  --prompt-file docs/TASK_SPEC.md

# Pipe prompt from stdin
cat docs/TASK_SPEC.md | node .agentduo/src/cx-send.mjs --title "[Task] Spec Review" --prompt -

# Asynchronous dispatch (returns threadId/turnId immediately)
node .agentduo/src/cx-send.mjs --async --json --prompt "Run the full test suite and report results"

# Continue an existing thread
node .agentduo/src/cx-send.mjs --thread <threadId> --prompt "Add unit tests for item #2"
```

### Options & Environment Variables

| Flag | Environment Variable | Default | Description |
| :--- | :--- | :--- | :--- |
| `--model <id>` | `AGENTDUO_MODEL` | `gpt-6.2-sol` | Model override (check available IDs with `--list-models`) |
| `--effort <level>` | `AGENTDUO_EFFORT` | `xhigh` | Reasoning effort (`low`, `medium`, `high`, `xhigh`, `max`) |
| `--sandbox <mode>` | `AGENTDUO_SANDBOX` | `danger-full-access` | Sandbox mode: `danger-full-access`, `workspace-write`, `read-only` |
| `--approval <policy>` | `AGENTDUO_APPROVAL` | `never` | Approval policy: `never`, `on-request`, `untrusted`, `on-failure` |
| `--approvals-reviewer <who>` | `AGENTDUO_APPROVALS_REVIEWER` | `auto_review` | Reviewer: `auto_review`, `user`, `guardian_subagent` |
| `--timeout <seconds>` | — | `300` | Max wait time for synchronous completion |
| `--cwd <path>` | — | Parent of `.agentduo` | Override working directory |
| `--endpoint <path>` | `AGENTDUO_ENDPOINT` | Auto-discovered | Explicit path to `mux-endpoint.json` |
| `--no-auto-project` | — | Off (auto-create on) | Skip automatic project creation on `thread/start` |
| `--json` | — | Off | Emit machine-readable JSON only |

> **Prefer a restricted sandbox?** Override the defaults via flags or environment variables:
> ```bash
> node .agentduo/src/cx-send.mjs \
>   --sandbox workspace-write \
>   --approval on-request \
>   --approvals-reviewer auto_review \
>   --prompt "Your task here"
> ```

---

## Security Model

- **Loopback Only**: Local TCP IPC listens exclusively on `127.0.0.1` with an ephemeral OS-assigned port.
- **One-Time Rotating 256-Bit Tokens**: Every connection authenticates with a 64-hex-character random token verified via `crypto.timingSafeEqual`; upon authentication, the token is immediately rotated and atomically rewritten (`0600`).
- **Redacted Telemetry Logs**: `.agentduo/logs/mux.log` records only timestamps, routing directions, JSON-RPC method names, thread IDs, and status codes — **never prompt text, source code, or tokens**.
- **Clean Git Hygiene**: `.gitignore` and `.agentduo/.gitignore` ignore `mux-endpoint.json`, `logs/`, `proxy.env.cmd`, and temporary runtime files by default.

---

## Repository Layout

```text
agentduo/
├── .agentduo/                     # Self-contained portable bridge package
│   ├── .gitignore
│   ├── README.md
│   ├── start-cx.sh                # macOS launcher (supports --restart)
│   ├── start-cx.cmd               # Windows launcher entrypoint (supports --restart & proxy.env.cmd)
│   ├── proxy.env.cmd.example      # Optional Windows proxy template
│   ├── bin/
│   │   ├── agentduo-codex-mux     # macOS/POSIX launcher
│   │   └── agentduo-codex-mux.exe # Windows native C# launcher
│   └── src/
│       ├── codex-mux.mjs          # Transparent stdio JSON-RPC multiplexer
│       ├── cx-send.mjs            # Portable task dispatch CLI
│       ├── mux-launcher.cs        # Windows launcher source code
│       └── start-cx.ps1           # Windows detached launcher/restarter (Task Scheduler + readiness wait)
├── docs/
│   └── images/                    # Privacy-redacted real-world screenshots
├── AGENTS.md                      # Ready-to-use dual-agent collaboration rules
├── README.md                      # Chinese README
├── README.en.md                   # English README
├── LICENSE                        # MIT License
└── .gitignore
```

---

## License

Released under the [MIT License](./LICENSE). Issues and pull requests are welcome!

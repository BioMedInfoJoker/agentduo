# AgentDuo `.agentduo` 便携实时桥接包

将本地 **Antigravity (AG) / 任意脚本** 与 **Codex Desktop (CX)** 实时打通的自包含工具包。  
零硬编码路径、零 `npm install` 依赖、零系统环境变量修改——**直接把整个 `.agentduo/` 目录复制到任意其他项目下，运行一次初始化即可使用**。

---

## 核心特性

- **免重启实时同步**：通过透明 `CODEX_CLI_PATH` JSON-RPC Mux，与 CX Desktop 共享同一个 `codex app-server`，派发的新会话与流式回复会直接实时显示在 CX Desktop 界面中。
- **`stateDir` 全自动自适应**：`codex-mux.mjs` 与 `cx-send.mjs` 均基于自身文件位置动态解析当前 `.agentduo` 目录（`stateDir`）与项目根目录（`cwd`）。即使连带复制了旧项目的 `mux-endpoint.json` / `logs/`，也会自动识别其归属 `stateDir` 不匹配并安全跳过，回退到全局活跃端点 `~/.agentduo/mux-endpoint.json`（Windows 为 `%USERPROFILE%\.agentduo\mux-endpoint.json`），不会因旧 Token 快照导致认证失败。
- **CX 项目自动检测与新建**：执行 `--init` 或首次派发任务时，会自动查询 CX Desktop 项目列表；**如果 CX Desktop 中还没有当前项目，会自动调用 `project/create` 新建此项目**，并将新会话直接归类到该项目下。
- **开箱即用、零第三方依赖**：仅依赖系统自带的 Windows / macOS + Node.js (v20+) + 已安装的 Codex Desktop（macOS 上通常为 `/Applications/ChatGPT.app` 或 `/Applications/Codex.app`）。
- **进程级生效、零系统污染**：不修改全局系统环境变量，也不改动 Codex Desktop 安装目录；不用时直接普通启动 CX Desktop 即可回退。

---

## 目录结构

```text
<你的项目>/
└── .agentduo/
    ├── README.md                  # 本说明文档
    ├── .gitignore                 # 忽略运行时生成的文件（端点、日志、本地代理配置）
    ├── start-cx.cmd               # Windows 便携启动/重启脚本（支持 --restart 与 Agent 脱离拉起）
    ├── start-cx.sh                # macOS 便携启动/重启脚本（自动基于自身位置挂载 Mux，支持 --restart）
    ├── proxy.env.cmd.example      # Windows 可选代理配置模板（复制为 proxy.env.cmd 生效）
    ├── bin/
    │   ├── agentduo-codex-mux     # macOS/POSIX 轻量启动器（自动定位 ../src/codex-mux.mjs）
    │   └── agentduo-codex-mux.exe # Windows 原生 C# 轻量启动器（相对路径自动定位 ../src/codex-mux.mjs）
    ├── src/
    │   ├── mux-launcher.cs        # 启动器源码（可随时用系统自带 csc.exe 重编）
    │   ├── codex-mux.mjs          # 透明 stdio JSON-RPC 多路复用器
    │   ├── cx-send.mjs            # 跨项目通用 CLI（初始化 / 发任务 / 续聊 / 查状态 / 查模型 / 查项目 / 读会话）
    │   └── start-cx.ps1           # Windows 启动/重启实现（通过一次性交互式计划任务脱离 Agent 进程树并等待 Mux 就绪）
    ├── mux-endpoint.json          # [运行时自动生成] 当前 Mux 端口与一次性认证 Token（仅在本目录启动 Mux 时产生）
    └── logs/
        └── mux.log                # [运行时自动生成] 脱敏后的协议路由日志
```

---

## 工作原理与 `stateDir` 自适应机制

```text
Codex Desktop UI ──(stdio NDJSON)──▶ agentduo-codex-mux ──▶ codex-mux.mjs ──▶ 真实 codex app-server
                                                                ▲
                                        127.0.0.1:<port> (一次性 Token + NDJSON)
                                                                │
                                                 AG / .agentduo/src/cx-send.mjs
```

1. **动态 `stateDir` 与 `cwd` 定位**：
   - `codex-mux.mjs` 与 `cx-send.mjs` 均通过 `import.meta.url` 反推当前 `.agentduo` 的真实规范路径作为 `stateDir`，并将 `stateDir` 的上一级目录作为默认项目根目录（`cwd`），无需任何硬编码路径。
2. **多项目端点发现与跨项目旧快照防误用**：
   - Mux 启动后会同时将端点写入：
     - 启动它的那个项目的 `.agentduo/mux-endpoint.json`（含 `stateDir` 归属标识）
     - `~/.agentduo/mux-endpoint.json`（全局活跃指针，可用 `AGENTDUO_NO_GLOBAL_ENDPOINT=1` 禁用）
   - `cx-send.mjs` 按以下顺序自动寻找**进程存活且 Token 有效**的 Mux 端点：
     1. 显式 `--endpoint <path>`
     2. 环境变量 `AGENTDUO_ENDPOINT`
     3. 当前项目 `.agentduo/mux-endpoint.json`（**自动校验其中的 `stateDir` 是否等于当前项目的 `stateDir`**；若不相等，说明是从旧项目连带复制过来的静态快照，其 Token 不会随原进程轮换，将被自动跳过）
     4. 全局活跃指针 `~/.agentduo/mux-endpoint.json`
     5. 若全局端点未启用且检测到跨项目快照，兜底尝试读取快照所指源 `stateDir` 的实时端点文件
3. **CX 项目自动绑定与新建**：
   - 通过 Codex `app-server` 的 `project/list` 与 `project/create` 协议，按规范化后的项目根目录路径匹配 CX Desktop 中已注册的项目；若未找到，则以幂等键自动新建项目（默认名称为项目目录名，可用 `--project-name` 指定），并在 `thread/start` 时绑定 `projectId`。

---

## 复制到新项目后的初始化方法（推荐标准流程）

把整个 `.agentduo/` 目录复制到任意新项目根目录下（例如 `~/Work/MyApp/.agentduo/` 或 `D:\Work\MyApp\.agentduo\`）：

> 即使复制时顺带拷贝了旧项目的 `mux-endpoint.json` 和 `logs/`，也无需手工清理，下一步的初始化命令会自动识别并清理。

### 第一步：确认 CX Desktop 已挂载 Mux（支持命令行 / Agent 一键启动与重启）

> **说明**：Windows 与 macOS 均已支持通过脚本自动挂载 AgentDuo Mux 并支持 `--restart` 重启。Windows 版 `.agentduo\start-cx.cmd` 内部通过一次性交互式 Windows 计划任务（执行完毕自动注销，不留残留任务）脱离 Agent 进程树拉起 MSIX 桌面应用，自动保留 `CODEX_CLI_PATH`、`AGENTDUO_REAL_CODEX_BIN` 与 `proxy.env.cmd` 配置，并默认等待 Mux `ONLINE` 后返回。如果在执行 `--init` 时检测到 Mux 离线（`--json` 返回 `actionRequired: "START_CX"`），可直接运行启动/重启脚本后再重试 `--init`。

- **如果本机 CX Desktop 已经通过 Mux 启动（推荐日常用法）**：**无需重启 CX Desktop**，直接进入第二步。
- **如果本机 CX Desktop 未启动或尚未挂载 Mux**：
  - **macOS**：
    1. **彻底退出**当前正在运行的 CX Desktop（`Cmd+Q` 退出 `ChatGPT.app` / `Codex.app`）；
    2. 在终端运行 `.agentduo/start-cx.sh`（如需自动关闭已运行实例并重启，可附加 `--restart`）启动 CX Desktop，等待主界面就绪。
  - **Windows**：
    1. （可选）如果需要代理，把 `.agentduo/proxy.env.cmd.example` 复制为 `.agentduo/proxy.env.cmd` 并修改代理端口；
    2. 在终端运行（或直接让 Agent 执行）：
       - 首次启动：`.agentduo\start-cx.cmd`
       - 重启已运行的 CX（含托盘实例）：`.agentduo\start-cx.cmd --restart`
       - 可选参数：`--no-wait`（不等待 Mux 就绪立即返回）、`--wait-timeout <秒>`（默认 30s）、`--no-detach`（不通过计划任务脱离，直接当前进程拉起）。
    3. 如受企业策略限制无法创建临时计划任务，脚本会自动回退，或可先彻底退出旧 CX 后手动双击 `.agentduo\start-cx.cmd`。

### 第二步：执行新项目初始化并查看状态

在新项目根目录运行：

```bash
node .agentduo/src/cx-send.mjs --init
```

如需自定义在 CX Desktop 中显示的项目名称，或输出 JSON 供 Agent 解析：

```bash
node .agentduo/src/cx-send.mjs --init --project-name "MyApp"
node .agentduo/src/cx-send.mjs --init --json
```

`--init` 会自动完成以下动作并展示完整状态报告：
1. **自适应当前项目路径**：自动解析当前项目根目录（`Project Root`）与 `.agentduo` 路径（`Local State`）；
2. **自动清理跨项目遗留运行时文件**：若检测到本地 `mux-endpoint.json` 的 `stateDir` 指向其他项目（或对应进程已失效），自动删除该旧快照及其连带复制的 `logs/`（可加 `--keep-logs` 保留日志）；
3. **连接活跃 Mux**：自动发现并校验全局或本地活跃的 Mux 端点；
4. **检测并新建 CX 项目**：检查 CX Desktop 是否已有当前目录对应的项目；**如不存在则自动新建**（幂等，多次执行 `--init` 不会重复创建）；
5. **展示关键信息**：输出项目根目录、清理记录、Mux PID/端口/端点来源、CX Project ID 与名称、已有会话数、默认模型及可用模型数量。

---

## `cx-send.mjs` 常用命令速查

所有命令在**任意项目根目录**执行均可，默认自动将 `cwd` 设为 `.agentduo` 的上一级目录，默认模型与思考强度为 **`gpt-6.2-sol` / `xhigh`**（可通过 `--model`、`--effort` 或环境变量 `AGENTDUO_MODEL`、`AGENTDUO_EFFORT` 覆盖）：

```bash
# 1. 初始化当前项目（复制 .agentduo 后首次执行）
node .agentduo/src/cx-send.mjs --init

# 2. 检查连通状态与 CX 项目注册状态
node .agentduo/src/cx-send.mjs --status

# 3. 查看可用模型与 CX 项目列表
node .agentduo/src/cx-send.mjs --list-models
node .agentduo/src/cx-send.mjs --list-projects

# 4. 发送新任务（自动确保 CX 项目存在，等待完成并打印结果）
node .agentduo/src/cx-send.mjs \
  --title "[任务] 检查接口边界条件" \
  --prompt "请检查 src/ 下的错误处理逻辑，不要修改文件，给出改进清单。"

# 5. 从 Markdown 文件发送长任务说明
node .agentduo/src/cx-send.mjs \
  --title "[任务] 按规格实现后端模块" \
  --prompt-file docs/TASK_SPEC.md

# 6. 异步派发（立刻返回 threadId，不阻塞等待）
node .agentduo/src/cx-send.mjs --async --json --prompt "运行全部单元测试并汇报结果"

# 7. 在已有会话中续聊 / 追问
node .agentduo/src/cx-send.mjs --thread <threadId> --prompt "把刚才第 2 点补充单元测试"

# 8. 读取已有会话最新结果 / 列出最近会话
node .agentduo/src/cx-send.mjs --read <threadId>
node .agentduo/src/cx-send.mjs --list-threads --limit 10

# 9. 程序化集成（供 AG 或其他 Agent 调用）
node .agentduo/src/cx-send.mjs --json --prompt "回复 OK"
```

---

## 与现有 Windows 自定义代理启动脚本集成

如果你已有自己的 Windows 桌面代理启动脚本（例如 `ChatGPT via Proxy.cmd`），只需在 `start "" "%CHATGPT_ALIAS%" ...` 之前加入以下几行（将路径改为任意一份 `<你的项目>\.agentduo\bin\agentduo-codex-mux.exe`）：

```cmd
set "AGENTDUO_MUX_BIN=<你的项目>\.agentduo\bin\agentduo-codex-mux.exe"
if not exist "%AGENTDUO_MUX_BIN%" goto :launch
for /f "usebackq delims=" %%i in (`powershell -NoProfile -Command "(Get-AppxPackage -Name OpenAI.Codex).InstallLocation"`) do set "CODEX_PKG=%%i"
if not defined CODEX_PKG goto :launch
if not exist "%CODEX_PKG%\app\resources\codex.exe" goto :launch
set "CODEX_CLI_PATH=%AGENTDUO_MUX_BIN%"
set "AGENTDUO_REAL_CODEX_BIN=%CODEX_PKG%\app\resources\codex.exe"

:launch
```

---

## 环境要求与维护

- **系统要求**：
  - **macOS**：macOS、Node.js v20+、Codex Desktop（`/Applications/ChatGPT.app` 或 `/Applications/Codex.app`）。
  - **Windows**：Windows 10/11、Node.js v20+、Codex Desktop（MSIX `OpenAI.Codex` 且启用了 `chatgpt-desktop.exe` 应用执行别名）。
- **PowerShell 执行策略说明**：`cx-send.mjs` 直接使用 `node` 运行；`.agentduo\start-cx.cmd` 调用 `.agentduo\src\start-cx.ps1` 时自带 `-ExecutionPolicy Bypass`，不受系统默认 PowerShell 执行策略限制。
- **如需重新编译 `agentduo-codex-mux.exe`**（一般无需重编）：
  ```cmd
  C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe /nologo /optimize+ /target:exe /out:.agentduo\bin\agentduo-codex-mux.exe .agentduo\src\mux-launcher.cs
  ```
- **安全机制**：
  - 本地 TCP 仅绑定 `127.0.0.1` 随机端口；
  - 每次连接使用 64 位十六进制**一次性轮换 Token**（认证成功后立刻轮换新 Token 并原子覆写端点文件）；
  - `logs/mux.log` 仅记录路由方法、线程 ID 与状态，**不记录 Prompt 正文、代码内容或 Token**；
  - `cx-send.mjs` 默认 `sandbox=danger-full-access`、`approval=never`、`approvalsReviewer=auto_review`（对应 Codex Desktop「完全访问」模式；如需受限沙箱可显式传入 `--sandbox workspace-write --approval on-request --approvals-reviewer auto_review`）。

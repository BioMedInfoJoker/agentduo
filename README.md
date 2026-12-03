# AgentDuo

<p align="center">
  <strong>零依赖、跨项目的本地双 Agent 实时桥接工具包</strong><br/>
  将 <strong>Antigravity (AG)</strong> / 任意 CLI 脚本与 <strong>Codex Desktop (CX)</strong> 实时打通，免重启同步会话与流式执行
</p>

<p align="center">
  <a href="./README.md">中文文档</a> · <a href="./README.en.md">English</a> · <a href="./.agentduo/README.md">便携包详细手册</a> · <a href="./AGENTS.md">双 Agent 协作规范模板</a>
</p>

<p align="center">
  <img alt="Zero Dependencies" src="https://img.shields.io/badge/dependencies-zero-brightgreen" />
  <img alt="Node.js 20+" src="https://img.shields.io/badge/node-%3E%3D20-339933" />
  <img alt="Platform" src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows-blue" />
  <img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-informational" />
</p>

---

## 为什么需要 AgentDuo？

在使用多个 AI Coding Agent 协同完成复杂工程时，常见痛点在于：
- **窗口割裂**：主控 Agent（如 Antigravity）与 Codex Desktop 各自为战，需要手动复制 Prompt、粘贴上下文、来回切屏验收；
- **黑盒 CLI 不可视**：纯命令行调用 Codex 往往与 Codex Desktop UI 割裂，无法在桌面端实时看到流式思考、修改过程与历史会话归组；
- **配置繁琐易污染**：硬编码路径、全局环境变量或第三方依赖让工具很难在不同项目间迁移。

**AgentDuo** 通过轻量级透明 `CODEX_CLI_PATH` JSON-RPC 多路复用器（Mux），让 **Antigravity / 任意脚本** 与 **Codex Desktop UI** 共享同一个本地 `codex app-server` 实例：
- **零 `npm install` 依赖**：仅需系统自带 Node.js 20+ 与已安装的 Codex Desktop；
- **零硬编码路径、跨项目即拷即用**：将 `.agentduo/`（及可选的 `AGENTS.md`）复制到任意新项目根目录即可运行；
- **所见即所得实时同步**：主控 Agent 派发的任务会立刻出现在 Codex Desktop 界面中并流式执行，完成后自动将结构化结果返回主控端。

---

## 实机使用展示

以下 5 组实机截图均提取自真实 macOS 双 Agent 协作录屏（已对本地路径、临时项目名、账号头像、无关工作区及会话 UUID 做隐私脱敏处理）：

### 1. 完整初始化流程：离线自检 → 一键重启挂载就绪

| ① 发送 `@README.md 初始化`，自动检测 `MANUAL_START_CX` 离线并给出挂载指引 | ② 发送 `帮我重启 --restart`，挂载 `agentduo-codex-mux` 并校验 `READY / ONLINE` |
| :---: | :---: |
| ![AgentDuo 首次初始化自检](docs/images/01a-init-check.png) | ![AgentDuo 重启挂载与就绪校验](docs/images/01b-init-ready.png) |

### 2. 双向实时同步与连通性测试

Antigravity 通过 `cx-send.mjs` 发送 `[测试] 连通性测试` 后，右侧 **Codex Desktop** 立即同步出现对应会话并实时流式回复 `OK`，同时 Antigravity 侧拿到包含耗时、状态、配置与回复正文的结构化结果。

![AgentDuo 双向实时同步](docs/images/02-realtime-sync.png)

### 3. 复杂任务分工：AG 规划定案 → CX 实时接收完整工程契约

| ① Antigravity 拆解 5 步编排计划并派发任务给 Codex | ② Codex Desktop 实时收到完整工程规格与分工约定 |
| :---: | :---: |
| ![Antigravity 规划方案与任务派发](docs/images/03a-ag-plan-dispatch.png) | ![Codex Desktop 接收完整工程规格](docs/images/03b-cx-receive-spec.png) |

### 4. 多轮 `--thread` 续聊精修：AG 审图提意见 → CX 同会话修改

| ① Antigravity 巡检源码与五阶段实机截图，定位 5 项精细优化点 | ② Codex Desktop 在同一会话中收到 5 点修改意见并立即动工精修 |
| :---: | :---: |
| ![Antigravity 审图给出五项修改意见](docs/images/04a-ag-review-feedback.png) | ![Codex Desktop 续聊接收意见并执行修改](docs/images/04b-cx-apply-fixes.png) |

### 5. 端到端交付与双端最终验收实表

Codex Desktop 完成第二轮精修、重新打包并跑通单元测试与浏览器校验后汇报结果，Antigravity 同步核验各项指标并完成最终文档交付，双窗实测数据一一对应。

![双 Agent 交付与验收实录](docs/images/05-dual-agent-delivery.png)

---

## 核心特性

- **免重启实时同步**：通过透明 `CODEX_CLI_PATH` JSON-RPC Mux 与 Codex Desktop 共享同一个 `app-server`，新派发会话与流式回复实时显示在桌面界面中。
- **`stateDir` 全自动自适应**：`codex-mux.mjs` 与 `cx-send.mjs` 基于自身路径动态解析 `.agentduo` 目录与项目根目录（`cwd`）。即使从旧项目连带拷贝了 `mux-endpoint.json` 或 `logs/`，也会自动识别归属不匹配并安全跳过/清理。
- **CX 项目自动检测与创建**：运行 `--init` 或首次派发任务时，自动通过 `project/list` 与 `project/create` 绑定当前目录对应的 Codex 项目，并将新会话归类到该项目下。
- **跨平台一键启动与重启**：同时支持 **macOS**（`start-cx.sh --restart` + POSIX 启动器）与 **Windows**（`start-cx.cmd --restart` + `start-cx.ps1` 一次性交互式计划任务脱离拉起 + 原生 C# 轻量启动器，附源码可重编），Windows 也可直接从终端或 AI Agent 一键拉起并等待 Mux 就绪。
- **进程级挂载、零系统污染**：不修改系统全局环境变量，不修改 Codex Desktop 安装包；停用时普通启动 Codex Desktop 即可完全恢复。
- **结构化 `--json` 输出**：原生支持供 AI Agent 或自动化流水线解析的结构化 JSON 返回（`threadId`、`turnId`、`projectId`、`status`、`elapsedMs`、`reply` 等）。

---

## 工作原理

```mermaid
flowchart LR
    UI["Codex Desktop UI"] <-- "stdio NDJSON" --> Launcher["agentduo-codex-mux\n(macOS sh / Windows exe)"]
    Launcher <-- "stdio" --> Mux["codex-mux.mjs\n透明 JSON-RPC 多路复用器"]
    Mux <-- "stdio NDJSON" --> Real["真实 codex app-server"]
    AG["Antigravity / 任意脚本\ncx-send.mjs"] <-- "127.0.0.1:PORT\n一次性轮换 Token + NDJSON" --> Mux
```

1. 启动脚本在**当前启动进程环境变量**中设置 `CODEX_CLI_PATH` 指向 `.agentduo/bin/agentduo-codex-mux`（Windows 为 `.exe`），同时将 `AGENTDUO_REAL_CODEX_BIN` 指向原始 `codex` 可执行文件。
2. Codex Desktop 拉起 `app-server` 时，透明经由 `codex-mux.mjs` 转发全部 stdio JSON-RPC 流量；`codex-mux.mjs` 同步在 `127.0.0.1` 随机端口开启本地 IPC 服务，并将端口与 64 位十六进制一次性 Token 写入本地与全局端点文件（`~/.agentduo/mux-endpoint.json`）。
3. `cx-send.mjs` 自动发现活跃端点、完成一次性 Token 认证（认证后 Mux 立即轮换新 Token），通过同一 `app-server` 发起 `project/*`、`thread/*`、`turn/start` 等请求，因此所有任务在 Codex Desktop UI 中实时可见。

---

## 环境要求

| 平台 | 环境要求 |
| :--- | :--- |
| **macOS** | macOS、Node.js v20+、已安装 Codex Desktop（`/Applications/ChatGPT.app` 或 `/Applications/Codex.app`） |
| **Windows** | Windows 10/11、Node.js v20+、已安装 Codex Desktop（MSIX `OpenAI.Codex` 且启用 `chatgpt-desktop.exe` 应用执行别名） |

---

## 快速上手（3 步）

### 第一步：复制到你的项目

克隆本仓库（或下载 ZIP），将 `.agentduo/` 目录复制到目标项目根目录；如果你希望 Antigravity 自动按双 Agent 分工调度 Codex，建议一并复制 `AGENTS.md`：

```bash
git clone https://github.com/BioMedInfoJoker/agentduo.git
cp -r agentduo/.agentduo agentduo/AGENTS.md /path/to/your-project/
cd /path/to/your-project
```

> **Windows (PowerShell)**：直接复制 `.agentduo` 文件夹和 `AGENTS.md` 到项目根目录即可。

### 第二步：以 Mux 模式启动 Codex Desktop

> 若本机 Codex Desktop **已经**通过 AgentDuo Mux 启动，切到其他新项目时**无需重启 Codex Desktop**，直接进入第三步即可！

- **macOS**：
  ```bash
  # 若 Codex Desktop 已在普通模式下运行，可加 --restart 自动退出并重拉
  .agentduo/start-cx.sh --restart
  ```
- **Windows**：
  1. （可选）如需代理，将 `.agentduo/proxy.env.cmd.example` 复制为 `.agentduo/proxy.env.cmd` 并修改端口；
  2. 在终端运行（或直接让 Agent 执行）：
     ```cmd
     :: 首次启动
     .agentduo\start-cx.cmd

     :: 若 Codex Desktop 已在普通模式下运行（含托盘实例），加 --restart 自动退出并重拉
     .agentduo\start-cx.cmd --restart
     ```
     > Windows 版内置 `src/start-cx.ps1`，默认通过一次性交互式计划任务（启动后立即自动注销）脱离 Agent 进程树拉起 MSIX 桌面应用并等待 Mux `ONLINE`。支持 `--no-wait`、`--wait-timeout <秒>`、`--no-detach`；若受系统策略限制无法使用计划任务，可先彻底退出旧 CX 后手动双击 `.agentduo\start-cx.cmd`。

### 第三步：初始化项目并派发任务

在目标项目根目录执行初始化与连通性验证：

```bash
# 1. 初始化当前项目（自动适配目录、清理旧快照、绑定 CX 项目）
node .agentduo/src/cx-send.mjs --init

# 2. 查看实时桥接状态
node .agentduo/src/cx-send.mjs --status

# 3. 发送第一条连通性测试消息
node .agentduo/src/cx-send.mjs \
  --title "[测试] 连通性测试" \
  --prompt "这是一条 AgentDuo 连通性测试消息，请不要修改任何文件，直接回复 OK。"
```

若一切正常，Codex Desktop 中将实时出现 `[测试] 连通性测试` 会话并回复 `OK`，终端也会同步输出完整结果。

> **提示**：如果是首次将某个新目录接入 Codex Desktop，如左侧「项目」栏中尚未展示该文件夹，可在 Codex Desktop 侧边栏手动添加一次该目录，后续所有派发会话会自动归组到该项目下。

---

## `cx-send.mjs` 常用命令速查

所有命令均在目标项目根目录运行，默认 `cwd` 自动指向 `.agentduo/` 的上一级目录。

### 状态与查询

```bash
# 初始化当前项目（可附加 --project-name "MyApp" / --json / --keep-logs）
node .agentduo/src/cx-send.mjs --init

# 查看 Mux 连接状态、默认模型与项目注册信息
node .agentduo/src/cx-send.mjs --status

# 列出可用模型 / CX 项目 / 最近会话
node .agentduo/src/cx-send.mjs --list-models
node .agentduo/src/cx-send.mjs --list-projects
node .agentduo/src/cx-send.mjs --list-threads --limit 10

# 读取指定会话的最新回复与状态
node .agentduo/src/cx-send.mjs --read <threadId>
```

### 派发任务与续聊

```bash
# 同步派发简短任务（等待完成并打印回复）
node .agentduo/src/cx-send.mjs \
  --title "[任务] 检查接口边界条件" \
  --prompt "请检查 src/ 下的错误处理逻辑，不要修改文件，给出改进清单。"

# 从 Markdown 规格文档派发长任务（推荐复杂需求）
node .agentduo/src/cx-send.mjs \
  --title "[任务] 实现数据管道模块" \
  --prompt-file docs/TASK_SPEC.md

# 从标准输入读取 Prompt
cat docs/TASK_SPEC.md | node .agentduo/src/cx-send.mjs --title "[任务] 管道评审" --prompt -

# 异步派发（立即返回 threadId/turnId，不阻塞等待）
node .agentduo/src/cx-send.mjs --async --json --prompt "运行全部单元测试并汇报结果"

# 在同一会话中续聊 / 追问 / 回归修复
node .agentduo/src/cx-send.mjs --thread <threadId> --prompt "请为刚才第 2 点补充单元测试"
```

### 常用参数与环境变量

| CLI 参数 | 环境变量 | 默认值 | 说明 |
| :--- | :--- | :--- | :--- |
| `--model <id>` | `AGENTDUO_MODEL` | `gpt-6.2-sol` | 指定模型 ID（先用 `--list-models` 查看本机可用模型） |
| `--effort <level>` | `AGENTDUO_EFFORT` | `xhigh` | 推理强度，如 `low` / `medium` / `high` / `xhigh` / `max` |
| `--sandbox <mode>` | `AGENTDUO_SANDBOX` | `danger-full-access` | 沙箱模式：`danger-full-access` / `workspace-write` / `read-only` |
| `--approval <policy>` | `AGENTDUO_APPROVAL` | `never` | 审批策略：`never` / `on-request` / `untrusted` / `on-failure` |
| `--approvals-reviewer <who>` | `AGENTDUO_APPROVALS_REVIEWER` | `auto_review` | 审批人：`auto_review` / `user` / `guardian_subagent` |
| `--timeout <seconds>` | — | `300` | 同步等待任务完成的最大超时秒数 |
| `--cwd <path>` | — | `.agentduo` 上级目录 | 显式覆盖任务工作目录 |
| `--endpoint <path>` | `AGENTDUO_ENDPOINT` | 自动发现 | 显式指定 `mux-endpoint.json` 路径 |
| `--no-auto-project` | — | 关闭（默认自动建项） | 派发任务时不自动在 CX 中创建缺失项目 |
| `--json` | — | 关闭 | 仅输出结构化 JSON，便于 Agent/脚本解析 |

> **如何切换为受限沙箱模式？**  
> 如果希望 Codex 仅能写入当前工作区并由自动审阅器审批，可显式传入或通过环境变量配置：
> ```bash
> node .agentduo/src/cx-send.mjs \
>   --sandbox workspace-write \
>   --approval on-request \
>   --approvals-reviewer auto_review \
>   --prompt "你的任务说明"
> ```

> **如何更换默认模型？**  
> 如果你的账号模型列表与默认值不同，可先执行 `node .agentduo/src/cx-send.mjs --list-models` 查看可用 ID，然后通过 `AGENTDUO_MODEL=<model-id>` 或 `--model <model-id>` 指定（也可直接修改 `.agentduo/src/cx-send.mjs` 顶部的 `DEFAULT_MODEL` 与 `DEFAULT_EFFORT`）。

---

## 配合 `AGENTS.md` 实现双 Agent 协作

本仓库根目录自带开箱即用的 [`AGENTS.md`](./AGENTS.md) 协作规范模板。将其放入项目根目录后，主控 Agent（Antigravity）即可自动识别并遵循以下分工：

- **Antigravity (`ag`)**：任务编排、进度调度、视觉 UI/UX 设计、科研绘图、文档与报告写作、最终验收；
- **Codex (`cx`)**：后端开发、算法/数据处理计算、Debug 排障、依赖与环境维护、自动化测试、本机桌面与软件操作；
- **契约先行 & `cwd` 一致**：先写好规格文档，再通过 `--prompt-file` 派发给 Codex 实施，同一任务用 `--thread <threadId>` 持续回归验证。

你可以根据自己的团队或项目偏好自由定制 `AGENTS.md` 中的分工条目与默认模型。

---

## 安全机制

- **仅限本机回环**：Mux IPC 仅绑定 `127.0.0.1` 随机端口，不对外网或局域网暴露；
- **一次性轮换 Token**：使用 256-bit（64 位十六进制）随机 Token 并通过 `timingSafeEqual` 校验；每次认证成功后立即轮换新 Token 并原子覆写端点文件，防止重放；
- **端点文件权限最小化**：`mux-endpoint.json` 与 `logs/mux.log` 均以 `0600` 权限写入；
- **脱敏路由日志**：`logs/mux.log` 仅记录时间戳、路由方向、方法名、线程 ID 与状态，**严禁记录 Prompt 正文、代码内容或认证 Token**；
- **Git 安全忽略**：`.gitignore` 与 `.agentduo/.gitignore` 默认忽略 `mux-endpoint.json`、`logs/`、`proxy.env.cmd` 等运行态与本地代理文件，避免误提交。

---

## 常见问题排查（FAQ）

<details>
<summary><strong>1. 运行 <code>--init</code> 提示 <code>MUX OFFLINE</code> / <code>START_CX</code>？</strong></summary>

说明本机 Codex Desktop 未运行，或不是通过 AgentDuo 启动脚本拉起的：
- **macOS**：运行 `.agentduo/start-cx.sh --restart`，等待 Codex Desktop 窗口完全加载后再重试 `node .agentduo/src/cx-send.mjs --init`。
- **Windows**：直接运行 `.agentduo\start-cx.cmd --restart`（脚本会自动关闭旧实例、通过一次性交互式计划任务脱离拉起并等待 Mux 就绪），随后重试 `node .agentduo/src/cx-send.mjs --init`；若受策略限制无法创建计划任务，可彻底退出旧 CX 后手动双击 `.agentduo\start-cx.cmd`。
</details>

<details>
<summary><strong>2. macOS 提示找不到 <code>ChatGPT.app</code> / <code>Codex.app</code> 或找不到 <code>node</code>？</strong></summary>

可通过环境变量显式指定路径后再运行启动脚本：
```bash
AGENTDUO_CX_APP="/path/to/ChatGPT.app" AGENTDUO_NODE_BIN="$(which node)" .agentduo/start-cx.sh --restart
```
</details>

<details>
<summary><strong>3. Windows 如何集成到自己原有的代理启动脚本？</strong></summary>

参考 [`.agentduo/README.md`](./.agentduo/README.md) 中的「与现有自定义启动脚本集成」一节，或直接复制 `.agentduo/proxy.env.cmd.example` 为 `.agentduo/proxy.env.cmd` 后修改代理地址；也支持单次环境变量 `set AGENTDUO_PROXY=http://127.0.0.1:7890`。
</details>

<details>
<summary><strong>4. 从旧项目复制 <code>.agentduo/</code> 到新项目时忘记删掉旧的 <code>mux-endpoint.json</code>？</strong></summary>

无需手工处理。执行 `node .agentduo/src/cx-send.mjs --init` 时，脚本会自动检测本地端点文件中的 `stateDir` 归属并清理跨项目遗留的快照与旧日志，同时无缝回退到全局活跃端点 `~/.agentduo/mux-endpoint.json`。
</details>

<details>
<summary><strong>5. 需要自行重新编译 Windows 启动器 <code>agentduo-codex-mux.exe</code>？</strong></summary>

仓库中已内置编译好的二进制文件与完整 C# 源码 `.agentduo/src/mux-launcher.cs`。如需自行审计后重编（无需安装 Visual Studio，使用系统自带 .NET Framework `csc.exe` 即可）：
```cmd
C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe /nologo /optimize+ /target:exe /out:.agentduo\bin\agentduo-codex-mux.exe .agentduo\src\mux-launcher.cs
```
</details>

---

## 仓库目录结构

```text
agentduo/
├── .agentduo/                     # 便携实时桥接包（直接复制到目标项目根目录）
│   ├── .gitignore                 # 忽略运行态端点、日志与本地代理配置
│   ├── README.md                  # 便携包内嵌详细手册
│   ├── start-cx.sh                # macOS 便携启动/重启脚本（支持 --restart）
│   ├── start-cx.cmd               # Windows 便携启动/重启入口（支持 --restart 与 proxy.env.cmd）
│   ├── proxy.env.cmd.example      # Windows 可选本地代理配置模板
│   ├── bin/
│   │   ├── agentduo-codex-mux     # macOS/POSIX 轻量启动器
│   │   └── agentduo-codex-mux.exe # Windows 原生 C# 轻量启动器
│   └── src/
│       ├── codex-mux.mjs          # 透明 stdio JSON-RPC 多路复用器
│       ├── cx-send.mjs            # 跨项目通用任务调度 CLI
│       ├── mux-launcher.cs        # Windows 启动器源码
│       └── start-cx.ps1           # Windows 脱离式启动/重启实现（Task Scheduler + 就绪等待）
├── docs/
│   └── images/                    # 脱敏后的实机协作截图
├── AGENTS.md                      # 开箱即用的双 Agent 协作规范模板
├── README.md                      # 中文主文档
├── README.en.md                   # English documentation
├── LICENSE                        # MIT License
└── .gitignore
```

---

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源，欢迎提 Issue 与 PR 一起完善多 Agent 本地协同体验。

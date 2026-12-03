## 双 Agent 协作规范

本项目由 **Antigravity (`ag`)** 与 **Codex (`cx`)** 协同完成，双方均需遵守以下分工与约束：

- **角色分工**
  - **Antigravity (`ag`)**：任务编排、进度调度与最终验收；视觉设计（前端 UI/UX）；R 语言科研绘图（统计可视化与论文/报告级图表）；全部写作（报告、论文、`README.md` 及各类文档）。
  - **Codex (`cx`)**：默认配置 `--model gpt-6.2-sol --effort xhigh`；后端开发与 Python/R 语言计算（数据处理、建模、算法脚本）；Debug 排障（修复）、依赖安装、环境维护与自动化测试；本机桌面与软件操作（电脑使用、应用操控、软件自动化与常规系统操作）。
- **协作原则**
  - **契约先行**：编码前先明确接口与数据契约（路径、字段、类型、格式与验收标准）；契约变更须先同步确认。
  - **`cwd` 一致**：双方统一以当前项目根目录（`.agentduo/` 上一级目录）作为 `cwd`，禁止越界读写外部路径。
  - **安全权限一致**：调用 `cx` 默认保持 `--sandbox danger-full-access` 与 `--approval never`（即 Codex Desktop「完全访问」模式，若切换为 `--approval on-request` 可配合 `--approvals-reviewer auto_review` 自动审批），严禁静默泄露凭据/Token。
  - **交付可验证**：各司其职，改动需附带文件清单、运行命令及测试或产物结果。
- **调度命令（`.agentduo`）**
  ```cmd
  :: 环境初始化 / 状态检查（若提示 START_CX / MUX OFFLINE，可运行 start-cx.sh --restart 或 start-cx.cmd --restart）
  node .agentduo/src/cx-send.mjs --init
  node .agentduo/src/cx-send.mjs --status
  
  :: 派发任务（默认 gpt-6.2-sol / xhigh / danger-full-access / never / auto_review）
  node .agentduo/src/cx-send.mjs --title "[任务] <标题>" --prompt-file <spec.md>
  
  :: 同一任务续聊 / 回归
  node .agentduo/src/cx-send.mjs --thread <threadId> --prompt "<补充说明>"
  ```

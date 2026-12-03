#!/usr/bin/env node
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import { existsSync, realpathSync, rmSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createConnection } from "node:net";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

function canonicalPath(targetPath) {
  const abs = resolve(targetPath);
  try {
    return realpathSync.native(abs);
  } catch {
    return abs;
  }
}

function normalizePathKey(targetPath) {
  if (typeof targetPath !== "string" || !targetPath.trim()) return "";
  let cleaned = resolve(targetPath).replace(/^\\\\\?\\/, "").replace(/[\\/]+$/, "");
  if (/^[a-zA-Z]:$/.test(cleaned)) cleaned += "\\";
  return process.platform === "win32" ? cleaned.toLowerCase() : cleaned;
}

// Portable layout: <project>/.agentduo/src/cx-send.mjs
const stateDir = canonicalPath(fileURLToPath(new URL("..", import.meta.url)));
const defaultCwd = canonicalPath(resolve(stateDir, ".."));
const DEFAULT_MODEL = "gpt-6.2-sol";
const DEFAULT_EFFORT = "xhigh";
const DEFAULT_SANDBOX = "danger-full-access";
const DEFAULT_APPROVAL = "never";
const DEFAULT_APPROVALS_REVIEWER = "auto_review";

function printHelp() {
  process.stdout.write(`AgentDuo Portable Codex Bridge CLI

Usage:
  node .agentduo/src/cx-send.mjs --init [--project-name <name>]
  node .agentduo/src/cx-send.mjs --prompt "任务内容" [options]
  node .agentduo/src/cx-send.mjs --status
  node .agentduo/src/cx-send.mjs --list-models
  node .agentduo/src/cx-send.mjs --list-projects
  node .agentduo/src/cx-send.mjs --list-threads [--limit 10]
  node .agentduo/src/cx-send.mjs --read <threadId>

Task options:
  --prompt <text>         Prompt text to send (use "-" to read from stdin)
  --prompt-file <path>    Read prompt text from a UTF-8 file
  --title <text>          Thread title (new thread only)
  --thread <threadId>     Resume and continue an existing thread
  --cwd <path>            Working directory (default: parent of .agentduo)
  --project-name <name>   CX project name when auto-creating (default: folder name)
  --no-auto-project       Do not auto-create a missing CX project on thread/start
  --model <id>            Model override (default: ${DEFAULT_MODEL}, env: AGENTDUO_MODEL)
  --effort <level>        Reasoning effort (default: ${DEFAULT_EFFORT}, env: AGENTDUO_EFFORT), e.g. low|medium|high|xhigh|max|ultra
  --sandbox <mode>            danger-full-access (default) | workspace-write | read-only (env: AGENTDUO_SANDBOX)
  --approval <policy>         never (default) | on-request | untrusted | on-failure (env: AGENTDUO_APPROVAL)
  --approvals-reviewer <who>  auto_review (default, 帮我批准) | user | guardian_subagent (env: AGENTDUO_APPROVALS_REVIEWER)
  --async                 Return immediately after turn/start without waiting
  --timeout <seconds>     Max wait time for completion (default: 300)

Utility options:
  --init                  Initialize .agentduo in this project (adapt stateDir, clean stale
                          copied runtime files, ensure app-server project exists, print
                          status and Desktop sidebar setup reminder)
  --keep-logs             With --init, keep existing local logs/ directory
  --status                Check Mux endpoint, stateDir adaptation, and CX project status
  --list-models           List available Codex models
  --list-projects         List Codex Desktop projects
  --list-threads          List recent threads
  --limit <n>             Limit for --list-threads (default: 10)
  --read <threadId>       Read thread status and latest reply
  --endpoint <path>       Explicit mux-endpoint.json path (env: AGENTDUO_ENDPOINT)
  --json                  Emit structured JSON only (for agent/script automation)
  -h, --help              Show this help
`);
}

function parseArgs(argv) {
  const opts = {
    cwd: defaultCwd,
    model: process.env.AGENTDUO_MODEL || DEFAULT_MODEL,
    effort: process.env.AGENTDUO_EFFORT || DEFAULT_EFFORT,
    title: process.env.AGENTDUO_TITLE || undefined,
    projectName: process.env.AGENTDUO_PROJECT_NAME || undefined,
    sandbox: process.env.AGENTDUO_SANDBOX || DEFAULT_SANDBOX,
    approval: process.env.AGENTDUO_APPROVAL || DEFAULT_APPROVAL,
    approvalsReviewer: process.env.AGENTDUO_APPROVALS_REVIEWER || DEFAULT_APPROVALS_REVIEWER,
    timeoutSec: 300,
    limit: 10,
    async: false,
    json: false,
    init: false,
    keepLogs: false,
    autoProject: true,
    status: false,
    listModels: false,
    listProjects: false,
    listThreads: false,
    help: false,
  };

  const needValue = (i, flag) => {
    if (i + 1 >= argv.length) throw new Error(`Missing value for ${flag}`);
    return argv[i + 1];
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    switch (arg) {
      case "-h":
      case "--help":
        opts.help = true;
        break;
      case "--init":
        opts.init = true;
        break;
      case "--keep-logs":
        opts.keepLogs = true;
        break;
      case "--project-name":
        opts.projectName = needValue(i++, arg);
        break;
      case "--no-auto-project":
        opts.autoProject = false;
        break;
      case "--prompt":
        opts.prompt = needValue(i++, arg);
        break;
      case "--prompt-file":
        opts.promptFile = needValue(i++, arg);
        break;
      case "--title":
        opts.title = needValue(i++, arg);
        break;
      case "--thread":
        opts.thread = needValue(i++, arg);
        break;
      case "--cwd":
        opts.cwd = canonicalPath(needValue(i++, arg));
        break;
      case "--model":
        opts.model = needValue(i++, arg);
        break;
      case "--effort":
        opts.effort = needValue(i++, arg);
        break;
      case "--sandbox":
        opts.sandbox = needValue(i++, arg);
        break;
      case "--approval":
        opts.approval = needValue(i++, arg);
        break;
      case "--approvals-reviewer":
        opts.approvalsReviewer = needValue(i++, arg);
        break;
      case "--timeout":
        opts.timeoutSec = Number(needValue(i++, arg));
        if (!Number.isFinite(opts.timeoutSec) || opts.timeoutSec <= 0) {
          throw new Error("--timeout must be a positive number");
        }
        break;
      case "--limit":
        opts.limit = Number(needValue(i++, arg));
        if (!Number.isInteger(opts.limit) || opts.limit <= 0) {
          throw new Error("--limit must be a positive integer");
        }
        break;
      case "--read":
        opts.readThread = needValue(i++, arg);
        break;
      case "--endpoint":
        opts.endpoint = resolve(needValue(i++, arg));
        break;
      case "--async":
        opts.async = true;
        break;
      case "--json":
        opts.json = true;
        break;
      case "--status":
        opts.status = true;
        break;
      case "--list-models":
        opts.listModels = true;
        break;
      case "--list-projects":
        opts.listProjects = true;
        break;
      case "--list-threads":
        opts.listThreads = true;
        break;
      default:
        throw new Error(`Unknown option: ${arg}`);
    }
  }
  return opts;
}

function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

async function readEndpointFile(candidatePath) {
  const data = JSON.parse(await readFile(candidatePath, "utf8"));
  const valid = Number.isInteger(data.port) && data.port >= 1 && data.port <= 65_535 &&
    typeof data.token === "string" && /^[0-9a-f]{64}$/.test(data.token);
  const alive = valid && isProcessAlive(data.pid);
  const ownerStateDir = typeof data.stateDir === "string" && data.stateDir.trim()
    ? canonicalPath(data.stateDir)
    : undefined;
  return { data, valid, alive, ownerStateDir };
}

async function cleanupForeignRuntimeFiles(keepLogs) {
  const cleaned = [];
  const localEndpointPath = join(stateDir, "mux-endpoint.json");
  const localLogsDir = join(stateDir, "logs");
  const localStateKey = normalizePathKey(stateDir);
  let foreignCopied = false;
  let localMuxAlive = false;

  if (existsSync(localEndpointPath)) {
    try {
      const info = await readEndpointFile(localEndpointPath);
      const isForeign = Boolean(info.ownerStateDir) &&
        normalizePathKey(info.ownerStateDir) !== localStateKey;
      if (isForeign) {
        foreignCopied = true;
        rmSync(localEndpointPath, { force: true });
        cleaned.push({
          path: localEndpointPath,
          reason: "foreign-stateDir",
          fromStateDir: info.ownerStateDir,
        });
      } else if (!info.valid || !info.alive) {
        rmSync(localEndpointPath, { force: true });
        cleaned.push({
          path: localEndpointPath,
          reason: info.valid ? "stale-dead-pid" : "invalid-endpoint",
          pid: info.data?.pid,
        });
      } else {
        localMuxAlive = true;
      }
    } catch {
      rmSync(localEndpointPath, { force: true });
      cleaned.push({
        path: localEndpointPath,
        reason: "unreadable-endpoint",
      });
    }
  }

  if (!keepLogs && !localMuxAlive && foreignCopied && existsSync(localLogsDir)) {
    rmSync(localLogsDir, { recursive: true, force: true });
    cleaned.push({
      path: localLogsDir,
      reason: "copied-with-foreign-endpoint",
    });
  }

  return { cleaned, foreignCopied, localMuxAlive };
}

async function resolveEndpoints(explicitPath) {
  const candidates = [];
  const addCandidate = (p, source) => {
    if (!p) return;
    const normalized = resolve(p);
    const key = normalizePathKey(normalized);
    if (!candidates.some((c) => normalizePathKey(c.path) === key)) {
      candidates.push({ path: normalized, source });
    }
  };

  addCandidate(explicitPath, "explicit");
  addCandidate(process.env.AGENTDUO_ENDPOINT, "env");
  addCandidate(join(stateDir, "mux-endpoint.json"), "local");
  addCandidate(join(homedir(), ".agentduo", "mux-endpoint.json"), "global");

  const localStateKey = normalizePathKey(stateDir);
  const inspected = [];
  const usable = [];
  const skippedForeign = [];

  for (let i = 0; i < candidates.length; i++) {
    const { path: candidate, source } = candidates[i];
    if (!existsSync(candidate)) continue;
    try {
      const { data, valid, alive, ownerStateDir } = await readEndpointFile(candidate);
      const isForeignLocal = source === "local" &&
        Boolean(ownerStateDir) &&
        normalizePathKey(ownerStateDir) !== localStateKey;

      if (isForeignLocal) {
        const entry = {
          path: candidate,
          source,
          pid: data.pid,
          port: data.port,
          alive,
          valid,
          ownerStateDir,
          skippedReason: "foreign-stateDir",
        };
        inspected.push(entry);
        skippedForeign.push(entry);
        // Fallback to the origin stateDir's live endpoint if global endpoint is disabled.
        addCandidate(join(ownerStateDir, "mux-endpoint.json"), "foreign-origin");
        continue;
      }

      const entry = {
        path: candidate,
        source,
        pid: data.pid,
        port: data.port,
        alive,
        valid,
        ownerStateDir,
      };
      inspected.push(entry);
      if (alive) {
        usable.push({ path: candidate, source, data, ownerStateDir });
      }
    } catch {
      inspected.push({ path: candidate, source, alive: false, valid: false });
    }
  }

  if (usable.length === 0) {
    const detail = inspected.length > 0
      ? inspected.map((item) => {
        const extra = item.skippedReason ? `, skipped=${item.skippedReason}` : "";
        return `${item.path} (pid=${item.pid ?? "?"}, alive=${item.alive}${extra})`;
      }).join("; ")
      : candidates.map((c) => c.path).join(", ");
    const startHint = process.platform === "darwin" ? ".agentduo/start-cx.sh" : ".agentduo/start-cx.cmd";
    throw new Error(
      `No active AgentDuo Mux endpoint found. Start Codex Desktop via ${startHint} first. Checked: ${detail}`,
    );
  }

  return { usable, inspected, skippedForeign };
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

async function connectMux(endpointInfo, onNotice) {
  const { port, token, pid } = endpointInfo.data;
  const socket = createConnection({ host: "127.0.0.1", port });
  const pending = new Map();
  let nextId = 0;
  let stopped;
  let finishAuth;

  const stop = (error) => {
    stopped ||= error;
    finishAuth?.(stopped);
    for (const { reject } of pending.values()) reject(stopped);
  };

  socket.on("error", stop);
  socket.on("close", () => stop(new Error("Mux IPC closed")));
  await once(socket, "connect", { signal: AbortSignal.timeout(5_000) });

  const send = (frame) => {
    if (stopped) throw stopped;
    socket.write(JSON.stringify(frame) + "\n");
  };

  const lines = createInterface({ input: socket, crlfDelay: Infinity, terminal: false });
  lines.on("line", (line) => {
    if (!line.trim()) return;
    try {
      const frame = JSON.parse(line);
      if (frame.type === "authenticated") {
        finishAuth?.();
      } else if (frame.method && Object.hasOwn(frame, "id")) {
        send({
          id: frame.id,
          error: {
            code: -32000,
            message: "cx-send CLI does not interactively approve server requests; approve via MCP or use --approval never",
          },
        });
        onNotice?.(frame);
      } else if (frame.method) {
        onNotice?.(frame);
      } else {
        const entry = pending.get(frame.id);
        if (!entry) return;
        if (frame.error) entry.reject(new Error(`${entry.method}: ${frame.error.message}`));
        else entry.resolve(frame.result);
      }
    } catch (error) {
      stop(error);
    }
  });

  await new Promise((resolveAuth, rejectAuth) => {
    const timer = setTimeout(() => {
      finishAuth = undefined;
      rejectAuth(new Error("Timed out: mux authentication"));
    }, 5_000);
    finishAuth = (err) => {
      clearTimeout(timer);
      finishAuth = undefined;
      if (err) rejectAuth(err);
      else resolveAuth();
    };
    send({ type: "auth", token });
  });

  const request = async (method, params, timeoutMs = 35_000) => {
    const id = ++nextId;
    const { promise, resolve: res, reject: rej } = Promise.withResolvers();
    const timer = setTimeout(() => rej(new Error(`Timed out: ${method}`)), timeoutMs);
    pending.set(id, { resolve: res, reject: rej, method });
    try {
      send({ id, method, params });
      return await promise;
    } finally {
      clearTimeout(timer);
      pending.delete(id);
    }
  };

  await request("initialize", {
    clientInfo: { name: "agentduo-cx-send", title: "AgentDuo Portable CLI", version: "1.1.0" },
    capabilities: null,
  });
  send({ method: "initialized" });

  return {
    pid,
    port,
    endpointPath: endpointInfo.path,
    endpointSource: endpointInfo.source,
    ownerStateDir: endpointInfo.ownerStateDir,
    startedAt: endpointInfo.data.startedAt,
    request,
    close() {
      lines.close();
      socket.destroy();
    },
  };
}

async function connectAvailableMux(resolved, onNotice) {
  let lastError;
  for (const candidate of resolved.usable) {
    for (let attempt = 0; attempt < 2; attempt++) {
      let current = candidate;
      if (attempt > 0) {
        try {
          const refreshed = await readEndpointFile(candidate.path);
          if (!refreshed.alive) break;
          current = { ...candidate, data: refreshed.data, ownerStateDir: refreshed.ownerStateDir };
        } catch {
          break;
        }
      }
      try {
        return await connectMux(current, onNotice);
      } catch (error) {
        lastError = error;
      }
    }
  }
  throw lastError ?? new Error("Failed to connect to any active AgentDuo Mux endpoint");
}

async function listAllProjects(client) {
  const all = [];
  let cursor = null;
  for (let page = 0; page < 20; page++) {
    const res = await client.request("project/list", {
      limit: 100,
      ...(cursor ? { cursor } : {}),
    });
    const batch = Array.isArray(res?.data) ? res.data : [];
    all.push(...batch);
    cursor = res?.nextCursor ?? null;
    if (!cursor || batch.length === 0) break;
  }
  return all;
}

function findProjectForCwd(projects, cwd) {
  const targetKey = normalizePathKey(cwd);
  const matches = projects.filter((project) =>
    Array.isArray(project?.roots) &&
    project.roots.some((root) => normalizePathKey(root?.path) === targetKey),
  );
  if (matches.length === 0) return undefined;
  matches.sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  return matches[0];
}

async function inspectProject(client, cwd) {
  try {
    const projects = await listAllProjects(client);
    const matched = findProjectForCwd(projects, cwd);
    return {
      supported: true,
      existed: Boolean(matched),
      created: false,
      project: matched ?? null,
      totalProjects: projects.length,
    };
  } catch (error) {
    return {
      supported: false,
      existed: false,
      created: false,
      project: null,
      error: error.message,
    };
  }
}

async function ensureProject(client, cwd, projectName) {
  const status = await inspectProject(client, cwd);
  if (!status.supported || status.existed) return status;

  const targetPath = canonicalPath(cwd);
  const name = (projectName && projectName.trim()) || basename(targetPath) || targetPath;
  const baseIdempotencyKey = `agentduo-project:${createHash("sha256")
    .update(normalizePathKey(targetPath))
    .digest("hex")
    .slice(0, 32)}`;

  const createWithKey = (idempotencyKey) => client.request("project/create", {
    name,
    roots: [{ path: targetPath }],
    metadata: {},
    idempotencyKey,
  });

  try {
    let res;
    try {
      res = await createWithKey(baseIdempotencyKey);
    } catch (error) {
      if (!/idempotency key refers to deleted project/i.test(error?.message || "")) {
        throw error;
      }
      const freshKey = `${baseIdempotencyKey}:${Date.now()}-${randomBytes(4).toString("hex")}`;
      res = await createWithKey(freshKey);
    }
    return {
      supported: true,
      existed: false,
      created: true,
      project: res?.project ?? null,
      totalProjects: (status.totalProjects ?? 0) + 1,
    };
  } catch (error) {
    return {
      supported: false,
      existed: false,
      created: false,
      project: null,
      error: error.message,
    };
  }
}

function deriveTitle(prompt) {
  const firstLine = prompt.trim().split(/\r?\n/, 1)[0].trim();
  const compact = firstLine.length > 42 ? `${firstLine.slice(0, 42)}...` : firstLine;
  return `[AgentDuo] ${compact || "Task"}`;
}

function extractLatestReply(thread, turnId) {
  const turns = Array.isArray(thread?.turns) ? thread.turns : [];
  const targetTurn = turnId ? turns.find((t) => t.id === turnId) : turns.at(-1);
  if (!targetTurn) return { turn: undefined, reply: "" };
  const reply = (targetTurn.items || [])
    .filter((item) => item.type === "agentMessage" && typeof item.text === "string")
    .map((item) => item.text)
    .join("\n\n");
  return { turn: targetTurn, reply };
}

function emit(opts, payload, humanLines) {
  if (opts.json) {
    process.stdout.write(JSON.stringify(payload, null, 2) + "\n");
  } else {
    process.stdout.write(humanLines.join("\n") + "\n");
  }
}

async function runInit(opts) {
  const cleanup = await cleanupForeignRuntimeFiles(opts.keepLogs);
  const desktopProjectReminder = `如果 Codex Desktop 左侧「项目」中尚无此目录，请手动添加一次「${opts.cwd}」，以便后续派发的会话在项目下归组。`;
  const desktopProjectLine = `  侧栏项目提醒  : ${desktopProjectReminder}`;
  let resolved;
  let client;

  try {
    resolved = await resolveEndpoints(opts.endpoint);
    client = await connectAvailableMux(resolved);
  } catch (error) {
    const isMac = process.platform === "darwin";
    const startScriptPath = join(stateDir, isMac ? "start-cx.sh" : "start-cx.cmd");
    const reminder = isMac
      ? "Codex Desktop (CX) 需通过 AgentDuo Mux 启动。请先彻底退出未挂载 Mux 的旧 CX（Cmd+Q），在终端运行 .agentduo/start-cx.sh（或 .agentduo/start-cx.sh --restart）启动 CX，待界面就绪后再重新运行 --init。"
      : "Codex Desktop (CX) 尚未挂载 AgentDuo Mux。可直接运行 .agentduo\\start-cx.cmd（如 CX 已在运行则运行 .agentduo\\start-cx.cmd --restart）自动挂载 Mux 启动/重启 CX；若受系统策略限制无法使用计划任务脱离拉起，请彻底退出旧 CX 后手动双击 start-cx.cmd，再重新运行 --init。";
    const offlineResult = {
      ok: false,
      actionRequired: "START_CX",
      stateDir,
      projectRoot: opts.cwd,
      cleaned: cleanup.cleaned,
      launchScript: startScriptPath,
      reminder,
      desktopProjectReminder,
      mux: {
        online: false,
        error: error.message,
      },
      cxProject: null,
    };
    const manualSteps = isMac
      ? [
        `  [!] 提醒      : Codex Desktop (CX) 尚未挂载 AgentDuo Mux。`,
        `  启动步骤      : 1) 若 CX 已以普通方式运行，请先彻底退出（Cmd+Q）；`,
        `                 2) 运行 "${startScriptPath}"（或附加 --restart 自动重启）启动 CX Desktop；`,
        `                 3) 待 CX 界面启动完成后，重新执行: node .agentduo/src/cx-send.mjs --init`,
      ]
      : [
        `  [!] 提醒      : Codex Desktop (CX) 尚未挂载 AgentDuo Mux。`,
        `  启动步骤      : 1) 直接运行 "${startScriptPath}"（若 CX 已运行则运行 "${startScriptPath}" --restart，脚本会自动脱离当前终端并等待 Mux 就绪）；`,
        `                 2) 若环境策略禁止计划任务脱离启动，可先彻底退出旧 CX 后手动双击 ${startScriptPath}；`,
        `                 3) 待 CX 界面与 Mux 就绪后，重新执行: node .agentduo/src/cx-send.mjs --init`,
      ];
    const lines = [
      `AgentDuo Init (LOCAL ADAPTED, MUX OFFLINE)`,
      `  Project Root : ${offlineResult.projectRoot}`,
      `  State Dir    : ${offlineResult.stateDir}`,
      `  Cleanup      : ${cleanup.cleaned.length > 0 ? cleanup.cleaned.map((c) => `${c.path} (${c.reason})`).join("; ") : "none"}`,
      `  Mux Status   : OFFLINE`,
      `  Detail       : ${error.message}`,
      ...manualSteps,
      desktopProjectLine,
    ];
    emit(opts, offlineResult, lines);
    process.exitCode = 1;
    return;
  }

  try {
    const projectInfo = await ensureProject(client, opts.cwd, opts.projectName);

    let modelsSummary = {
      count: 0,
      defaultModel: opts.model,
      defaultEffort: opts.effort,
      serverDefaultModel: null,
      serverDefaultEffort: null,
    };
    try {
      const mRes = await client.request("model/list", {});
      const models = Array.isArray(mRes?.data) ? mRes.data : [];
      const def = models.find((m) => m.isDefault) ?? models[0];
      modelsSummary = {
        count: models.length,
        defaultModel: opts.model,
        defaultEffort: opts.effort,
        serverDefaultModel: def?.id ?? null,
        serverDefaultEffort: def?.defaultReasoningEffort ?? null,
      };
    } catch {
      // Best-effort metadata for display.
    }

    let projectThreadCount = null;
    try {
      const tRes = await client.request("thread/list", { limit: 100 });
      const targetKey = normalizePathKey(opts.cwd);
      const targetProjectId = projectInfo.project?.id;
      projectThreadCount = (tRes?.data || []).filter((t) =>
        (targetProjectId && t.projectId === targetProjectId) ||
        normalizePathKey(t.cwd) === targetKey,
      ).length;
    } catch {
      // Best-effort metadata for display.
    }

    const projectAction = !projectInfo.supported
      ? "UNSUPPORTED"
      : projectInfo.created
        ? "CREATED"
        : "EXISTING";

    const result = {
      ok: true,
      stateDir,
      projectRoot: opts.cwd,
      cleaned: cleanup.cleaned,
      desktopProjectReminder,
      mux: {
        online: true,
        pid: client.pid,
        port: client.port,
        endpoint: client.endpointPath,
        endpointSource: client.endpointSource,
        ownerStateDir: client.ownerStateDir ?? null,
        startedAt: client.startedAt ?? null,
      },
      cxProject: projectInfo.project
        ? {
          status: projectAction,
          id: projectInfo.project.id,
          name: projectInfo.project.name,
          roots: (projectInfo.project.roots || []).map((r) => r.path),
          threadCount: projectThreadCount,
        }
        : {
          status: projectAction,
          error: projectInfo.error ?? null,
        },
      models: modelsSummary,
      permissions: {
        sandbox: opts.sandbox,
        approvalPolicy: opts.approval,
        approvalsReviewer: opts.approvalsReviewer,
      },
    };

    const projectLabel = projectAction === "CREATED"
      ? `CREATED (已在 app-server 新建项目)`
      : projectAction === "EXISTING"
        ? `EXISTING (app-server 已登记项目)`
        : `UNSUPPORTED (${projectInfo.error ?? "unknown"})`;

    const cleanupLines = cleanup.cleaned.length > 0
      ? cleanup.cleaned.map((c) =>
        `  Cleaned      : ${c.path} [${c.reason}${c.fromStateDir ? ` <- ${c.fromStateDir}` : ""}]`,
      )
      : [`  Cleaned      : none (no stale copied runtime files)`];

    const lines = [
      `AgentDuo Init: READY`,
      `  Project Root : ${result.projectRoot}`,
      `  Local State  : ${result.stateDir}`,
      ...cleanupLines,
      `  Mux Status   : ONLINE (PID=${result.mux.pid}, 127.0.0.1:${result.mux.port})`,
      `  Mux Endpoint : ${result.mux.endpoint} [${result.mux.endpointSource}]`,
      `  Mux OwnerDir : ${result.mux.ownerStateDir ?? "unknown"}`,
      `  CX Project   : ${projectLabel}`,
      ...(result.cxProject?.id
        ? [
          `  Project ID   : ${result.cxProject.id}`,
          `  Project Name : ${result.cxProject.name}`,
          `  Project Root : ${result.cxProject.roots.join(", ")}`,
          ...(projectThreadCount !== null ? [`  Threads      : ${projectThreadCount}`] : []),
        ]
        : []),
      `  Models       : ${modelsSummary.count} available (default: ${modelsSummary.defaultModel ?? "n/a"} / ${modelsSummary.defaultEffort ?? "n/a"})`,
      `  Permissions  : ${opts.sandbox} / ${opts.approval} / ${opts.approvalsReviewer}`,
      desktopProjectLine,
    ];

    emit(opts, result, lines);
  } finally {
    client.close();
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }

  if (opts.init) {
    await runInit(opts);
    return;
  }

  let promptText = opts.prompt;
  if (opts.promptFile) {
    promptText = await readFile(resolve(opts.promptFile), "utf8");
  } else if (promptText === "-") {
    promptText = await readStdin();
  }

  const isUtility = opts.status || opts.listModels || opts.listProjects || opts.listThreads || Boolean(opts.readThread);
  if (!isUtility && (!promptText || !promptText.trim())) {
    printHelp();
    process.exitCode = 1;
    return;
  }

  const resolved = await resolveEndpoints(opts.endpoint);
  const completedTurns = new Map();
  let targetThreadId = opts.thread;
  let waitTurnResolver;

  const client = await connectAvailableMux(resolved, (frame) => {
    const scope = frame.params?.threadId ?? frame.params?.thread?.id;
    if (frame.method === "turn/completed" && (!targetThreadId || scope === targetThreadId)) {
      const turn = frame.params?.turn;
      if (turn?.id) {
        completedTurns.set(turn.id, turn);
        waitTurnResolver?.(turn);
      }
    }
  });

  try {
    if (opts.status) {
      const projectInfo = await inspectProject(client, opts.cwd);
      const result = {
        ok: true,
        pid: client.pid,
        port: client.port,
        endpoint: client.endpointPath,
        endpointSource: client.endpointSource,
        localStateDir: stateDir,
        muxOwnerStateDir: client.ownerStateDir ?? null,
        skippedForeignEndpoints: resolved.skippedForeign.map((item) => ({
          path: item.path,
          ownerStateDir: item.ownerStateDir,
        })),
        defaultCwd,
        cwd: opts.cwd,
        defaultModel: opts.model,
        defaultEffort: opts.effort,
        defaultSandbox: opts.sandbox,
        defaultApproval: opts.approval,
        defaultApprovalsReviewer: opts.approvalsReviewer,
        startedAt: client.startedAt,
        cxProject: projectInfo.project
          ? {
            registered: true,
            id: projectInfo.project.id,
            name: projectInfo.project.name,
          }
          : {
            registered: false,
            supported: projectInfo.supported,
          },
      };
      emit(opts, result, [
        `Mux status: ONLINE`,
        `  Endpoint   : ${result.endpoint} [${result.endpointSource}]`,
        `  PID/Port   : ${result.pid} / 127.0.0.1:${result.port}`,
        `  Started    : ${result.startedAt ?? "unknown"}`,
        `  LocalState : ${result.localStateDir}`,
        `  MuxOwner   : ${result.muxOwnerStateDir ?? "unknown"}`,
        `  ProjectCWD : ${result.cwd}`,
        `  Default    : ${result.defaultModel} / ${result.defaultEffort}`,
        `  Permissions: ${result.defaultSandbox} / ${result.defaultApproval} / ${result.defaultApprovalsReviewer}`,
        `  CX Project : ${result.cxProject.registered ? `${result.cxProject.name} (${result.cxProject.id})` : "NOT REGISTERED (run --init or dispatch a task to auto-create)"}`,
        ...(result.skippedForeignEndpoints.length > 0
          ? [`  Notice     : Skipped copied foreign endpoint (${result.skippedForeignEndpoints[0].ownerStateDir}); run --init to clean up`]
          : []),
      ]);
      return;
    }

    if (opts.listModels) {
      const res = await client.request("model/list", {});
      const models = (res?.data || []).map((m) => ({
        id: m.id,
        displayName: m.displayName,
        defaultReasoningEffort: m.defaultReasoningEffort,
        isDefault: Boolean(m.isDefault),
      }));
      emit(opts, { models }, [
        `Available models (${models.length}):`,
        ...models.map((m) => `  - ${m.id}${m.isDefault ? " [default]" : ""} (default effort: ${m.defaultReasoningEffort ?? "n/a"})`),
      ]);
      return;
    }

    if (opts.listProjects) {
      const projects = await listAllProjects(client);
      const currentKey = normalizePathKey(opts.cwd);
      const formatted = projects.map((p) => {
        const roots = (p.roots || []).map((r) => r.path);
        const isCurrent = roots.some((r) => normalizePathKey(r) === currentKey);
        return {
          id: p.id,
          name: p.name,
          roots,
          isCurrent,
          updatedAt: p.updatedAt,
        };
      });
      emit(opts, { cwd: opts.cwd, projects: formatted }, [
        `Codex Desktop projects (${formatted.length}):`,
        ...formatted.map((p) => `  - ${p.id} | ${p.name}${p.isCurrent ? " [current]" : ""} | ${p.roots.join(", ")}`),
      ]);
      return;
    }

    if (opts.listThreads) {
      const res = await client.request("thread/list", { limit: opts.limit });
      const threads = (res?.data || []).map((t) => ({
        id: t.id,
        name: t.name,
        cwd: t.cwd,
        projectId: t.projectId ?? null,
        updatedAt: t.updatedAt,
      }));
      emit(opts, { threads }, [
        `Recent threads (${threads.length}):`,
        ...threads.map((t) => `  - ${t.id} | ${t.name || "(untitled)"} | ${t.cwd || ""}`),
      ]);
      return;
    }

    if (opts.readThread) {
      const { thread } = await client.request("thread/read", {
        threadId: opts.readThread,
        includeTurns: true,
      });
      const { turn, reply } = extractLatestReply(thread);
      const result = {
        threadId: thread.id,
        title: thread.name,
        cwd: thread.cwd,
        projectId: thread.projectId ?? null,
        turnCount: thread.turns?.length ?? 0,
        latestTurnId: turn?.id,
        status: turn?.status ?? thread.status?.type ?? "unknown",
        reply,
      };
      emit(opts, result, [
        `Thread : ${result.threadId}`,
        `Title  : ${result.title || "(untitled)"}`,
        `CWD    : ${result.cwd || ""}`,
        `Status : ${result.status} (turns=${result.turnCount})`,
        `---`,
        result.reply || "(no agent reply yet)",
      ]);
      return;
    }

    const startedAt = performance.now();
    let threadId = opts.thread;
    let effectiveModel;
    let effectiveEffort;
    let effectiveApprovalsReviewer;
    let projectInfo;

    if (threadId) {
      const resumed = await client.request("thread/resume", {
        threadId,
        cwd: opts.cwd,
        sandbox: opts.sandbox,
        approvalPolicy: opts.approval,
        ...(opts.approvalsReviewer ? { approvalsReviewer: opts.approvalsReviewer } : {}),
        ...(opts.model ? { model: opts.model } : {}),
      });
      effectiveModel = resumed?.model;
      effectiveEffort = resumed?.reasoningEffort;
      effectiveApprovalsReviewer = resumed?.approvalsReviewer;
    } else {
      if (opts.autoProject) {
        projectInfo = await ensureProject(client, opts.cwd, opts.projectName);
      }
      const created = await client.request("thread/start", {
        cwd: opts.cwd,
        sandbox: opts.sandbox,
        approvalPolicy: opts.approval,
        ...(opts.approvalsReviewer ? { approvalsReviewer: opts.approvalsReviewer } : {}),
        ephemeral: false,
        ...(projectInfo?.project?.id ? { projectId: projectInfo.project.id } : {}),
        ...(opts.model ? { model: opts.model } : {}),
      });
      threadId = created.thread.id;
      targetThreadId = threadId;
      effectiveModel = created.model;
      effectiveEffort = created.reasoningEffort;
      effectiveApprovalsReviewer = created.approvalsReviewer;
      const title = opts.title || deriveTitle(promptText);
      await client.request("thread/name/set", { threadId, name: title });
    }

    const { turn } = await client.request("turn/start", {
      threadId,
      input: [{ type: "text", text: promptText, text_elements: [] }],
      ...(opts.approvalsReviewer ? { approvalsReviewer: opts.approvalsReviewer } : {}),
      ...(opts.model ? { model: opts.model } : {}),
      ...(opts.effort ? { effort: opts.effort } : {}),
    });

    if (opts.async) {
      const result = {
        threadId,
        turnId: turn.id,
        cwd: opts.cwd,
        projectId: projectInfo?.project?.id ?? null,
        projectName: projectInfo?.project?.name ?? null,
        projectCreated: Boolean(projectInfo?.created),
        model: opts.model || effectiveModel,
        effort: opts.effort || effectiveEffort,
        sandbox: opts.sandbox,
        approvalPolicy: opts.approval,
        approvalsReviewer: effectiveApprovalsReviewer ?? opts.approvalsReviewer,
        status: turn.status || "inProgress",
      };
      emit(opts, result, [
        `Dispatched (async):`,
        `  Thread ID : ${result.threadId}`,
        `  Turn ID   : ${result.turnId}`,
        `  CWD       : ${result.cwd}`,
        ...(result.projectId
          ? [`  Project   : ${result.projectName} (${result.projectId})${result.projectCreated ? " [auto-created]" : ""}`]
          : []),
        `  Model     : ${result.model ?? "default"} / ${result.effort ?? "default"}`,
        `  Perms     : ${result.sandbox} / ${result.approvalPolicy} / ${result.approvalsReviewer}`,
      ]);
      return;
    }

    const terminalTurn = completedTurns.get(turn.id) ?? await new Promise((resolveTurn, rejectTurn) => {
      const timer = setTimeout(() => {
        waitTurnResolver = undefined;
        rejectTurn(new Error(`Timed out waiting for turn/completed after ${opts.timeoutSec}s (threadId=${threadId})`));
      }, opts.timeoutSec * 1000);
      waitTurnResolver = (candidate) => {
        if (candidate.id !== turn.id) return;
        clearTimeout(timer);
        waitTurnResolver = undefined;
        resolveTurn(candidate);
      };
    });

    const { thread } = await client.request("thread/read", { threadId, includeTurns: true });
    const { turn: savedTurn, reply } = extractLatestReply(thread, turn.id);
    const elapsedMs = Math.round(performance.now() - startedAt);
    const result = {
      threadId,
      turnId: turn.id,
      title: thread.name,
      cwd: thread.cwd,
      projectId: thread.projectId ?? projectInfo?.project?.id ?? null,
      projectName: projectInfo?.project?.name ?? null,
      projectCreated: Boolean(projectInfo?.created),
      model: opts.model || effectiveModel,
      effort: opts.effort || effectiveEffort,
      sandbox: opts.sandbox,
      approvalPolicy: opts.approval,
      approvalsReviewer: effectiveApprovalsReviewer ?? opts.approvalsReviewer,
      status: savedTurn?.status ?? terminalTurn.status,
      elapsedMs,
      reply,
    };

    emit(opts, result, [
      `Thread ID : ${result.threadId}`,
      `Turn ID   : ${result.turnId}`,
      `Title     : ${result.title || "(untitled)"}`,
      `CWD       : ${result.cwd}`,
      ...(result.projectId
        ? [`Project   : ${result.projectName ?? result.projectId} (${result.projectId})${result.projectCreated ? " [auto-created]" : ""}`]
        : []),
      `Model     : ${result.model ?? "default"} / ${result.effort ?? "default"}`,
      `Perms     : ${result.sandbox} / ${result.approvalPolicy} / ${result.approvalsReviewer}`,
      `Status    : ${result.status} (${(elapsedMs / 1000).toFixed(1)}s)`,
      `---`,
      result.reply || "(empty reply)",
    ]);
  } finally {
    client.close();
  }
}

main().catch((error) => {
  process.stderr.write(`AgentDuo cx-send error: ${error.message}\n`);
  process.exitCode = 1;
});

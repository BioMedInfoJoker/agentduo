import { execFileSync, spawn } from "node:child_process";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { once } from "node:events";
import {
  appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync,
  statSync, writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

// Portable layout: this file lives at <project>/.agentduo/src/codex-mux.mjs
const rawStateDir = resolve(fileURLToPath(new URL("..", import.meta.url)));
const stateDir = (() => {
  try {
    return realpathSync.native(rawStateDir);
  } catch {
    return rawStateDir;
  }
})();
const args = process.argv.slice(2);
const prefix = "agentduo:";
const maxIpcFrame = 8 * 1024 * 1024;
const knownStatus = new Set(["active", "idle", "notLoaded", "systemError", "inProgress",
  "completed", "failed", "interrupted", "cancelled"]);
const workspaceMethods = new Set([
  "project/list",
  "project/create",
  "thread/list",
  "threadSection/list",
  "thread/start",
  "thread/resume",
  "thread/read",
  "model/list",
  "config/read",
  "configRequirements/read",
  "experimentalFeature/list",
  "mcpServerStatus/list",
  "plugin/installed",
]);

function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
}

function readEndpointSafe(targetPath) {
  try {
    const data = JSON.parse(readFileSync(targetPath, "utf8"));
    if (data && typeof data === "object") return data;
  } catch {
    // Missing or unreadable endpoint snapshot.
  }
  return undefined;
}

function findMacInstalledCodex() {
  const appRoots = [
    "/Applications",
    join(homedir(), "Applications"),
  ];
  const bundleNames = ["ChatGPT.app", "Codex.app"];
  const relativeBins = [
    ["Contents", "Resources", "codex-cli", "CodexCLI.app", "Contents", "MacOS", "codex"],
    ["Contents", "Resources", "codex-cli", "bin", "codex"],
  ];

  for (const root of appRoots) {
    for (const bundle of bundleNames) {
      for (const rel of relativeBins) {
        const candidate = join(root, bundle, ...rel);
        try {
          if (existsSync(candidate) && statSync(candidate).isFile()) {
            return candidate;
          }
        } catch {
          // Try next candidate.
        }
      }
    }
  }
  return undefined;
}

function findInstalledCodex() {
  if (process.platform === "darwin") return findMacInstalledCodex();
  if (process.platform !== "win32") return undefined;

  const powershell = join(process.env.SystemRoot || "C:\\Windows",
    "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const command = [
    "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
    "Get-AppxPackage -Name OpenAI.Codex -ErrorAction Stop | Sort-Object Version -Descending | " +
      "Select-Object -First 1 -ExpandProperty InstallLocation",
  ].join("; ");
  try {
    const installLocation = execFileSync(powershell, ["-NoProfile", "-NonInteractive", "-Command", command], {
      encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 8_000, windowsHide: true,
    }).trim();
    return isAbsolute(installLocation) ? join(installLocation, "app", "resources", "codex.exe") : undefined;
  } catch {
    return undefined;
  }
}

function findRealCodex() {
  if (process.env.AGENTDUO_MUX_ACTIVE === "1") throw new Error("Recursive mux invocation blocked");
  const isWin = process.platform === "win32";
  const binary = process.env.AGENTDUO_REAL_CODEX_BIN || findInstalledCodex();
  if (!binary || !isAbsolute(binary) || (isWin && !/\.exe$/i.test(binary))) {
    throw new Error(
      `Set AGENTDUO_REAL_CODEX_BIN to the absolute path of the original ${isWin ? "codex.exe" : "codex binary"}`,
    );
  }
  const resolved = realpathSync(binary);
  const identity = statSync(resolved, { bigint: true });
  if (!identity.isFile()) throw new Error("AGENTDUO_REAL_CODEX_BIN must be an executable file");
  const defaultLauncher = join(stateDir, "bin", isWin ? "agentduo-codex-mux.exe" : "agentduo-codex-mux");
  const launcher = process.env.AGENTDUO_MUX_LAUNCHER ?? defaultLauncher;
  try {
    const launcherPath = realpathSync(launcher);
    const launcherIdentity = statSync(launcherPath, { bigint: true });
    const samePath = isWin
      ? resolved.toLowerCase() === launcherPath.toLowerCase()
      : resolved === launcherPath;
    if (samePath ||
        (identity.ino !== 0n && identity.ino === launcherIdentity.ino && identity.dev === launcherIdentity.dev)) {
      throw new Error("AGENTDUO_REAL_CODEX_BIN resolves to the mux launcher");
    }
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  return resolved;
}

function isStdioAppServer() {
  const index = args.indexOf("app-server");
  if (index === -1) return false;
  const options = args.slice(index + 1);
  if (["daemon", "proxy", "generate-ts", "generate-json-schema", "generate-internal-json-schema", "help"]
    .includes(options[0]) || options.some((arg) => ["--help", "-h", "--version", "-V", "--print-startup-config"].includes(arg))) return false;
  const listen = options.indexOf("--listen");
  return (listen < 0 || options[listen + 1] === "stdio://") &&
    !options.some((arg) => arg.startsWith("--listen=") && arg !== "--listen=stdio://");
}

function parseFrame(line) {
  const frame = JSON.parse(line);
  if (!frame || typeof frame !== "object" || Array.isArray(frame) ||
      (Object.hasOwn(frame, "method") && typeof frame.method !== "string") ||
      (Object.hasOwn(frame, "id") && frame.id !== null && !["string", "number"].includes(typeof frame.id))) {
    throw new Error("Invalid JSON-RPC frame");
  }
  return frame;
}

function frameThread(frame) {
  return frame.params?.threadId ?? frame.params?.thread?.id ?? frame.result?.thread?.id;
}

function safeId(id) {
  if (typeof id === "number" || id === null) return id;
  if (typeof id !== "string") return undefined;
  return /^(?:\d{1,18}|agentduo:\d{1,18}|[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})$/i.test(id)
    ? id : "[redacted]";
}

function errorFrame(id, message) {
  return { id, error: { code: -32000, message } };
}

function resolveEndpointTargets() {
  const localPath = join(stateDir, "mux-endpoint.json");
  const targets = [localPath];
  if (process.env.AGENTDUO_NO_GLOBAL_ENDPOINT !== "1") {
    const globalDir = join(homedir(), ".agentduo");
    const globalPath = join(globalDir, "mux-endpoint.json");
    const samePath = process.platform === "win32"
      ? globalPath.toLowerCase() === localPath.toLowerCase()
      : globalPath === localPath;
    if (!samePath) {
      targets.push(globalPath);
    }
  }
  return targets;
}

function atomicWriteJson(targetPath, payload) {
  mkdirSync(join(targetPath, ".."), { recursive: true });
  const tempPath = `${targetPath}.${process.pid}.tmp`;
  try {
    writeFileSync(tempPath, payload, { mode: 0o600 });
    renameSync(tempPath, targetPath);
  } finally {
    rmSync(tempPath, { force: true });
  }
}

async function runMux(binary, env) {
  const logDir = join(stateDir, "logs");
  const logPath = join(logDir, "mux.log");
  const endpointTargets = resolveEndpointTargets();
  mkdirSync(logDir, { recursive: true });

  // Config values, positional arguments and all protocol payloads stay out of the log.
  const argv = args.map((arg) => {
    if (arg === "app-server" || arg === "stdio://") return arg;
    if (/^--?[\w-]+(?:=|$)/.test(arg)) return arg.split("=", 1)[0];
    return "[redacted]";
  });
  const log = (route, metadata) => {
    appendFileSync(logPath, JSON.stringify({
      at: new Date().toISOString(), pid: process.pid, route, ...metadata,
    }) + "\n", { mode: 0o600 });
  };
  const trace = (route, frame, method, threadId = frameThread(frame)) => {
    const status = frame.params?.turn?.status ?? frame.params?.status?.type ??
      frame.result?.turn?.status ?? (frame.error ? "failed" : undefined);
    log(route, {
      method: /^[\w/-]{1,96}$/.test(method ?? "") ? method : undefined,
      id: safeId(frame.id),
      threadId: safeId(threadId),
      status: knownStatus.has(status) ? status : undefined,
    });
  };

  const clients = new Set();
  const owners = new Map();
  const agRequests = new Map();
  const desktopRequests = new Map();
  const serverRequests = new Map();
  const waitingForInit = new Map();
  let sequence = 0;
  let initializeReply;
  let desktopInitialized = false;
  let isWorkspaceServer = false;
  let token = randomBytes(32).toString("hex");
  let child;
  let desktopInput;
  let serverOutput;
  let claimTimer;
  let closed = false;
  let published = false;
  const ownedTargets = new Set();
  const startedAt = new Date().toISOString();
  const server = createServer(acceptClient);
  server.maxConnections = 16;

  function ownsRecord(record) {
    return Boolean(record && record.pid === process.pid && record.startedAt === startedAt);
  }

  function canClaimTarget(target, existing, rotateToken) {
    if (!existing || !isProcessAlive(existing.pid)) return true;
    if (ownsRecord(existing)) return true;
    if (rotateToken) return false;
    // Auxiliary helpers (e.g. account/read) never see workspace traffic and must not hijack a live mux.
    if (!isWorkspaceServer) return false;
    return existing.stateDir !== stateDir || !existing.workspaceActive;
  }

  function publishEndpoint({ rotateToken = false, reason = "update" } = {}) {
    if (rotateToken || !token) token = randomBytes(32).toString("hex");
    const payload = JSON.stringify({
      port: server.address().port,
      token,
      pid: process.pid,
      startedAt,
      stateDir,
      workspaceActive: isWorkspaceServer,
      realCodexBin: binary,
      argv,
    }) + "\n";

    let claimedAny = false;
    for (const target of endpointTargets) {
      const existing = readEndpointSafe(target);
      if (!canClaimTarget(target, existing, rotateToken)) {
        if (reason === "startup") {
          log("mux", {
            status: "endpoint-deferred",
            target: target === endpointTargets[0] ? "local" : "global",
            activePid: existing?.pid,
          });
        }
        continue;
      }
      try {
        atomicWriteJson(target, payload);
        ownedTargets.add(target);
        claimedAny = true;
      } catch (error) {
        if (target === endpointTargets[0]) throw error;
        log("mux", { status: "global-endpoint-write-skipped" });
      }
    }
    if (claimedAny) published = true;
    return claimedAny;
  }

  function send(stream, frame, raw) {
    if (stream && !stream.destroyed && !stream.writableEnded) {
      stream.write((raw ?? JSON.stringify(frame)) + "\n");
    }
  }

  function sendAg(client, frame, raw) {
    if (client.socket.writableLength > maxIpcFrame) {
      client.socket.destroy();
      return;
    }
    send(client.socket, frame, raw);
  }

  function replyWithInitialize(client, frame) {
    const reply = { ...initializeReply, id: frame.id };
    trace("mux->ag", reply, "initialize");
    sendAg(client, reply);
  }

  function flushInitialize() {
    if (!desktopInitialized || !initializeReply) return;
    for (const [client, frame] of waitingForInit) replyWithInitialize(client, frame);
    waitingForInit.clear();
  }

  function handleAg(client, frame) {
    const { method, id } = frame;
    if (method === "initialize" && Object.hasOwn(frame, "id")) {
      trace("ag->mux", frame, method);
      if (waitingForInit.has(client) || client.initialized) {
        sendAg(client, errorFrame(id, "AG client is already initializing or initialized"));
      } else if (desktopInitialized && initializeReply) {
        replyWithInitialize(client, frame);
      } else {
        waitingForInit.set(client, frame);
      }
      return;
    }
    // The AG handshake is local to the mux. Codex sees only the desktop handshake.
    if (!method) {
      const pending = serverRequests.get(id);
      if (pending?.client === client && (Object.hasOwn(frame, "result") || Object.hasOwn(frame, "error"))) {
        serverRequests.delete(id);
        trace("ag->server", frame, pending.method, pending.threadId);
        send(child.stdin, frame);
      }
      return;
    }
    if (method === "initialized") {
      if (desktopInitialized && initializeReply) client.initialized = true;
      return;
    }
    if (!client.initialized) {
      if (Object.hasOwn(frame, "id")) sendAg(client, errorFrame(id, "AG must initialize before sending requests"));
      return;
    }
    if (!Object.hasOwn(frame, "id")) {
      trace("ag->server", frame, method);
      send(child.stdin, frame);
      return;
    }
    const forwarded = { ...frame, id: prefix + (++sequence) };
    agRequests.set(forwarded.id, { client, id, method, threadId: frameThread(frame) });
    trace("ag->server", forwarded, method);
    send(child.stdin, forwarded);
  }

  function acceptClient(socket) {
    const client = { socket, authenticated: false, initialized: false };
    clients.add(client);
    socket.setEncoding("utf8");
    socket.setNoDelay(true);
    socket.setTimeout(5_000, () => socket.destroy());
    socket.on("error", () => log("ipc", { status: "socket-error" }));
    socket.on("close", () => {
      clients.delete(client);
      waitingForInit.delete(client);
      for (const [id, pending] of serverRequests) {
        if (pending.client === client) {
          serverRequests.delete(id);
          if (!closed) send(child.stdin, errorFrame(id, "AgentDuo approval client disconnected"));
        }
      }
    });

    let buffer = "";
    socket.on("data", (chunk) => {
      buffer += chunk;
      let boundary;
      while ((boundary = buffer.indexOf("\n")) >= 0) {
        if (boundary > maxIpcFrame) return socket.destroy();
        const line = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 1);
        try {
          const frame = parseFrame(line);
          if (client.authenticated) {
            handleAg(client, frame);
            continue;
          }
          if (frame.type !== "auth" || typeof frame.token !== "string" ||
              !/^[0-9a-f]{64}$/.test(frame.token) ||
              !timingSafeEqual(Buffer.from(frame.token, "hex"), Buffer.from(token, "hex"))) {
            log("ipc", { status: "authentication-rejected" });
            return socket.destroy();
          }
          // Each published token can authorize exactly one connection.
          publishEndpoint({ rotateToken: true, reason: "token-rotation" });
          client.authenticated = true;
          socket.setTimeout(0);
          sendAg(client, { type: "authenticated" });
          log("ipc", { status: "authenticated" });
        } catch {
          log("ipc", { status: "invalid-frame-or-endpoint" });
          return socket.destroy();
        }
      }
      if (buffer.length > maxIpcFrame) socket.destroy();
    });
  }

  function handleDesktop(frame, raw) {
    const { method, id } = frame;
    if (method && Object.hasOwn(frame, "id")) {
      if (typeof id === "string" && id.startsWith(prefix)) {
        send(process.stdout, errorFrame(id, "Request ID uses the reserved AgentDuo prefix"));
        return;
      }
      desktopRequests.set(id, { method, threadId: frameThread(frame) });
    }
    const pending = !method && serverRequests.get(id);
    if (pending?.client) return;
    if (pending) serverRequests.delete(id);
    trace("desktop->server", frame, method ?? pending?.method, frameThread(frame) ?? pending?.threadId);
    send(child.stdin, frame, raw);
    if (!isWorkspaceServer && workspaceMethods.has(method)) {
      isWorkspaceServer = true;
      publishEndpoint({ reason: "workspace-active" });
      if (claimTimer && ownedTargets.has(endpointTargets[0])) {
        clearInterval(claimTimer);
        claimTimer = undefined;
      }
    }
    if (method === "initialized" || (initializeReply && method && method !== "initialize")) {
      desktopInitialized = true;
      flushInitialize();
    }
  }

  function handleServer(frame, raw) {
    const { method, id } = frame;
    const threadId = frameThread(frame);
    if (method && Object.hasOwn(frame, "id")) {
      const client = owners.get(threadId);
      if (client && !clients.has(client)) {
        trace("server->mux", frame, method);
        send(child.stdin, errorFrame(id, "AgentDuo approval client disconnected"));
        return;
      }
      serverRequests.set(id, { client, method, threadId });
      trace(client ? "server->ag" : "server->desktop", frame, method);
      if (client) sendAg(client, frame, raw);
      else send(process.stdout, frame, raw);
      return;
    }
    if (method) {
      if (method === "serverRequest/resolved") serverRequests.delete(frame.params?.requestId);
      trace("server->desktop+ag", frame, method);
      send(process.stdout, frame, raw);
      for (const client of clients) {
        if (client.initialized) sendAg(client, frame, raw);
      }
      return;
    }
    if (typeof id === "string" && id.startsWith(prefix)) {
      const pending = agRequests.get(id);
      if (!pending) return;
      agRequests.delete(id);
      if (pending.method === "thread/start" && threadId) owners.set(threadId, pending.client);
      trace("server->ag", frame, pending.method, threadId ?? pending.threadId);
      sendAg(pending.client, { ...frame, id: pending.id });
      return;
    }
    const pending = desktopRequests.get(id);
    desktopRequests.delete(id);
    trace("server->desktop", frame, pending?.method, threadId ?? pending?.threadId);
    if (pending?.method === "initialize" && Object.hasOwn(frame, "result")) initializeReply = frame;
    send(process.stdout, frame, raw);
    flushInitialize();
  }

  function observeLines(stream, route, receive) {
    const lines = createInterface({ input: stream, crlfDelay: Infinity, terminal: false });
    lines.on("line", (line) => {
      if (!line.trim()) return;
      let frame;
      try {
        frame = parseFrame(line);
      } catch {
        log(route, { status: "invalid-ndjson" });
        return;
      }
      receive(frame, line);
    });
    return lines;
  }

  function close() {
    if (closed) return;
    closed = true;
    if (claimTimer) {
      clearInterval(claimTimer);
      claimTimer = undefined;
    }
    desktopInput?.close();
    serverOutput?.close();
    process.stdin.pause();
    for (const client of clients) client.socket.destroy();
    server.close();
    if (published) {
      for (const target of endpointTargets) {
        try {
          const active = JSON.parse(readFileSync(target, "utf8"));
          if (ownsRecord(active)) rmSync(target, { force: true });
        } catch (error) {
          if (error.code !== "ENOENT") log("mux", { status: "endpoint-cleanup-failed" });
        }
      }
    }
  }

  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    publishEndpoint({ reason: "startup" });
    if (!ownedTargets.has(endpointTargets[0])) {
      claimTimer = setInterval(() => {
        if (closed) return;
        publishEndpoint({ reason: "claim-timer" });
        if (ownedTargets.has(endpointTargets[0])) {
          clearInterval(claimTimer);
          claimTimer = undefined;
        }
      }, 500);
      claimTimer.unref();
    }
    log("mux", { status: "starting", framing: "utf8-ndjson", argv });
    child = spawn(binary, args, { env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    const childExit = once(child, "close");
    desktopInput = observeLines(process.stdin, "desktop->mux", handleDesktop);
    serverOutput = observeLines(child.stdout, "server->mux", handleServer);
    desktopInput.once("close", () => child.stdin.end());
    child.stdin.on("error", () => log("mux", { status: "backend-stdin-closed" }));
    child.stderr.pipe(process.stderr, { end: false });
    child.stderr.on("data", () => log("server-stderr", { status: "forwarded" }));
    process.stdout.on("error", () => child.kill());
    process.once("SIGINT", () => child.kill());
    process.once("SIGTERM", () => child.kill());
    const [code, signal] = await childExit;
    log("mux", { status: code === 0 ? "stopped" : "backend-exited", code, signal });
    return code ?? (signal === "SIGINT" ? 130 : 1);
  } finally {
    close();
  }
}

try {
  const binary = findRealCodex();
  // Codex uses this path to launch its own internal tools.
  const env = { ...process.env, CODEX_CLI_PATH: binary, AGENTDUO_MUX_ACTIVE: "1" };
  if (isStdioAppServer()) {
    process.exitCode = await runMux(binary, env);
  } else {
    const child = spawn(binary, args, { env, stdio: "inherit", windowsHide: true });
    const [code, signal] = await once(child, "close");
    process.exitCode = code ?? (signal === "SIGINT" ? 130 : 1);
  }
} catch (error) {
  process.stderr.write(`AgentDuo mux: ${error.message}\n`);
  process.exitCode = 1;
}

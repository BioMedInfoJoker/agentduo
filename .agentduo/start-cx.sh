#!/bin/sh
set -eu

# Portable macOS Codex Desktop launcher with AgentDuo Mux bridge (no proxy configured).
# Works from any project directory without editing hardcoded paths.

entry="$0"
while [ -L "$entry" ]; do
  parent=$(CDPATH= cd -P -- "$(dirname -- "$entry")" && pwd)
  entry=$(readlink "$entry")
  case "$entry" in
    /*) ;;
    *) entry="$parent/$entry" ;;
  esac
done
AGENTDUO_DIR=$(CDPATH= cd -P -- "$(dirname -- "$entry")" && pwd)

restart_existing=0
passthrough=""
for arg in "$@"; do
  if [ "$arg" = "--restart" ]; then
    restart_existing=1
  else
    passthrough="${passthrough}${passthrough:+ }$(printf '%s' "$arg" | sed "s/'/'\\\\''/g; s/^/'/; s/\$/'/")"
  fi
done

app_bundle=""
if [ -n "${AGENTDUO_CX_APP:-}" ] && [ -d "$AGENTDUO_CX_APP" ]; then
  app_bundle="$AGENTDUO_CX_APP"
else
  for candidate in \
    /Applications/ChatGPT.app \
    "$HOME/Applications/ChatGPT.app" \
    /Applications/Codex.app \
    "$HOME/Applications/Codex.app"
  do
    if [ -d "$candidate" ]; then
      app_bundle="$candidate"
      break
    fi
  done
fi

if [ -z "$app_bundle" ]; then
  echo "[AgentDuo] Codex Desktop (ChatGPT.app / Codex.app) not found in /Applications or ~/Applications." >&2
  echo "[AgentDuo] Set AGENTDUO_CX_APP=/path/to/ChatGPT.app and retry." >&2
  exit 1
fi

app_exec=""
for exec_name in ChatGPT Codex; do
  if [ -x "$app_bundle/Contents/MacOS/$exec_name" ]; then
    app_exec="$app_bundle/Contents/MacOS/$exec_name"
    break
  fi
done

if [ -z "$app_exec" ]; then
  echo "[AgentDuo] App executable not found inside $app_bundle/Contents/MacOS." >&2
  exit 1
fi

if pgrep -f "$app_exec" >/dev/null 2>&1; then
  if [ "$restart_existing" -eq 1 ]; then
    echo "[AgentDuo] Closing existing Codex Desktop instance..."
    osascript -e 'tell application id "com.openai.codex" to quit' >/dev/null 2>&1 || true
    waited=0
    while pgrep -f "$app_exec" >/dev/null 2>&1 && [ "$waited" -lt 25 ]; do
      sleep 0.2
      waited=$((waited + 1))
    done
    if pgrep -f "$app_exec" >/dev/null 2>&1; then
      pkill -TERM -f "$app_exec" >/dev/null 2>&1 || true
      sleep 0.5
    fi
  else
    echo "[AgentDuo] Codex Desktop is already running ($app_exec)." >&2
    echo "[AgentDuo] Quit it first (Cmd+Q) so CODEX_CLI_PATH can take effect, or run: $0 --restart" >&2
    exit 1
  fi
fi

mux_bin="$AGENTDUO_DIR/bin/agentduo-codex-mux"
if [ -f "$mux_bin" ]; then
  [ -x "$mux_bin" ] || chmod +x "$mux_bin" 2>/dev/null || true
fi

real_codex=""
for candidate in \
  "$app_bundle/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex" \
  "$app_bundle/Contents/Resources/codex-cli/bin/codex"
do
  if [ -x "$candidate" ]; then
    real_codex="$candidate"
    break
  fi
done

if [ -x "$mux_bin" ] && [ -n "$real_codex" ]; then
  if [ -z "${AGENTDUO_NODE_BIN:-}" ]; then
    if command -v node >/dev/null 2>&1; then
      export AGENTDUO_NODE_BIN="$(command -v node)"
    elif [ -x /opt/homebrew/bin/node ]; then
      export AGENTDUO_NODE_BIN="/opt/homebrew/bin/node"
    elif [ -x /usr/local/bin/node ]; then
      export AGENTDUO_NODE_BIN="/usr/local/bin/node"
    fi
  fi
  export CODEX_CLI_PATH="$mux_bin"
  export AGENTDUO_REAL_CODEX_BIN="$real_codex"
fi

if [ -n "$passthrough" ]; then
  eval "nohup \"\$app_exec\" $passthrough >/dev/null 2>&1 &"
else
  nohup "$app_exec" >/dev/null 2>&1 &
fi
app_pid=$!

echo "[AgentDuo] Launched Codex Desktop (PID=$app_pid)"
echo "  App         : $app_exec"
echo "  Mux Bridge  : ${CODEX_CLI_PATH:-disabled}"
echo "  Real Codex  : ${AGENTDUO_REAL_CODEX_BIN:-auto}"
echo "  Proxy       : none (not configured)"

#!/bin/bash
# scripts/start.sh — Container entrypoint. Supervises background services.
# Usage: start.sh [agent-dir]
# Reads agent.yaml for port, cron config, etc. Expects .env at agent-dir root.

FRAMEWORK_DIR="$(cd "$(dirname "$0")/.." && pwd)"
AGENT_DIR="${1:-$(pwd)}"
cd "$AGENT_DIR"

# Source nvm if available (may not be installed yet on first run)
export NVM_DIR="$HOME/.nvm"
[ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh"

# Source .env
if [ -f "$AGENT_DIR/.env" ]; then
  . "$FRAMEWORK_DIR/scripts/load-env.sh"; load_agent_env "$AGENT_DIR/.env"
fi

# Read agent config
eval "$(node "$FRAMEWORK_DIR/scripts/read-config.js" "$AGENT_DIR/agent.yaml")"

# Resolve DATA_DIR from portal.config.json (defaults to ".")
if [ -f "$AGENT_DIR/portal.config.json" ]; then
  eval "$(bash "$FRAMEWORK_DIR/scripts/read-harness-config.sh" "$AGENT_DIR" 2>/dev/null | grep '^export DATA_DIR=')"
fi
DATA_DIR="${DATA_DIR:-.}"

LOG_FILE="$DATA_DIR/logs/supervisor.log"
mkdir -p "$DATA_DIR/logs"

log() {
  echo "$(date -Iseconds) [supervisor] $*" >> "$LOG_FILE"
  echo "$(date -Iseconds) [supervisor] $*"
}

HARNESS_TYPE=""
eval "$(bash "$FRAMEWORK_DIR/scripts/read-harness-config.sh" "$AGENT_DIR" 2>/dev/null | grep '^export HARNESS_TYPE=')"
if [ -d "$AGENT_DIR/skills" ] && [ "$HARNESS_TYPE" != "codex" ]; then
  mkdir -p "$AGENT_DIR/.claude"
  ln -sfn ../skills "$AGENT_DIR/.claude/skills"
fi

log "Starting agent '$AGENT_NAME' (framework=$FRAMEWORK_DIR, agent=$AGENT_DIR)"

# Clean up stale PID files on startup
for pidfile in /tmp/${AGENT_NAME}-*.pid; do
  [ -f "$pidfile" ] || continue
  pid=$(cat "$pidfile" 2>/dev/null)
  if [ -n "$pid" ] && ! kill -0 "$pid" 2>/dev/null; then
    log "Removing stale PID file: $pidfile (pid $pid)"
    rm -f "$pidfile"
  fi
done

# supervise NAME COMMAND...
# Wraps a service in a restart loop with exponential backoff.
# Writes PID to /tmp/<agent-name>-<NAME>.pid.
supervise() {
  local name="$1"
  shift
  local pidfile="/tmp/${AGENT_NAME}-${name}.pid"
  local backoff=1
  local max_backoff=30
  local healthy_threshold=60

  (
    while true; do
      local start_ts=$(date +%s)
      log "Starting $name (backoff=${backoff}s)"

      "$@" &
      local child_pid=$!
      echo "$child_pid" > "$pidfile"

      wait "$child_pid" 2>/dev/null
      local exit_code=$?
      local runtime=$(( $(date +%s) - start_ts ))

      log "$name exited (code=$exit_code, runtime=${runtime}s)"
      rm -f "$pidfile"

      if [ "$runtime" -ge "$healthy_threshold" ]; then
        backoff=1
      else
        backoff=$(( backoff * 2 ))
        [ "$backoff" -gt "$max_backoff" ] && backoff=$max_backoff
      fi

      log "Restarting $name in ${backoff}s"
      sleep "$backoff"
    done
  ) &
  log "Supervisor loop for $name running (subshell PID $!)"
}

# Trust bind-mounted repos regardless of the owner the mount reports.
# The agent runs as root, but a host bind mount can report the host user's
# UID (Docker Desktop's plain virtiofs shows 501 under .git). Git then
# refuses every command with "detected dubious ownership", and wake.sh dies
# at its first git call. Docker Desktop's fakeowner mount hides this by
# reporting root, but not on every Mac and not every time. --system writes
# the container's /etc/gitconfig, never the host's ~/.gitconfig.
if command -v git >/dev/null 2>&1; then
  if ! git config --system --get-all safe.directory 2>/dev/null | grep -qx '\*'; then
    git config --system --add safe.directory '*' \
      && log "Added safe.directory '*' to system git config" \
      || log "Could not set safe.directory — git may refuse bind-mounted repos"
  fi
fi

# Install cron jobs and start daemon
if command -v cron >/dev/null 2>&1; then
  bash "$FRAMEWORK_DIR/scripts/cron-setup.sh" "$AGENT_DIR" install \
    || log "Cron setup failed — will retry on next restart"
  cron
  log "Cron daemon started"
fi

# Pull latest framework code
log "Pulling latest framework..."
python3 "$FRAMEWORK_DIR/scripts/framework-lock.py" "$FRAMEWORK_DIR" \
  git -C "$FRAMEWORK_DIR" pull --ff-only 2>/dev/null || log "Framework pull failed (non-fatal)"

# Supervise portal server (portal code from framework, config from agent)
if command -v node >/dev/null 2>&1 && [ -f "$FRAMEWORK_DIR/index.js" ]; then
  log "Supervising portal server (port $AGENT_PORT)..."
  supervise "portal" node "$FRAMEWORK_DIR/index.js" "$AGENT_DIR/portal.config.json"
else
  log "Node not found or portal not available — skipping portal server"
fi

# Supervise Telegram poller if credentials are available
if [ -n "$TELEGRAM_TOKEN" ] && [ -n "$TELEGRAM_CHAT_ID" ]; then
  log "Supervising telegram-poller..."
  supervise "telegram-poller" bash "$FRAMEWORK_DIR/scripts/telegram_poll.sh" "$AGENT_DIR"
else
  log "TELEGRAM_TOKEN or TELEGRAM_CHAT_ID not set — skipping Telegram poller"
fi

# Supervise the work poller if agent.yaml configures one
if [ -n "$AGENT_POLL_COMMAND" ]; then
  log "Supervising poller (every ${AGENT_POLL_INTERVAL:-60}s: $AGENT_POLL_COMMAND)..."
  supervise "poller" bash "$FRAMEWORK_DIR/scripts/poller.sh" "$AGENT_DIR"
fi

# Run post-start hooks
bash "$FRAMEWORK_DIR/scripts/run-hooks.sh" "$FRAMEWORK_DIR" "$AGENT_DIR" post-start

log "Supervisor ready."

# Keep container alive
while true; do
  sleep 60
done

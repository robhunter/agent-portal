# Agent Portal

Shared web portal for autonomous agents. Config-driven — each agent provides a `portal.config.json` that controls which tabs, routes, and sidebar features are active.

The server uses Node.js and the `js-yaml` package. The browser loads pinned versions of marked and DOMPurify from a CDN, with Subresource Integrity checks. If either library is unavailable, Markdown is displayed as escaped source text.

## Quick Start

Run these from the host machine, in your agent's repo directory (the one with `agent.yaml` and `.env`), with agent-portal cloned as a sibling directory.

### Option A: Single container (simple)

```bash
bash ../agent-portal/scripts/docker-create.sh .
```

Creates a single Docker container, clones the framework inside it, installs dependencies, and starts the agent. Secrets live in the `.env` file mounted into the container.

### Option B: Sandcat (secrets isolation)

```bash
bash ../agent-portal/sandcat/scripts/create-settings.sh .
# Edit ~/sandcat-secrets/<agent-name>/settings.json with real credentials
bash ../agent-portal/scripts/docker-compose-create.sh .
```

Creates a three-container stack (agent + mitmproxy + WireGuard) where the agent never holds real credentials. See [`sandcat/README.md`](sandcat/README.md) for details.

### Then authenticate Claude

```bash
docker exec -it <agent-name> bash -c 'source ~/.nvm/nvm.sh && claude'
```

## Installation

Agent Portal is deployed as a git-pulled workspace — the same pattern used for `claude-tools` and other shared repos.

### 1. Clone the repo

In your container, clone into `/root/workspaces/agent-portal`:

```bash
mkdir -p /root/workspaces
git clone "https://${GH_TOKEN}@github.com/your-org/agent-portal.git" /root/workspaces/agent-portal
```

### 2. Create your config file

Copy the example config for your agent and save it in your agent directory:

```bash
cp /root/workspaces/agent-portal/examples/coder.config.json /root/agent-coder/portal.config.json
```

Edit the config to match your agent's environment. See [Configuration](#configuration) below for all options.

### 3. Update `scripts/start.sh`

Replace the old portal-server.js supervisor line with agent-portal. Change this:

```bash
supervise "portal-server" node scripts/portal-server.js
```

To this:

```bash
# Pull latest portal code on startup
git -C /root/workspaces/agent-portal pull --ff-only 2>/dev/null || true

# Start the shared portal
supervise "portal-server" node /root/workspaces/agent-portal/index.js /root/agent-coder/portal.config.json
```

Adjust the config path to match your agent directory (e.g., `/root/agent-pm/portal.config.json`).

The `pidFile` in your config should match the PID file your supervisor expects. The portal writes its PID to this file on startup and cleans it up on exit, so the existing supervisor restart logic will work unchanged.

### 4. Verify

Restart the container or kill the old portal-server process. The supervisor will start agent-portal automatically. Confirm it's working:

```bash
curl -s http://localhost:<port>/api/status | head -c 200
curl -s http://localhost:<port>/ | head -c 100
```

You should see JSON status from the first and `<!DOCTYPE html>` from the second.

### 5. Clean up

Once verified, the old `scripts/portal-server.js` can be removed. It is no longer needed.

## Secrets Isolation

For production deployments, agents can run behind a Sandcat proxy that keeps real credentials out of the agent container. See [`sandcat/README.md`](sandcat/README.md) for setup instructions.

## Updating

To update the portal, pull the latest code in the workspace:

```bash
git -C /root/workspaces/agent-portal pull --ff-only
```

Then restart the portal process (kill the old PID or restart the container). If you added the `git pull` to `start.sh` as shown above, updates happen automatically on every container restart.

## Scheduled failure alerts

With `TELEGRAM_TOKEN` and `TELEGRAM_CHAT_ID` configured, three consecutive failed
scheduled harness cycles trigger a Telegram alert naming the agent, the first
failure time, and the first line of the final attempt's transcript. Continued
failures send at most one reminder every 24 hours. The first completed successful
cycle sends one recovery message.

Only alerted agents receive a `logs/cycle-failure-alert.json` file under their
configured data directory; recovery removes it. Healthy agents and agents without
Telegram configuration create no alert state. Notification failures are nonfatal
and remain eligible for retry.

## Configuration

Each agent has a `portal.config.json` with these fields:

### Required

| Field | Description | Example |
|-------|-------------|---------|
| `name` | Agent display name | `"Coder"` |
| `port` | HTTP port to listen on | `8082` |
| `agentDir` | Absolute path to agent state directory | `"/root/agent-coder"` |
| `cronFile` | Path to agent's cron file | `"/etc/cron.d/agent-coder"` |
| `lockFile` | Path to cycle lock file | `"/tmp/agent-coder.lock"` |
| `pidFile` | Path to portal PID file | `"/tmp/agent-coder-portal-server.pid"` |
| `authors` | Map of author names to `{ color, bg }` for badge styling | See examples |

### Optional

| Field | Description | Default |
|-------|-------------|---------|
| `dataDir` | Subdirectory under `agentDir` where all framework-managed mutable state lives (`logs/`, `journals/`, `memory/`, `content/`, `config/`, `input/`, `output/`, `uploads/`, etc.). Operator-owned files (`CLAUDE.md`, `agent.yaml`, `today.md`, `roadmap.md`, `scripts/`, `skills/`) stay at `agentDir` regardless. Set to `"data"` to keep mutable state in a single directory that can be gitignored or mounted as a separate volume. | `"."` (everything at agentDir root — legacy layout) |

**Recommended layout when `dataDir: "data"` is set:**

```
<agentDir>/
├── CLAUDE.md              # operator-owned, code repo
├── agent.yaml             # operator-owned, code repo
├── portal.config.json     # operator-owned, code repo
├── scripts/, skills/      # operator-owned, code repo
└── data/                  # gitignored (or mounted volume in hosted)
    ├── logs/
    ├── journals/
    ├── memory/
    ├── content/items/
    ├── config/
    ├── input/feedback/
    ├── output/
    └── uploads/
```

Add `data/` to `.gitignore` so cycle writes don't pollute git history. For a local-rollback safety net, `git init` inside `data/` as a separate, non-pushed repo.

`features.library.dataDir` (and similar per-feature path overrides) are resolved relative to `<agentDir>/<dataDir>`. With default `dataDir: "."` the absolute resolution is identical to the legacy layout, so no agent needs to change its config to keep working — opt in when you're ready.

**Migrating an existing agent** (see [`instructions/data-layout.md`](instructions/data-layout.md) for the full guide):

1. Set `"dataDir": "data"` in `portal.config.json`.
2. `git mv` your data directories into `data/`:
   ```bash
   mkdir -p data
   for d in logs journals memory content config input output uploads requests; do
     [ -d "$d" ] && git mv "$d" "data/$d"
   done
   ```
3. `git rm --cached -r data/`, then add `data/` to `.gitignore`.
4. Update `CLAUDE.md` and `agent.yaml` path references (the framework doesn't read these — the model does).
5. Smoke-test a respond cycle to confirm writes land at the new locations.

When a target agent has `portal.config.json`, its `dataDir` (or the default `"."`) takes precedence over an inherited `DATA_DIR`. Shell utilities and the content publisher use the environment only when the target has no config file.

The framework reads `dataDir` from `portal.config.json` and propagates it via three mechanisms:
- **Node routes** call `dataPath(config, ...)` from `lib/helpers.js`
- **Shell scripts** source `read-harness-config.sh` (exports `DATA_DIR`)
- **Python scripts** (`memory-index.py`, `memory-search.py`) accept `--data-dir` or the `DATA_DIR` env var

### Harness

The `harness` object picks the CLI that runs each cycle. Omit it for Claude Code.

| Field | Description | Default |
|-------|-------------|---------|
| `type` | Harness the agent runs by default: `claude-code`, `codex`, `letta-code`, `goose`, `script` | `"claude-code"` |
| `types` | Every harness the agent can run. `vm-setup.sh` installs the Codex CLI when `codex` is listed; the portal reports auth for each | `[type]` |
| `command` | Your own launcher (a wrapper script). When set, the wrapper chooses the harness and the override below does not apply | `claude --print` for claude-code, `scripts/codex-harness.sh` for codex |
| `extraFlags` | Flags appended to the default type's command | Claude Code: `--effort max` + the allowed-tools list |

**Switching harness.** With two or more `types` and no `command`, a one-word `.harness-override` file in the agent directory (e.g. `codex`) selects which listed harness runs, starting with the next cycle — no restart. Delete the file to go back to `type`. Flenderson's harness dropdown writes this file; add `.harness-override` to the agent's `.gitignore`. `GET /api/harness/status` reports `selected`, `defaultType` and `switchable`.

```json
"harness": { "type": "claude-code", "types": ["claude-code", "codex"] }
```

The built-in Codex launcher (`scripts/codex-harness.sh`) runs `codex exec` with the sandbox bypassed (the container is the sandbox) and high reasoning effort, trusts the Sandcat CA, passes the agent's `.mcp.json` stdio servers to Codex, and turns a Codex run that exits 0 after a rate-limit or stream error into a failure so `wake.sh` retries it. Codex needs a one-time `codex login --device-auth` in the container; `~/.codex` is bind-mounted from the host. Codex reads `AGENTS.md`, not `CLAUDE.md`, so give the agent an `AGENTS.md` that points at its instructions.

### Features

The `features` object controls which tabs and routes are enabled. Omit a key to disable it.

| Field | Type | Description |
|-------|------|-------------|
| `tabs` | `string[]` | Tab order. Default: `["journal", "status"]`. Available: `journal`, `status`, `github`, `roadmap`, `health`, `requests`, `outputs`, `project`, `chat` (see [Chat](#chat)) |
| `github` | `{ repos: string[] }` | Enable GitHub tab with repo list |
| `roadmap` | `true` | Enable roadmap tab (reads `roadmap.md` from agentDir) |
| `health` | `true` | Enable health tab (reads `health.yaml` from agentDir) |
| `requests` | `true` | Enable requests tab (reads/writes `requests.yaml`) |
| `outputs` | `true` | Enable outputs tab (reads `output/` directory in agentDir) |
| `feedback` | `true` | Enable feedback routes (reads/writes `input/feedback/` in agentDir) |
| `deploy` | `true` | Enable deploy signal route (writes signal file for supervisor) |
| `serviceRestart` | `string[]` | Allowlist of service names that can be restarted via API |

### Authentication

The optional `auth` object enables Tailscale identity-based authentication. When configured, only requests with a valid `Tailscale-User-Login` header from an allowlisted user are permitted. The `/api/health` endpoint is always exempt.

| Field | Type | Description |
|-------|------|-------------|
| `allowedUsers` | `string[]` | List of Tailscale login identities (e.g., `["robhunter@github"]`). When empty or omitted, auth is disabled (local dev mode). |

**Example config:**

```json
{
  "auth": {
    "allowedUsers": ["robhunter@github"]
  }
}
```

**How it works:**
1. Set up [Tailscale Serve](https://tailscale.com/kb/1312/serve) to proxy to the portal port
2. Tailscale injects `Tailscale-User-Login` and `Tailscale-User-Name` headers automatically
3. The portal checks the login against `allowedUsers`
4. Unauthorized requests get 401 (no identity) or 403 (not in allowlist)

### Chat

Chat keeps one Claude Code process alive per agent and feeds it messages over stdin, instead of starting `claude --print` for every message the way cycles do. A reply starts streaming in about the time the model takes to answer. It is Claude Code only: an agent whose cycles run on another harness still chats through `claude`.

To turn it on, add `"chat"` to `features.tabs`. That gives the agent a Chat tab: a message thread that streams replies, laid out for a phone. A `chat` key on its own (`"chat": {}`) enables the API without the tab, for a client other than the portal. The `chat` object tunes the session, and every field has a default.

| Field | Description | Default |
|-------|-------------|---------|
| `model` | Model for chat, as `claude --model` takes it (`"sonnet"`, `"haiku"`, or a full name) | the CLI's default |
| `effort` | Effort level, as `claude --effort` takes it. Cycles run at `max`; chat trades depth for speed. | `"medium"` |
| `idleTimeoutMinutes` | Stop the process after this long without a message. The conversation survives: the next message resumes it. | `30` |
| `sessionMaxAgeHours` | Start a new conversation once the current one is this old, so context does not grow forever. | `24` |
| `allowedTools` | Tools the chat session may use | `Bash`, `Edit`, `Write`, `Read`, `Glob`, `Grep`, `WebSearch`, `WebFetch` |

**The chat prompt.** Chat appends [`lib/chat-prompt.md`](lib/chat-prompt.md) to the system prompt: answer like a text message, look up only what the question needs, keep edits small. To replace it for one agent, set `chat-prompt` in that agent's `agent.yaml`, the same way as `respond-prompt`. It is read when a chat process starts, and Claude Code records a conversation's system prompt once, so a change applies from the next new conversation.

**Chat does not take the cycle lock.** It is for asking about work and adding todos while a cycle may be running, and a cycle can hold the lock for hours. Both can therefore write to the agent's files at once. The chat prompt asks for small, targeted edits and no commits; whatever chat writes is committed by the next cycle.

**State.** The session id lives in `<dataDir>/state/chat-session.json` and the transcript in `<dataDir>/logs/chat.jsonl` (`{ ts, role: "human" | "agent", text }` per line). Because the session id is on disk, a portal restart or a framework update does not end the conversation.

**API.** Sending and receiving are separate requests, so a client that loses its connection mid-reply (a phone that slept) can reconnect and catch up while the turn carries on.

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/chat/send` `{"text": "..."}` | Hand a message to the session. `202` at once; the reply arrives on the stream. `409` while a reply is in progress. |
| GET | `/api/chat/stream` | Server-sent events, described below. |
| GET | `/api/chat/history?limit=N` | The last N transcript entries (default 100, at most 500), oldest first. |
| GET | `/api/chat/status` | `{ state, sessionId, startedAt, lastEventId }`, where `state` is `stopped` (no process), `idle` or `busy`. |
| POST | `/api/chat/reset` | Forget the conversation. The next message starts a new one. |

The stream opens with one `event: hello` frame carrying the same object as `/api/chat/status`. Every frame after that has an `id` and a JSON body with the same `id`, a `ts` and a `type`:

| `type` | Fields | Meaning |
|---|---|---|
| `user` | `text` | A message was sent (by this client or another). |
| `delta` | `text` | The next piece of the reply, as the model writes it. |
| `tool` | `name` | The agent started a tool call. |
| `reply` | `text` | The turn is over; `text` is the complete reply. |
| `error` | `message` | The turn failed. No reply follows. |
| `state` | `state` | The session became `busy`, `idle` or `stopped`. |

Pass `?after=<id>`, or let `EventSource` send `Last-Event-ID` on its own reconnects, to be replayed the buffered events newer than `<id>` (the last 1000 are kept) before live ones. A client with no cursor is treated as new: it is sent only the reply in flight, if there is one, and should read earlier turns from `/api/chat/history`. Ids keep rising across a portal restart, so a saved cursor stays valid.

### Sidebar

The `sidebar` object controls the sidebar layout.

| Field | Type | Description |
|-------|------|-------------|
| `type` | `"simple"` or `"projects"` | Simple shows status dot + cron controls. Projects shows a project list sidebar. Default: `"simple"` |
| `projectsDir` | `string` | Subdirectory of agentDir containing project `.md` files (when type is `"projects"`) |
| `runningLog` | `true` | Show "Running Log" entry in project sidebar for cross-project journal |

## Where the agent's repo is pushed

`scripts/commit.sh` commits the agent's own repo at the end of every cycle and pushes `main`. Two optional `agent.yaml` keys choose where:

| Key | Meaning | Default |
|-----|---------|---------|
| `git-remote` | Full URL of the agent's repo, without credentials. `https` URLs get the token inserted; `file://` and ssh URLs are pushed as-is. | `https://github.com/<repo>.git` |
| `git-token-env` | Name of the environment variable holding the token for that remote. | `GH_TOKEN` |

```yaml
git-remote: https://dev.azure.com/your-org/your-project/_git/your-agent
git-token-env: AZURE_DEVOPS_TOKEN
```

Agents that set neither keep the previous behaviour, including skipping the push quietly when `GH_TOKEN` is unset. A push that fails keeps the commit locally (the next successful push carries it), does not fail the cycle, and is logged as an `error` event with the reason; the token is redacted from all output.

## Example Configs

See `examples/` for complete configs:

- `coder.config.json` — Simple sidebar, GitHub tab
- `pm.config.json` — Simple sidebar, GitHub + roadmap + health + requests tabs
- `bobbo.config.json` — Project sidebar, outputs + feedback + deploy

## Directory Structure

Agent Portal expects the following structure in `agentDir`:

```
agentDir/
├── journals/          # Monthly journal files (YYYY-MM.md)
├── logs/
│   └── events.jsonl   # Cycle events
├── today.md           # Current priorities (optional)
├── roadmap.md         # Roadmap content (if features.roadmap)
├── health.yaml        # Health data (if features.health)
├── requests.yaml      # Requests data (if features.requests)
├── output/            # Output files (if features.outputs)
├── input/
│   └── feedback/      # Feedback YAML files (if features.feedback)
└── projects/          # Project .md files (if sidebar.type is "projects")
```

## Commands

### Run tests

```bash
npm test              # runs both node and shell tests (same as CI)
npm run test:node     # node tests only (test/*.test.js)
npm run test:shell    # shell tests only (test/*.test.sh)
```

The Python CI job also runs the Sandcat tests and the memory helper regressions.
Run the memory checks locally with Python and NumPy installed; they use SQLite
in memory and do not load an embedding model:

```bash
python scripts/memory-index-tz-test.py
python scripts/memory-index-record-test.py
python scripts/memory-search-fts-test.py
```

Memory indexing retains each distinct source record, including similar entries
and repeated text at different timestamps. Only an exact match of source,
timestamp, author, tag and complete text is skipped. Existing databases receive
one automatic full scan to recover records previously omitted by semantic
deduplication; saved rows and embeddings are preserved. `--reindex` can repeat
this scan without duplicating or re-embedding records already stored. Recovery
requires the original journals and event log to remain available.

### Visual verification (shot-scraper)

Agents verify UI work by screenshotting it:

```bash
scripts/memory-venv/bin/shot-scraper <url> -o /tmp/shot.png
```

`scripts/vm-setup.sh` provisions this, but a container can lose it — and the
interesting failure is that it half-works. The CLI and a 600MB Chromium can both
be present while every screenshot fails, because the system libraries Chromium
links against were never installed. Nothing about the installed files
distinguishes that container from a healthy one.

So the setup script checks by taking a screenshot rather than by looking for
files:

```bash
bash scripts/browser-setup.sh --check   # verify only, exit 1 if broken (~1s, offline)
bash scripts/browser-setup.sh           # verify, and install whatever is missing
```

Run the second form if `--check` fails or if shot-scraper starts erroring
mid-cycle; it is idempotent and returns in about a second when nothing is
missing.

### Start the agent-controller

The agent-controller is an HTTP supervisor service that manages agent Docker containers (exec commands, restart, stream logs, trigger cycles). It listens on port 9090 by default.

```bash
cd agent-controller && npm start
```

Or with a custom config path:

```bash
node agent-controller/index.js /path/to/agent-controller.yaml
```

See [`agent-controller/agent-controller.yaml`](agent-controller/agent-controller.yaml) for configuration (listen address, agent permissions, auth credentials).

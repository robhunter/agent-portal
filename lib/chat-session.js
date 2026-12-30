// chat-session.js — One long-lived Claude Code process per agent, for chat.
//
// A cycle (wake.sh, respond.sh) starts `claude --print`, hands it one prompt and
// lets it exit. Chat cannot afford that: the process start, the instructions and
// the wake-time recall are paid again on every message. This keeps one process
// alive instead and feeds it turns over stdin (`--input-format stream-json`),
// so a reply starts streaming in about the time the model takes to answer.
//
// The process is disposable; the conversation is not. The session id is written
// to <dataDir>/state/chat-session.json, so a process killed for being idle, or
// lost when the portal restarts, comes back with `--resume` on the next message.
//
// Chat deliberately does not take the cycle lock. It is for asking about work
// and adding todos while a cycle may be running; waiting for the lock would
// mean waiting hours.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { EventEmitter } = require('events');
const yaml = require('js-yaml');
const { dataPath } = require('./helpers');

const DEFAULT_PROMPT_FILE = path.join(__dirname, 'chat-prompt.md');
const DEFAULT_ALLOWED_TOOLS = ['Bash', 'Edit', 'Write', 'Read', 'Glob', 'Grep', 'WebSearch', 'WebFetch'];
const DEFAULTS = {
  command: 'claude',
  effort: 'medium',
  idleTimeoutMinutes: 30,
  sessionMaxAgeHours: 24,
};
// Events kept for a client that reconnects mid-reply (a phone that slept).
const EVENT_BUFFER_SIZE = 1000;
// How long a process gets to exit after its stdin closes before it is killed.
const STOP_GRACE_MS = 5000;

/**
 * The chat prompt: `chat-prompt` in agent.yaml when the agent sets one,
 * otherwise the framework default. Read at every process start, so an edit
 * applies to the next session without restarting the portal.
 */
function readChatPrompt(config) {
  try {
    const agentYaml = yaml.load(fs.readFileSync(path.join(config.agentDir || '.', 'agent.yaml'), 'utf-8'));
    const own = agentYaml && agentYaml['chat-prompt'];
    if (typeof own === 'string' && own.trim()) return own.trim();
  } catch {}
  return fs.readFileSync(DEFAULT_PROMPT_FILE, 'utf-8').trim();
}

class ChatSession extends EventEmitter {
  constructor(config) {
    super();
    this.config = config;
    this.settings = { ...DEFAULTS, ...(config.chat || {}) };
    this.stateFile = dataPath(config, 'state', 'chat-session.json');
    this.transcriptFile = dataPath(config, 'logs', 'chat.jsonl');
    this.proc = null;
    this.busy = false;
    this.events = [];
    // Seeded from the clock so ids keep rising across a portal restart: a
    // client that reconnects with the last id it saw must not have the new
    // process's events filtered out as already seen.
    this.nextEventId = Date.now() * 1000;
    this.idleTimer = null;
    this.pending = null;   // the message a turn is in flight for
    this.turnText = [];    // text blocks of the reply so far

    // A portal that exits must not leave its chat process running.
    this._onExit = () => { if (this.proc) this.proc.kill(); };
    process.on('exit', this._onExit);
  }

  get state() {
    if (this.busy) return 'busy';
    return this.proc ? 'idle' : 'stopped';
  }

  status() {
    const saved = this._readState();
    return {
      state: this.state,
      sessionId: saved ? saved.sessionId : null,
      startedAt: saved ? saved.startedAt : null,
      lastEventId: this.nextEventId - 1,
    };
  }

  /** Buffered events newer than `id`, oldest first. */
  eventsAfter(id) {
    return this.events.filter(e => e.id > id);
  }

  /** The last `limit` transcript lines: { ts, role: 'human' | 'agent', text }. */
  history(limit = 100) {
    let lines;
    try {
      lines = fs.readFileSync(this.transcriptFile, 'utf-8').split('\n').filter(Boolean);
    } catch {
      return [];
    }
    const entries = [];
    for (const line of lines.slice(-limit)) {
      try { entries.push(JSON.parse(line)); } catch {}
    }
    return entries;
  }

  /**
   * Send one message. Returns as soon as it is handed to the process; the
   * reply arrives as events. Throws when the text is empty or a turn is
   * already in flight.
   */
  send(text) {
    const message = typeof text === 'string' ? text.trim() : '';
    if (!message) throw new Error('Text is required');
    if (this.busy) throw new Error('A reply is already in progress');

    this.busy = true;
    this.pending = message;
    this.turnText = [];
    this._appendTranscript('human', message);
    this._emit({ type: 'user', text: message });
    this._emit({ type: 'state', state: 'busy' });

    if (!this.proc) this._start();
    if (this.proc) this._write(message);
  }

  /** Forget the conversation. The next message starts a new session. */
  reset() {
    this._stopProcess();
    try { fs.unlinkSync(this.stateFile); } catch {}
    this._endTurn();
  }

  /** Stop the process and keep the session, so the next message resumes it. */
  stop() {
    this._stopProcess();
    this._endTurn();
  }

  /** stop(), and detach from the Node process. For tests and shutdown. */
  close() {
    this.stop();
    process.removeListener('exit', this._onExit);
  }

  // ── Process lifecycle ──

  _start(forceNew = false) {
    const saved = forceNew ? null : this._readState();
    const maxAgeMs = this.settings.sessionMaxAgeHours * 3600 * 1000;
    const resumable = saved && saved.sessionId
      && Date.now() - new Date(saved.startedAt).getTime() < maxAgeMs;

    let sessionId;
    if (resumable) {
      sessionId = saved.sessionId;
    } else {
      sessionId = crypto.randomUUID();
      this._writeState({ sessionId, startedAt: new Date().toISOString() });
    }

    const args = [
      '--print', '--verbose',
      '--input-format', 'stream-json',
      '--output-format', 'stream-json',
      '--include-partial-messages',
      '--effort', String(this.settings.effort),
      '--allowedTools', ...(this.settings.allowedTools || DEFAULT_ALLOWED_TOOLS),
      '--append-system-prompt', readChatPrompt(this.config),
    ];
    if (this.settings.model) args.push('--model', String(this.settings.model));
    args.push(resumable ? '--resume' : '--session-id', sessionId);

    // CLAUDECODE marks a nested session; a portal started from one must not pass it on.
    const env = { ...process.env };
    delete env.CLAUDECODE;

    const [command, ...commandArgs] = String(this.settings.command).split(/\s+/).filter(Boolean);
    const proc = spawn(command, [...commandArgs, ...args], {
      cwd: this.config.agentDir || '.',
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    proc.resumed = !!resumable;
    proc.initialized = false;
    this.proc = proc;

    let buffer = '';
    proc.stdout.on('data', (chunk) => {
      buffer += chunk.toString();
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) this._onLine(proc, line);
    });
    let stderrTail = '';
    proc.stderr.on('data', (chunk) => { stderrTail = (stderrTail + chunk.toString()).slice(-2000); });
    // A write to a process that has already died surfaces here, and again as 'close'.
    proc.stdin.on('error', () => {});

    proc.on('error', (err) => this._onClose(proc, null, err.message));
    proc.on('close', (code) => this._onClose(proc, code, stderrTail.trim()));
  }

  _write(message) {
    this.proc.stdin.write(JSON.stringify({
      type: 'user',
      message: { role: 'user', content: message },
    }) + '\n');
  }

  _onClose(proc, code, detail) {
    if (this.proc !== proc) return;   // already replaced or stopped on purpose
    this.proc = null;
    clearTimeout(this.idleTimer);

    // A saved session the CLI no longer has (cleared ~/.claude, or a session
    // from another machine) fails before it starts. Start a fresh one and
    // give it the message that was waiting, rather than losing the message.
    if (proc.resumed && !proc.initialized && this.pending) {
      this._start(true);
      if (this.proc) this._write(this.pending);
      return;
    }

    if (this.busy) {
      this._emit({
        type: 'error',
        message: `Chat process exited${code === null ? '' : ` with code ${code}`} before replying${detail ? `: ${detail}` : ''}`,
      });
    }
    this._endTurn();
  }

  _stopProcess() {
    const proc = this.proc;
    if (!proc) return;
    this.proc = null;
    clearTimeout(this.idleTimer);
    proc.stdin.end();
    const killTimer = setTimeout(() => proc.kill('SIGKILL'), STOP_GRACE_MS);
    killTimer.unref();
    proc.once('close', () => clearTimeout(killTimer));
    proc.kill();
  }

  _endTurn() {
    const wasBusy = this.busy;
    this.busy = false;
    this.pending = null;
    this.turnText = [];
    if (wasBusy) this._emit({ type: 'state', state: this.state });
    this._armIdleTimer();
  }

  _armIdleTimer() {
    clearTimeout(this.idleTimer);
    if (!this.proc || this.busy) return;
    const ms = this.settings.idleTimeoutMinutes * 60 * 1000;
    if (!(ms > 0)) return;
    this.idleTimer = setTimeout(() => {
      if (this.busy) return;
      this._stopProcess();
      this._emit({ type: 'state', state: 'stopped' });
    }, ms);
    this.idleTimer.unref();
  }

  // ── Output parsing ──

  _onLine(proc, line) {
    if (this.proc !== proc || !line.trim()) return;
    let msg;
    try { msg = JSON.parse(line); } catch { return; }

    if (msg.type === 'system' && msg.subtype === 'init') {
      proc.initialized = true;
      return;
    }
    // A failed --resume reports an error result before it exits; _onClose
    // retries with a fresh session, so that error is not the user's to see.
    if (!proc.initialized) return;
    // A subagent's stream belongs to its tool call, not to the reply.
    if (msg.parent_tool_use_id) return;

    if (msg.type === 'stream_event' && msg.event) {
      const event = msg.event;
      if (event.type === 'content_block_delta' && event.delta && event.delta.type === 'text_delta') {
        this._emit({ type: 'delta', text: event.delta.text });
      } else if (event.type === 'content_block_start' && event.content_block
        && event.content_block.type === 'tool_use') {
        this._emit({ type: 'tool', name: event.content_block.name });
      }
      return;
    }

    if (msg.type === 'assistant' && msg.message && Array.isArray(msg.message.content)) {
      for (const block of msg.message.content) {
        if (block.type === 'text' && block.text) this.turnText.push(block.text);
      }
      return;
    }

    if (msg.type === 'result') {
      // The result carries only the final message; text written before a tool
      // call is part of the reply too.
      const text = this.turnText.join('\n\n').trim() || (typeof msg.result === 'string' ? msg.result : '');
      if (msg.is_error) {
        this._emit({ type: 'error', message: text || `Chat turn failed (${msg.subtype || 'error'})` });
      } else {
        this._appendTranscript('agent', text);
        this._emit({ type: 'reply', text });
      }
      this._endTurn();
    }
  }

  // ── Events, transcript, state file ──

  _emit(fields) {
    const event = { id: this.nextEventId++, ts: new Date().toISOString(), ...fields };
    this.events.push(event);
    if (this.events.length > EVENT_BUFFER_SIZE) this.events.shift();
    this.emit('event', event);
  }

  _appendTranscript(role, text) {
    try {
      fs.mkdirSync(path.dirname(this.transcriptFile), { recursive: true });
      fs.appendFileSync(this.transcriptFile, JSON.stringify({ ts: new Date().toISOString(), role, text }) + '\n');
    } catch (err) {
      console.error('chat: failed to write transcript:', err.message);
    }
  }

  _readState() {
    try {
      const saved = JSON.parse(fs.readFileSync(this.stateFile, 'utf-8'));
      return saved && typeof saved.sessionId === 'string' ? saved : null;
    } catch {
      return null;
    }
  }

  _writeState(state) {
    fs.mkdirSync(path.dirname(this.stateFile), { recursive: true });
    fs.writeFileSync(this.stateFile, JSON.stringify(state, null, 2) + '\n');
  }
}

module.exports = { ChatSession, readChatPrompt, DEFAULT_ALLOWED_TOOLS };

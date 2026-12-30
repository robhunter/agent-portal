// tabs/chat.js — Chat tab client-side JS
// A message thread over /api/chat/*: history on open, then the live event stream.
// Built for a phone first — the input stays above the keyboard and the thread
// scrolls behind it.

function getChatTabJS() {
  return `
// --- Chat tab ---
var _chatSource = null;
var _chatLastId = null;   // newest event id seen; the cursor a reconnect resumes from
var _chatLiveEl = null;   // the agent bubble a reply is streaming into
var _chatLiveText = '';

function _chatEl(id) { return document.getElementById(id); }

function _chatNearBottom() {
  var box = _chatEl('chat-messages');
  return !box || box.scrollHeight - box.scrollTop - box.clientHeight < 80;
}

function _chatScrollToBottom() {
  var box = _chatEl('chat-messages');
  if (box) box.scrollTop = box.scrollHeight;
}

function _chatAddBubble(role, text) {
  var box = _chatEl('chat-messages');
  if (!box) return null;
  var empty = box.querySelector('.empty');
  if (empty) empty.remove();
  var stick = _chatNearBottom();
  var el = document.createElement('div');
  el.className = 'chat-msg ' + role;
  if (role === 'agent') {
    el.innerHTML = '<div class="md-content">' + renderMarkdown(text) + '</div>';
    el.querySelectorAll('a').forEach(function(a) { a.target = '_blank'; a.rel = 'noopener'; });
  } else {
    el.textContent = text;
  }
  box.appendChild(el);
  if (stick || role === 'human') _chatScrollToBottom();
  return el;
}

function _chatSetStatus(text) {
  var el = _chatEl('chat-status-text');
  if (el) el.textContent = text || '';
}

function _chatSetBusy(busy) {
  var btn = _chatEl('chat-send');
  if (btn) btn.disabled = busy;
  if (busy) _chatSetStatus(PORTAL_CONFIG.name + ' is thinking…');
  else _chatSetStatus('');
}

// Close out the bubble a reply was streaming into. With final text it becomes
// rendered markdown; without (the turn failed) it keeps what had arrived.
function _chatFinishLive(text) {
  var stick = _chatNearBottom();
  if (_chatLiveEl) {
    _chatLiveEl.classList.remove('streaming');
    if (text != null) {
      _chatLiveEl.innerHTML = '<div class="md-content">' + renderMarkdown(text) + '</div>';
      _chatLiveEl.querySelectorAll('a').forEach(function(a) { a.target = '_blank'; a.rel = 'noopener'; });
    }
  } else if (text) {
    _chatAddBubble('agent', text);
  }
  _chatLiveEl = null;
  _chatLiveText = '';
  if (stick) _chatScrollToBottom();
}

function _chatOnEvent(e) {
  if (e.id != null) _chatLastId = e.id;
  if (e.type === 'user') {
    _chatAddBubble('human', e.text);
  } else if (e.type === 'delta') {
    var stick = _chatNearBottom();
    if (!_chatLiveEl) {
      _chatLiveEl = _chatAddBubble('agent', '');
      if (!_chatLiveEl) return;
      _chatLiveEl.classList.add('streaming');
      _chatLiveText = '';
    }
    // Plain text while it streams: half a markdown table is not worth rendering.
    _chatLiveText += e.text;
    _chatLiveEl.textContent = _chatLiveText;
    _chatSetStatus('');
    if (stick) _chatScrollToBottom();
  } else if (e.type === 'tool') {
    _chatSetStatus('Using ' + e.name + '…');
  } else if (e.type === 'reply') {
    _chatFinishLive(e.text);
  } else if (e.type === 'error') {
    _chatFinishLive(null);
    _chatAddBubble('error', e.message || 'Something went wrong.');
  } else if (e.type === 'state') {
    _chatSetBusy(e.state === 'busy');
  }
}

function _chatOpenStream() {
  if (_chatSource) _chatSource.close();
  // With a cursor the server replays what this client missed; without one it
  // sends only the reply in flight, and the thread above came from history.
  var url = '/api/chat/stream' + (_chatLastId != null ? '?after=' + _chatLastId : '');
  var source = new EventSource(url);
  _chatSource = source;
  source.addEventListener('hello', function(ev) {
    var status = JSON.parse(ev.data);
    _chatSetBusy(status.state === 'busy');
    if (_chatLastId == null) _chatLastId = status.lastEventId;
  });
  source.onmessage = function(ev) { _chatOnEvent(JSON.parse(ev.data)); };
  source.onerror = function() {
    if (_chatSource !== source) return;
    // EventSource retries by itself (sending Last-Event-ID) unless it gave up.
    _chatSetStatus('Reconnecting…');
    if (source.readyState === 2) setTimeout(function() { if (_chatSource === source) _chatOpenStream(); }, 2000);
  };
}

function _closeChat() {
  if (_chatSource) { _chatSource.close(); _chatSource = null; }
  _chatLiveEl = null;
  _chatLiveText = '';
  document.body.classList.remove('chat-open');
}

// A phone that slept can come back with a stream the browser silently dropped.
document.addEventListener('visibilitychange', function() {
  if (document.visibilityState !== 'visible' || currentTab !== 'chat' || !_chatEl('chat-messages')) return;
  if (!_chatSource || _chatSource.readyState === 2) _chatOpenStream();
});

function _chatAutoGrow() {
  var input = _chatEl('chat-input');
  if (!input) return;
  input.style.height = 'auto';
  input.style.height = Math.min(input.scrollHeight, 140) + 'px';
}

function _chatKeydown(ev) {
  // Enter sends from a keyboard; on a touch screen it is the only way to a new line.
  var touch = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
  if (ev.key === 'Enter' && !ev.shiftKey && !touch && !ev.isComposing) {
    ev.preventDefault();
    sendChat();
  }
}

async function sendChat() {
  var input = _chatEl('chat-input');
  var btn = _chatEl('chat-send');
  var text = input.value.trim();
  if (!text || btn.disabled) return;
  btn.disabled = true;
  try {
    var res = await fetch('/api/chat/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: text }),
    });
    if (res.status === 202) {
      // The message itself comes back on the stream, like everything else.
      input.value = '';
      _chatAutoGrow();
      _chatSetBusy(true);
    } else {
      var data = await res.json().catch(function() { return {}; });
      btn.disabled = res.status === 409;
      _chatSetStatus(data.error || 'Failed to send');
    }
  } catch (err) {
    btn.disabled = false;
    _chatSetStatus('Failed to send — check your connection');
  }
}

async function newChat() {
  if (!confirm('Start a new conversation? ' + PORTAL_CONFIG.name + ' will not remember this one.')) return;
  await fetch('/api/chat/reset', { method: 'POST' });
  _chatLiveEl = null;
  _chatLiveText = '';
  var box = _chatEl('chat-messages');
  if (box) box.innerHTML = '<div class="empty">New conversation. Say something.</div>';
  _chatSetBusy(false);
}

async function loadChat() {
  _closeChat();
  _chatLastId = null;
  document.body.classList.add('chat-open');
  var contentEl = document.getElementById('content');
  contentEl.innerHTML = '<div id="chat">'
    + '<div id="chat-messages"><div class="empty">Loading…</div></div>'
    + '<div id="chat-status"><span id="chat-status-text"></span><a href="#" onclick="newChat();return false">New chat</a></div>'
    + '<form id="chat-form" onsubmit="sendChat();return false">'
    + '<textarea id="chat-input" rows="1" placeholder="Message ' + escapeHtml(PORTAL_CONFIG.name) + '" oninput="_chatAutoGrow()" onkeydown="_chatKeydown(event)"></textarea>'
    + '<button type="submit" id="chat-send">Send</button>'
    + '</form></div>';
  var box = _chatEl('chat-messages');
  try {
    var res = await fetch('/api/chat/history?limit=100');
    var data = await res.json();
    if (!res.ok) throw new Error(data.error || 'HTTP ' + res.status);
    box.innerHTML = '';
    if (!data.entries.length) box.innerHTML = '<div class="empty">No messages yet. Say something.</div>';
    data.entries.forEach(function(entry) { _chatAddBubble(entry.role === 'human' ? 'human' : 'agent', entry.text); });
    _chatScrollToBottom();
  } catch (err) {
    box.innerHTML = '<div class="empty">Failed to load chat</div>';
    return;
  }
  // Still on this tab? A slow history fetch can finish after the user moved on.
  if (currentTab !== 'chat' || !_chatEl('chat-messages')) return;
  document.body.classList.add('chat-open');
  _chatOpenStream();
}
`;
}

module.exports = { getChatTabJS };

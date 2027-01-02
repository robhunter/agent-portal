// client-core.js — Shared client-side JavaScript for the agent portal SPA
// Returns a string of JS to be embedded in the HTML page

/**
 * Get the core client-side JS string.
 * Includes: escapeHtml, formatTimestamp, formatShortDate, formatUptime,
 * tab navigation, status dot, next-run, cron toggle, cycle controls,
 * quick stats, journal tab (load + submit), status tab.
 */
function getClientCore() {
  return `
var _perfStats = {
  pageStart: performance.now(),
  initialLoad: null,
  tabLoads: {},
  apiCalls: [],
};

var _origFetch = window.fetch;
window.fetch = function() {
  var url = typeof arguments[0] === 'string' ? arguments[0] : (arguments[0] && arguments[0].url || '');
  var t0 = performance.now();
  return _origFetch.apply(this, arguments).then(function(res) {
    _perfStats.apiCalls.push({ url: url, ms: Math.round(performance.now() - t0), status: res.status });
    if (_perfStats.apiCalls.length > 50) _perfStats.apiCalls.shift();
    return res;
  });
};

let currentTab = PORTAL_CONFIG.tabs[0] || 'journal';
let suppressPushState = false;
// In projects-sidebar mode, url-state.js owns history (it calls pushURLState after
// switchTab). When true, switchTab skips its own history write so that override is
// the single source of truth — otherwise each tab switch pushes two entries (#259).
let skipTabHistory = false;

function toggleSidebar() {
  document.getElementById('sidebar').classList.toggle('open');
  document.getElementById('sidebar-overlay').classList.toggle('open');
}

function closeSidebar() {
  document.getElementById('sidebar').classList.remove('open');
  document.getElementById('sidebar-overlay').classList.remove('open');
}

function escapeHtml(s) {
  return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

// Render agent/user-authored markdown for innerHTML insertion. Current marked does
// NOT sanitize raw HTML in markdown (the sanitize option was removed in v0.7+), so the
// parsed output is passed through DOMPurify to strip <script>, on*= handlers, and
// javascript: URLs before it reaches innerHTML — closing the stored-XSS sink for any
// field that can carry externally-derived content. If either library is unavailable,
// show escaped source text instead.
function renderMarkdown(s) {
  var source = s == null ? '' : String(s);
  if (typeof DOMPurify === 'undefined' || !DOMPurify || typeof DOMPurify.sanitize !== 'function' ||
      typeof marked === 'undefined' || !marked || typeof marked.parse !== 'function') {
    return '<pre>' + escapeHtml(source) + '</pre>';
  }
  return DOMPurify.sanitize(marked.parse(source));
}

function formatTimestamp(isoStr) {
  const d = new Date(isoStr);
  if (isNaN(d.getTime())) return isoStr;
  return d.toLocaleDateString() + ' ' + d.toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'});
}

function fixOutputLinks(container) {
  container.querySelectorAll('.journal-entry-body a').forEach(function(a) {
    var href = a.getAttribute('href') || '';
    var match = href.match(/\\.\\.\\/output\\/(.+)$/);
    if (match && typeof viewOutput === 'function') {
      a.href = '#';
      a.onclick = function(e) {
        e.preventDefault();
        var filename = decodeURIComponent(match[1]);
        var tabsEl = document.getElementById('tabs');
        if (tabsEl) tabsEl.classList.remove('tabs-hidden');
        if (typeof switchTab === 'function') switchTab('outputs');
        viewOutput(filename);
        return false;
      };
    } else {
      a.target = '_blank';
      a.rel = 'noopener';
    }
  });
}

function formatShortDate(isoStr) {
  const d = new Date(isoStr);
  if (isNaN(d.getTime())) return isoStr;
  return d.toLocaleDateString();
}

function formatUptime(seconds) {
  if (seconds < 60) return seconds + 's';
  if (seconds < 3600) return Math.floor(seconds / 60) + 'm';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return h + 'h ' + m + 'm';
}

// --- Jump to top ---
(function() {
  var btn = document.getElementById('jump-top-btn');
  var content = document.getElementById('content');
  if (btn && content) {
    content.addEventListener('scroll', function() {
      btn.style.opacity = content.scrollTop > 200 ? '1' : '0';
      btn.style.pointerEvents = content.scrollTop > 200 ? 'auto' : 'none';
    }, { passive: true });
    btn.style.opacity = '0';
    btn.style.pointerEvents = 'none';
    btn.style.transition = 'opacity 0.2s';
  }
})();

// --- Status dot ---
async function updateStatusDot() {
  try {
    const res = await fetch('/api/status');
    const data = await res.json();

    // The tab icon rides on this poll rather than one of its own — it is the
    // same payload, already on a 10s timer.
    if (typeof setFavicon === 'function') setFavicon(data);

    const dot = document.getElementById('status-dot');
    if (dot) {
      if (data.lastWake && data.lastWake.ts) {
        const hoursAgo = (Date.now() - new Date(data.lastWake.ts).getTime()) / (1000 * 60 * 60);
        if (hoursAgo < 8) {
          dot.className = 'status-dot status-green';
        } else if (hoursAgo < 24) {
          dot.className = 'status-dot status-yellow';
        } else {
          dot.className = 'status-dot status-red';
        }
        dot.title = 'Last cycle: ' + formatTimestamp(data.lastWake.ts);
      } else {
        dot.className = 'status-dot status-red';
        dot.title = 'No cycle data';
      }
    }

    renderPollStatus(data.poller);

    // Cycle running indicator
    const cycleEl = document.getElementById('cycle-status');
    const cycleText = document.getElementById('cycle-status-text');
    const cycleBtn = document.getElementById('run-cycle-btn');
    const respondBtn = document.getElementById('run-respond-btn');
    if (cycleEl && cycleBtn && respondBtn) {
      if (data.cycleRunning) {
        cycleEl.style.display = 'block';
        cycleText.innerHTML = '<span class="status-dot status-green" style="width:8px;height:8px;vertical-align:middle;margin-right:4px"></span>Agent running';
        cycleText.style.color = '#2e7d32';
        cycleBtn.disabled = true;
        respondBtn.disabled = true;
        cycleBtn.style.opacity = '0.5';
        respondBtn.style.opacity = '0.5';
      } else {
        cycleEl.style.display = 'none';
        cycleBtn.disabled = false;
        respondBtn.disabled = false;
        cycleBtn.style.opacity = '1';
        respondBtn.style.opacity = '1';
      }
    }
  } catch {}
}

// --- Work poller (scripts/poller.sh) ---
// One line under "Next run" when agent.yaml configures poll.command: whether the
// loop is alive, what it last saw due, and its last error. Hidden otherwise.
function pollStatusText(p) {
  if (!p) return null;
  if (p.stale) return { text: 'Polling: not running', color: '#c62828', title: 'No poller tick recorded recently — check logs/supervisor.log' };
  if (!p.enabled) return { text: 'Polling: off (cron disabled)', color: '#888', title: p.command };
  if (!p.ok) return { text: 'Polling: error', color: '#c62828', title: p.error || 'poll command failed' };
  const due = p.dueCount || 0;
  const ago = p.ageSeconds != null ? (p.ageSeconds < 60 ? p.ageSeconds + 's' : Math.round(p.ageSeconds / 60) + 'm') + ' ago' : '';
  return {
    text: 'Polling: ' + (due ? due + ' due' : 'nothing due') + (ago ? ' \u00b7 checked ' + ago : ''),
    color: due ? '#2e7d32' : '#888',
    title: (p.due && p.due.length ? 'Due:\\n' + p.due.join('\\n') + '\\n\\n' : '') + 'Every ' + p.intervalSeconds + 's: ' + p.command
      + (p.lastLaunchAt ? '\\nLast poller-started cycle: ' + p.lastLaunchAt : ''),
  };
}

function renderPollStatus(p) {
  const el = document.getElementById('poll-status');
  if (!el) return;
  const st = pollStatusText(p);
  if (!st) { el.style.display = 'none'; return; }
  el.style.display = 'block';
  el.textContent = st.text;
  el.style.color = st.color;
  el.title = st.title;
}

// --- Harness credentials status ---
async function updateHarnessStatus() {
  const el = document.getElementById('harness-status');
  if (!el) return;
  var label = (PORTAL_CONFIG && PORTAL_CONFIG.harnessLabel) || 'Claude';
  try {
    const res = await fetch('/api/harness/status');
    const data = await res.json();
    if (data.harnesses) {
      el.innerHTML = data.harnesses.map(h =>
        '<span class="status-dot ' + (h.loggedIn ? 'status-green' : 'status-red') + '" style="width:8px;height:8px;vertical-align:middle;margin-right:4px"></span>'
        + escapeHtml(h.type) + (h.loggedIn ? ': authenticated' : (h.authError ? ': login failed' : ': not authenticated'))
        + (h.type === data.selected ? ' &middot; <b>active</b>' : '')).join('<br>');
      const failed = data.harnesses.filter(h => h.authError);
      el.title = failed.length ? failed.map(h => h.type + ' login failed at ' + h.authFailedAt + ': ' + h.authError + ' — log in again').join(' · ')
        : (data.loggedIn ? '' : 'a harness credential is missing or expired');
      el.style.color = data.loggedIn ? '#2e7d32' : '#c62828';
    } else if (data.loggedIn) {
      const sub = data.subscriptionType ? ' (' + escapeHtml(data.subscriptionType) + ')' : '';
      el.innerHTML = '<span class="status-dot status-green" style="width:8px;height:8px;vertical-align:middle;margin-right:4px"></span>' + escapeHtml(label) + ': authenticated' + sub;
      el.title = (data.email || '') + (data.authMethod ? ' via ' + data.authMethod : '');
      el.style.color = '#2e7d32';
    } else {
      el.innerHTML = '<span class="status-dot status-red" style="width:8px;height:8px;vertical-align:middle;margin-right:4px"></span>' + escapeHtml(label) + (data.authError ? ': login failed' : ': not authenticated');
      el.title = data.authError ? 'login failed at ' + data.authFailedAt + ': ' + data.authError + ' — log in again' : label + ' credentials missing or expired';
      el.style.color = '#c62828';
    }
  } catch {
    el.textContent = label + ': unknown';
    el.style.color = '#888';
  }
}

// --- Next run ---
async function loadNextRun() {
  try {
    const res = await fetch('/api/next-run');
    const data = await res.json();
    const el = document.getElementById('next-run');

    if (!data.installed) {
      el.textContent = 'Cron not installed';
      el.style.color = '#c62828';
    } else if (data.daemonRunning === false) {
      el.textContent = 'Cron daemon not running';
      el.style.color = '#c62828';
    } else if (data.enabled === false) {
      el.textContent = 'Cron disabled';
      el.style.color = '#c62828';
    } else if (data.error) {
      el.textContent = data.error;
      el.style.color = '#c62828';
    } else {
      const next = new Date(data.next);
      const now = new Date();
      const diffMs = next - now;
      const diffMins = Math.max(0, Math.round(diffMs / 60000));
      let label;
      if (diffMins < 60) {
        label = diffMins + 'm';
      } else {
        const h = Math.floor(diffMins / 60);
        const m = diffMins % 60;
        label = h + 'h ' + m + 'm';
      }
      const timeStr = next.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      el.textContent = 'Next run: ' + timeStr + ' (' + label + ')';
      el.style.color = '#888';
    }
    el.title = 'Cron: ' + (data.cron || 'none');

    // Update toggle button
    const toggleWrap = document.getElementById('cron-toggle-wrap');
    const toggleBtn = document.getElementById('cron-toggle-btn');
    const scheduleEdit = document.getElementById('cron-schedule-edit');
    if (data.installed && data.daemonRunning !== false) {
      toggleWrap.style.display = 'block';
      if (data.enabled === false) {
        toggleBtn.textContent = 'Enable Cron';
        toggleBtn.style.background = '#e8f5e9';
        toggleBtn.style.color = '#2e7d32';
      } else {
        toggleBtn.textContent = 'Disable Cron';
        toggleBtn.style.background = '#fff';
        toggleBtn.style.color = '#555';
      }
      if (scheduleEdit) scheduleEdit.style.display = 'block';
    } else {
      toggleWrap.style.display = 'none';
      if (scheduleEdit) scheduleEdit.style.display = 'none';
    }
  } catch {}
}

async function toggleCron() {
  const btn = document.getElementById('cron-toggle-btn');
  btn.disabled = true;
  btn.textContent = 'Toggling...';
  try {
    await fetch('/api/cron/toggle', { method: 'POST' });
  } catch {}
  btn.disabled = false;
  await loadNextRun();
}

// --- Cron schedule editor ---
async function openScheduleForm() {
  const form = document.getElementById('cron-schedule-form');
  const link = document.getElementById('cron-schedule-edit-link');
  const status = document.getElementById('cron-schedule-status');
  status.textContent = '';
  status.className = '';
  try {
    const res = await fetch('/api/cron/schedule');
    const data = await res.json();
    const intervalSel = document.getElementById('cron-interval');
    const anchorInp = document.getElementById('cron-anchor');
    if (data.interval) {
      intervalSel.value = String(data.interval.intervalHours);
      const hh = String(data.interval.anchorHour).padStart(2, '0');
      const mm = String(data.interval.anchorMinute).padStart(2, '0');
      anchorInp.value = hh + ':' + mm;
    } else {
      intervalSel.value = '2';
      anchorInp.value = '00:00';
      status.textContent = 'Current schedule is custom; saving will overwrite it.';
      status.className = '';
    }
  } catch {
    status.textContent = 'Failed to load current schedule.';
  }
  form.style.display = 'block';
  link.style.display = 'none';
}

function closeScheduleForm() {
  document.getElementById('cron-schedule-form').style.display = 'none';
  document.getElementById('cron-schedule-edit-link').style.display = 'inline';
  document.getElementById('cron-schedule-status').textContent = '';
}

async function saveSchedule() {
  const intervalSel = document.getElementById('cron-interval');
  const anchorInp = document.getElementById('cron-anchor');
  const saveBtn = document.getElementById('cron-schedule-save');
  const status = document.getElementById('cron-schedule-status');
  status.textContent = '';
  status.className = '';

  const intervalHours = parseInt(intervalSel.value, 10);
  const anchorVal = (anchorInp.value || '').trim();
  const m = anchorVal.match(/^(\d{1,2}):(\d{1,2})$/);
  if (!m) {
    status.textContent = 'Anchor time must be HH:MM.';
    return;
  }
  const anchorHour = parseInt(m[1], 10);
  const anchorMinute = parseInt(m[2], 10);

  saveBtn.disabled = true;
  const origText = saveBtn.textContent;
  saveBtn.textContent = 'Saving...';
  try {
    const res = await fetch('/api/cron/schedule', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ intervalHours, anchorHour, anchorMinute }),
    });
    const data = await res.json();
    if (!res.ok || data.error) {
      status.textContent = data.error || 'Save failed.';
    } else {
      status.textContent = 'Saved. Cron expression: ' + data.cron;
      status.className = 'ok';
      await loadNextRun();
      setTimeout(closeScheduleForm, 1500);
    }
  } catch (e) {
    status.textContent = 'Request failed.';
  }
  saveBtn.disabled = false;
  saveBtn.textContent = origText;
}

async function runCycle() {
  const btn = document.getElementById('run-cycle-btn');
  btn.disabled = true;
  btn.textContent = 'Starting...';
  try {
    const res = await fetch('/api/cycle/run', { method: 'POST' });
    const data = await res.json();
    if (!data.ok) alert(data.error || 'Failed to start cycle');
  } catch { alert('Request failed'); }
  btn.disabled = false;
  btn.textContent = 'Run Cycle';
  updateStatusDot();
}

async function runRespond() {
  const btn = document.getElementById('run-respond-btn');
  btn.disabled = true;
  btn.textContent = 'Starting...';
  try {
    const res = await fetch('/api/cycle/respond', { method: 'POST' });
    const data = await res.json();
    if (!data.ok) alert(data.error || 'Failed to start respond cycle');
  } catch { alert('Request failed'); }
  btn.disabled = false;
  btn.textContent = 'Respond';
  updateStatusDot();
}

// --- Tab badges ---
async function loadBadges() {
  try {
    var badgeUrl = '/api/badges';
    if (typeof currentSlug !== 'undefined' && currentSlug) {
      badgeUrl += '?project=' + encodeURIComponent(currentSlug);
    }
    const res = await fetch(badgeUrl);
    const badges = await res.json();
    ['outputs', 'requests', 'todos'].forEach(function(tab) {
      const el = document.getElementById('badge-' + tab);
      if (!el) return;
      if (badges[tab] && badges[tab] > 0) {
        el.textContent = badges[tab] > 99 ? '99+' : badges[tab];
        el.classList.add('visible');
      } else {
        el.textContent = '';
        el.classList.remove('visible');
      }
    });
  } catch {}
}

// --- Quick stats ---
async function loadQuickStats() {
  if (!PORTAL_CONFIG.hasGitHub) return;
  try {
    const [issuesRes, prsRes] = await Promise.all([
      fetch('/api/github/issues'),
      fetch('/api/github/prs'),
    ]);
    const issuesData = await issuesRes.json();
    const prsData = await prsRes.json();
    const issueCount = Array.isArray(issuesData.items) ? issuesData.items.length : 0;
    const openPrCount = Array.isArray(prsData.items) ? prsData.items.filter(function(p) { return p.state === 'OPEN'; }).length : 0;
    const issuesEl = document.getElementById('stat-issues');
    const prsEl = document.getElementById('stat-prs');
    issuesEl.textContent = issueCount + ' issues open';
    issuesEl.style.display = 'block';
    prsEl.textContent = openPrCount + ' PRs open';
    prsEl.style.display = 'block';
  } catch {}
}

// --- Tabs ---
function switchTab(tab) {
  _stopJournalPoll();
  currentTab = tab;
  document.querySelectorAll('.tab').forEach(function(t) {
    t.classList.toggle('active', t.dataset.tab === tab);
  });
  // Update URL with current tab (preserve other params like file)
  var params = new URLSearchParams(window.location.search);
  if (tab !== PORTAL_CONFIG.tabs[0]) {
    params.set('tab', tab);
  } else {
    params.delete('tab');
  }
  // Clear file param when switching away from outputs
  if (tab !== 'outputs') params.delete('file');
  var qs = params.toString();
  var url = qs ? '?' + qs : window.location.pathname;
  if (skipTabHistory) {
    // projects-sidebar mode: url-state.js owns history via pushURLState — skip here.
  } else if (suppressPushState) {
    history.replaceState({ tab: tab }, '', url);
  } else {
    history.pushState({ tab: tab }, '', url);
  }

  const loader = TAB_LOADERS[tab];
  if (loader) {
    var _tabStart = performance.now();
    var result = loader();
    if (result && typeof result.then === 'function') {
      result.then(function() {
        _perfStats.tabLoads[tab] = Math.round(performance.now() - _tabStart);
        loadBadges();
      });
    } else {
      _perfStats.tabLoads[tab] = Math.round(performance.now() - _tabStart);
      loadBadges();
    }
  }
  else document.getElementById('content').innerHTML = '<div class="empty">Unknown tab: ' + escapeHtml(tab) + '</div>';
}

// --- Journal tab ---
var _journalHasMore = false;
var _journalPageSize = 30;

// Edit handlers key off an entry's stable timestamp, not its array position.
// Infinite-scroll prepend (_loadOlderEntriesAuto) shifts every existing entry's
// index, so a positional index baked into an onclick at render time goes stale and
// would target the wrong entry after older entries load (#259 bug 1). The key is a
// sanitized ts (alphanumerics only) so it embeds safely in an onclick attribute and
// in element ids; the resolved entry's raw .ts is what the save PUT sends.
function _journalEntryKey(ts) { return String(ts == null ? '' : ts).replace(/[^0-9A-Za-z]/g, ''); }
function _findJournalEntryByKey(key) {
  if (!_journalEntries) return -1;
  for (var i = 0; i < _journalEntries.length; i++) {
    if (_journalEntries[i] && _journalEntryKey(_journalEntries[i].ts) === key) return i;
  }
  return -1;
}

function renderJournalEntry(e, idx) {
  const dateStr = formatTimestamp(e.ts);
  const editBtn = e.author === 'rob'
    ? '<button class="edit-entry-btn" onclick="startEditEntry(\\\'' + _journalEntryKey(e.ts) + '\\\', false)" title="Edit">Edit</button>' : '';
  return '<div class="journal-entry author-' + escapeHtml(e.author) + '" id="entry-' + idx + '">'
    + '<div class="journal-entry-header">'
    + '<span class="author-badge ' + escapeHtml(e.author) + '">' + escapeHtml(e.author) + '</span>'
    + '<span class="tag-badge tag-' + escapeHtml(e.tag) + '">' + escapeHtml(e.tag) + '</span>'
    + '<span class="timestamp">' + dateStr + '</span>'
    + editBtn
    + '</div>'
    + '<div class="journal-entry-body md-content">' + renderMarkdown(e.content) + '</div>'
    + '</div>';
}

async function loadJournal() {
  const contentEl = document.getElementById('content');
  contentEl.innerHTML = '<div class="empty">Loading journal...</div>';
  try {
    const res = await fetch('/api/journal?limit=' + _journalPageSize);
    const data = await res.json();
    _journalEntries = data.entries || [];
    _journalHasMore = !!data.hasMore;
    let html = '<div class="journal-thread">';

    if (_journalHasMore) {
      html += '<div id="load-older-sentinel" style="text-align:center;padding:12px 0;color:#999;font-size:13px">Loading older entries...</div>';
    }

    if (_journalEntries.length === 0) {
      html += '<div class="empty" style="margin-top:60px">No journal entries yet. Add the first note below.</div>';
    } else {
      _journalEntries.forEach(function(e, idx) {
        html += renderJournalEntry(e, idx);
      });
    }

    html += '</div>';

    // Add note form
    html += '<div id="add-note">'
      + '<h3>Add a note</h3>'
      + '<div id="add-note-form">'
      + '<textarea id="note-text" placeholder="Share an update, observation, or note..."></textarea>'
      + '<div class="form-row">'
      + '<select id="note-tag">'
      + '<option value="note" selected>note</option>'
      + '<option value="output">output</option>'
      + '<option value="feedback">feedback</option>'
      + '<option value="outcome">outcome</option>'
      + '<option value="observation">observation</option>'
      + '<option value="direction">direction</option>'
      + '<option value="question">question</option>'
      + '</select>'
      + '<button id="note-submit" onclick="submitNote()">Add</button>'
      + '</div>'
      + '</div>'
      + '</div>';

    contentEl.innerHTML = html;
    fixOutputLinks(contentEl);
    contentEl.scrollTop = contentEl.scrollHeight;
    _setupJournalScrollObserver();
    _startJournalPoll();
  } catch (err) {
    contentEl.innerHTML = '<div class="empty">Failed to load journal</div>';
  }
}

var _journalPollTimer = null;
var _journalPollInterval = 10000;

function _startJournalPoll() {
  _stopJournalPoll();
  _journalPollTimer = setInterval(_pollForNewEntries, _journalPollInterval);
}

function _stopJournalPoll() {
  if (_journalPollTimer) { clearInterval(_journalPollTimer); _journalPollTimer = null; }
}

async function _pollForNewEntries() {
  if (!_journalEntries || _journalEntries.length === 0) return;
  var newest = _journalEntries[_journalEntries.length - 1].ts;
  try {
    var pollUrl = '/api/journal?after=' + encodeURIComponent(newest);
    if (typeof currentSlug !== 'undefined' && currentSlug) {
      pollUrl = '/api/projects/' + encodeURIComponent(currentSlug) + '/journal?after=' + encodeURIComponent(newest);
    }
    var res = await fetch(pollUrl);
    var data = await res.json();
    var newEntries = data.entries || [];
    if (newEntries.length === 0) return;

    var thread = document.querySelector('.journal-thread');
    if (!thread) return;

    var startIdx = _journalEntries.length;
    _journalEntries = _journalEntries.concat(newEntries);

    var html = '';
    newEntries.forEach(function(e, i) {
      html += renderJournalEntry(e, startIdx + i);
    });

    var addNote = document.getElementById('add-note');
    if (addNote) {
      thread.insertBefore(_htmlToFragment(html), null);
    } else {
      thread.insertAdjacentHTML('beforeend', html);
    }

    fixOutputLinks(thread);

    var contentEl = document.getElementById('content');
    var isNearBottom = contentEl.scrollHeight - contentEl.scrollTop - contentEl.clientHeight < 150;
    if (isNearBottom) {
      contentEl.scrollTop = contentEl.scrollHeight;
    }
  } catch {}
}

function _htmlToFragment(html) {
  var temp = document.createElement('div');
  temp.innerHTML = html;
  var frag = document.createDocumentFragment();
  while (temp.firstChild) frag.appendChild(temp.firstChild);
  return frag;
}

var _journalObserver = null;
var _journalLoading = false;

function _setupJournalScrollObserver() {
  if (_journalObserver) { _journalObserver.disconnect(); _journalObserver = null; }
  var sentinel = document.getElementById('load-older-sentinel');
  if (!sentinel || !_journalHasMore) return;
  _journalObserver = new IntersectionObserver(function(entries) {
    if (entries[0].isIntersecting && !_journalLoading) {
      _loadOlderEntriesAuto();
    }
  }, { root: document.getElementById('content'), threshold: 0.1 });
  _journalObserver.observe(sentinel);
}

async function _loadOlderEntriesAuto() {
  if (!_journalHasMore || _journalEntries.length === 0 || _journalLoading) return;
  _journalLoading = true;
  try {
    var oldest = _journalEntries[0].ts;
    var res = await fetch('/api/journal?limit=' + _journalPageSize + '&before=' + encodeURIComponent(oldest));
    var data = await res.json();
    var older = data.entries || [];
    _journalHasMore = !!data.hasMore;
    if (older.length === 0) { _journalHasMore = false; }

    // Re-index: prepend older entries
    _journalEntries = older.concat(_journalEntries);

    var thread = document.querySelector('.journal-thread');
    if (!thread) return;

    // Remember scroll position relative to bottom
    var contentEl = document.getElementById('content');
    var scrollBottom = contentEl.scrollHeight - contentEl.scrollTop;

    // Remove old sentinel
    var oldSentinel = document.getElementById('load-older-sentinel');
    if (oldSentinel) oldSentinel.remove();

    // Build new entries HTML + new sentinel if needed
    var insertHtml = '';
    if (_journalHasMore) {
      insertHtml += '<div id="load-older-sentinel" style="text-align:center;padding:12px 0;color:#999;font-size:13px">Loading older entries...</div>';
    }
    for (var i = 0; i < older.length; i++) {
      insertHtml += renderJournalEntry(older[i], i);
    }

    // Re-number existing entry IDs
    var existingEntries = thread.querySelectorAll('.journal-entry');
    existingEntries.forEach(function(el, idx) {
      el.id = 'entry-' + (older.length + idx);
    });

    thread.insertAdjacentHTML('afterbegin', insertHtml);
    fixOutputLinks(thread);

    // Restore scroll position so user doesn't jump
    contentEl.scrollTop = contentEl.scrollHeight - scrollBottom;

    // Set up observer on new sentinel
    _setupJournalScrollObserver();
  } catch (err) {
    // On error, remove sentinel to stop retrying
    var sentinel = document.getElementById('load-older-sentinel');
    if (sentinel) sentinel.textContent = 'Failed to load older entries';
  }
  _journalLoading = false;
}

// Keep backward compat for any external callers
async function loadOlderEntries() { return _loadOlderEntriesAuto(); }

async function submitNote() {
  const text = document.getElementById('note-text').value.trim();
  const tag = document.getElementById('note-tag').value;
  if (!text) return;
  const btn = document.getElementById('note-submit');
  btn.disabled = true;
  btn.textContent = 'Saving...';

  if (await saveJournalNote('/api/journal', text, tag, btn)) await loadJournal();
}

async function saveJournalNote(url, text, tag, btn) {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: text, tag: tag })
    });
    if (!res.ok) throw new Error('Save failed');
    const data = await res.json();
    if (!data.ok) throw new Error('Save failed');
    return true;
  } catch {
    alert('Could not save the note. Your draft is still here.');
    btn.disabled = false;
    btn.textContent = 'Add';
    return false;
  }
}

function startEditEntry(key, isProjectJournal) {
  var idx = _findJournalEntryByKey(key);
  if (idx < 0) return;
  var entry = _journalEntries[idx];
  if (!entry) return;
  var el = document.getElementById('entry-' + idx);
  if (!el) return;
  var bodyEl = el.querySelector('.journal-entry-body');
  if (!bodyEl) return;

  var tagOptions = ['note','output','feedback','outcome','observation','direction','question'];
  var tagSelect = '<select id="edit-tag-' + key + '">'
    + tagOptions.map(function(t) { return '<option value="' + t + '"' + (t === entry.tag ? ' selected' : '') + '>' + t + '</option>'; }).join('')
    + '</select>';

  bodyEl.innerHTML = '<div class="edit-entry-form">'
    + '<textarea id="edit-text-' + key + '">' + escapeHtml(entry.content) + '</textarea>'
    + '<div class="form-row">'
    + tagSelect
    + '<button onclick="saveEditEntry(\\\'' + key + '\\\', ' + isProjectJournal + ')">Save</button>'
    + '<button class="cancel-btn" onclick="cancelEditEntry(\\\'' + key + '\\\', ' + isProjectJournal + ')">Cancel</button>'
    + '</div>'
    + '</div>';
}

async function saveEditEntry(key, isProjectJournal) {
  var idx = _findJournalEntryByKey(key);
  if (idx < 0) return;
  var entry = _journalEntries[idx];
  if (!entry) return;
  var text = document.getElementById('edit-text-' + key).value.trim();
  var tag = document.getElementById('edit-tag-' + key).value;
  if (!text) return;

  var url = '/api/journal';
  if (isProjectJournal && typeof currentSlug !== 'undefined' && currentSlug) {
    url = '/api/projects/' + encodeURIComponent(currentSlug) + '/journal';
  }

  try {
    var res = await fetch(url, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ts: entry.ts, text: text, tag: tag })
    });
    var data = await res.json();
    if (!data.ok) { alert('Error: ' + (data.error || 'Unknown')); return; }
  } catch { alert('Network error'); return; }

  if (isProjectJournal) {
    if (typeof loadProjectJournal === 'function') await loadProjectJournal();
    else await loadJournal();
  } else {
    await loadJournal();
  }
}

async function cancelEditEntry(key, isProjectJournal) {
  if (isProjectJournal) {
    if (typeof loadProjectJournal === 'function') await loadProjectJournal();
    else await loadJournal();
  } else {
    await loadJournal();
  }
}

// --- File upload ---
function handleFileUpload(file, textareaId) {
  if (!file) return;
  if (file.size > 50 * 1024 * 1024) { alert('File too large (max 50MB)'); return; }
  var reader = new FileReader();
  reader.onload = async function() {
    var base64 = reader.result.split(',')[1];
    try {
      var res = await fetch('/api/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename: file.name, data: base64 })
      });
      var data = await res.json();
      if (!data.ok) { alert('Upload failed: ' + (data.error || 'Unknown')); return; }
      var textarea = document.getElementById(textareaId);
      if (textarea) {
        var isImage = /\\.(png|jpg|jpeg|gif|webp|svg)$/i.test(file.name);
        var ref = isImage ? '![' + file.name + '](' + data.url + ')' : '[' + file.name + '](' + data.url + ')';
        var pos = textarea.selectionStart || textarea.value.length;
        var before = textarea.value.substring(0, pos);
        var after = textarea.value.substring(pos);
        var sep = before.length > 0 && !before.endsWith('\\n') ? '\\n' : '';
        textarea.value = before + sep + ref + after;
        textarea.focus();
      }
    } catch { alert('Upload failed'); }
  };
  reader.readAsDataURL(file);
}

function uploadFile(textareaId) {
  var input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/*,.pdf,.txt';
  input.onchange = function() { handleFileUpload(input.files[0], textareaId); };
  input.click();
}

// --- Drag and drop upload ---
var _dragCounter = 0;
document.addEventListener('dragenter', function(e) {
  var textarea = e.target.closest('textarea');
  if (!textarea || !textarea.id) return;
  e.preventDefault();
  _dragCounter++;
  textarea.classList.add('drag-over');
});
document.addEventListener('dragover', function(e) {
  if (e.target.closest('textarea')) e.preventDefault();
});
document.addEventListener('dragleave', function(e) {
  var textarea = e.target.closest('textarea');
  if (!textarea || !textarea.id) return;
  _dragCounter--;
  if (_dragCounter <= 0) {
    _dragCounter = 0;
    textarea.classList.remove('drag-over');
  }
});
document.addEventListener('drop', function(e) {
  var textarea = e.target.closest('textarea');
  if (!textarea || !textarea.id) return;
  e.preventDefault();
  _dragCounter = 0;
  textarea.classList.remove('drag-over');
  var files = e.dataTransfer.files;
  for (var i = 0; i < files.length; i++) {
    handleFileUpload(files[i], textarea.id);
  }
});

// --- SVG chart builder ---
function buildSvgChart(series, key, color, label) {
  var W = 600, H = 160, padL = 40, padR = 10, padT = 10, padB = 30;
  var chartW = W - padL - padR;
  var chartH = H - padT - padB;
  var vals = series.map(function(d) { return d[key] || 0; });
  var maxVal = Math.max.apply(null, vals);
  if (maxVal === 0) maxVal = 1;

  // Y-axis: pick nice grid lines
  var gridCount = 4;
  var gridStep = Math.ceil(maxVal / gridCount) || 1;
  var yMax = gridStep * gridCount;

  var svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" class="ts-chart">';
  // Grid lines
  for (var g = 0; g <= gridCount; g++) {
    var gy = padT + chartH - (g * chartH / gridCount);
    svg += '<line x1="' + padL + '" y1="' + gy + '" x2="' + (W - padR) + '" y2="' + gy + '" stroke="#e0e0e0" stroke-width="1"/>';
    svg += '<text x="' + (padL - 4) + '" y="' + (gy + 4) + '" text-anchor="end" class="ts-axis-label">' + (g * gridStep) + '</text>';
  }

  // Bars
  var barGap = 1;
  var barW = Math.max(1, (chartW / vals.length) - barGap);
  for (var i = 0; i < vals.length; i++) {
    var barH = vals[i] > 0 ? Math.max(2, (vals[i] / yMax) * chartH) : 0;
    var bx = padL + i * (barW + barGap);
    var by = padT + chartH - barH;
    svg += '<rect x="' + bx + '" y="' + by + '" width="' + barW + '" height="' + barH + '" fill="' + color + '" rx="1">';
    svg += '<title>' + series[i].date + ': ' + vals[i] + ' ' + label + '</title></rect>';
  }

  // X-axis labels (every 7 days)
  for (var j = 0; j < series.length; j += 7) {
    var lx = padL + j * (barW + barGap) + barW / 2;
    var parts = series[j].date.split('-');
    svg += '<text x="' + lx + '" y="' + (H - 4) + '" text-anchor="middle" class="ts-axis-label">' + parts[1] + '/' + parts[2] + '</text>';
  }
  svg += '</svg>';
  return svg;
}

// --- Status tab ---
async function loadStatus() {
  const contentEl = document.getElementById('content');
  contentEl.innerHTML = '<div class="empty">Loading status...</div>';

  try {
    const [statusRes, eventsRes, winsRes, todayRes, tsRes] = await Promise.all([
      fetch('/api/status'),
      fetch('/api/events'),
      fetch('/api/wins'),
      fetch('/api/today'),
      fetch('/api/events/timeseries'),
    ]);
    const status = await statusRes.json();
    const events = await eventsRes.json();
    const wins = await winsRes.json();
    const today = await todayRes.json();
    const tsData = await tsRes.json();

    let html = '';

    // Activity charts (last 30 days)
    if (tsData && tsData.series && tsData.series.length > 0) {
      var totalCycles = 0, totalWork = 0, totalErrors = 0;
      tsData.series.forEach(function(d) { totalCycles += d.cycles; totalWork += d.work; totalErrors += d.errors; });
      html += '<div class="status-section"><h2>Activity (Last 30 Days)</h2>';
      html += '<div class="ts-summary">'
        + '<span class="ts-stat"><strong>' + totalCycles + '</strong> cycles</span>'
        + '<span class="ts-stat"><strong>' + totalWork + '</strong> work events</span>'
        + '<span class="ts-stat"><strong>' + totalErrors + '</strong> errors</span>'
        + '</div>';
      html += '<div class="ts-charts">';
      html += '<div class="ts-chart-wrap"><div class="ts-chart-title">Cycles per Day</div>' + buildSvgChart(tsData.series, 'cycles', '#1565c0', 'cycles') + '</div>';
      html += '<div class="ts-chart-wrap"><div class="ts-chart-title">Work Events per Day</div>' + buildSvgChart(tsData.series, 'work', '#e65100', 'work events') + '</div>';
      html += '<div class="ts-chart-wrap"><div class="ts-chart-title">Avg Cycle Duration (min)</div>' + buildSvgChart(tsData.series, 'avgDuration', '#2e7d32', 'min avg') + '</div>';
      html += '</div></div>';
    }

    // Today.md
    html += '<div class="status-section">'
      + '<h2>Today</h2>'
      + '<div class="status-card"><div class="md-content">' + renderMarkdown(today.content || '*No today.md*') + '</div></div>'
      + '</div>';

    // Recent events (last 20)
    html += '<div class="status-section"><h2>Recent Events</h2>';
    const recentEvents = Array.isArray(events) ? events.slice(-20).reverse() : [];
    if (recentEvents.length === 0) {
      html += '<div style="color:#999;font-size:14px;padding:8px 0">No events recorded yet</div>';
    } else {
      recentEvents.forEach(function(evt) {
        const typeClass = 'event-type-' + (evt.type || 'default');
        html += '<div class="event-item">'
          + '<span class="event-ts">' + formatTimestamp(evt.ts || '') + '</span>'
          + '<span class="event-type-badge ' + typeClass + '">' + escapeHtml(evt.type || 'event') + '</span>'
          + '<span>' + escapeHtml(evt.summary || evt.description || '') + '</span>'
          + '</div>';
      });
    }
    html += '</div>';

    // Recent wins
    html += '<div class="status-section"><h2>Recent Wins</h2>';
    if (!Array.isArray(wins) || wins.length === 0) {
      html += '<div style="color:#999;font-size:14px;padding:8px 0">No wins in the last 30 days</div>';
    } else {
      wins.slice().reverse().forEach(function(w) {
        html += '<div class="win-item">'
          + '<div class="win-desc">' + escapeHtml(w.description || '') + '</div>'
          + '<div class="win-meta">' + formatTimestamp(w.ts || '') + (w.project ? ' &middot; ' + escapeHtml(w.project) : '') + '</div>'
          + '</div>';
      });
    }
    html += '</div>';

    // System info
    html += '<div class="status-section"><h2>System</h2>';

    // Services
    if (status.services) {
      Object.keys(status.services).forEach(function(svcName) {
        const svc = status.services[svcName];
        let detail = '';
        if (svcName === 'portal-server') {
          detail = 'PID ' + (svc.pid || '?') + ' &middot; uptime ' + formatUptime(svc.uptime || 0);
        } else if (svcName === 'poller') {
          detail = !svc.alive ? 'Not running' : svc.enabled === false ? 'Running, paused (cron disabled)' : 'Running';
        } else if (svcName === 'cron') {
          detail = !svc.installed ? 'Not installed' : svc.daemonRunning ? 'Running' : 'Installed but daemon not running';
        } else {
          detail = svc.alive ? 'Running (PID ' + svc.pid + ')' : 'Stopped';
        }
        html += '<div class="status-card">'
          + '<div class="label">' + escapeHtml(svcName) + '</div>'
          + '<div class="value">' + detail + '</div>'
          + '</div>';
      });
    }

    // Git
    if (status.git) {
      html += '<div class="status-card">'
        + '<div class="label">Git</div>'
        + '<div class="value">' + escapeHtml(status.git.branch || '?') + ' @ ' + escapeHtml(status.git.head || '?') + '</div>'
        + '</div>';
    }

    // Server time
    html += '<div class="status-card">'
      + '<div class="label">Server Time</div>'
      + '<div class="value">' + formatTimestamp(status.serverTime || '') + '</div>'
      + '</div>';

    // Harness credentials
    var hLabel = (PORTAL_CONFIG && PORTAL_CONFIG.harnessLabel) || 'Claude';
    html += '<div id="harness-status-detail" class="status-card">'
      + '<div class="label">' + escapeHtml(hLabel) + ' Credentials</div>'
      + '<div class="value">Loading...</div>'
      + '</div>';

    // Last auth confirmed
    var authHtml = '';
    if (status.lastAuthConfirmed) {
      var h = status.lastAuthConfirmed.hoursAgo;
      var authColor = h < 8 ? '#2e7d32' : h < 24 ? '#f9a825' : '#c62828';
      authHtml = '<span style="color:' + authColor + '">' + formatTimestamp(status.lastAuthConfirmed.ts) + '</span>'
        + ' <span style="color:#999">(' + h + 'h ago)</span>';
    } else {
      authHtml = '<span style="color:#999">Never confirmed</span>';
    }
    html += '<div class="status-card">'
      + '<div class="label">Last Auth Confirmed</div>'
      + '<div class="value">' + authHtml + '</div>'
      + '</div>';

    html += '</div>';

    contentEl.innerHTML = html;
    contentEl.querySelectorAll('.md-content a').forEach(function(a) { a.target = '_blank'; a.rel = 'noopener'; });
    contentEl.scrollTop = 0;

    // Load harness credentials detail
    try {
      const harnessRes = await fetch('/api/harness/status');
      const harnessData = await harnessRes.json();
      const detailEl = document.getElementById('harness-status-detail');
      if (detailEl) {
        if (harnessData.harnesses) {
          detailEl.querySelector('.value').innerHTML = harnessData.harnesses.map(h =>
            escapeHtml(h.type) + ': <span style="color:' + (h.loggedIn ? '#2e7d32' : '#c62828') + '">'
            + (h.loggedIn ? 'Authenticated' : (h.authError ? 'Login failed ' + escapeHtml(h.authFailedAt) + ': ' + escapeHtml(h.authError) : 'Not authenticated')) + '</span>'
            + (h.type === harnessData.selected ? ' &middot; <b>runs next cycle</b>' : '')).join('<br>');
        } else if (harnessData.loggedIn) {
          detailEl.querySelector('.value').innerHTML = '<span style="color:#2e7d32">Authenticated</span>'
            + (harnessData.email ? ' &middot; ' + escapeHtml(harnessData.email) : '')
            + (harnessData.subscriptionType ? ' &middot; ' + escapeHtml(harnessData.subscriptionType) : '')
            + (harnessData.authMethod ? ' &middot; ' + escapeHtml(harnessData.authMethod) : '');
        } else {
          detailEl.querySelector('.value').innerHTML = '<span style="color:#c62828">Not authenticated</span>';
        }
      }
    } catch {}
  } catch (err) {
    contentEl.innerHTML = '<div class="empty">Failed to load status</div>';
  }
}

function showStats() {
  var existing = document.getElementById('stats-overlay');
  if (existing) { existing.remove(); return; }

  var navTiming = performance.getEntriesByType('navigation')[0];
  var html = '<div id="stats-overlay">';
  html += '<div class="stats-panel">';
  html += '<div class="stats-header"><h3>Performance Stats</h3><button onclick="document.getElementById(\\\'stats-overlay\\\').remove()" class="stats-close">&times;</button></div>';

  // Initial page load
  html += '<div class="stats-section"><h4>Page Load</h4>';
  if (_perfStats.initialLoad != null) {
    html += '<div class="stats-row"><span>Initial load (request → rendered)</span><span class="stats-val">' + _perfStats.initialLoad + ' ms</span></div>';
  }
  if (navTiming) {
    var ttfb = Math.round(navTiming.responseStart - navTiming.requestStart);
    var domReady = Math.round(navTiming.domContentLoadedEventEnd - navTiming.startTime);
    var pageLoad = Math.round(navTiming.loadEventEnd - navTiming.startTime);
    html += '<div class="stats-row"><span>TTFB (server response)</span><span class="stats-val">' + ttfb + ' ms</span></div>';
    html += '<div class="stats-row"><span>DOM ready</span><span class="stats-val">' + domReady + ' ms</span></div>';
    html += '<div class="stats-row"><span>Full page load</span><span class="stats-val">' + pageLoad + ' ms</span></div>';
  }
  html += '</div>';

  // Tab load times
  var tabKeys = Object.keys(_perfStats.tabLoads);
  if (tabKeys.length > 0) {
    html += '<div class="stats-section"><h4>Tab Load Times</h4>';
    tabKeys.forEach(function(t) {
      html += '<div class="stats-row"><span>' + escapeHtml(t) + '</span><span class="stats-val">' + _perfStats.tabLoads[t] + ' ms</span></div>';
    });
    html += '</div>';
  }

  // Recent API calls
  if (_perfStats.apiCalls.length > 0) {
    html += '<div class="stats-section"><h4>Recent API Calls</h4>';
    _perfStats.apiCalls.slice().reverse().slice(0, 20).forEach(function(c) {
      var cls = c.ms > 1000 ? 'stats-slow' : c.ms > 500 ? 'stats-medium' : '';
      html += '<div class="stats-row"><span>' + escapeHtml(c.url) + ' <span class="stats-status">' + c.status + '</span></span><span class="stats-val ' + cls + '">' + c.ms + ' ms</span></div>';
    });
    html += '</div>';
  }

  html += '</div></div>';
  document.body.insertAdjacentHTML('beforeend', html);
  document.getElementById('stats-overlay').addEventListener('click', function(e) {
    if (e.target === this) this.remove();
  });
}
`;
}

module.exports = { getClientCore };

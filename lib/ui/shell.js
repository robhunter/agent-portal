// shell.js — HTML page builder for the agent portal SPA
// Assembles the complete HTML page from config, using modular UI components

const { execSync } = require('child_process');
const path = require('path');
const pkg = require('../../package.json');
const { version } = pkg;
const { getStyles } = require('./styles');

// Capture git commit and repo URL at module load time (once, cached for server lifetime)
let gitCommit = null;
let gitRepoUrl = null;
try {
  const repoRoot = path.resolve(__dirname, '..', '..');
  gitCommit = execSync('git rev-parse HEAD', { cwd: repoRoot, encoding: 'utf-8', timeout: 5000 }).trim();
  const remoteUrl = execSync('git remote get-url origin', { cwd: repoRoot, encoding: 'utf-8', timeout: 5000 }).trim();
  // Normalize remote URL to HTTPS browsable URL (strip .git, auth tokens, convert SSH)
  gitRepoUrl = remoteUrl
    .replace(/^git@github\.com:/, 'https://github.com/')
    .replace(/\.git$/, '')
    .replace(/https:\/\/[^@]+@github\.com/, 'https://github.com');
} catch {
  // Not a git repo or git not available — graceful degradation
}
const { getClientCore } = require('./client-core');
const { FAVICONS, getFaviconJS } = require('./favicon');
const { getGitHubTabJS } = require('./tabs/github');
const { getRoadmapTabJS } = require('./tabs/roadmap');
const { getHealthTabJS } = require('./tabs/health');
const { getRequestsTabJS } = require('./tabs/requests');
const { getOutputsTabJS } = require('./tabs/outputs');
const { getTodosTabJS } = require('./tabs/todos');
const { getCapabilitiesTabJS } = require('./tabs/capabilities');
const { getLibraryTabJS } = require('./tabs/library');
const { getPreferencesTabJS } = require('./tabs/preferences');
const { getSourcesTabJS } = require('./tabs/sources');
const { getChatTabJS } = require('./tabs/chat');
const { getProjectSidebarJS } = require('./sidebar-projects');
const { getURLStateJS } = require('./url-state');

/**
 * Build the full SPA HTML page string from config.
 *
 * Config fields used:
 * - name: Agent display name (e.g., "Coder")
 * - authors: { name: { color, bg } } for author badge styling
 * - features.github: if present, enables GitHub tab
 * - features.tabs: optional array of tab names to show (default: ["journal", "status"])
 * - sidebar.type: "simple" (default) or "projects" (Bobbo-style project list)
 */
function buildHTML(config) {
  const name = config.name || 'Agent';
  const authors = config.authors || {};
  const sidebarType = (config.sidebar && config.sidebar.type) || 'simple';
  const hasRunningLog = sidebarType === 'projects' && config.sidebar && config.sidebar.runningLog;

  // Build version footer with optional commit link
  let versionFooter;
  if (gitCommit) {
    const shortHash = gitCommit.slice(0, 7);
    const commitUrl = gitRepoUrl ? `${gitRepoUrl}/commit/${gitCommit}` : '';
    if (commitUrl) {
      versionFooter = `<a href="${commitUrl}" target="_blank" rel="noopener" style="color:inherit;text-decoration:none" title="${gitCommit}">Agent Portal v${version} (${shortHash})</a>`;
    } else {
      versionFooter = `<span title="${gitCommit}">Agent Portal v${version} (${shortHash})</span>`;
    }
  } else {
    versionFooter = `Agent Portal v${version}`;
  }

  // Determine which tabs to show
  const defaultTabs = ['journal', 'status', 'capabilities'];
  if (config.features && config.features.github) {
    defaultTabs.splice(1, 0, 'github');
  }
  const tabs = (config.features && config.features.tabs) || defaultTabs;
  // Capabilities is default-on for all agents — inject if not already present
  if (!tabs.includes('capabilities')) {
    tabs.push('capabilities');
  }

  // Build tab HTML (with badge placeholder spans for outputs, requests, todos)
  const badgeTabs = ['outputs', 'requests', 'todos', 'library'];
  const tabsHTML = tabs.map((t, i) => {
    const badge = badgeTabs.includes(t) ? `<span class="tab-badge" id="badge-${t}"></span>` : '';
    return `<div class="tab${i === 0 ? ' active' : ''}" data-tab="${t}" onclick="switchTab('${t}')">${t.charAt(0).toUpperCase() + t.slice(1)}${badge}</div>`;
  }).join('\n    ');

  // Collect tab JS modules — only include JS for tabs that are enabled
  let tabJS = '';
  const tabLoaderEntries = [
    `journal: loadJournal`,
    `status: loadStatus`,
  ];

  if (tabs.includes('github')) {
    tabJS += getGitHubTabJS();
    tabLoaderEntries.push(`github: loadGitHub`);
  }

  if (tabs.includes('roadmap')) {
    tabJS += getRoadmapTabJS();
    tabLoaderEntries.push(`roadmap: loadRoadmap`);
  }

  if (tabs.includes('health')) {
    tabJS += getHealthTabJS();
    tabLoaderEntries.push(`health: loadHealth`);
  }

  if (tabs.includes('requests')) {
    tabJS += getRequestsTabJS();
    tabLoaderEntries.push(`requests: loadRequests`);
  }

  if (tabs.includes('outputs')) {
    tabJS += getOutputsTabJS();
    tabLoaderEntries.push(`outputs: loadOutputs`);
  }

  if (tabs.includes('todos')) {
    tabJS += getTodosTabJS();
    tabLoaderEntries.push(`todos: loadTodos`);
  }

  if (tabs.includes('capabilities')) {
    tabJS += getCapabilitiesTabJS();
    tabLoaderEntries.push(`capabilities: loadCapabilities`);
  }

  if (tabs.includes('library')) {
    tabJS += getLibraryTabJS();
    tabLoaderEntries.push(`library: loadLibrary`);
  }

  if (tabs.includes('preferences')) {
    tabJS += getPreferencesTabJS();
    tabLoaderEntries.push(`preferences: loadPreferences`);
  }

  if (tabs.includes('sources')) {
    tabJS += getSourcesTabJS();
    tabLoaderEntries.push(`sources: loadSources`);
  }

  if (tabs.includes('chat')) {
    tabJS += getChatTabJS();
    tabLoaderEntries.push(`chat: loadChat`);
  }

  // Project sidebar support
  let projectSidebarJS = '';
  let urlStateJS = '';
  if (sidebarType === 'projects') {
    projectSidebarJS = getProjectSidebarJS();
    urlStateJS = getURLStateJS();
    // Override journal loader to use per-project journal when project selected
    tabLoaderEntries[0] = `journal: loadProjectJournal`;
    // Add project tab loader
    if (tabs.includes('project')) {
      tabLoaderEntries.push(`project: loadProjectFile`);
    }
  }

  // Build the TAB_LOADERS map
  const tabLoadersJS = `const TAB_LOADERS = { ${tabLoaderEntries.join(', ')} };`;

  // Build sidebar HTML based on type
  let sidebarHTML;
  if (sidebarType === 'projects') {
    sidebarHTML = `<div id="sidebar">
  <h1>${name}</h1>
  <div id="next-run">Next run: loading...</div>
  <div id="poll-status" style="display:none"></div>
  <div id="harness-status" style="font-size:12px;padding:0 16px 8px;color:#888">Auth: checking...</div>
  <div id="cron-toggle-wrap" style="padding:4px 16px 8px;display:none"><button id="cron-toggle-btn" class="refresh-btn" style="width:100%" onclick="toggleCron()">Loading...</button></div>
  <div id="cron-schedule-edit" style="display:none">
    <a id="cron-schedule-edit-link" href="#" onclick="openScheduleForm();return false">Edit schedule</a>
    <div id="cron-schedule-form">
      <label for="cron-interval">Run every</label>
      <select id="cron-interval">
        <option value="1">1 hour</option>
        <option value="2">2 hours</option>
        <option value="3">3 hours</option>
        <option value="4">4 hours</option>
        <option value="6">6 hours</option>
        <option value="8">8 hours</option>
        <option value="12">12 hours</option>
        <option value="24">24 hours</option>
      </select>
      <label for="cron-anchor">Anchor time (HH:MM)</label>
      <input id="cron-anchor" type="time" step="60" />
      <div class="row">
        <button id="cron-schedule-save" onclick="saveSchedule()">Save</button>
        <button id="cron-schedule-cancel" onclick="closeScheduleForm()">Cancel</button>
      </div>
      <div id="cron-schedule-status"></div>
    </div>
  </div>
  <div style="padding:4px 16px 8px;display:flex;gap:6px">
    <button id="run-cycle-btn" class="refresh-btn" style="flex:1" onclick="runCycle()">Run Cycle</button>
    <button id="run-respond-btn" class="refresh-btn" style="flex:1" onclick="runRespond()">Respond</button>
  </div>
  <div id="cycle-status" style="padding:0 16px 8px;font-size:12px;display:none"><span id="cycle-status-text"></span></div>
  ${hasRunningLog ? `<div id="bobbo-log-item" class="project-item active" onclick="selectBobboLog()">
    <div class="title">Running Log</div>
    <div class="meta">Cross-project cycle log</div>
  </div>` : ''}
  <div id="project-list"></div>
  <div id="sidebar-footer">${versionFooter}<br><a href="#" onclick="showStats();return false" style="color:inherit">Stats</a></div>
</div>`;
  } else {
    sidebarHTML = `<div id="sidebar">
  <div id="sidebar-header">
    <h1>${name}</h1>
    <span id="status-dot" class="status-dot status-red" title="Unknown"></span>
  </div>
  <div id="next-run">Next run: loading...</div>
  <div id="poll-status" style="display:none"></div>
  <div id="harness-status" style="font-size:12px;padding:0 16px 8px;color:#888">Auth: checking...</div>
  <div id="cron-toggle-wrap" style="padding:4px 16px 8px;display:none"><button id="cron-toggle-btn" class="refresh-btn" style="width:100%" onclick="toggleCron()">Loading...</button></div>
  <div id="cron-schedule-edit" style="display:none">
    <a id="cron-schedule-edit-link" href="#" onclick="openScheduleForm();return false">Edit schedule</a>
    <div id="cron-schedule-form">
      <label for="cron-interval">Run every</label>
      <select id="cron-interval">
        <option value="1">1 hour</option>
        <option value="2">2 hours</option>
        <option value="3">3 hours</option>
        <option value="4">4 hours</option>
        <option value="6">6 hours</option>
        <option value="8">8 hours</option>
        <option value="12">12 hours</option>
        <option value="24">24 hours</option>
      </select>
      <label for="cron-anchor">Anchor time (HH:MM)</label>
      <input id="cron-anchor" type="time" step="60" />
      <div class="row">
        <button id="cron-schedule-save" onclick="saveSchedule()">Save</button>
        <button id="cron-schedule-cancel" onclick="closeScheduleForm()">Cancel</button>
      </div>
      <div id="cron-schedule-status"></div>
    </div>
  </div>
  <div style="padding:4px 16px 8px;display:flex;gap:6px">
    <button id="run-cycle-btn" class="refresh-btn" style="flex:1" onclick="runCycle()">Run Cycle</button>
    <button id="run-respond-btn" class="refresh-btn" style="flex:1" onclick="runRespond()">Respond</button>
  </div>
  <div id="cycle-status" style="padding:0 16px 8px;font-size:12px;display:none"><span id="cycle-status-text"></span></div>
  <div id="quick-stats">
    <span id="stat-issues" style="display:none">-- issues open</span>
    <span id="stat-prs" style="display:none">-- PRs open</span>
  </div>
  <div id="sidebar-footer">${versionFooter}<br><a href="#" onclick="showStats();return false" style="color:inherit">Stats</a></div>
</div>`;
  }

  // Build init function based on sidebar type
  let initJS;
  if (sidebarType === 'projects') {
    initJS = `async function init() {
  await Promise.all([loadProjects(), loadNextRun(), updateStatusDot(), updateHarnessStatus(), loadBadges()]);
  const params = new URLSearchParams(window.location.search);
  if (params.get('project') || params.get('view')) {
    await initFromURL();
  } else {
    ${hasRunningLog ? 'await selectBobboLog();' : 'if (projects.length > 0) await selectProject(projects[0].slug);'}
  }
}`;
  } else {
    initJS = `async function init() {
  // Fire GitHub stats in background — don't block page render on gh CLI latency
  if (PORTAL_CONFIG.hasGitHub) loadQuickStats();
  await Promise.all([
    updateStatusDot(),
    loadNextRun(),
    updateHarnessStatus(),
    loadBadges(),
  ]);
  // Check URL params for deep linking
  var params = new URLSearchParams(window.location.search);
  var urlTab = params.get('tab');
  var urlFile = params.get('file');
  if (urlTab && PORTAL_CONFIG.tabs.indexOf(urlTab) !== -1) {
    currentTab = urlTab;
  }
  // Suppress pushState during init to avoid polluting history
  suppressPushState = true;
  switchTab(currentTab);
  // If deep-linked to a specific output file, open it
  if (urlFile && currentTab === 'outputs' && typeof viewOutput === 'function') {
    viewOutput(urlFile);
  }
  suppressPushState = false;
  // Replace initial state so popstate has data to work with
  history.replaceState({ tab: currentTab, file: urlFile || null }, '', window.location.href);
}

// Handle browser back/forward for simple sidebar navigation
window.addEventListener('popstate', function(e) {
  suppressPushState = true;
  var state = e.state || {};
  var tab = state.tab;
  var file = state.file;
  // Fallback: read from URL if state is missing
  if (!tab) {
    var params = new URLSearchParams(window.location.search);
    tab = params.get('tab') || PORTAL_CONFIG.tabs[0] || 'journal';
    file = params.get('file');
  }
  if (tab && PORTAL_CONFIG.tabs.indexOf(tab) !== -1) {
    currentTab = tab;
    switchTab(currentTab);
    if (file && currentTab === 'outputs' && typeof viewOutput === 'function') {
      viewOutput(file);
    }
  }
  suppressPushState = false;
});`;
  }

  const portalConfig = {
    name,
    tabs,
    hasGitHub: !!(config.features && config.features.github),
    githubRepos: (config.features && config.features.github && config.features.github.repos) || [],
    sidebarType,
    hasTTS: !!process.env.GOOGLE_TTS_API_KEY,
    harnessLabel: (config.harness && config.harness.type) ? config.harness.type.replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase()).replace(/ Code$/, '') : 'Claude',
  };

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${name} — Agent Portal</title>
<!-- Status favicon. Starts as the neutral ring and is replaced by setFavicon()
     on the first /api/status poll. An inline default matters: without one the
     browser requests /favicon.ico, gets the SPA's HTML fallback, and shows its
     generic icon until the first poll lands. -->
<link rel="icon" id="favicon" href="data:image/svg+xml,${encodeURIComponent(FAVICONS.idle)}">
<!-- CDN libs pinned to exact versions so Subresource Integrity can verify them; on bump, update the version AND recompute the integrity hash together. -->
<script src="https://cdn.jsdelivr.net/npm/marked@15.0.12/marked.min.js" integrity="sha384-948ahk4ZmxYVYOc+rxN1H2gM1EJ2Duhp7uHtZ4WSLkV4Vtx5MUqnV+l7u9B+jFv+" crossorigin="anonymous"><\/script>
<script src="https://cdn.jsdelivr.net/npm/dompurify@3.4.11/dist/purify.min.js" integrity="sha384-o44XUELLEnv/iSlA1NWxBweqbD4TSR0qgq2VzVsxtkHS989JJjGKSE9vkfo5MN4K" crossorigin="anonymous"><\/script>
<style>
${getStyles(authors)}
</style>
</head>
<body>

${sidebarHTML}

<div id="sidebar-overlay" onclick="closeSidebar()"></div>

<button id="jump-top-btn" onclick="document.getElementById('content').scrollTop=0" aria-label="Jump to top">&#8679;</button>

<div id="main">
  <div id="tabs">
    <button id="menu-btn" onclick="toggleSidebar()" aria-label="Menu">&#9776;</button>
    ${tabsHTML}
  </div>
  <div id="content"><div class="empty">Loading...</div></div>
</div>

<script>
const PORTAL_CONFIG = ${JSON.stringify(portalConfig)};
${getFaviconJS()}
${getClientCore()}
${projectSidebarJS}
${tabJS}
${tabLoadersJS}
${urlStateJS}

// --- Init ---
${initJS}

init().then(function() { _perfStats.initialLoad = Math.round(performance.now() - _perfStats.pageStart); });
setInterval(loadNextRun, 60000);
setInterval(updateStatusDot, 10000);
setInterval(updateHarnessStatus, 60000);
setInterval(loadBadges, 30000);
<\/script>
</body>
</html>`;
}

module.exports = { buildHTML };

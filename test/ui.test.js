const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { buildHTML } = require('../lib/ui');

describe('buildHTML', () => {
  const baseConfig = {
    name: 'TestAgent',
    authors: {
      rob: { color: '#1565c0', bg: '#e3f2fd' },
      coder: { color: '#4527a0', bg: '#ede7f6' },
    },
    features: {},
  };

  it('returns valid HTML with agent name in title', () => {
    const html = buildHTML(baseConfig);
    assert.ok(html.includes('<!DOCTYPE html>'));
    assert.ok(html.includes('<title>TestAgent — Agent Portal</title>'));
  });

  it('includes agent name in sidebar header', () => {
    const html = buildHTML(baseConfig);
    assert.ok(html.includes('<h1>TestAgent</h1>'));
  });

  it('generates author badge CSS from config', () => {
    const html = buildHTML(baseConfig);
    assert.ok(html.includes('.author-badge.rob'));
    assert.ok(html.includes('background: #e3f2fd'));
    assert.ok(html.includes('color: #1565c0'));
    assert.ok(html.includes('.author-badge.coder'));
    assert.ok(html.includes('background: #ede7f6'));
    assert.ok(html.includes('color: #4527a0'));
  });

  it('shows journal and status tabs by default', () => {
    const html = buildHTML(baseConfig);
    assert.ok(html.includes('data-tab="journal"'));
    assert.ok(html.includes('data-tab="status"'));
    // GitHub tab should NOT be present without github feature
    assert.ok(!html.includes('data-tab="github"'));
  });

  it('includes GitHub tab when features.github is configured', () => {
    const config = {
      ...baseConfig,
      features: { github: { repos: ['test-org/test-repo'] } },
    };
    const html = buildHTML(config);
    assert.ok(html.includes('data-tab="github"'));
    assert.ok(html.includes('"hasGitHub":true'));
  });

  it('does not include GitHub tab without features.github', () => {
    const html = buildHTML(baseConfig);
    assert.ok(html.includes('"hasGitHub":false'));
  });

  it('loads marked + DOMPurify from CDN, version-pinned with Subresource Integrity', () => {
    const html = buildHTML(baseConfig);
    // Pinned to exact immutable versions (floating "latest"/major URLs cannot be SRI-verified).
    assert.ok(html.includes('cdn.jsdelivr.net/npm/marked@15.0.12/marked.min.js'), 'marked must be version-pinned');
    assert.ok(html.includes('cdn.jsdelivr.net/npm/dompurify@3.4.11/dist/purify.min.js'), 'DOMPurify must be version-pinned');
    // No floating CDN URL may slip back in — that would silently disable integrity checking.
    assert.ok(!html.includes('npm/marked/marked.min.js'), 'marked must not be loaded unversioned');
    assert.ok(!html.includes('npm/dompurify@3/dist'), 'DOMPurify must not be loaded at a floating major');
    // SRI hash + crossorigin are load-bearing security attributes: without them a compromised
    // CDN response (e.g. a neutered DOMPurify.sanitize) silently bypasses the XSS fix (#262/#263).
    assert.ok(html.includes('integrity="sha384-948ahk4ZmxYVYOc+rxN1H2gM1EJ2Duhp7uHtZ4WSLkV4Vtx5MUqnV+l7u9B+jFv+"'), 'marked SRI hash must match the pinned bytes');
    assert.ok(html.includes('integrity="sha384-o44XUELLEnv/iSlA1NWxBweqbD4TSR0qgq2VzVsxtkHS989JJjGKSE9vkfo5MN4K"'), 'DOMPurify SRI hash must match the pinned bytes');
    const tags = html.match(/<script src="https:\/\/cdn\.jsdelivr\.net[^>]*><\/script>/g) || [];
    assert.equal(tags.length, 2, 'expected exactly the two pinned CDN script tags');
    for (const tag of tags) {
      assert.ok(tag.includes('integrity="sha384-'), `CDN script tag missing SRI: ${tag}`);
      assert.ok(tag.includes('crossorigin="anonymous"'), `CDN script tag missing crossorigin (SRI fails without it): ${tag}`);
    }
  });

  it('includes all CSS sections', () => {
    const html = buildHTML(baseConfig);
    assert.ok(html.includes('#sidebar'));
    assert.ok(html.includes('.journal-entry'));
    assert.ok(html.includes('.gh-section'));
    assert.ok(html.includes('.status-section'));
    assert.ok(html.includes('.md-content'));
  });

  it('includes all client-side JS functions', () => {
    const html = buildHTML(baseConfig);
    assert.ok(html.includes('function escapeHtml'));
    assert.ok(html.includes('function formatTimestamp'));
    assert.ok(html.includes('function switchTab'));
    assert.ok(html.includes('function loadJournal'));
    assert.ok(html.includes('function loadStatus'));
    assert.ok(html.includes('function submitNote'));
    assert.ok(html.includes('function updateStatusDot'));
    assert.ok(html.includes('function loadNextRun'));
    assert.ok(html.includes('function init'));
    assert.ok(html.includes('function startEditEntry'));
    assert.ok(html.includes('function saveEditEntry'));
    assert.ok(html.includes('function cancelEditEntry'));
    // loadGitHub is only included when GitHub feature is enabled
    assert.ok(!html.includes('function loadGitHub'));
  });

  it('includes loadGitHub when GitHub is configured', () => {
    const config = {
      ...baseConfig,
      features: { github: { repos: ['test-org/test-repo'] } },
    };
    const html = buildHTML(config);
    assert.ok(html.includes('function loadGitHub'));
  });

  it('embeds PORTAL_CONFIG with correct name', () => {
    const html = buildHTML(baseConfig);
    assert.ok(html.includes('"name":"TestAgent"'));
  });

  it('passes githubRepos to PORTAL_CONFIG when GitHub configured', () => {
    const config = {
      ...baseConfig,
      features: { github: { repos: ['org/repo1', 'org/repo2'] } },
    };
    const html = buildHTML(config);
    assert.ok(html.includes('"githubRepos":["org/repo1","org/repo2"]'));
  });

  it('includes tracked projects toggle in GitHub tab JS', () => {
    const config = {
      ...baseConfig,
      features: { github: { repos: ['org/repo1'] } },
    };
    const html = buildHTML(config);
    assert.ok(html.includes('toggleProjectsSection'));
    assert.ok(html.includes('Tracked Projects'));
  });

  it('includes URL-based deep linking for outputs tab', () => {
    const config = {
      ...baseConfig,
      features: { tabs: ['journal', 'outputs'], outputs: true },
    };
    const html = buildHTML(config);
    assert.ok(html.includes("params.get('tab')"));
    assert.ok(html.includes("params.get('file')"));
    assert.ok(html.includes('viewOutput(urlFile)'));
  });

  it('outputs tab updates URL on viewOutput', () => {
    const config = {
      ...baseConfig,
      features: { tabs: ['journal', 'outputs'], outputs: true },
    };
    const html = buildHTML(config);
    assert.ok(html.includes("params.set('tab', 'outputs')"));
    assert.ok(html.includes("params.set('file', filename)"));
  });

  it('supports custom tab order via features.tabs', () => {
    const config = {
      ...baseConfig,
      features: { tabs: ['status', 'journal'] },
    };
    const html = buildHTML(config);
    // Status should be first (active)
    assert.ok(html.includes('class="tab active" data-tab="status"'));
    // Journal should not be active
    assert.ok(html.includes('class="tab" data-tab="journal"'));
  });

  it('uses default name when not provided', () => {
    const config = { authors: {}, features: {} };
    const html = buildHTML(config);
    assert.ok(html.includes('<title>Agent — Agent Portal</title>'));
    assert.ok(html.includes('<h1>Agent</h1>'));
  });

  it('includes cron toggle and cycle control buttons', () => {
    const html = buildHTML(baseConfig);
    assert.ok(html.includes('id="cron-toggle-btn"'));
    assert.ok(html.includes('id="run-cycle-btn"'));
    assert.ok(html.includes('id="run-respond-btn"'));
    assert.ok(html.includes('function toggleCron'));
    assert.ok(html.includes('function runCycle'));
    assert.ok(html.includes('function runRespond'));
  });

  it('includes harness credentials status indicator', () => {
    const html = buildHTML(baseConfig);
    assert.ok(html.includes('id="harness-status"'));
    assert.ok(html.includes('function updateHarnessStatus'));
    assert.ok(html.includes('setInterval(updateHarnessStatus'));
  });

  it('includes cycle-running status indicator', () => {
    const html = buildHTML(baseConfig);
    assert.ok(html.includes('id="cycle-status"'));
    assert.ok(html.includes('data.cycleRunning'));
  });

  it('includes roadmap tab JS when configured', () => {
    const config = {
      ...baseConfig,
      features: { tabs: ['journal', 'roadmap', 'status'], roadmap: true },
    };
    const html = buildHTML(config);
    assert.ok(html.includes('data-tab="roadmap"'));
    assert.ok(html.includes('function loadRoadmap'));
    assert.ok(html.includes('roadmap: loadRoadmap'));
  });

  it('excludes roadmap tab JS when not configured', () => {
    const html = buildHTML(baseConfig);
    assert.ok(!html.includes('function loadRoadmap'));
  });

  it('includes health tab JS when configured', () => {
    const config = {
      ...baseConfig,
      features: { tabs: ['journal', 'health', 'status'], health: true },
    };
    const html = buildHTML(config);
    assert.ok(html.includes('data-tab="health"'));
    assert.ok(html.includes('function loadHealth'));
    assert.ok(html.includes('health: loadHealth'));
  });

  it('excludes health tab JS when not configured', () => {
    const html = buildHTML(baseConfig);
    assert.ok(!html.includes('function loadHealth'));
  });

  it('includes requests tab JS when configured', () => {
    const config = {
      ...baseConfig,
      features: { tabs: ['journal', 'requests', 'status'], requests: true },
    };
    const html = buildHTML(config);
    assert.ok(html.includes('data-tab="requests"'));
    assert.ok(html.includes('function loadRequests'));
    assert.ok(html.includes('function replyToRequest'));
    assert.ok(html.includes('requests: loadRequests'));
  });

  it('excludes requests tab JS when not configured', () => {
    const html = buildHTML(baseConfig);
    assert.ok(!html.includes('function loadRequests'));
  });

  it('renders project sidebar when sidebar.type is projects', () => {
    const config = {
      ...baseConfig,
      sidebar: { type: 'projects', runningLog: true },
      features: { tabs: ['journal', 'project', 'status'] },
    };
    const html = buildHTML(config);
    assert.ok(html.includes('id="project-list"'));
    assert.ok(html.includes('id="bobbo-log-item"'));
    assert.ok(html.includes('function loadProjects'));
    assert.ok(html.includes('function selectProject'));
    assert.ok(html.includes('function selectBobboLog'));
    assert.ok(html.includes('function renderSidebar'));
    assert.ok(html.includes('function loadProjectFile'));
    assert.ok(html.includes('"sidebarType":"projects"'));
  });

  it('renders simple sidebar by default (no project sidebar)', () => {
    const html = buildHTML(baseConfig);
    assert.ok(html.includes('id="sidebar-header"'));
    assert.ok(html.includes('id="status-dot"'));
    assert.ok(!html.includes('id="project-list"'));
    assert.ok(!html.includes('function loadProjects'));
    assert.ok(html.includes('"sidebarType":"simple"'));
  });

  it('includes project tab in TAB_LOADERS when configured', () => {
    const config = {
      ...baseConfig,
      sidebar: { type: 'projects' },
      features: { tabs: ['journal', 'project', 'status'] },
    };
    const html = buildHTML(config);
    assert.ok(html.includes('project: loadProjectFile'));
    assert.ok(html.includes('data-tab="project"'));
  });

  it('includes outputs tab JS when configured', () => {
    const config = {
      ...baseConfig,
      features: { tabs: ['journal', 'outputs', 'status'], outputs: true },
    };
    const html = buildHTML(config);
    assert.ok(html.includes('data-tab="outputs"'));
    assert.ok(html.includes('function loadOutputs'));
    assert.ok(html.includes('function viewOutput'));
    assert.ok(html.includes('function submitFeedback'));
    assert.ok(html.includes('outputs: loadOutputs'));
  });

  it('includes copy raw button in outputs tab JS', () => {
    const config = {
      ...baseConfig,
      features: { tabs: ['journal', 'outputs', 'status'], outputs: true },
    };
    const html = buildHTML(config);
    assert.ok(html.includes('function copyRawOutput'));
    assert.ok(html.includes('copy-raw-btn'));
    assert.ok(html.includes('Copy Raw'));
    // Clipboard API fallback for insecure contexts
    assert.ok(html.includes('window.isSecureContext'), 'checks isSecureContext before using Clipboard API');
    assert.ok(html.includes('document.execCommand'), 'falls back to execCommand for insecure contexts');
  });

  it('excludes outputs tab JS when not configured', () => {
    const html = buildHTML(baseConfig);
    assert.ok(!html.includes('function loadOutputs'));
    assert.ok(!html.includes('function viewOutput'));
  });

  it('includes URL state JS for project sidebar', () => {
    const config = {
      ...baseConfig,
      sidebar: { type: 'projects', runningLog: true },
      features: { tabs: ['journal', 'outputs', 'project', 'status'] },
    };
    const html = buildHTML(config);
    assert.ok(html.includes('function pushURLState'));
    assert.ok(html.includes('function initFromURL'));
    assert.ok(html.includes('popstate'));
    assert.ok(html.includes('initFromURL'));
  });

  it('excludes URL state JS for simple sidebar', () => {
    const html = buildHTML(baseConfig);
    assert.ok(!html.includes('function pushURLState'));
    assert.ok(!html.includes('function initFromURL'));
  });

  it('includes mobile menu button and sidebar overlay', () => {
    const html = buildHTML(baseConfig);
    assert.ok(html.includes('id="menu-btn"'));
    assert.ok(html.includes('id="sidebar-overlay"'));
    assert.ok(html.includes('function toggleSidebar'));
    assert.ok(html.includes('function closeSidebar'));
  });

  it('includes mobile responsive CSS', () => {
    const html = buildHTML(baseConfig);
    assert.ok(html.includes('@media (max-width: 768px)'));
    assert.ok(html.includes('#menu-btn'));
    assert.ok(html.includes('#sidebar-overlay'));
  });

  it('includes drag-and-drop upload JS', () => {
    const html = buildHTML(baseConfig);
    assert.ok(html.includes('function handleFileUpload'));
    assert.ok(html.includes('dragenter'));
    assert.ok(html.includes('dragover'));
    assert.ok(html.includes('dragleave'));
    assert.ok(html.includes('e.dataTransfer.files'));
  });

  it('includes drag-over CSS class', () => {
    const html = buildHTML(baseConfig);
    assert.ok(html.includes('textarea.drag-over'));
    assert.ok(html.includes('dashed'));
  });

  it('includes todos tab JS when configured', () => {
    const config = {
      ...baseConfig,
      features: { tabs: ['journal', 'todos', 'status'] },
    };
    const html = buildHTML(config);
    assert.ok(html.includes('data-tab="todos"'));
    assert.ok(html.includes('function loadTodos'));
    assert.ok(html.includes('function addTodo'));
    assert.ok(html.includes('function toggleTodo'));
    assert.ok(html.includes('function deleteTodo'));
    assert.ok(html.includes('todos: loadTodos'));
  });

  it('includes chat tab JS when configured', () => {
    const config = {
      ...baseConfig,
      features: { tabs: ['chat', 'journal', 'status'] },
    };
    const html = buildHTML(config);
    assert.ok(html.includes('data-tab="chat"'));
    assert.ok(html.includes('function loadChat'));
    assert.ok(html.includes('function sendChat'));
    assert.ok(html.includes('chat: loadChat'));
    assert.ok(html.includes("new EventSource(url)"));
  });

  it('excludes chat tab JS when not configured', () => {
    const html = buildHTML(baseConfig);
    assert.ok(!html.includes('data-tab="chat"'));
    assert.ok(!html.includes('function loadChat'));
    // switchTab still runs, so its chat cleanup must tolerate the tab being absent.
    assert.ok(html.includes("typeof _closeChat === 'function'"));
  });

  it('emits chat tab JS that parses', () => {
    const { getChatTabJS } = require('../lib/ui/tabs/chat');
    assert.doesNotThrow(() => new Function(getChatTabJS()));
  });

  it('excludes todos tab JS when not configured', () => {
    const html = buildHTML(baseConfig);
    assert.ok(!html.includes('function loadTodos'));
    assert.ok(!html.includes('function addTodo'));
  });

  it('includes performance tracking and stats overlay', () => {
    const html = buildHTML(baseConfig);
    assert.ok(html.includes('_perfStats'), 'should have _perfStats object');
    assert.ok(html.includes('function showStats'), 'should have showStats function');
    assert.ok(html.includes('initialLoad'), 'should track initial load time');
    assert.ok(html.includes('Stats</a>'), 'sidebar footer should have Stats link');
  });

  it('includes stats overlay CSS', () => {
    const html = buildHTML(baseConfig);
    assert.ok(html.includes('#stats-overlay'), 'should have stats overlay styles');
    assert.ok(html.includes('.stats-panel'), 'should have stats panel styles');
  });

  it('wraps init to capture initial load latency', () => {
    const html = buildHTML(baseConfig);
    assert.ok(html.includes('init().then'), 'should wrap init() with .then for timing');
    assert.ok(html.includes('_perfStats.initialLoad'), 'should set initialLoad in init callback');
  });

  it('generates syntactically valid JavaScript for simple sidebar', () => {
    const html = buildHTML(baseConfig);
    const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
    assert.ok(scriptMatch, 'should contain a script tag');
    assert.doesNotThrow(() => new Function(scriptMatch[1]), 'embedded JS must be syntactically valid');
  });

  it('generates syntactically valid JavaScript for projects sidebar', () => {
    const config = {
      ...baseConfig,
      sidebar: { type: 'projects', runningLog: true },
      features: { github: { repos: ['org/repo'] }, tabs: ['journal', 'github', 'project', 'status', 'outputs', 'requests', 'todos'] },
    };
    const html = buildHTML(config);
    const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
    assert.ok(scriptMatch, 'should contain a script tag');
    assert.doesNotThrow(() => new Function(scriptMatch[1]), 'embedded JS must be syntactically valid');
  });

  it('includes library tab JS when configured', () => {
    const config = {
      ...baseConfig,
      features: { library: { dataDir: 'content/items' }, tabs: ['library', 'journal', 'status'] },
    };
    const html = buildHTML(config);
    assert.ok(html.includes('data-tab="library"'));
    assert.ok(html.includes('function loadLibrary'));
    assert.ok(html.includes('library: loadLibrary'));
    assert.ok(html.includes('function renderLibraryGrid'));
    assert.ok(html.includes('function viewLibraryItem'));
    assert.ok(html.includes('function submitLibraryFeedback'));
  });

  it('excludes library tab JS when not configured', () => {
    const html = buildHTML(baseConfig);
    assert.ok(!html.includes('function loadLibrary'));
    assert.ok(!html.includes('function renderLibraryGrid'));
  });

  it('library tab JS references correct API endpoints', () => {
    const config = {
      ...baseConfig,
      features: { library: { dataDir: 'content/items' }, tabs: ['library', 'journal', 'status'] },
    };
    const html = buildHTML(config);
    assert.ok(html.includes("fetch('/api/library')"));
    assert.ok(html.includes("fetch('/api/library/'"));
    assert.ok(html.includes("fetch('/api/feedback/library/'"));
  });

  it('library tab includes media grid CSS', () => {
    const config = {
      ...baseConfig,
      features: { library: { dataDir: 'content/items' }, tabs: ['library', 'journal', 'status'] },
    };
    const html = buildHTML(config);
    assert.ok(html.includes('.media-grid'));
    assert.ok(html.includes('.media-card'));
    assert.ok(html.includes('.media-detail'));
    assert.ok(html.includes('.youtube-embed'));
    assert.ok(html.includes('.library-filter-bar'));
    assert.ok(html.includes('.category-badge'));
  });

  it('library tab generates syntactically valid JavaScript', () => {
    const config = {
      ...baseConfig,
      features: { library: { dataDir: 'content/items' }, tabs: ['library', 'journal', 'status'] },
    };
    const html = buildHTML(config);
    const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
    assert.ok(scriptMatch, 'should contain a script tag');
    assert.doesNotThrow(() => new Function(scriptMatch[1]), 'embedded JS with library tab must be syntactically valid');
  });

  it('includes preferences tab JS when configured', () => {
    const config = {
      ...baseConfig,
      features: { library: true, tabs: ['preferences', 'journal', 'status'] },
    };
    const html = buildHTML(config);
    assert.ok(html.includes('data-tab="preferences"'));
    assert.ok(html.includes('function loadPreferences'));
    assert.ok(html.includes('preferences: loadPreferences'));
    assert.ok(html.includes('function addPref'));
    assert.ok(html.includes('function editPref'));
    assert.ok(html.includes('function deletePref'));
  });

  it('excludes preferences tab JS when not configured', () => {
    const html = buildHTML(baseConfig);
    assert.ok(!html.includes('function loadPreferences'));
    assert.ok(!html.includes('function addPref'));
  });

  it('preferences tab JS references correct API endpoints', () => {
    const config = {
      ...baseConfig,
      features: { library: true, tabs: ['preferences', 'journal', 'status'] },
    };
    const html = buildHTML(config);
    assert.ok(html.includes("fetch('/api/preferences')"));
    assert.ok(html.includes("fetch('/api/preferences'"));
  });

  it('includes sources tab JS when configured', () => {
    const config = {
      ...baseConfig,
      features: { library: true, tabs: ['sources', 'journal', 'status'] },
    };
    const html = buildHTML(config);
    assert.ok(html.includes('data-tab="sources"'));
    assert.ok(html.includes('function loadSources'));
    assert.ok(html.includes('sources: loadSources'));
    assert.ok(html.includes('function approveSource'));
    assert.ok(html.includes('function denySource'));
  });

  it('excludes sources tab JS when not configured', () => {
    const html = buildHTML(baseConfig);
    assert.ok(!html.includes('function loadSources'));
    assert.ok(!html.includes('function approveSource'));
  });

  it('sources tab JS references correct API endpoints', () => {
    const config = {
      ...baseConfig,
      features: { library: true, tabs: ['sources', 'journal', 'status'] },
    };
    const html = buildHTML(config);
    assert.ok(html.includes("fetch('/api/sources')"));
    assert.ok(html.includes("/approve"));
    assert.ok(html.includes("/deny"));
  });

  it('generates syntactically valid JS with all ContentBot tabs', () => {
    const config = {
      ...baseConfig,
      features: { library: { dataDir: 'content/items' }, tabs: ['library', 'preferences', 'sources', 'journal', 'status'] },
    };
    const html = buildHTML(config);
    const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
    assert.ok(scriptMatch, 'should contain a script tag');
    assert.doesNotThrow(() => new Function(scriptMatch[1]), 'embedded JS with all ContentBot tabs must be syntactically valid');
  });
});

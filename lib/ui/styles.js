// styles.js — CSS design system for the agent portal
// Full CSS shipped in every portal — unused selectors are harmless

/**
 * Generate the complete CSS string, including dynamic author badge styles.
 * @param {object} authors - { name: { color, bg } } from config
 * @returns {string} CSS string
 */
function getStyles(authors) {
  let authorCSS = '';
  for (const [authorName, style] of Object.entries(authors || {})) {
    authorCSS += `  .author-badge.${authorName} { background: ${style.bg}; color: ${style.color}; }\n`;
    authorCSS += `  .journal-entry.author-${authorName} { border-left: 3px solid ${style.color}; }\n`;
  }

  return `
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #f5f5f5; color: #222; display: flex; height: 100vh; height: 100dvh; }

  /* Sidebar */
  #sidebar { width: 280px; min-width: 280px; background: #fff; border-right: 1px solid #ddd; display: flex; flex-direction: column; }
  #sidebar-header { padding: 16px 16px 8px; display: flex; align-items: center; gap: 8px; }
  #sidebar-header h1 { font-size: 18px; color: #444; }
  .status-dot { width: 10px; height: 10px; border-radius: 50%; display: inline-block; }
  .status-green { background: #4caf50; }
  .status-yellow { background: #ff9800; }
  .status-red { background: #f44336; }
  #next-run { font-size: 12px; color: #888; padding: 0 16px 12px; font-weight: 400; }
  #poll-status { font-size: 12px; color: #888; padding: 0 16px 8px; margin-top: -6px; }
  #quick-stats { font-size: 12px; color: #666; padding: 0 16px 12px; border-bottom: 1px solid #eee; }
  #quick-stats span { display: block; margin-bottom: 2px; }
  #sidebar-footer { margin-top: auto; padding: 12px 16px; font-size: 11px; color: #aaa; border-top: 1px solid #eee; }
  #sidebar-footer a:hover { text-decoration: underline; }

  /* Main panel */
  #main { flex: 1; display: flex; flex-direction: column; overflow: hidden; }

  /* Tabs */
  #tabs { display: flex; background: #fff; border-bottom: 1px solid #ddd; padding: 0 24px; overflow-x: auto; -webkit-overflow-scrolling: touch; }
  .tab { padding: 12px 20px; font-size: 14px; font-weight: 500; color: #666; cursor: pointer; border-bottom: 2px solid transparent; transition: all 0.15s; white-space: nowrap; flex-shrink: 0; }
  .tab:hover { color: #333; }
  .tab.active { color: #1a73e8; border-bottom-color: #1a73e8; }
  .tab { position: relative; }
  .tab-badge { display: none; min-width: 16px; height: 16px; line-height: 16px; padding: 0 5px; border-radius: 8px; background: #e53935; color: #fff; font-size: 10px; font-weight: 700; text-align: center; margin-left: 6px; vertical-align: middle; }
  .tab-badge.visible { display: inline-block; }

  /* Content area */
  #content { flex: 1; overflow-y: auto; padding: 24px 32px; }
  #content .empty { color: #999; text-align: center; margin-top: 30vh; font-size: 16px; }

  /* Journal thread */
  .journal-thread { max-width: 800px; }
  .journal-entry { margin-bottom: 16px; padding: 12px 16px; background: #fff; border-radius: 8px; border: 1px solid #e8e8e8; }
  .journal-entry-header { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; font-size: 13px; flex-wrap: wrap; }
  .journal-entry-header .timestamp { color: #888; }
  .author-badge { display: inline-block; font-size: 11px; font-weight: 600; padding: 1px 8px; border-radius: 10px; }
  .tag-badge { display: inline-block; font-size: 10px; font-weight: 600; padding: 1px 6px; border-radius: 8px; text-transform: uppercase; }
  .tag-output { background: #e8f5e9; color: #2e7d32; }
  .tag-feedback { background: #fff3e0; color: #e65100; }
  .tag-outcome { background: #e3f2fd; color: #1565c0; }
  .tag-observation { background: #f3e5f5; color: #7b1fa2; }
  .tag-note { background: #f5f5f5; color: #616161; }
  .tag-direction { background: #fce4ec; color: #c62828; }
  .tag-question { background: #fff8e1; color: #f57f17; }
  .journal-entry-body { font-size: 14px; line-height: 1.6; }
  .journal-entry-body p { margin-bottom: 8px; }
  .journal-entry-body a { color: #1a73e8; }

  /* Author-specific badge styles from config */
${authorCSS}
  /* Add note form */
  #add-note { max-width: 800px; margin-top: 16px; padding: 16px; background: #fff; border-radius: 8px; border: 1px solid #ddd; }
  #add-note h3 { font-size: 14px; color: #555; margin-bottom: 10px; }
  #add-note-form { display: flex; flex-direction: column; gap: 10px; }
  #add-note-form .form-row { display: flex; gap: 10px; align-items: flex-start; }
  #note-text { flex: 1; min-height: 60px; border: 1px solid #ddd; border-radius: 6px; padding: 8px; font-family: inherit; font-size: 14px; resize: vertical; }
  #note-tag { border: 1px solid #ddd; border-radius: 6px; padding: 8px; font-family: inherit; font-size: 14px; background: #fff; }
  #note-submit { padding: 8px 20px; background: #1a73e8; color: #fff; border: none; border-radius: 6px; font-size: 14px; cursor: pointer; align-self: flex-end; }
  #note-submit:hover { background: #1557b0; }
  #note-submit:disabled { background: #aaa; cursor: not-allowed; }

  /* GitHub tab */
  .gh-section { max-width: 800px; margin-bottom: 32px; }
  .gh-section h2 { font-size: 16px; color: #444; margin-bottom: 12px; display: flex; align-items: center; gap: 8px; }
  .gh-item { padding: 10px 16px; background: #fff; border-radius: 8px; border: 1px solid #e8e8e8; margin-bottom: 6px; display: flex; align-items: center; gap: 10px; }
  .gh-item a { color: #1a73e8; text-decoration: none; font-weight: 500; font-size: 14px; }
  .gh-item a:hover { text-decoration: underline; }
  .gh-item .number { color: #888; font-size: 13px; min-width: 36px; }
  .gh-item .date { color: #aaa; font-size: 12px; margin-left: auto; white-space: nowrap; }
  .gh-label { display: inline-block; font-size: 10px; font-weight: 600; padding: 1px 6px; border-radius: 8px; margin-left: 6px; }
  .state-badge { display: inline-block; font-size: 10px; font-weight: 600; padding: 1px 6px; border-radius: 8px; text-transform: uppercase; }
  .state-open { background: #e8f5e9; color: #2e7d32; }
  .state-merged { background: #ede7f6; color: #4527a0; }
  .state-closed { background: #fce4ec; color: #c62828; }
  .refresh-btn { padding: 4px 14px; background: #fff; border: 1px solid #ddd; border-radius: 6px; font-size: 13px; cursor: pointer; color: #555; }
  .refresh-btn:hover { background: #f5f5f5; }

  /* Cron schedule editor (sidebar) */
  #cron-schedule-edit { padding: 4px 16px 8px; }
  #cron-schedule-edit-link { font-size: 11px; color: #1a73e8; cursor: pointer; text-decoration: none; }
  #cron-schedule-edit-link:hover { text-decoration: underline; }
  #cron-schedule-form { display: none; margin-top: 8px; padding: 10px; background: #fafafa; border: 1px solid #e8e8e8; border-radius: 6px; }
  #cron-schedule-form label { display: block; font-size: 11px; color: #666; margin-bottom: 2px; margin-top: 6px; }
  #cron-schedule-form label:first-of-type { margin-top: 0; }
  #cron-schedule-form select, #cron-schedule-form input { width: 100%; padding: 4px 6px; border: 1px solid #ddd; border-radius: 4px; font-size: 12px; font-family: inherit; background: #fff; }
  #cron-schedule-form .row { display: flex; gap: 6px; margin-top: 10px; }
  #cron-schedule-form .row button { flex: 1; padding: 5px 8px; border-radius: 4px; font-size: 12px; cursor: pointer; }
  #cron-schedule-save { background: #1a73e8; color: #fff; border: 1px solid #1a73e8; }
  #cron-schedule-save:hover { background: #1557b0; }
  #cron-schedule-save:disabled { background: #aaa; border-color: #aaa; cursor: not-allowed; }
  #cron-schedule-cancel { background: #fff; color: #555; border: 1px solid #ddd; }
  #cron-schedule-cancel:hover { background: #f5f5f5; }
  #cron-schedule-status { font-size: 11px; color: #c62828; margin-top: 6px; min-height: 14px; }
  #cron-schedule-status.ok { color: #2e7d32; }

  /* TTS audio player */
  .tts-player { display: flex; align-items: center; gap: 4px; background: #f5f5f5; border: 1px solid #ddd; border-radius: 6px; padding: 4px 8px; }
  .tts-ctrl { background: none; border: none; font-size: 16px; cursor: pointer; color: #555; padding: 2px 4px; line-height: 1; }
  .tts-ctrl:hover { color: #1a73e8; }
  .tts-playpause-btn { font-size: 18px; }
  .tts-time { font-size: 11px; color: #888; font-variant-numeric: tabular-nums; min-width: 36px; text-align: center; }
  .tts-scrub { flex: 1; min-width: 80px; height: 4px; accent-color: #1a73e8; cursor: pointer; }
  .tts-speed { font-size: 11px; padding: 2px 4px; border: 1px solid #ddd; border-radius: 4px; background: #fff; color: #555; cursor: pointer; }
  @media (max-width: 768px) {
    .tts-player { flex-wrap: wrap; gap: 2px; padding: 4px 6px; }
    .tts-scrub { min-width: 60px; order: 10; width: 100%; }
    .tts-time { font-size: 10px; }
  }

  /* Status tab */
  .status-section { max-width: 800px; margin-bottom: 28px; }
  .status-section h2 { font-size: 16px; color: #444; margin-bottom: 12px; }
  .status-card { padding: 14px 18px; background: #fff; border-radius: 8px; border: 1px solid #e8e8e8; margin-bottom: 8px; }
  .status-card .label { font-size: 12px; color: #888; text-transform: uppercase; letter-spacing: 0.5px; margin-bottom: 4px; }
  .status-card .value { font-size: 14px; color: #333; }
  .event-item { padding: 8px 14px; background: #fff; border-radius: 6px; border: 1px solid #e8e8e8; margin-bottom: 4px; display: flex; align-items: center; gap: 8px; font-size: 13px; }
  .event-item .event-ts { color: #888; font-size: 12px; min-width: 100px; }
  .event-type-badge { display: inline-block; font-size: 10px; font-weight: 600; padding: 1px 6px; border-radius: 8px; text-transform: uppercase; }
  .event-type-cycle_start { background: #e8f5e9; color: #2e7d32; }
  .event-type-cycle_end { background: #e3f2fd; color: #1565c0; }
  .event-type-research { background: #fff3e0; color: #e65100; }
  .event-type-error { background: #fce4ec; color: #c62828; }
  .event-type-reflect { background: #f3e5f5; color: #7b1fa2; }
  .event-type-notify { background: #fff8e1; color: #f57f17; }
  .event-type-default { background: #f5f5f5; color: #616161; }
  .win-item { padding: 10px 14px; background: #fff; border-radius: 6px; border: 1px solid #e8e8e8; margin-bottom: 4px; }
  .win-item .win-desc { font-size: 14px; }
  .win-item .win-meta { font-size: 12px; color: #888; margin-top: 4px; }

  /* Time-series charts */
  .ts-summary { display: flex; gap: 20px; margin-bottom: 12px; flex-wrap: wrap; }
  .ts-stat { font-size: 14px; color: #555; }
  .ts-stat strong { font-size: 18px; color: #222; }
  .ts-charts { display: grid; grid-template-columns: 1fr; gap: 16px; }
  .ts-chart-wrap { background: #fff; border: 1px solid #e8e8e8; border-radius: 8px; padding: 12px 16px; }
  .ts-chart-title { font-size: 13px; font-weight: 600; color: #555; margin-bottom: 8px; }
  .ts-chart { width: 100%; height: auto; }
  .ts-axis-label { font-size: 10px; fill: #999; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
  @media (min-width: 900px) { .ts-charts { grid-template-columns: 1fr 1fr; } }
  @media (min-width: 1200px) { .ts-charts { grid-template-columns: 1fr 1fr 1fr; } }

  /* Project sidebar */
  .project-item { padding: 12px 16px; border-bottom: 1px solid #f0f0f0; cursor: pointer; transition: background 0.1s; }
  .project-item:hover { background: #f8f8f8; }
  .project-item.active { background: #e8f0fe; border-left: 3px solid #1a73e8; }
  .project-item .title { font-size: 14px; font-weight: 500; display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
  .project-item .meta { font-size: 12px; color: #888; margin-top: 4px; }
  .priority-badge { display: inline-block; font-size: 10px; font-weight: 600; padding: 1px 6px; border-radius: 8px; text-transform: uppercase; }
  .priority-high { background: #fce4ec; color: #c62828; }
  .priority-medium { background: #fff3e0; color: #e65100; }
  .priority-low { background: #e8f5e9; color: #2e7d32; }
  .unreviewed-badge { display: inline-block; font-size: 10px; font-weight: 600; padding: 1px 6px; border-radius: 8px; background: #e3f2fd; color: #1565c0; }
  #project-list { flex: 1; overflow-y: auto; }

  /* Edit entry */
  .edit-entry-btn { margin-left: auto; padding: 2px 10px; font-size: 11px; background: #f5f5f5; border: 1px solid #ddd; border-radius: 4px; cursor: pointer; color: #666; }
  .edit-entry-btn:hover { background: #e8e8e8; color: #333; }
  .edit-entry-form textarea { width: 100%; min-height: 80px; border: 1px solid #ddd; border-radius: 6px; padding: 8px; font-family: inherit; font-size: 14px; resize: vertical; margin-bottom: 8px; }
  .edit-entry-form .form-row { display: flex; gap: 8px; align-items: center; }
  .edit-entry-form select { border: 1px solid #ddd; border-radius: 6px; padding: 6px 8px; font-family: inherit; font-size: 13px; background: #fff; }
  .edit-entry-form button { padding: 6px 16px; background: #1a73e8; color: #fff; border: none; border-radius: 6px; font-size: 13px; cursor: pointer; }
  .edit-entry-form button:hover { background: #1557b0; }
  .edit-entry-form .cancel-btn { background: #fff; color: #555; border: 1px solid #ddd; }
  .edit-entry-form .cancel-btn:hover { background: #f5f5f5; }

  /* Attach button */
  .attach-btn { padding: 8px 14px; background: #f5f5f5; border: 1px solid #ddd; border-radius: 6px; font-size: 13px; cursor: pointer; color: #555; white-space: nowrap; }
  .attach-btn:hover { background: #e8e8e8; color: #333; }

  /* Drag and drop */
  textarea.drag-over { border: 2px dashed #1a73e8 !important; background: #e8f0fe !important; }

  /* Uploaded images in markdown */
  .md-content img { max-width: 100%; height: auto; border-radius: 6px; margin: 8px 0; border: 1px solid #e8e8e8; }

  /* Markdown styling */
  .md-content h1 { font-size: 24px; margin-bottom: 8px; }
  .md-content h2 { font-size: 20px; margin-top: 24px; margin-bottom: 8px; }
  .md-content h3 { font-size: 16px; margin-top: 20px; margin-bottom: 6px; }
  .md-content p { margin-bottom: 12px; line-height: 1.6; }
  .md-content ul, .md-content ol { margin-bottom: 12px; padding-left: 24px; }
  .md-content li { margin-bottom: 4px; line-height: 1.5; }
  .md-content blockquote { border-left: 4px solid #1a73e8; padding: 12px 16px; margin-bottom: 16px; background: #f0f7ff; color: #333; }
  .md-content a { color: #1a73e8; }
  .md-content code { background: #f0f0f0; padding: 2px 5px; border-radius: 3px; font-size: 0.9em; }
  .md-content pre { background: #f0f0f0; padding: 12px; border-radius: 6px; overflow-x: auto; margin-bottom: 12px; }
  .md-content pre code { background: none; padding: 0; }
  .md-content table { border-collapse: collapse; margin-bottom: 12px; }
  .md-content th, .md-content td { border: 1px solid #ddd; padding: 8px 12px; text-align: left; }
  .md-content th { background: #f5f5f5; }

  /* Todo items */
  .todo-item { display: flex; align-items: flex-start; gap: 8px; padding: 6px 0; border-bottom: 1px solid #f0f0f0; }
  .todo-item:last-child { border-bottom: none; }
  .todo-cb { flex-shrink: 0; margin-top: 3px; width: 16px; height: 16px; cursor: pointer; }
  .todo-body { flex: 1; cursor: default; display: flex; align-items: baseline; gap: 6px; }
  .todo-body[onclick] { cursor: pointer; }
  .todo-text { flex: 1; font-size: 14px; line-height: 1.5; }
  .todo-info-badge { display: inline-flex; align-items: center; justify-content: center; width: 16px; height: 16px; border-radius: 50%; background: #1a73e8; color: #fff; font-size: 10px; font-weight: 700; font-style: italic; flex-shrink: 0; cursor: pointer; }
  .todo-edit { flex-shrink: 0; background: none; border: none; color: #ccc; font-size: 14px; cursor: pointer; padding: 0 2px; line-height: 1; }
  .todo-edit:hover { color: #1a73e8; }
  .todo-delete { flex-shrink: 0; background: none; border: none; color: #ccc; font-size: 18px; cursor: pointer; padding: 0 4px; line-height: 1; }
  .todo-delete:hover { color: #e53e3e; }
  .todo-completed .todo-text { text-decoration: line-through; color: #999; }
  .todo-details { margin: 0 0 8px 24px; padding: 8px 12px; background: #f8f9fa; border-left: 3px solid #1a73e8; border-radius: 0 6px 6px 0; font-size: 14px; line-height: 1.6; }

  /* Todo text markdown — compact rendering */
  .todo-text.md-content p { margin: 0; }
  .todo-text.md-content ul, .todo-text.md-content ol { margin: 0 0 4px 16px; }
  .todo-text.md-content > p + p { margin-top: 4px; }

  /* Todo edit modal */
  .todo-edit-overlay { position: fixed; top: 0; left: 0; right: 0; bottom: 0; background: rgba(0,0,0,0.3); z-index: 100; display: flex; align-items: center; justify-content: center; }
  .todo-edit-modal { background: #fff; border-radius: 8px; padding: 16px 20px; width: 90%; max-width: 500px; box-shadow: 0 4px 16px rgba(0,0,0,0.15); }
  .todo-edit-modal h3 { font-size: 15px; color: #444; margin-bottom: 10px; }

  /* Chat tab. While it is open, #content stops scrolling and the thread scrolls
     inside it instead, so the input stays put at the bottom of the screen. */
  body.chat-open #content { padding: 0; overflow: hidden; display: flex; flex-direction: column; }
  body.chat-open #jump-top-btn { display: none; }
  #chat { flex: 1; min-height: 0; display: flex; flex-direction: column; width: 100%; max-width: 800px; }
  #chat-messages { flex: 1; min-height: 0; overflow-y: auto; -webkit-overflow-scrolling: touch; padding: 16px 24px 8px; display: flex; flex-direction: column; gap: 8px; }
  #chat-messages .empty { margin-top: 20vh; }
  .chat-msg { max-width: 85%; padding: 8px 12px; border-radius: 16px; font-size: 15px; line-height: 1.4; overflow-wrap: anywhere; }
  .chat-msg.human { align-self: flex-end; background: #1a73e8; color: #fff; white-space: pre-wrap; border-bottom-right-radius: 4px; }
  .chat-msg.agent { align-self: flex-start; background: #fff; border: 1px solid #e8e8e8; border-bottom-left-radius: 4px; }
  .chat-msg.agent.streaming { white-space: pre-wrap; }
  .chat-msg.error { align-self: flex-start; background: #fdecea; color: #c62828; font-size: 13px; }
  .chat-msg .md-content > :last-child { margin-bottom: 0; }
  .chat-msg .md-content p { line-height: 1.4; margin-bottom: 8px; }
  .chat-msg .md-content pre { overflow-x: auto; }
  #chat-status { display: flex; justify-content: space-between; gap: 12px; min-height: 20px; padding: 0 24px 4px; font-size: 12px; color: #888; }
  #chat-status a { color: #888; white-space: nowrap; }
  #chat-form { display: flex; align-items: flex-end; gap: 8px; padding: 4px 24px calc(12px + env(safe-area-inset-bottom)); }
  /* 16px or larger, or iOS zooms the page when the input takes focus. */
  #chat-input { flex: 1; min-width: 0; font-family: inherit; font-size: 16px; line-height: 1.3; padding: 9px 14px; border: 1px solid #ddd; border-radius: 20px; resize: none; max-height: 140px; background: #fff; }
  #chat-input:focus { outline: none; border-color: #1a73e8; }
  #chat-send { padding: 9px 16px; border: none; border-radius: 20px; background: #1a73e8; color: #fff; font-size: 15px; font-weight: 600; cursor: pointer; }
  #chat-send:disabled { background: #b0c4de; cursor: default; }
  @media (max-width: 768px) {
    #chat-messages { padding: 12px 12px 8px; }
    #chat-status { padding: 0 12px 4px; }
    #chat-form { padding: 4px 12px calc(10px + env(safe-area-inset-bottom)); }
  }

  /* Tabs hidden (running log mode) — hide tab buttons but keep menu btn */
  #tabs.tabs-hidden .tab { display: none; }

  /* Mobile hamburger */
  #menu-btn { display: none; background: none; border: none; font-size: 22px; cursor: pointer; color: #444; padding: 8px 12px; line-height: 1; }
  #sidebar-overlay { display: none; position: fixed; top: 0; left: 0; right: 0; bottom: 0; background: rgba(0,0,0,0.3); z-index: 9; }

  /* Jump-to-top button (mobile only) */
  #jump-top-btn { display: none; position: fixed; bottom: 20px; right: 16px; z-index: 50; width: 40px; height: 40px; border-radius: 50%; background: #1a73e8; color: #fff; border: none; font-size: 18px; cursor: pointer; box-shadow: 0 2px 8px rgba(0,0,0,0.25); align-items: center; justify-content: center; line-height: 1; }
  #jump-top-btn:active { background: #1557b0; }

  /* Mobile responsive */
  @media (max-width: 768px) {
    #sidebar { position: fixed; top: 0; left: -280px; height: 100vh; height: 100dvh; z-index: 10; transition: left 0.2s ease; box-shadow: none; }
    #sidebar.open { left: 0; box-shadow: 2px 0 8px rgba(0,0,0,0.15); }
    #sidebar-overlay.open { display: block; }
    #menu-btn { display: block; }
    #tabs { padding: 0 8px; position: sticky; top: 0; }
    .tab { padding: 10px 14px; font-size: 13px; }
    #content { padding: 16px; padding-bottom: 72px; }
    .journal-entry { padding: 10px 12px; }
    .journal-entry-header { font-size: 12px; gap: 6px; }
    .gh-item { flex-wrap: wrap; gap: 6px; padding: 8px 12px; }
    .gh-item .date { margin-left: 0; }
    .event-item { flex-wrap: wrap; gap: 4px; padding: 6px 10px; }
    .event-item .event-ts { min-width: auto; }
    #add-note-form .form-row { flex-wrap: wrap; }
    .edit-entry-form .form-row { flex-wrap: wrap; }
    #sidebar h1 { padding: 16px 16px 8px; }
    #jump-top-btn { display: flex; }
  }

  /* Stats overlay */
  #stats-overlay { position: fixed; inset: 0; background: rgba(0,0,0,0.4); z-index: 1000; display: flex; align-items: center; justify-content: center; }
  .stats-panel { background: #fff; border-radius: 8px; box-shadow: 0 4px 24px rgba(0,0,0,0.2); max-width: 520px; width: 90%; max-height: 80vh; overflow-y: auto; padding: 20px; }
  .stats-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px; }
  .stats-header h3 { font-size: 16px; color: #333; }
  .stats-close { background: none; border: none; font-size: 20px; cursor: pointer; color: #999; padding: 0 4px; }
  .stats-close:hover { color: #333; }
  .stats-section { margin-bottom: 16px; }
  .stats-section h4 { font-size: 12px; text-transform: uppercase; letter-spacing: 0.5px; color: #888; margin-bottom: 8px; border-bottom: 1px solid #eee; padding-bottom: 4px; }
  .stats-row { display: flex; justify-content: space-between; align-items: center; padding: 3px 0; font-size: 13px; color: #444; }
  .stats-val { font-weight: 600; font-variant-numeric: tabular-nums; }
  .stats-slow { color: #c62828; }
  .stats-medium { color: #e65100; }
  .stats-status { font-size: 11px; color: #888; }

  /* Media library */
  .library-filter-bar { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 16px; align-items: center; }
  .library-filter-bar select, .library-filter-bar input { padding: 6px 10px; border: 1px solid #ddd; border-radius: 4px; font-size: 13px; background: #fff; font-family: inherit; }
  .library-filter-bar input { flex: 1; min-width: 140px; }
  .media-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: 14px; }
  .media-card { background: #fff; border-radius: 8px; border: 1px solid #e8e8e8; overflow: hidden; cursor: pointer; display: flex; flex-direction: column; transition: box-shadow 0.15s; }
  .media-card:hover { box-shadow: 0 2px 8px rgba(0,0,0,0.1); }
  .media-card-image { width: 100%; aspect-ratio: 2/3; object-fit: cover; background: #f5f5f5; display: block; }
  .media-card-placeholder { width: 100%; aspect-ratio: 2/3; background: #f0f0f0; display: flex; align-items: center; justify-content: center; font-size: 48px; color: #bbb; }
  .media-card-body { padding: 10px; flex: 1; display: flex; flex-direction: column; }
  .media-card-title { font-size: 13px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin-bottom: 6px; color: #222; }
  .media-card-meta { display: flex; gap: 4px; align-items: center; flex-wrap: wrap; }
  .category-badge { font-size: 10px; padding: 2px 6px; border-radius: 4px; font-weight: 500; white-space: nowrap; }
  .rating-badge { font-size: 14px; }
  .media-card-liked { border-left: 3px solid #2e7d32; }
  .media-card-disliked { opacity: 0.5; border-left: 3px solid #c62828; }
  .media-card-unrated { border-left: 3px solid #e0e0e0; }
  .media-detail { display: grid; grid-template-columns: 280px 1fr; gap: 24px; }
  .media-detail-cover-col { }
  .media-detail-cover { width: 100%; max-width: 280px; border-radius: 8px; }
  .media-detail-info { min-width: 0; }
  .youtube-embed { position: relative; padding-bottom: 56.25%; height: 0; overflow: hidden; margin: 12px 0; border-radius: 8px; }
  .youtube-embed iframe { position: absolute; top: 0; left: 0; width: 100%; height: 100%; border: none; }
  .library-feedback-panel { margin-top: 16px; padding-top: 16px; border-top: 1px solid #eee; }
  @media (max-width: 768px) {
    .media-detail { grid-template-columns: 1fr; }
    .media-grid { grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); }
  }
  .pending-source { padding: 12px; border-left: 3px solid #f9a825; background: #fffde7; border-radius: 4px; margin-bottom: 8px; }
`;
}

module.exports = { getStyles };

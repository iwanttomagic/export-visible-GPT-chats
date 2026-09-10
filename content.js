// ChatGPT Workspace Exporter - Content Script

var isExporting = false;
var exportProgress = { current: 0, total: 0 };
var lastResult = null;

// Listen for messages from popup. Store the handler on window and remove any
// previous one so re-injecting this script (e.g. after an extension reload)
// never leaves a stale or duplicate listener behind.
if (window.__cgptExporterListener) {
  chrome.runtime.onMessage.removeListener(window.__cgptExporterListener);
}
window.__cgptExporterListener = (request, sender, sendResponse) => {
  if (request.action === 'exportCurrent') {
    exportCurrentChat().then(result => sendResponse(result));
    return true;
  }
  if (request.action === 'getChatList') {
    getChatList().then(result => sendResponse(result));
    return true;
  }
  if (request.action === 'exportAll') {
    exportAllChats().then(result => sendResponse(result));
    return true;
  }
  if (request.action === 'getProjectInfo') {
    sendResponse(getProjectInfo());
    return true;
  }
  if (request.action === 'getProjectChatList') {
    sendResponse(getProjectChatList());
    return true;
  }
  if (request.action === 'exportProject') {
    exportProjectChats().then(result => sendResponse(result));
    return true;
  }
  if (request.action === 'getProgress') {
    sendResponse(exportProgress);
    return true;
  }
  if (request.action === 'getState') {
    chrome.storage.local.get(['exportJob', 'exportLastResult']).then(store => {
      const job = store.exportJob;
      if (job && job.active) {
        sendResponse({ isExporting: true, current: Math.min(job.index + 1, job.total), total: job.total, lastResult: null });
      } else {
        sendResponse({ isExporting: false, current: 0, total: 0, lastResult: store.exportLastResult || null });
      }
    });
    return true;
  }
  if (request.action === 'stopExport') {
    isExporting = false;
    chrome.storage.local.get('exportJob').then(({ exportJob }) => {
      if (exportJob) chrome.storage.local.set({ exportJob: { ...exportJob, active: false } });
    });
    sendResponse({ stopped: true });
    return true;
  }
  if (request.action === 'resumeExport') {
    runExport();
    sendResponse({ resumed: true });
    return true;
  }
};
chrome.runtime.onMessage.addListener(window.__cgptExporterListener);

async function exportCurrentChat() {
  const convId = conversationIdFromHref(location.pathname);
  if (convId) {
    try {
      const token = await getAccessToken();
      const convo = await fetchConversation(convId, token);
      const title = convo.title || 'chat-export';
      const base = sanitizeFilename(title);
      const markdown = await conversationToMarkdown(convo, document.title.replace(' - ChatGPT', '').trim(), { dir: `assets/${base}`, token });
      downloadMarkdown(markdown, base);
      return { success: true, title };
    } catch (e) {
      // Fall through to DOM scraping if the API call fails.
    }
  }
  try {
    const title = document.title.replace(' - ChatGPT', '').trim() || 'chat-export';
    const markdown = extractChatMarkdown();
    if (!markdown) return { success: false, error: 'No messages found in this chat.' };
    downloadMarkdown(markdown, sanitizeFilename(title));
    return { success: true, title };
  } catch (e) {
    return { success: false, error: e.message };
  }
}

function extractChatMarkdown() {
  const messages = document.querySelectorAll('[data-message-author-role]');
  if (!messages.length) return null;

  const title = document.title.replace(' - ChatGPT', '').trim() || 'Untitled Chat';
  const date = new Date().toISOString().split('T')[0];
  let md = `# ${title}\n_Exported: ${date}_\n\n---\n\n`;

  messages.forEach(msg => {
    const role = msg.getAttribute('data-message-author-role');
    const label = role === 'user' ? '**You**' : '**ChatGPT**';
    const text = msg.innerText.trim();
    if (text) md += `${label}\n\n${text}\n\n---\n\n`;
  });

  return md;
}

function downloadMarkdown(content, filename) {
  const url = 'data:text/markdown;charset=utf-8,' + encodeURIComponent(content);
  // Route through the service worker's chrome.downloads (content scripts can't
  // use it directly) so files save to a folder without a per-file "Save as" prompt.
  chrome.runtime.sendMessage({
    action: 'download',
    url,
    filename: `ChatGPT Export/${filename}.md`
  }).catch(() => {});
}

function sanitizeFilename(name) {
  return name
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .substring(0, 80)
    .replace(/^[-.]+|[-.]+$/g, '') || 'chat';
}

// ---- ChatGPT backend API (reliable content + per-message timestamps) ----

var cachedToken = null;

// Minimum spacing between backend-api requests to avoid 429s.
var lastApiCall = 0;
async function throttleApi(minGap = 2500) {
  const wait = Math.max(0, lastApiCall + minGap - Date.now());
  if (wait) await sleep(wait);
  lastApiCall = Date.now();
}

// fetch() that spaces requests out and retries 429/5xx with exponential backoff
// (honoring Retry-After when present, since the 429 body doesn't say how long).
async function fetchApi(url, options, { retries = 10, baseDelay = 3000, maxDelay = 120000 } = {}) {
  for (let attempt = 0; ; attempt++) {
    await throttleApi();
    const res = await fetch(url, options);
    if (res.status !== 429 && res.status < 500) return res;
    if (attempt >= retries) return res;
    let waitMs;
    const retryAfter = res.headers.get('retry-after');
    if (retryAfter) {
      const secs = Number(retryAfter);
      waitMs = Number.isNaN(secs) ? Math.max(0, new Date(retryAfter).getTime() - Date.now()) : secs * 1000;
    } else if (res.status === 429) {
      // Account-level block sends no Retry-After; wait a few minutes.
      waitMs = Math.min(180000, 60000 * (attempt + 1));
    } else {
      waitMs = Math.min(maxDelay, baseDelay * Math.pow(2, attempt));
    }
    await sleep(waitMs + Math.floor(Math.random() * 1000));
  }
}

async function getAccessToken() {
  if (cachedToken) return cachedToken;
  const res = await fetch('/api/auth/session', { credentials: 'include' });
  if (!res.ok) throw new Error('Could not read ChatGPT session — make sure you are logged in.');
  const data = await res.json();
  if (!data || !data.accessToken) throw new Error('Not logged in to ChatGPT.');
  cachedToken = data.accessToken;
  return cachedToken;
}

async function fetchConversation(id, token) {
  const res = await fetchApi(`/backend-api/conversation/${id}`, {
    headers: { Authorization: `Bearer ${token}` },
    credentials: 'include'
  });
  if (!res.ok) throw new Error(`Fetch failed (HTTP ${res.status})`);
  return res.json();
}

function conversationIdFromHref(href) {
  const m = (href || '').match(/\/c\/([^/?#]+)/);
  return m ? m[1] : null;
}

function fmtTimestamp(sec) {
  if (!sec) return '';
  const d = new Date(sec * 1000);
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function extractMessageText(message) {
  const content = message && message.content;
  if (!content) return '';
  if (content.content_type === 'text') return (content.parts || []).join('\n');
  if (content.content_type === 'code') return '```\n' + (content.text || '') + '\n```';
  if (content.content_type === 'multimodal_text') {
    return (content.parts || []).filter(p => typeof p === 'string').join('\n');
  }
  if (Array.isArray(content.parts)) return content.parts.filter(p => typeof p === 'string').join('\n');
  return typeof content.text === 'string' ? content.text : '';
}

async function conversationToMarkdown(convo, fallbackTitle, assetOpts) {
  const title = (convo.title || fallbackTitle || 'Untitled Chat').trim();
  const mapping = convo.mapping || {};

  // Walk the active branch from the current node back to the root, then reverse.
  const nodes = [];
  const guard = new Set();
  let nodeId = convo.current_node;
  while (nodeId && mapping[nodeId] && !guard.has(nodeId)) {
    guard.add(nodeId);
    nodes.push(mapping[nodeId]);
    nodeId = mapping[nodeId].parent;
  }
  nodes.reverse();

  const created = fmtTimestamp(convo.create_time);
  const updated = fmtTimestamp(convo.update_time);
  const exported = new Date().toISOString().split('T')[0];

  let md = `# ChatGPT — ${title}\n\n`;
  if (created) md += `- **Created:** ${created}\n`;
  if (updated) md += `- **Last updated:** ${updated}\n`;
  md += `- **Exported:** ${exported}\n`;
  const id = convo.conversation_id || convo.id;
  if (id) md += `- **Conversation ID:** ${id}\n`;
  md += `\n---\n\n`;

  for (const node of nodes) {
    const message = node.message;
    if (!message || !message.author) continue;
    const role = message.author.role;
    if (role !== 'user' && role !== 'assistant') continue;
    if (message.metadata && message.metadata.is_visually_hidden_from_conversation) continue;
    const text = extractMessageText(message).trim();
    const attachments = assetOpts ? await collectMessageAttachments(message, assetOpts) : [];
    if (!text && !attachments.length) continue;
    const label = role === 'user' ? 'You' : 'ChatGPT';
    const ts = fmtTimestamp(message.create_time);
    md += `### ${label}${ts ? ` · ${ts}` : ''}\n\n`;
    if (text) md += `${text}\n\n`;
    if (attachments.length) md += attachments.join('\n') + '\n\n';
    md += `---\n\n`;
  }

  return md;
}

// ---- Attachments ----

// Sends a file to the service worker to save into the export folder.
function downloadFile(url, filename) {
  chrome.runtime.sendMessage({ action: 'download', url, filename }).catch(() => {});
}

// Resolves a ChatGPT file id to a direct, signed download URL.
async function resolveFile(fileId, token) {
  const res = await fetchApi(`/backend-api/files/${fileId}/download`, {
    headers: { Authorization: `Bearer ${token}` },
    credentials: 'include'
  });
  if (!res.ok) throw new Error(`file HTTP ${res.status}`);
  const data = await res.json();
  return { url: data.download_url || data.url || null, name: data.file_name || null };
}

function assetFilename(preferredName, isImage, fileId) {
  let base = (preferredName || fileId || 'file')
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 100);
  if (!/\.[a-z0-9]{1,8}$/i.test(base)) base += isImage ? '.png' : '.bin';
  return base;
}

// Downloads a message's images and file attachments, returning markdown links.
async function collectMessageAttachments(message, opts) {
  const links = [];
  const seen = new Set();

  const enqueue = async (fileId, preferredName, isImage) => {
    if (!fileId || seen.has(fileId)) return;
    seen.add(fileId);
    try {
      const { url, name } = await resolveFile(fileId, opts.token);
      if (!url) throw new Error('no url');
      const fname = assetFilename(preferredName || name, isImage, fileId);
      const rel = `${opts.dir}/${fname}`;
      downloadFile(url, `ChatGPT Export/${rel}`);
      links.push(isImage ? `![${fname}](${rel})` : `[${fname}](${rel})`);
    } catch (e) {
      links.push(`_(attachment ${preferredName || fileId} unavailable)_`);
    }
  };

  const content = message.content;
  if (content && Array.isArray(content.parts)) {
    for (const part of content.parts) {
      if (part && typeof part === 'object' && part.asset_pointer) {
        const fileId = String(part.asset_pointer).split('://').pop();
        await enqueue(fileId, null, part.content_type === 'image_asset_pointer');
      }
    }
  }

  const atts = message.metadata && message.metadata.attachments;
  if (Array.isArray(atts)) {
    for (const a of atts) {
      const mime = a.mimeType || a.mime_type || '';
      await enqueue(a.id, a.name, /^image\//.test(mime));
    }
  }

  return links;
}

async function getChatList() {
  // Get all chat links from the sidebar
  const chatLinks = [];
  const links = document.querySelectorAll('nav a[href*="/c/"], ol a[href*="/c/"]');
  links.forEach(link => {
    const href = link.getAttribute('href');
    const title = link.textContent.trim();
    if (href && title && !chatLinks.find(c => c.href === href)) {
      chatLinks.push({ href, title });
    }
  });
  return { chats: chatLinks };
}

function exportAllChats() {
  return startExportJob('all');
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// ---- ChatGPT Projects support ----

function getProjectInfo() {
  const match = location.pathname.match(/\/g\/(g-p-[^/]+)/);
  return {
    isProject: !!match,
    projectSlug: match ? match[1] : null,
    hasProjectList: !!document.querySelector('[data-conversation-options-trigger]')
  };
}

// Collects only the conversations belonging to the project currently on screen.
function getProjectChatList() {
  const chats = [];
  const seen = new Set();
  document.querySelectorAll('[data-conversation-options-trigger]').forEach(btn => {
    const id = btn.getAttribute('data-conversation-options-trigger');
    if (!id || seen.has(id)) return;
    const li = btn.closest('li');
    const link = li && li.querySelector('a[href*="/c/"]');
    const href = link && link.getAttribute('href');
    if (!href) return;
    const titleEl = link.querySelector('.font-medium');
    let title = titleEl ? titleEl.textContent.trim() : '';
    if (!title) {
      title = (btn.getAttribute('aria-label') || '').replace(/^Open conversation options for\s*/i, '').trim();
    }
    if (!title) title = link.textContent.trim();
    seen.add(id);
    chats.push({ href, title: title || 'chat', id });
  });
  return { chats };
}

function exportProjectChats() {
  return startExportJob('project');
}

// ---- Export engine ----
// Owned chats are pulled from the API in place (no navigation). Chats only
// shared with you 404 on the API, so those are opened in the tab (using the
// shared URL with its owner_user_id params) and read from the rendered DOM.
// Job state lives in storage so it survives the reloads shared chats cause.

async function startExportJob(type) {
  const chats = type === 'project'
    ? getProjectChatList().chats
    : (await getChatList()).chats;

  if (!chats.length) {
    return {
      success: false,
      error: type === 'project'
        ? 'No project chats found. Open the project page and scroll its list to load the conversations.'
        : 'No chats found in sidebar. Make sure you are on the main ChatGPT page.'
    };
  }

  const job = {
    active: true,
    type,
    queue: chats.map(c => ({
      href: c.href,
      title: c.title,
      id: conversationIdFromHref(c.href) || c.id,
      shared: /\/shared\/c\//.test(c.href)
    })),
    index: 0,
    total: chats.length,
    success: [],
    failed: []
  };

  await chrome.storage.local.set({ exportJob: job, exportLastResult: null });
  // Owned chats are fetched in place; only shared chats trigger a navigation.
  runExport();
  return { success: true, started: true };
}

// True when ChatGPT's "Too many requests / temporarily limited access" block
// is on screen. Reading is unreliable then (stale content sits behind the modal).
function isBlockedPage() {
  const t = (document.body && document.body.innerText) || '';
  return /making requests too quickly|temporarily limited access to your conversations/i.test(t);
}

// Waits out the rate-limit block, then reloads to clear the modal and re-check.
async function pauseForBlock(job) {
  job.paused = true;
  await chrome.storage.local.set({ exportJob: job });
  await sleep(180000 + Math.floor(Math.random() * 30000));
  const fresh = (await chrome.storage.local.get('exportJob')).exportJob;
  if (!fresh || !fresh.active) return;
  fresh.paused = false;
  await chrome.storage.local.set({ exportJob: fresh });
  location.reload();
}

// Drives the whole job. Owned chats are exported via the API without leaving
// the current page; a shared chat is opened in the tab (which reloads and
// re-enters here) and read from the DOM.
async function runExport() {
  let job = (await chrome.storage.local.get('exportJob')).exportJob;
  if (!job || !job.active) return;
  isExporting = true;

  while (true) {
    job = (await chrome.storage.local.get('exportJob')).exportJob;
    if (!job || !job.active) return;
    if (job.userPaused) return;
    if (job.index >= job.queue.length) { await finalizeJob(job); return; }

    const current = job.queue[job.index];
    exportProgress = { current: job.index + 1, total: job.total };
    const base = `${String(job.index + 1).padStart(3, '0')}-${sanitizeFilename(current.title)}`;

    let markdown = null;
    let reason = '';

    if (current.shared) {
      const navKey = `cgptNav_${job.index}`;
      if (conversationIdFromHref(location.pathname) !== current.id) {
        // Open the shared chat page (its href carries owner_user_id etc.).
        if (sessionStorage.getItem(navKey)) {
          sessionStorage.removeItem(navKey);
          await skipChat(job, current, 'Could not open shared chat page');
          continue;
        }
        sessionStorage.setItem(navKey, '1');
        location.href = current.href;
        return;
      }
      sessionStorage.removeItem(navKey);
      try {
        await waitForMessagesStable();
        // A blocked page shows stale content behind the modal — don't scrape it.
        if (isBlockedPage()) { await pauseForBlock(job); return; }
        markdown = await domToMarkdown(current.title, `assets/${base}`);
        if (!markdown || !markdown.trim()) { markdown = null; reason = 'No messages found'; }
      } catch (e) {
        reason = e.message;
      }
    } else {
      // Owned chat: pull from the API in place, no navigation.
      try {
        const token = await getAccessToken();
        const convo = await fetchConversation(current.id, token);
        markdown = await conversationToMarkdown(convo, current.title, { dir: `assets/${base}`, token });
        if (!markdown || !markdown.trim()) { markdown = null; reason = 'Empty conversation'; }
      } catch (e) {
        reason = e.message;
      }
    }

    if (markdown) {
      downloadMarkdown(markdown, base);
      job.attempt = 0;
      job.success.push(current.title);
      job.index++;
      await chrome.storage.local.set({ exportJob: job });
      await sleep(chatGap(current));
      continue;
    }

    // Failed — retry with escalating backoff before giving up.
    job.attempt = (job.attempt || 0) + 1;
    if (job.attempt < 6) {
      const stillActive = (await chrome.storage.local.get('exportJob')).exportJob?.active;
      if (!stillActive) { await finalizeJob(job); return; }
      await chrome.storage.local.set({ exportJob: job });
      await sleep(Math.min(120000, 15000 * Math.pow(2, job.attempt - 1)) + Math.floor(Math.random() * 1000));
      if (current.shared) { location.reload(); return; }
      continue;
    }

    await skipChat(job, current, reason || 'Failed after retries');
  }
}

// Marks the current chat failed and advances the job by one.
async function skipChat(job, current, reason) {
  job.attempt = 0;
  job.failed.push({ title: current.title, reason });
  job.index++;
  await chrome.storage.local.set({ exportJob: job });
}

// Pacing between chats: owned chats are pure API (already throttled), while a
// shared chat just caused a full page-load burst, so wait longer after those.
function chatGap(current) {
  return current.shared
    ? 15000 + Math.floor(Math.random() * 6000)
    : 3000 + Math.floor(Math.random() * 2000);
}

async function finalizeJob(job) {
  isExporting = false;
  exportProgress = { current: 0, total: 0 };
  lastResult = { success: job.success.length, failed: job.failed.length };
  await chrome.storage.local.set({
    exportJob: { active: false },
    exportLastResult: lastResult
  });
}

// Resolves once messages are present and their count/last-message text has
// stopped changing (streaming/render settled).
function waitForMessagesStable(timeout = 30000) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    let lastSig = '';
    let stable = 0;
    const check = () => {
      const messages = document.querySelectorAll('[data-message-author-role]');
      const last = messages[messages.length - 1];
      const sig = messages.length + '|' + ((last && last.innerText) || '').slice(0, 80);
      if (messages.length > 0) {
        if (sig === lastSig) {
          if (++stable >= 2) return resolve();
        } else {
          stable = 0;
          lastSig = sig;
        }
      }
      if (Date.now() - start > timeout) {
        return messages.length > 0 ? resolve() : reject(new Error('Timed out loading chat'));
      }
      setTimeout(check, 500);
    };
    check();
  });
}

async function domToMarkdown(fallbackTitle, assetDir) {
  const messages = document.querySelectorAll('[data-message-author-role]');
  if (!messages.length) return '';
  const title = document.title.replace(' - ChatGPT', '').trim() || fallbackTitle || 'Untitled Chat';
  const exported = new Date().toISOString().split('T')[0];
  let md = `# ChatGPT — ${title}\n\n- **Exported:** ${exported}\n- _Shared chat — original timestamps unavailable_\n\n---\n\n`;

  let imgN = 0;
  for (const msg of messages) {
    const role = msg.getAttribute('data-message-author-role');
    if (role !== 'user' && role !== 'assistant') continue;
    const label = role === 'user' ? 'You' : 'ChatGPT';
    const text = msg.innerText.trim();

    const assetLines = [];
    for (const img of msg.querySelectorAll('img')) {
      const src = img.getAttribute('src') || img.src;
      if (!src || (img.naturalWidth && img.naturalWidth < 48)) continue;
      imgN++;
      const name = `image-${imgN}.png`;
      const rel = `${assetDir}/${name}`;
      try {
        const url = /^https?:/.test(src) ? src : await urlToDataUrl(src);
        if (url) {
          downloadFile(url, `ChatGPT Export/${rel}`);
          assetLines.push(`![${name}](${rel})`);
        }
      } catch (e) {}
    }

    if (!text && !assetLines.length) continue;
    md += `### ${label}\n\n`;
    if (text) md += `${text}\n\n`;
    if (assetLines.length) md += assetLines.join('\n') + '\n\n';
    md += `---\n\n`;
  }
  return md;
}

// Fetches a same-context (e.g. blob:) URL and returns it as a data: URL.
function urlToDataUrl(src) {
  return fetch(src)
    .then(r => r.blob())
    .then(blob => new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    }));
}

// Continue an in-progress export after each page load (shared-chat navigation).
if (!window.__cgptRunRan) {
  window.__cgptRunRan = true;
  runExport();
}

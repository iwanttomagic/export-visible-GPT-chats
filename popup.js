const statusDot = document.getElementById('statusDot');
const statusText = document.getElementById('statusText');
const progressWrap = document.getElementById('progressWrap');
const progressFill = document.getElementById('progressFill');
const progressCount = document.getElementById('progressCount');
const exportCurrentBtn = document.getElementById('exportCurrentBtn');
const exportProjectBtn = document.getElementById('exportProjectBtn');
const exportAllBtn = document.getElementById('exportAllBtn');
const pauseBtn = document.getElementById('pauseBtn');
const stopBtn = document.getElementById('stopBtn');

let progressInterval = null;

function setStatus(text, type = 'idle') {
  statusText.textContent = text;
  statusDot.className = 'status-dot';
  if (type === 'active') statusDot.classList.add('active');
  if (type === 'error') statusDot.classList.add('error');
  if (type === 'success') statusDot.classList.add('success');
}

function setExporting(active) {
  exportCurrentBtn.disabled = active;
  exportProjectBtn.disabled = active;
  exportAllBtn.disabled = active;
  stopBtn.style.display = active ? 'flex' : 'none';
  pauseBtn.style.display = active ? 'flex' : 'none';
  if (active) setPauseLabel(false);
  progressWrap.classList.toggle('visible', active);
}

const PAUSE_ICON = '<svg viewBox="0 0 16 16" fill="none"><rect x="4" y="3" width="3" height="10" rx="1" fill="currentColor"/><rect x="9" y="3" width="3" height="10" rx="1" fill="currentColor"/></svg>';
const RESUME_ICON = '<svg viewBox="0 0 16 16" fill="none"><path d="M5 3.5v9l7-4.5-7-4.5z" fill="currentColor"/></svg>';
function setPauseLabel(paused) {
  pauseBtn.innerHTML = (paused ? RESUME_ICON : PAUSE_ICON) + `<span class="btn-label">${paused ? 'Resume' : 'Pause'}</span>`;
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

async function sendToContent(action, data = {}) {
  const tab = await getActiveTab();
  try {
    return await chrome.tabs.sendMessage(tab.id, { action, ...data });
  } catch (e) {
    // Content script isn't live in the tab (extension reloaded, or in-app SPA
    // navigation) — inject it, then retry the message once.
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
    return await chrome.tabs.sendMessage(tab.id, { action, ...data });
  }
}

exportCurrentBtn.addEventListener('click', async () => {
  setStatus('Exporting current chat...', 'active');
  exportCurrentBtn.disabled = true;

  try {
    const result = await sendToContent('exportCurrent');
    if (result?.success) {
      setStatus(`✓ Exported: ${result.title}`, 'success');
    } else {
      setStatus(result?.error || 'Export failed. Try opening a chat first.', 'error');
    }
  } catch (e) {
    setStatus('Could not reach ChatGPT tab. Make sure you are on chatgpt.com.', 'error');
  }

  exportCurrentBtn.disabled = false;
});

exportAllBtn.addEventListener('click', () => {
  setStatus('Scanning sidebar for chats...', 'active');
  startJob('all');
});

exportProjectBtn.addEventListener('click', () => {
  setStatus('Scanning this project for chats...', 'active');
  startJob('project');
});

stopBtn.addEventListener('click', async () => {
  clearInterval(progressInterval);
  const { exportJob } = await chrome.storage.local.get('exportJob');
  if (exportJob) await chrome.storage.local.set({ exportJob: { ...exportJob, active: false } });
  await sendToContent('stopExport').catch(() => {});
  setExporting(false);
  setStatus('Export stopped after the current chat.', 'idle');
});

pauseBtn.addEventListener('click', async () => {
  const { exportJob } = await chrome.storage.local.get('exportJob');
  if (!exportJob || !exportJob.active) return;
  const nowPaused = !exportJob.userPaused;
  await chrome.storage.local.set({ exportJob: { ...exportJob, userPaused: nowPaused } });
  setPauseLabel(nowPaused);
  if (nowPaused) {
    setStatus('Pausing after the current chat…', 'idle');
  } else {
    setStatus('Resuming…', 'active');
    // Nothing is running while paused, so re-kick the engine in the tab.
    sendToContent('resumeExport').catch(() => {});
  }
});

// Starts a storage-driven export job. The tab then navigates through each chat,
// so progress is tracked from chrome.storage rather than the content script.
async function startJob(kind) {
  setExporting(true);
  try {
    if (kind === 'project') {
      const info = await sendToContent('getProjectInfo');
      if (!info?.isProject) {
        setStatus('Open a project page first (its URL contains /g/g-p-...), then reopen this.', 'error');
        setExporting(false);
        return;
      }
      const list = await sendToContent('getProjectChatList');
      if (!list?.chats?.length) {
        setStatus('No project chats found. Scroll the project list to load them, then try again.', 'error');
        setExporting(false);
        return;
      }
      setStatus(`Starting export of ${list.chats.length} chats...`, 'active');
    } else {
      const list = await sendToContent('getChatList');
      if (!list?.chats?.length) {
        setStatus('No chats found. Scroll the sidebar to load chats, then try again.', 'error');
        setExporting(false);
        return;
      }
      setStatus(`Starting export of ${list.chats.length} chats...`, 'active');
    }

    await chrome.storage.local.set({ exportJob: null, exportLastResult: null });
    trackJob();
    // The tab will navigate away, so the reply may never arrive — ignore it.
    sendToContent(kind === 'project' ? 'exportProject' : 'exportAll').catch(() => {});
  } catch (e) {
    setStatus('Error: make sure you are on chatgpt.com.', 'error');
    setExporting(false);
  }
}

// Polls the job in chrome.storage so progress survives the tab's reloads and a
// reopened popup keeps showing live progress and the final result.
function trackJob() {
  clearInterval(progressInterval);
  progressInterval = setInterval(async () => {
    const { exportJob, exportLastResult } = await chrome.storage.local.get(['exportJob', 'exportLastResult']);
    if (!exportJob) return;
    if (exportJob.active) {
      const cur = Math.min(exportJob.index + 1, exportJob.total);
      const pct = Math.round((cur / exportJob.total) * 100);
      progressFill.style.width = `${pct}%`;
      progressCount.textContent = `${cur} / ${exportJob.total}`;
      setPauseLabel(!!exportJob.userPaused);
      if (exportJob.userPaused) {
        setStatus(`Paused at chat ${cur} of ${exportJob.total} — click Resume to continue.`, 'idle');
      } else if (exportJob.paused) {
        setStatus(`Rate-limited by ChatGPT — waiting a few minutes, then resuming (chat ${cur} of ${exportJob.total})…`, 'active');
      } else {
        setStatus(`Exporting chat ${cur} of ${exportJob.total} — keep this tab open.`, 'active');
      }
    } else {
      clearInterval(progressInterval);
      const r = exportLastResult;
      if (r) {
        progressFill.style.width = '100%';
        progressCount.textContent = `${r.success} / ${r.success + r.failed}`;
        setStatus(`✓ Done! ${r.success} exported${r.failed ? `, ${r.failed} skipped` : ''}.`, 'success');
      } else {
        setStatus('Export complete.', 'success');
      }
      setExporting(false);
    }
  }, 600);
}

// Check we're on the right page on open, and restore progress if an export is
// already running (e.g. the popup was closed and reopened mid-export).
getActiveTab().then(async tab => {
  if (!tab?.url?.includes('chatgpt.com') && !tab?.url?.includes('chat.openai.com')) {
    setStatus('Navigate to chatgpt.com first, then reopen this.', 'error');
    exportCurrentBtn.disabled = true;
    exportProjectBtn.disabled = true;
    exportAllBtn.disabled = true;
    return;
  }

  // Restore progress if an export job is running in the tab (popup was reopened).
  const { exportJob } = await chrome.storage.local.get('exportJob');
  if (exportJob && exportJob.active) {
    setExporting(true);
    trackJob();
  }
});

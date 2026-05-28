const statusDot = document.getElementById('statusDot');
const statusText = document.getElementById('statusText');
const progressWrap = document.getElementById('progressWrap');
const progressFill = document.getElementById('progressFill');
const progressCount = document.getElementById('progressCount');
const exportCurrentBtn = document.getElementById('exportCurrentBtn');
const exportAllBtn = document.getElementById('exportAllBtn');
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
  exportAllBtn.disabled = active;
  stopBtn.style.display = active ? 'flex' : 'none';
  progressWrap.classList.toggle('visible', active);
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

async function sendToContent(action, data = {}) {
  const tab = await getActiveTab();
  return chrome.tabs.sendMessage(tab.id, { action, ...data });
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

exportAllBtn.addEventListener('click', async () => {
  setStatus('Scanning sidebar for chats...', 'active');
  setExporting(true);

  try {
    // First get the list so we can show total
    const listResult = await sendToContent('getChatList');
    const total = listResult?.chats?.length || 0;

    if (!total) {
      setStatus('No chats found. Navigate to chatgpt.com and scroll the sidebar to load chats.', 'error');
      setExporting(false);
      return;
    }

    setStatus(`Starting export of ${total} chats...`, 'active');

    // Start progress polling
    progressInterval = setInterval(async () => {
      try {
        const progress = await sendToContent('getProgress');
        if (progress && progress.total > 0) {
          const pct = Math.round((progress.current / progress.total) * 100);
          progressFill.style.width = `${pct}%`;
          progressCount.textContent = `${progress.current} / ${progress.total}`;
          setStatus(`Exporting chat ${progress.current} of ${progress.total}...`, 'active');
        }
      } catch (e) {}
    }, 600);

    const result = await sendToContent('exportAll');
    clearInterval(progressInterval);

    if (result?.success) {
      const s = result.results.success.length;
      const f = result.results.failed.length;
      progressFill.style.width = '100%';
      progressCount.textContent = `${s} / ${s + f}`;
      setStatus(`✓ Done! ${s} exported${f ? `, ${f} skipped` : ''}.`, 'success');
    } else {
      setStatus(result?.error || 'Export failed.', 'error');
    }
  } catch (e) {
    clearInterval(progressInterval);
    setStatus('Error: make sure you are on chatgpt.com with chats visible.', 'error');
  }

  setExporting(false);
});

stopBtn.addEventListener('click', async () => {
  clearInterval(progressInterval);
  await sendToContent('stopExport');
  setExporting(false);
  setStatus('Export stopped.', 'idle');
});

// Check we're on the right page on open
getActiveTab().then(tab => {
  if (!tab?.url?.includes('chatgpt.com') && !tab?.url?.includes('chat.openai.com')) {
    setStatus('Navigate to chatgpt.com first, then reopen this.', 'error');
    exportCurrentBtn.disabled = true;
    exportAllBtn.disabled = true;
  }
});

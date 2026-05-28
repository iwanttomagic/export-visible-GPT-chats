// ChatGPT Workspace Exporter - Content Script

let isExporting = false;
let exportProgress = { current: 0, total: 0 };

// Listen for messages from popup
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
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
  if (request.action === 'getProgress') {
    sendResponse(exportProgress);
    return true;
  }
  if (request.action === 'stopExport') {
    isExporting = false;
    sendResponse({ stopped: true });
    return true;
  }
});

async function exportCurrentChat() {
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
  const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${filename}.md`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function sanitizeFilename(name) {
  return name.replace(/[^a-z0-9\s\-_]/gi, '').replace(/\s+/g, '-').substring(0, 80) || 'chat';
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

async function exportAllChats() {
  isExporting = true;
  const { chats } = await getChatList();

  if (!chats.length) {
    return { success: false, error: 'No chats found in sidebar. Make sure you are on the main ChatGPT page.' };
  }

  exportProgress = { current: 0, total: chats.length };
  const results = { success: [], failed: [] };

  for (let i = 0; i < chats.length; i++) {
    if (!isExporting) break;

    const chat = chats[i];
    exportProgress.current = i + 1;

    try {
      // Navigate to the chat
      window.history.pushState({}, '', chat.href);
      window.dispatchEvent(new PopStateEvent('popstate'));

      // Wait for messages to load
      await waitForMessages();

      const markdown = extractChatMarkdown();
      if (markdown) {
        downloadMarkdown(markdown, `${String(i + 1).padStart(3, '0')}-${sanitizeFilename(chat.title)}`);
        results.success.push(chat.title);
      } else {
        results.failed.push({ title: chat.title, reason: 'No messages found' });
      }
    } catch (e) {
      results.failed.push({ title: chat.title, reason: e.message });
    }

    // Small delay between exports to avoid rate limiting
    await sleep(1500);
  }

  isExporting = false;
  exportProgress = { current: 0, total: 0 };
  return { success: true, results };
}

function waitForMessages(timeout = 8000) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const check = () => {
      const messages = document.querySelectorAll('[data-message-author-role]');
      if (messages.length > 0) return resolve();
      if (Date.now() - start > timeout) return reject(new Error('Timed out waiting for messages'));
      setTimeout(check, 300);
    };
    check();
  });
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

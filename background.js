// Handles file downloads so exports save straight to a folder without the
// per-file "Save as" prompt (saveAs:false), even in Incognito windows.
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === 'download') {
    chrome.downloads.download(
      {
        url: request.url,
        filename: request.filename,
        saveAs: false,
        conflictAction: 'uniquify'
      },
      () => {
        const error = chrome.runtime.lastError;
        sendResponse(error ? { success: false, error: error.message } : { success: true });
      }
    );
    return true;
  }
});

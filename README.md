# ChatGPT Workspace Exporter

A Chrome extension that exports your ChatGPT conversations to Markdown files — including **ChatGPT Team and Business (workspace) accounts**, which don't support OpenAI's built-in data export.

Built for people who need to back up their chat history before downgrading or canceling a workspace plan.

---

## Why this exists

OpenAI's native "Export data" feature doesn't work for Team or Business workspace accounts. If you're trying to save your conversations before downgrading your plan, this extension is for you.

---

## What it does

- **Export this chat** — downloads the currently open conversation as a `.md` (Markdown) file
- **Export this project** — when you're on a ChatGPT **project** page, downloads every conversation in that project, one by one, with a progress bar
- **Export all chats** — loops through every chat visible in your sidebar and downloads them one by one, with a progress bar

Exported files open in any text editor, Notion, Obsidian, or Markdown viewer.

---

## Installation

This extension isn't on the Chrome Web Store, so you'll install it manually. It takes about two minutes.

**Step 1 — Download the files**

Click the green **Code** button on this page → **Download ZIP**. Save it somewhere easy to find, then unzip it.

**Step 2 — Open Chrome extensions**

In Chrome, go to `chrome://extensions` in the address bar.

**Step 3 — Enable Developer mode**

Toggle **Developer mode** on using the switch in the top right corner of the extensions page.

**Step 4 — Load the extension**

Click **Load unpacked**, then select the unzipped folder.

The extension icon will appear in your Chrome toolbar. You may need to click the puzzle piece icon to pin it.

**Step 5 — Reload your ChatGPT tab**

If you already had ChatGPT open, close and reopen that tab. The extension needs a fresh page load to activate.

---

## How to use it

1. Go to [chatgpt.com](https://chatgpt.com) and log into your workspace account
2. Click the extension icon in your toolbar
3. To export a single chat: open it, then click **Export this chat**
4. To export a project: open the project, scroll its chat list to the bottom (to load all of them), then click **Export this project**
5. To export everything: scroll to the bottom of your sidebar first (to load all chats), then click **Export all chats**

> **Keep the ChatGPT tab active and in the foreground while exporting.** The extension navigates through your chats automatically — switching tabs or closing the window will interrupt the process.

Files download to your default Downloads folder, numbered in order (`001-chat-title.md`, `002-chat-title.md`, etc.).

---

## How it works

The extension is a Chrome content script that reads the ChatGPT page directly in your browser. It:

1. Finds chat messages using ChatGPT's existing page structure
2. Converts them to Markdown format
3. Triggers a file download for each conversation

No data is sent anywhere. Everything happens locally in your browser. The extension only has permission to access `chatgpt.com`.

---

## Limitations

- Only exports chats visible in the sidebar — scroll all the way down before running "Export all" to make sure everything is loaded
- Exports plain text only; images and file attachments are not included
- Uses ChatGPT's current page structure, which may change if OpenAI updates their UI

---

## Privacy

This extension does not collect, transmit, or store any data. All processing happens in your browser. You can review the full source code in this repository.

---

## About this project

I'm not a developer — I built this extension with the help of [Claude](https://claude.ai) (an AI assistant by Anthropic) to solve a problem I ran into myself. It worked for my use case and I'm sharing it in case it helps others in the same situation.

---

## Disclaimer

This extension is provided as-is, with no guarantees of any kind. By using it, you accept that:

- I am not responsible for any data loss, account issues, or other damages that may result from using this extension
- This tool uses ChatGPT's unofficial page structure, which may break at any time if OpenAI updates their interface
- It is your responsibility to verify that use of this tool complies with OpenAI's Terms of Service
- I offer no warranty, support, or guarantee that this will work for your specific account or situation

Use at your own risk.

// Chromium only: the background's worker has no document to write the clipboard from, so it opens
// this page to clear it or to copy for the user (see src/clipboard.ts), then closes it.

import { CLEAR_CLIPBOARD_MESSAGE, WRITE_CLIPBOARD_MESSAGE, writeEmptyClipboard } from "@/src/clipboard.ts";

browser.runtime.onMessage.addListener((message: { type?: unknown; text?: unknown }, sender, sendResponse) => {
  // only the background, never a page's frame of ours
  if (sender.id !== browser.runtime.id || sender.tab) return false;
  if (message.type === CLEAR_CLIPBOARD_MESSAGE) sendResponse(writeEmptyClipboard(document));
  else if (message.type === WRITE_CLIPBOARD_MESSAGE && typeof message.text === "string") {
    sendResponse(writeEmptyClipboard(document, message.text));
  } else return false;
  return false;
});

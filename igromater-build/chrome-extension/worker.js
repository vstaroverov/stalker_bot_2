'use strict';

chrome.runtime.onMessage.addListener((message, sender, answer) => {
  if (message?.type !== 'exchange' || !sender.tab || sender.frameId !== 0 || !sender.url || !sender.documentId) return false;
  const url = new URL(sender.url);
  if (url.origin !== 'https://stalkerbot.ru' || url.pathname.replace(/\/$/u, '') !== '/miniapp') return false;

  fetch('http://127.0.0.1:18764/exchange', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tab: sender.tab.id, document: sender.documentId, url: url.origin + url.pathname, active: sender.tab.active && message.visible, result: message.result }),
    signal: AbortSignal.timeout(1500),
  }).then(async response => {
    if (!response.ok) return answer({ offline: true });
    const data = await response.json();
    if (data.command?.type === 'show') {
      await chrome.windows.update(sender.tab.windowId, { focused: true });
      await chrome.tabs.update(sender.tab.id, { active: true });
    }
    answer(data);
  }).catch(() => answer({ offline: true }));
  return true;
});

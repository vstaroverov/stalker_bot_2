'use strict';
const gameUrl = 'https://stalkerbot.ru/miniapp/#/game';
const match = 'https://stalkerbot.ru/miniapp*';
const tabStorage = chrome.storage.session ?? chrome.storage.local;
const releaseAlarm = 'check-local-release';
const reconnectDelay = 3000;
const reloadTimes = new Map();
chrome.tabs.onRemoved.addListener(id => reloadTimes.delete(id));

async function checkLocalRelease() {
  const response = await fetch(chrome.runtime.getURL('local-release.json'), { cache: 'no-store' });
  if (!response.ok) return;
  const { version } = await response.json();
  if (typeof version !== 'string' || !/^\d+(?:\.\d+){0,3}$/u.test(version)) return;
  const installed = chrome.runtime.getManifest().version.split('.').map(Number);
  const release = version.split('.').map(Number);
  for (let index = 0; index < 4; index++) {
    const difference = (release[index] ?? 0) - (installed[index] ?? 0);
    if (!difference) continue;
    if (difference > 0) chrome.runtime.reload();
    return;
  }
}

async function ensureReleaseAlarm() {
  if ((await chrome.management?.getSelf?.())?.installType !== 'development') return;
  if (!(await chrome.alarms.get(releaseAlarm))) await chrome.alarms.create(releaseAlarm, { periodInMinutes: 1 });
}
chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === releaseAlarm) checkLocalRelease().catch(() => {});
});
ensureReleaseAlarm().catch(console.warn);

async function configurePanel() {
  await chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: true });
}
chrome.runtime.onInstalled.addListener(() => configurePanel().catch(console.warn));
chrome.runtime.onStartup.addListener(() => configurePanel().catch(console.warn));

chrome.action.onClicked.addListener(async tab => {
  if (chrome.sidePanel?.open) {
    try { await chrome.sidePanel.open({ windowId: tab.windowId }); return; }
    catch (error) { console.warn(error); }
  }
  try { await chrome.tabs.sendMessage(tab.id, { type: 'open-panel' }); }
  catch { await chrome.tabs.create({ url: gameUrl }); }
});

async function reloadGameTab(tab, sender) {
  reloadTimes.set(tab.id, Date.now());
  if (sender.tab?.id === tab.id && sender.frameId > 0) await tabStorage.set({ ['restorePanel:' + tab.id]: true });
  await chrome.tabs.reload(tab.id);
}

async function deliver(message, sender) {
  if (message.type === 'restore-reconnect-panel') {
    if (sender.frameId !== 0 || !sender.tab?.id || !sender.url?.startsWith('https://stalkerbot.ru/miniapp')) return {};
    const key = 'restorePanel:' + sender.tab.id;
    const { [key]: restore } = await tabStorage.get(key);
    if (restore) await tabStorage.remove(key);
    return { restore: Boolean(restore) };
  }
  if (sender.url !== chrome.runtime.getURL('panel.html')) throw Error('Команда принимается только из панели.');
  if (message.type === 'show-game') {
    const tabs = await chrome.tabs.query({ url: match });
    const tab = tabs.find(t => t.active) ?? tabs[0];
    if (tab) {
      await chrome.windows.update(tab.windowId, { focused: true });
      await chrome.tabs.update(tab.id, { active: true });
    } else await chrome.tabs.create({ url: gameUrl });
    return {};
  }
  const tabs = await chrome.tabs.query({ url: match });
  const { gameTab } = await tabStorage.get('gameTab');
  const bound = tabs.find(t => t.id === gameTab);
  const tab = bound ?? tabs.find(t => t.id === sender.tab?.id) ?? tabs.find(t => t.active) ?? tabs[0];
  if (!tab) throw Error('Откройте StalkerBot в Яндекс Браузере.');
  if (message.type === 'refresh-game') {
    if (tab.status !== 'loading') await reloadGameTab(tab, sender);
    return { status: { mode: 'chrome', message: 'Обновляю вкладку StalkerBot.' } };
  }
  let response;
  try { response = await chrome.tabs.sendMessage(tab.id, message); } catch {}
  if (!response) {
    if (message.type === 'panel-status' && tab.status === 'complete' && Date.now() - (reloadTimes.get(tab.id) ?? 0) >= reconnectDelay) {
      await reloadGameTab(tab, sender);
      throw Error('Обновляю вкладку StalkerBot для восстановления связи.');
    }
    throw Error('Жду ответа от вкладки StalkerBot. Проверю связь через 3 секунды.');
  }
  reloadTimes.delete(tab.id);
  if (response.error) throw Error(response.error);
  if (message.action === 'start') await tabStorage.set({ gameTab: tab.id });
  return response;
}

let queue = Promise.resolve();
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (!['panel-status', 'panel-command', 'show-game', 'teach-action', 'restore-reconnect-panel', 'refresh-game'].includes(message?.type)) return false;
  queue = queue.then(async () => {
    try { respond(await deliver(message, sender)); }
    catch (error) { respond({ error: error.message }); }
  });
  return true;
});

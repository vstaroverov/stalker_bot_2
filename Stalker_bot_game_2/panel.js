'use strict';
const labels = {
  chrome: 'Нет связи', ready: 'Готов к запуску', paused: 'Пауза',
  running: 'Играет', waiting: 'Играет · ждёт', closed: 'Остановлен'
};
const get = id => document.getElementById(id);
get('version').textContent = 'Версия ' + chrome.runtime.getManifest().version;
const huntZone = get('hunt-zone');
const levelGroup = get('hunt-levels');
const levels = [...levelGroup.querySelectorAll('input')];
const selectedLevels = () => levels.filter(level => level.checked).map(level => level.value);
for (const zone of StalkerEngine.huntZones) {
  const level = StalkerEngine.huntLevels[StalkerEngine.dangerOf(zone)];
  const score = StalkerEngine.huntSafety[zone].toFixed(1).replace('.', ',');
  huntZone.add(new Option(zone + ' · ' + level + ' (' + score + ')', zone));
}
chrome.storage.local.get(['huntSelection', 'huntLevels']).then(({ huntSelection, huntLevels }) => {
  if (StalkerEngine.huntZones.includes(huntSelection)) huntZone.value = huntSelection;
  if (Array.isArray(huntLevels)) levels.forEach(level => { level.checked = huntLevels.includes(level.value); });
  levelGroup.hidden = huntZone.value !== 'random';
});
huntZone.addEventListener('change', () => {
  levelGroup.hidden = huntZone.value !== 'random';
  chrome.storage.local.set({ huntSelection: huntZone.value });
});
levelGroup.addEventListener('change', () => chrome.storage.local.set({ huntLevels: selectedLevels() }));
let requestInFlight = false;
let connected = false;
let lastTrainingActions = '';
let trainingInFlight = false;
function render(status, trainingActions = []) {
  get('mode').dataset.mode = status.mode;
  get('mode').textContent = labels[status.mode] ?? 'Подключение';
  get('message').textContent = status.message;
  for (const key of ['hp', 'satiety', 'fish', 'signal']) get(key).textContent = status[key] ?? '—';
  get('training').hidden = status.mode !== 'paused' || !trainingActions.length;
  const signature = JSON.stringify(trainingActions);
  if (signature !== lastTrainingActions) {
    lastTrainingActions = signature;
    get('training-actions').replaceChildren(...trainingActions.map(action => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = action.label;
      button.addEventListener('click', async () => {
        if (trainingInFlight) return;
        trainingInFlight = true;
        get('training-feedback').textContent = '';
        try {
          await send({ type: 'teach-action', ...action });
          get('training-feedback').textContent = 'Действие записано в журнал.';
        } catch (error) { get('training-feedback').textContent = error.message; }
        finally { trainingInFlight = false; await refresh(); }
      });
      return button;
    }));
  }
}
async function send(message) {
  const response = await chrome.runtime.sendMessage(message);
  if (!response || response.error) throw Error(response?.error ?? 'Расширение пока не отвечает.');
  return response;
}
async function refresh() {
  if (requestInFlight) return;
  requestInFlight = true;
  try {
    const { status, trainingActions } = await send({ type: 'panel-status' });
    render(status, trainingActions);
    connected = status.mode !== 'chrome';
  }
  catch (error) {
    connected = false;
    render({ mode: 'chrome', message: error.message });
  }
  finally { requestInFlight = false; }
}
for (const button of document.querySelectorAll('[data-action]')) {
  button.addEventListener('click', async () => {
    try {
      const action = button.dataset.action;
      await send({ type: 'panel-command', action, ...(action === 'start' ? { huntSelection: huntZone.value, huntLevels: selectedLevels() } : {}) });
      await refresh();
    }
    catch (error) { render({ mode: 'chrome', message: error.message }); }
  });
}
get('show-game').addEventListener('click', () => send({ type: 'show-game' }).catch(error => {
  render({ mode: 'chrome', message: error.message });
}));
get('refresh-game').addEventListener('click', async () => {
  get('refresh-game').disabled = true;
  try {
    const response = await send({ type: 'refresh-game' });
    connected = false;
    render(response.status);
  } catch (error) {
    render({ mode: 'chrome', message: error.message });
  } finally {
    get('refresh-game').disabled = false;
  }
});

function showStop(entry) {
  if (!entry) return;
  get('last-stop').textContent = [new Date(entry.time).toLocaleString('ru'), entry.reason,
    entry.keys?.join(' · '), entry.question, entry.text].filter(Boolean).join('\n\n');
}
chrome.storage.onChanged.addListener(changes => showStop(changes.lastStop?.newValue));
chrome.storage.local.get(['lastStop', 'rules']).then(async data => {
  showStop(data.lastStop);
  const rules = data.rules ?? await fetch('rules.json').then(response => response.json());
  get('rules').value = JSON.stringify(rules, null, 2);
});
get('save').addEventListener('click', async () => {
  try {
    const rules = StalkerEngine.validateRules(JSON.parse(get('rules').value));
    await chrome.storage.local.set({ rules });
    get('feedback').textContent = 'Сохранено. Правила загрузятся при следующем старте игры.';
  } catch (error) { get('feedback').textContent = error.message; }
});
get('export').addEventListener('click', async () => {
  const { journal = [] } = await chrome.storage.local.get('journal');
  const url = URL.createObjectURL(new Blob([journal.map(entry => JSON.stringify(entry)).join('\n')], { type: 'application/x-ndjson' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'Stalker_bot_game_2.jsonl';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
async function pollStatus() {
  await refresh();
  setTimeout(pollStatus, connected ? 750 : 3000);
}
void pollStatus();

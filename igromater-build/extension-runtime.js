const { decide, parse, parseBattle, AnomalyRoute, validateRules, forbidden, canReturnFromSale, colorFromCss, huntZones, randomHuntZones } = globalThis.StalkerEngine;
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const randomInt = (min, max) => min + Math.floor(Math.random() * (max - min));
const buttonLoadDelay = 1500;
const commands = [];
let status = { mode: 'ready', message: 'Вкладка StalkerBot подключена.' };
let journalWrites = Promise.resolve();
let panel;
let widthBeforePanel;
let manualSequence = 0;
let pendingManual;
let pointer;
let heldClick;
let teaching = false;

const page = {
  connected: () => true,
  press: (action, holdMs) => {
    if (action.foodQuantity) {
      const input = document.querySelector(action.button.selector);
      if (location.hash !== '#/shop' || !(input instanceof HTMLInputElement) ||
          input.getAttribute('aria-label') !== 'Сколько купить' || action.foodQuantity !== 10) throw Error('Поле количества сгущёнки изменилось.');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '10');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    }
    if (action.foodStoreAction) document.querySelector(action.button.selector)?.scrollIntoView({ block: 'nearest' });
    return press(action.button, action.hold ? holdMs : 0);
  },
  bringToFront: async () => {}
};

function takeCommands() { return commands.splice(0); }

async function loadRules() {
  const { rules } = await chrome.storage.local.get('rules');
  return validateRules(rules ?? defaultRules);
}

function readGameScreen() {
  const result = readScreen();
  for (const button of result.challenge?.options ?? []) {
    button.color = colorFromCss(button.colors[0]) ?? colorFromCss(button.colors[1]);
  }
  result.latest = result.history.slice(-1050);
  result.canRestock = true;
  return result;
}

async function capture() { return readGameScreen(); }

function writeStatus(mode, message, screen) {
  const stats = screen && parse(screen);
  status = {
    mode, message,
    hp: stats?.hp ? stats.hp.current + '/' + stats.hp.max : status.hp,
    satiety: stats?.satiety ? stats.satiety.current + '/' + stats.satiety.max : status.satiety,
    fish: stats?.bag ? stats.bag.current + '/' + stats.bag.max : status.fish,
    signal: Number.isFinite(stats?.signal) ? stats.signal : status.signal
  };
}

function log(type, reason, screen, extra = {}) {
  const entry = {
    time: new Date().toISOString(), type, reason, ...extra,
    ...(screen ? {
      keys: screen.buttons.map(b => b.label),
      ...(screen.challenge ? {
        question: screen.challenge.question,
        options: screen.challenge.options.map(({ label, color }) => ({ label, color }))
      } : {}),
      text: gameExcerpt(screen, type === 'pause' ? 2200 : 800)
    } : {})
  };
  journalWrites = journalWrites.then(async () => {
    const { journal = [] } = await chrome.storage.local.get('journal');
    const values = { journal: [...journal.slice(-249), entry] };
    if (type === 'pause') values.lastStop = entry;
    await chrome.storage.local.set(values);
  }).catch(console.warn);
}

function recordManualResult(record, current, result) {
  if (pendingManual !== record) return;
  pendingManual = undefined;
  log('manual-result', result, current, { observation: record.id, button: record.button });
}

async function observeManualResult(record) {
  for (let attempt = 0; attempt < 40; attempt++) {
    await delay(250);
    if (!chrome.runtime.id || pendingManual !== record) return;
    if (status.mode !== 'paused') {
      recordManualResult(record, undefined, 'Автоигра возобновлена до подтверждения ответа');
      return;
    }
    const current = await capture();
    if (current.history !== record.history && (current.buttons.length || current.error)) {
      recordManualResult(record, current, current.error ? 'Игра показала ошибку' : 'Игра обновила экран');
      return;
    }
  }
  recordManualResult(record, undefined, 'Ответ игры не зафиксирован за 10 секунд');
}

function manualButton(event) {
  if (!event.isTrusted || !chrome.runtime.id || status.mode !== 'paused') return null;
  return event.target instanceof Element ? event.target.closest('button, [role="button"], a[href]') : null;
}

function teachableButtons(screen) {
  const buttons = [...screen.buttons, ...(screen.challenge?.options ?? []), screen.pull, screen.fishSale];
  if (screen.fishSale || screen.saleComplete) buttons.push(screen.gameLink);
  return [...new Map(buttons.filter(button => button && !button.disabled).map(button => [button.selector, button])).values()];
}

async function recordManual(node, held, source = 'game') {
  const before = readGameScreen();
  const choice = teachableButtons(before).find(button => document.querySelector(button.selector) === node);
  if (!choice) return;
  if (pendingManual) {
    const changed = before.history !== pendingManual.history;
    recordManualResult(pendingManual, changed ? before : undefined,
      changed ? 'Экран перед следующим ручным действием' : 'Следующее действие до ответа игры');
  }
  const observation = Date.now() + '-' + ++manualSequence;
  const combat = before.buttons.some(button => ['Очередь', 'Стрельба на бегу', 'Атака', 'Боевая готовность'].includes(button.label))
    ? parseBattle(before.history) : null;
  log('manual-action', status.message, before, { observation, button: choice.label, held, source, ...(combat ? { combat } : {}) });
  pendingManual = { id: observation, history: before.history, button: choice.label };
  void observeManualResult(pendingManual).catch(console.warn);
  return pendingManual;
}

async function teachAction(message) {
  if (status.mode !== 'paused' || teaching) throw Error('Действие доступно только на паузе.');
  const button = teachableButtons(readGameScreen()).find(candidate =>
    candidate.selector === message.selector && candidate.raw === message.raw && candidate.label === message.label);
  if (!button) throw Error('Игровые кнопки изменились. Выберите действие ещё раз.');
  const node = resolveButton(button);
  teaching = true;
  let record;
  try {
    const hold = /^Продать всю рыбу(?:\s*\([^)]+\))?$/iu.test(button.label);
    const holdMs = hold ? (await loadRules()).holdMilliseconds : 0;
    if (status.mode !== 'paused') throw Error('Автоигра уже возобновлена.');
    record = await recordManual(node, hold, 'panel');
    if (!record) throw Error('Игровые кнопки изменились. Выберите действие ещё раз.');
    await press(button, holdMs);
  } catch (error) {
    if (record) recordManualResult(record, undefined, 'Действие не выполнено: ' + error.message);
    throw error;
  } finally {
    teaching = false;
  }
  return { status };
}

document.addEventListener('pointerdown', event => {
  const node = manualButton(event);
  pointer = node && event.button === 0 ? { node, id: event.pointerId, time: Date.now() } : null;
}, true);
document.addEventListener('pointercancel', () => { pointer = null; }, true);
document.addEventListener('pointerup', event => {
  const node = manualButton(event);
  if (pointer && pointer.node === node && pointer.id === event.pointerId && Date.now() - pointer.time >= 700) {
    heldClick = { node, time: Date.now() };
    void recordManual(node, true).catch(console.warn);
  }
  pointer = null;
}, true);
document.addEventListener('click', event => {
  const node = manualButton(event);
  if (!node || event.button !== 0) return;
  if (heldClick?.node === node && Date.now() - heldClick.time < 500) { heldClick = null; return; }
  void recordManual(node, false).catch(console.warn);
}, true);

function closePanel() {
  if (!panel) return;
  panel.remove();
  panel = undefined;
  document.documentElement.style.width = widthBeforePanel;
}

function openPanel() {
  if (panel) { closePanel(); return; }
  widthBeforePanel = document.documentElement.style.width;
  document.documentElement.style.width = 'calc(100% - min(360px, 45vw))';
  panel = document.createElement('iframe');
  panel.src = chrome.runtime.getURL('panel.html');
  panel.title = 'Stalker_bot_game_2';
  Object.assign(panel.style, {
    position: 'fixed', inset: '0 0 0 auto', height: '100vh', width: 'min(360px, 45vw)',
    border: 'none', zIndex: '2147483647', background: '#131913'
  });
  document.documentElement.append(panel);
}

chrome.runtime.sendMessage?.({ type: 'restore-reconnect-panel' }).then(response => {
  if (response?.restore && !panel) openPanel();
}).catch(() => {});

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id) return false;
  if (message.type === 'panel-status') {
    const trainingActions = status.mode === 'paused' ? teachableButtons(readGameScreen())
      .map(({ label, raw, selector }) => ({ label, raw, selector })) : [];
    respond({ status, trainingActions });
  }
  if (message.type === 'teach-action') {
    teachAction(message).then(respond, error => respond({ error: error.message }));
    return true;
  }
  if (message.type === 'open-panel') { openPanel(); respond({}); }
  if (message.type === 'panel-command' && ['start', 'pause', 'finishAnomaly'].includes(message.action)) {
    commands.push({ action: message.action, huntSelection: message.huntSelection, huntLevels: message.huntLevels });
    respond({ status });
  }
  return false;
});

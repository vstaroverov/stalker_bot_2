'use strict';
(() => {
const defaultRules = {"version":1,"restBelowPercent":90,"snackAtOrBelowPercent":60,"fishSaleAt":24,"anomalyMedkitBelowPercent":20,"holdMilliseconds":1500,"pollMilliseconds":150,"fieldRules":[{"name":"Неизвестный кустарник","buttons":["Раздавить","Пройти мимо"],"text":"кустарник","action":"Раздавить"},{"name":"Вырваться из воронки","buttons":["Рывок в сторону","Упереться и переждать"],"action":"Рывок в сторону"},{"name":"Сбить сумку болтом","buttons":["Сбить болтом","Выхватить рукой"],"action":"Сбить болтом"},{"name":"Смахнуть пух с рюкзака","buttons":["Смахнуть пух болтом"],"text":"рюкзак","action":"Смахнуть пух болтом"}],"searchableFinds":["кофр","контейнер","рюкзак","ведро с инструментами","полевой планшет","схрон","тайник","бардач","вещи","брезентов","ящик"]};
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

  function resolveButton(button) {
    const node = document.querySelector(button.selector);
    if (!node?.matches('button, [role="button"], a[href]') || !node.getClientRects().length || node.disabled || node.getAttribute('aria-disabled') === 'true') throw Error('Кнопка больше недоступна.');
    const rendered = (node.innerText || node.textContent || '').replace(/\s+/gu, ' ').trim();
    const alt = node.querySelector('img[alt]:first-child')?.alt?.trim();
    if (rendered !== button.raw && `${alt} ${rendered}` !== button.raw) throw Error('Кнопка уже изменилась.');
    const box = node.getBoundingClientRect();
    const target = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    if (!target || !node.contains(target)) throw Error('Кнопка закрыта другим элементом или вне экрана.');
    return node;
  }

  async function press(button, holdMs) {
    if (!button || typeof button.selector !== 'string' || typeof button.raw !== 'string') throw Error('Неверная кнопка.');
    if (!Number.isInteger(holdMs) || holdMs < 0 || holdMs > 2200) throw Error('Неверное время удержания.');
    const node = resolveButton(button);
    if (holdMs) {
      const event = type => new PointerEvent(type, { bubbles: true, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, buttons: type === 'pointerdown' ? 1 : 0 });
      node.dispatchEvent(event('pointerdown'));
      await new Promise(resolve => setTimeout(resolve, holdMs));
      if (!node.isConnected) return true;
      node.dispatchEvent(event('pointerup'));
    } else node.click();
    return true;
  }


function gameExcerpt(screen, size = 1200) {
  if (!screen?.hasKeyboard) return '';
  const lines = screen.history.split('\n');
  const first = lines.findIndex(line => /^(?:Локация:|Перед глазами аномалия|Время суток:|Показатели:|Подсекай!|Вы пришли с|Наживка:)/iu.test(line.trim()));
  if (first < 0) return '';
  // Stop logs should describe the event, not the account header, chat or login screen.
  return lines.slice(first).join('\n').slice(-size).trim();
}

function freshMemory(previous, screen) {
  const sameStop = previous?.route && previous.screenAtPause === fingerprint(screen);
  return {
    ...(sameStop ? previous : {}), route: sameStop ? previous.route : new AnomalyRoute(),
    boltSupply: previous?.boltSupply,
    foodTrip: previous?.foodTrip,
    checkBolts: previous?.checkBolts,
    anomaly: screen.buttons.some(b => /Выйти из аномалии|Продолжить поиск/u.test(b.label)) || (sameStop && previous.anomaly),
    noisy: Boolean((sameStop && previous.noisy) || /аномалия\s+«Глухая»/iu.test(screen.history.slice(-1400))),
    questAcknowledged: previous?.questAcknowledged || (previous?.pauseReason?.startsWith('Есть выполненное поручение') && !sameStop),
  };
}

function fingerprint(screen) {
  const choices = screen.challenge?.options.map(b => [b.label, b.color]);
  return JSON.stringify([screen.history.slice(-2500), screen.buttons.map(b => [b.label, b.disabled]), screen.challenge?.question, choices, screen.pull?.label, screen.fishSale?.label, screen.saleComplete, screen.foodShop]);
}

function hasGameActions(screen, memory) {
  return Boolean(screen?.hasKeyboard && screen.buttons.length || screen?.challenge || screen?.pull || screen?.fishSale || memory?.selling && screen?.gameLink || memory?.foodTrip && screen?.foodShop?.inShop);
}

async function run() {
  writeStatus('ready', 'Вкладка StalkerBot подключена.');
    let active = false;
    let stopAfterAnomaly = false;
    let lastClick = '';
    let clickedAt = 0;
    let nextActionAt = 0;
    let pendingButton = '';
    let pendingButtonAt = 0;
    let pendingButtonSince = 0;
    let nextBreakAt = 0;
    let breakUntil = 0;
    let staleButtonRetries = 0;
    let waitSince = 0;
    let waitingFor = '';
    let unknownSince = 0;
    let battleActions = 0;
    let memory;
    let screen;
    let rules;
    let recoverySince = 0;
    let recoveryShow = false;
    let gameError = '';
    const pause = reason => {
      active = false;
      recoverySince = 0;
      gameError = '';
      if (memory && screen) {
        memory.screenAtPause = fingerprint(screen);
        memory.pauseReason = reason;
      }
      log('pause', reason, screen);
      writeStatus('paused', reason, screen);
    };

    let wasConnected = false;
    while (true) {
      if (!chrome.runtime.id) return;
      const connected = page.connected();
      if (connected !== wasConnected) {
        wasConnected = connected;
        if (!active && connected) writeStatus('ready', 'Вкладка StalkerBot подключена. Нажмите «Играть / продолжить».');
        else if (!active) writeStatus('chrome', 'Жду вкладку StalkerBot в Яндекс Браузере и подключение расширения.');
      }
      for (const { action: command, boltOrigin, huntSelection, huntLevels } of takeCommands()) {
        if (command === 'quit') return;
        if (command === 'pause') pause('Пауза по команде пользователя.');
        if (command === 'show') await page.bringToFront().catch(() => {});
        if (command === 'finishAnomaly') {
          stopAfterAnomaly = true;
          if (memory) memory.stopAfterAnomaly = true;
          if (active && !memory?.anomaly) {
            stopAfterAnomaly = false;
            pause('Персонаж уже вне аномалии.');
          }
          else if (active) writeStatus('running', 'Остановлюсь после выхода из текущей аномалии.', screen);
        }
        if ((command === 'start' || command === 'startBolts') && !active) {
          try {
            rules = await loadRules();
            if (!page.connected()) { writeStatus('chrome', 'Вкладка не подключена. Откройте StalkerBot в Яндекс Браузере и проверьте расширение.'); continue; }
            const initial = await capture(page).catch(() => null);
            const inKeepnet = !initial?.hasKeyboard && !initial?.fishSale && initial?.gameLink && /рыболовный садок/iu.test(initial.history);
            if (hasGameActions(initial, memory)) screen = initial;
            memory = screen ? freshMemory(memory, screen) : { route: new AnomalyRoute() };
            if (memory.exitAttempt?.count >= 10) {
              memory.exiting = false;
              delete memory.exitAttempt;
            }
            if (inKeepnet) Object.assign(memory, { selling: true, saleSent: false });
            if (command === 'startBolts') Object.assign(memory, { checkBolts: true, boltOrigin });
            if (huntSelection !== undefined) {
              if (huntSelection !== 'random' && !huntZones.includes(huntSelection)) throw Error('Неизвестная зона охоты.');
              memory.huntLevels = huntSelection === 'random' ? (Array.isArray(huntLevels) ? huntLevels : ['safe', 'quiet', 'calm']) : undefined;
              const choices = memory.huntLevels ? randomHuntZones(initial?.history ?? '', memory.huntLevels) : [huntSelection];
              if (!choices.length) throw Error('Нет доступных зон с выбранными уровнями опасности.');
              memory.huntZone = choices[randomInt(0, choices.length)];
            }
            memory.stopAfterAnomaly = stopAfterAnomaly;
            lastClick = '';
            nextActionAt = 0;
            pendingButton = '';
            nextBreakAt = Date.now() + randomInt(57000, 113001);
            breakUntil = 0;
            staleButtonRetries = 0;
            waitSince = 0;
            waitingFor = '';
            unknownSince = 0;
            battleActions = 0;
            active = true;
            writeStatus('running', 'Игра запущена.', screen);
            log('start', 'Игровые правила загружены.', screen);
          } catch (error) { pause(error.message); }
        }
      }

      if (!active) { await delay(180); continue; }
      try {
        const chromeConnected = page.connected();
        let readError;
        const current = chromeConnected ? await capture(page).catch(error => {
          readError = error.message;
          return null;
        }) : null;
        if (current?.error) {
          pendingButton = '';
          const message = current.errorText || 'Текст ошибки не получен от вкладки игры.';
          if (gameError !== message) log('game-error', message, current, { errorText: current.errorText });
          gameError = message;
          writeStatus('waiting', 'Ошибка игры. Повторно проверю кнопки через 2 секунды. ' + message, current);
          await delay(2000);
          continue;
        }
        if (!hasGameActions(current, memory)) {
          pendingButton = '';
          if (!recoverySince) {
            recoverySince = Date.now();
            recoveryShow = false;
            log('reconnecting', 'Экран игры недоступен. Перепроверяю вкладку Chrome.', current, {
              chromeConnected, readError, hasKeyboard: current?.hasKeyboard,
            });
          }
          const elapsed = Date.now() - recoverySince;
          const message = elapsed < 60000
            ? 'Переподключаюсь к игре и проверяю доступные кнопки.'
            : chromeConnected
              ? 'Игровых кнопок пока нет. Продолжаю проверять вкладку StalkerBot.'
              : 'Связь с вкладкой потеряна. Жду переподключения Chrome.';
          writeStatus('waiting', message);
          if (!recoveryShow && chromeConnected && elapsed > 3000) {
            recoveryShow = true;
            await page.bringToFront().catch(() => {});
          }
          await delay(elapsed < 60000 ? 500 : 2000);
          continue;
        }
        screen = current;
        if (gameError) {
          log('game-error-cleared', 'Ошибка исчезла. Перечитываю доступные кнопки.', screen);
          gameError = '';
          clickedAt = Date.now();
          waitingFor = '';
        }
        if (recoverySince) {
          recoverySince = 0;
          clickedAt = Date.now();
          waitingFor = '';
          log('reconnected', 'Игровые кнопки снова доступны.', screen);
        }
        const key = fingerprint(screen);
        if (key === lastClick && !screen.error && !memory.exiting && !memory.saleSent && memory.foodTrip?.expectedStock === undefined && !canReturnFromSale(screen, memory)) {
          if (Date.now() - clickedAt > 18000) pause('После последнего нажатия игра не обновилась. Проверьте игровой экран.');
          await delay(rules.pollMilliseconds);
          continue;
        }
        if (screen.buttons.some(b => b.label === 'Выйти из аномалии')) memory.anomaly = true;
        if (memory.anomaly && /аномалия\s+«Глухая»/iu.test(screen.history.slice(-1400))) memory.noisy = true;
        const action = decide(screen, memory, rules);
        const fishing = action.fishing || action.cast || action.fishingExit || action.selling || action.sale || action.saleReturn;
        const button = action.type === 'click' && !fishing && !action.exitRetry ? action.button.label : '';
        const timedAction = action.fishing ? 'fishing:' + action.button.selector + ':' + action.button.label : button;
        const now = Date.now();
        if (button && now >= nextBreakAt) {
          breakUntil = now + randomInt(7000, 33001);
          nextBreakAt = breakUntil + randomInt(57000, 113001);
        }
        if (button && now < breakUntil) {
          pendingButton = '';
          writeStatus('waiting', 'Перерыв · ещё ' + Math.ceil((breakUntil - now) / 1000) + ' с', screen);
          await delay(Math.min(rules.pollMilliseconds, breakUntil - now));
          continue;
        }
        if (timedAction !== pendingButton) {
          pendingButton = timedAction;
          pendingButtonSince = now;
          pendingButtonAt = timedAction ? now + (action.fishing ? randomInt(1000, 2001) : randomInt(2000, 7001)) : 0;
        }
        const readyAt = timedAction ? pendingButtonAt : nextActionAt;
        if (action.type === 'click' && Date.now() < readyAt) {
          writeStatus('waiting', action.fishing ? 'Готовлюсь к подсечке или вываживанию.' : 'Жду обновления игровых кнопок.', screen);
          await delay(Math.min(rules.pollMilliseconds, readyAt - Date.now()));
          continue;
        }
        if (action.type === 'pause') {
          if (action.reason === 'Незнакомый набор действий.' && (!unknownSince || Date.now() - unknownSince < 900)) {
            unknownSince ||= Date.now();
            await delay(rules.pollMilliseconds);
            continue;
          }
          pause(action.reason);
          if (action.reason.startsWith('Вылазка закончена')) stopAfterAnomaly = false;
          continue;
        }
        unknownSince = 0;
        if (action.type === 'wait') {
          if (waitingFor !== action.reason) { waitingFor = action.reason; waitSince = Date.now(); }
          if (Date.now() - waitSince > action.timeout) pause(`${action.reason}. Игра не обновилась в ожидаемое время.`);
          else writeStatus('waiting', action.reason, screen);
          await delay(rules.pollMilliseconds);
          continue;
        }
        if (forbidden(action.button.label) && !action.sale && !action.foodPurchase) { pause(`Действие «${action.button.label}» требует ручного выбора.`); continue; }
        waitingFor = '';
        const inBattle = Boolean(action.battle);
        battleActions = inBattle ? battleActions + 1 : 0;
        if (battleActions > 15) { pause('Бой затянулся. Нужно проверить тактику.'); continue; }
        try {
          await page.press(action, rules.holdMilliseconds);
        } catch (error) {
          const buttonChanged = /^(?:Кнопка уже изменилась|Кнопка больше недоступна)\.$/u.test(error.message);
          if (!buttonChanged || staleButtonRetries >= 3) throw error;
          staleButtonRetries++;
          pendingButton = '';
          nextActionAt = Date.now() + buttonLoadDelay;
          log('retry', error.message + ' Перечитываю игровые кнопки.', screen, { button: action.button.label });
          await delay(rules.pollMilliseconds);
          continue;
        }
        staleButtonRetries = 0;
        pendingButton = '';
        log('click', action.reason, screen, { button: action.button.label, ...(action.battle ? { combat: action.battle } : {}), ...(action.fishing ? { millisecondsAfterReading: Date.now() - pendingButtonSince } : {}) });
        if (action.entering) Object.assign(memory, { anomaly: true, route: new AnomalyRoute(), noisy: false, treating: false, medkitSent: false });
        if (action.move) { memory.route.selected(action.move.dir, action.move.signal, action.move.backtrack); memory.route.pending.before = screen.history; }
        if (action.resetTarget) memory.route.resetTarget();
        if (action.exiting) {
          memory.exiting = true;
          memory.exitAttempt = { count: (memory.exitAttempt?.count ?? 0) + 1, time: Date.now() };
        }
        if (action.selling) Object.assign(memory, { selling: true, saleSent: false });
        if (action.sale) memory.saleSent = true;
        if (action.saleReturn) Object.assign(memory, { selling: false, saleSent: false, returnedFromSale: true });
        if (action.cast || action.button.label === 'Исследовать дальше') memory.returnedFromSale = false;
        if (action.boltDestination) memory.boltSupply.destination = action.boltDestination;
        if (action.huntDestination) memory.huntDestination = action.huntDestination;
        if (action.fleeMenu) memory.fleeMenu = true;
        if (action.flee) memory.fleeMenu = false;
        if (action.restockOrigin) memory.foodTrip = { origin: action.restockOrigin };
        if (action.foodDestination) memory.foodTrip.destination = action.foodDestination;
        if (action.foodPurchase) memory.foodTrip.expectedStock = action.foodPurchase;
        if (action.foodBought) {
          memory.foodTrip.bought = true;
          delete memory.foodTrip.expectedStock;
        }
        if (action.boltSearch) memory.boltSupply.searchHistory = screen.history;
        if (action.treatment !== undefined) Object.assign(memory, { treating: true, medkitSent: false, hpBeforeTreatment: action.treatment });
        if (action.medkit) memory.medkitSent = true;
        if (action.leaveTreatment) memory.treating = false;
        if (action.button.label === 'Перекусить') memory.snacking = true;
        if (action.leaveSnack) memory.snacking = false;
        lastClick = key;
        clickedAt = Date.now();
        nextActionAt = clickedAt + buttonLoadDelay;
        writeStatus('running', `${action.reason} · ${action.button.label}`, screen);
        await delay(rules.pollMilliseconds);
      } catch (error) {
        pause(error.message.split('\n')[0]);
      }
    }
}

run().catch(error => writeStatus('closed', error.message));
})();

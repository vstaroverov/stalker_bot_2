'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomInt } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { openBridge } = require('./chrome-bridge.cjs');
const { capture } = require('./browser.cjs');
const { decide, parse, AnomalyRoute, validateRules, forbidden, canReturnFromSale, huntZones, randomHuntZones } = require('./engine.cjs');

const root = __dirname;
const control = process.argv[2];
if (!control || !path.isAbsolute(control)) throw Error('Запустите приложение через Igromater.exe.');
const logs = path.join(root, 'logs');
fs.mkdirSync(logs, { recursive: true });
const session = new Date().toISOString().replace(/[:.]/g, '-');
const journal = path.join(logs, `${session}.jsonl`);
let status = {};
const buttonLoadDelay = 1500;

function writeStatus(mode, message, screen) {
  const stats = screen && parse(screen);
  const next = {
    mode, message, log: journal,
    hp: stats?.hp ? `${stats.hp.current}/${stats.hp.max}` : status.hp,
    satiety: stats?.satiety ? `${stats.satiety.current}/${stats.satiety.max}` : status.satiety,
    fish: stats?.bag ? `${stats.bag.current}/${stats.bag.max}` : status.fish,
    signal: Number.isFinite(stats?.signal) ? stats.signal : status.signal,
  };
  if (JSON.stringify(next) === JSON.stringify(status)) return;
  const temp = path.join(control, 'status.tmp');
  fs.writeFileSync(temp, JSON.stringify(next), 'utf8');
  fs.renameSync(temp, path.join(control, 'status.json'));
  status = next;
}

function gameExcerpt(screen, size = 1200) {
  if (!screen?.hasKeyboard) return '';
  const lines = screen.history.split('\n');
  const first = lines.findIndex(line => /^(?:Локация:|Перед глазами аномалия|Время суток:|Показатели:|Подсекай!|Вы пришли с|Наживка:)/iu.test(line.trim()));
  if (first < 0) return '';
  // Stop logs should describe the event, not the account header, chat or login screen.
  return lines.slice(first).join('\n').slice(-size).trim();
}

function log(type, reason, screen, extra = {}) {
  const entry = {
    time: new Date().toISOString(), type, reason, ...extra,
    ...(screen ? { stats: { ...parse(screen), tail: undefined }, keys: screen.buttons.map(b => b.label),
      ...(screen.challenge ? { question: screen.challenge.question, options: screen.challenge.options.map(({ label, color }) => ({ label, color })) } : {}),
      text: gameExcerpt(screen, type === 'pause' ? 2200 : 800) } : {}),
  };
  fs.appendFileSync(journal, `${JSON.stringify(entry)}\n`, 'utf8');
  if (type === 'pause') {
    const choices = entry.keys?.join(' · ') || '—';
    fs.writeFileSync(path.join(logs, 'Последняя остановка.md'), `# Последняя остановка\n\n${entry.time}\n\n${reason}\n\nКнопки — ${choices}\n\n${entry.question ? `Вопрос — ${entry.question}\n\n` : ''}${entry.text || ''}\n\nПолный журнал: ${path.basename(journal)}\n`, 'utf8');
  }
}

function takeCommands() {
  return fs.readdirSync(control).filter(name => /^cmd-\d+\.json$/u.test(name)).sort().map(name => {
    const file = path.join(control, name);
    const command = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''));
    fs.unlinkSync(file);
    return command;
  });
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
  writeStatus('chrome', 'Жду вкладку StalkerBot в Chrome и подключение расширения.');
  const page = openBridge();
  await page.started;
  try {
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
      if (Date.now() - fs.statSync(path.join(control, 'heartbeat')).mtimeMs > 12000) return;
      const connected = page.connected();
      if (connected !== wasConnected) {
        wasConnected = connected;
        if (!active && connected) writeStatus('ready', 'Текущая вкладка Chrome подключена. Нажмите «Играть / продолжить».');
        else if (!active) writeStatus('chrome', 'Жду вкладку StalkerBot в Chrome и подключение расширения.');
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
            rules = validateRules(JSON.parse(fs.readFileSync(path.join(root, 'rules.json'), 'utf8').replace(/^\uFEFF/u, '')));
            if (!page.connected()) { writeStatus('chrome', 'Вкладка не подключена. Откройте StalkerBot в Chrome и проверьте расширение.'); continue; }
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
            log('start', 'Правила загружены из rules.json.', screen);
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
          const message = current.errorText || 'Текст ошибки не получен от расширения Chrome.';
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
  } finally {
    await page.close().catch(() => {});
  }
}

run().catch(error => {
  const message = error.message.split('\n')[0];
  log('pause', message);
  writeStatus('closed', message);
  process.exitCode = 1;
});

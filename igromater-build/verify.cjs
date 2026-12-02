'use strict';

const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
const { chromium } = require('./runtime/playwright-core');
const { capture, press } = require('./browser.cjs');
const { decide, AnomalyRoute, validateRules } = require('./engine.cjs');
const rules = validateRules(require('./rules.json'));

function screen(history, labels, extra = {}) {
  return { history, latest: history, buttons: labels.map(label => ({ label })), ...extra };
}

function verifyRules() {
  const memory = { route: new AnomalyRoute() };
  const action = (history, labels, extra) => decide(screen(history, labels, extra), memory, rules);
  const end = ['Выйти из аномалии', 'Лечение'];
  const foodZone = 'Локация: КПП Д-3\nЗдоровье: 1410/1410\nСытость: 90/150';
  const emptyFood = screen(foodZone + '\nЧто съешь?', ['Назад'], { canRestock: true });
  assert.equal(decide(emptyFood, { route: new AnomalyRoute(), snacking: true }, rules).restockOrigin, 'КПП Д-3');
  const foodMemory = { route: new AnomalyRoute(), foodTrip: { origin: 'КПП Д-3' } };
  assert.equal(decide(screen(foodZone, ['Исследовать', 'Костёр', 'Застава у КПП']), foodMemory, rules).foodDestination, 'Застава у КПП');
  const villageHistory = foodZone + '\nДеревня Новичков';
  const shopButton = { label: 'Магазин' };
  const villageButtons = ['Костёр', 'Охотник', 'Дорога у деревни'];
  assert.equal(decide(screen(villageHistory, villageButtons, { foodShop: { link: shopButton } }), foodMemory, rules).button, shopButton);
  const shop = { inShop: true, village: true, quantity: { label: 'Количество сгущёнки', value: '1' }, stock: 0, buy: { label: 'Купить 10 шт. за 20 000' }, returnLink: { label: 'Игра' } };
  const shopAction = () => decide(screen('', [], { foodShop: shop }), foodMemory, rules);
  assert.equal(shopAction().foodQuantity, 10);
  shop.quantity.value = '10';
  assert.equal(shopAction().foodPurchase, 10);
  assert.equal(shopAction().hold, true);
  foodMemory.foodTrip.expectedStock = 10;
  assert.equal(shopAction().type, 'wait');
  shop.stock = 10;
  assert.equal(shopAction().foodBought, true);
  foodMemory.foodTrip.bought = true;
  assert.equal(shopAction().type, 'wait');
  assert.equal(decide(screen(villageHistory, villageButtons), foodMemory, rules).foodDestination, 'Дорога у деревни');
  assert.equal(action('Что съешь?\nСытость: 90/150', ['Тушёнка (+40)', 'Назад']).button.label, 'Тушёнка (+40)');
  assert.equal(action('Что съешь?\nСытость: 130/150', ['Тушёнка (+40)', 'Назад']).button.label, 'Назад');
  const fluctuatingHp = 'Здоровье\n294 / 1 410\n21 %\nЗдоровье\n294\n247\n / 1 410\n21 %\n18 %\nЗдоровье\n200\n68\n / 1 410\n14 %\n5 %';
  const healing = action(fluctuatingHp, ['Восток', ...end]);
  assert.equal(healing.button.label, 'Лечение');
  assert.equal(healing.treatment, 100 * 68 / 1410);
  assert.equal(action('Здоровье\n247\n294\n / 1 410\n18 %\n21 %', ['Восток', ...end]).button.label, 'Восток');
  const markedRoute = new AnomalyRoute();
  const markedBranch = screen('Вы пришли с Запада. Проход дальше виден.\nСигнал: 20 ▲ крепнет (+4)\nЗдоровье 757/1410', ['👣 Запад', '👣 Восток', ...end]);
  assert.equal(decide(markedBranch, { route: markedRoute }, rules).button.label, '👣 Восток');
  markedRoute.cell().parent = 'Запад';
  markedRoute.lastSignal = { previous: 16, current: 20, reverse: 'Запад' };
  assert.equal(decide(markedBranch, { route: markedRoute }, rules).button.label, '👣 Восток');
  markedRoute.cell().parent = null;
  markedRoute.lastSignal = null;
  markedRoute.cell().tried.add('Восток');
  assert.equal(decide(markedBranch, { route: markedRoute }, rules).button.label, '👣 Запад');
  markedRoute.cell().tried.add('Запад');
  assert.equal(decide(markedBranch, { route: markedRoute }, rules).type, 'pause');
  const exitMemory = { route: new AnomalyRoute(), anomaly: true, exiting: true, exitAttempt: { count: 1, time: Date.now() } };
  const exitSnapshot = screen('Здоровье 1293/1410\nСигнал: пусто', end);
  assert.equal(decide(exitSnapshot, exitMemory, rules).type, 'wait');
  exitMemory.exitAttempt.time -= 10001;
  assert.equal(decide(exitSnapshot, exitMemory, rules).exitRetry, true);
  exitMemory.exitAttempt.count = 10;
  assert.equal(decide(exitSnapshot, exitMemory, rules).type, 'pause');
  exitMemory.exitAttempt.time = Date.now();
  const returned = screen('Локация: Свалка\nЗдоровье 1410/1410\nСытость: 124/150\nУ вас 840 болтов', ['Исследовать', 'Костёр']);
  assert.equal(decide(returned, exitMemory, rules).button.label, 'Исследовать');
  assert.equal(exitMemory.exitAttempt, undefined);
  const hunter = { route: new AnomalyRoute(), huntZone: 'Свалка' };
  const hunt = (place, exits) => decide(screen('Локация: ' + place + '\nЗдоровье: 1410/1410\nСытость: 130/150', ['Исследовать', 'Костёр', ...exits]), hunter, rules);
  assert.equal(hunt('Опасные окопы', ['Старое КПП на свалку']).huntDestination, 'Старое КПП на свалку');
  hunter.huntDestination = 'Старое КПП на свалку';
  assert.equal(hunt('Опасные окопы', ['Старое КПП на свалку']).type, 'wait');
  assert.equal(hunt('Старое КПП на свалку', ['Свалка']).huntDestination, 'Свалка');
  assert.equal(hunt('Свалка', []).button.label, 'Исследовать');
  const village = screen('Локация: Деревня Новичков', ['Рощи у деревни новичков']);
  assert.equal(decide(village, { route: new AnomalyRoute(), huntZone: 'Свалка' }, rules).huntDestination, 'Рощи у деревни новичков');
  const quietRoute = new AnomalyRoute();
  const beforeQuietMove = 'Здоровье 1308/1410\nСигнал: 100\nСигнал: тишина. Артефакт дальше, чем берёт детектор';
  const quietAction = (history, labels) => decide(screen(history, labels), { route: quietRoute }, rules);
  const move = quietAction(beforeQuietMove, ['Юг', ...end]);
  assert.equal(move.move.signal, 0);
  quietRoute.selected(move.move.dir, move.move.signal, move.move.backtrack);
  quietRoute.pending.before = beforeQuietMove;
  assert.equal(quietAction(beforeQuietMove, ['Юг', ...end]).type, 'wait');
  const afterQuietMove = beforeQuietMove + '\nЮг\nВы пришли с Севера. Проход дальше виден.\nСигнал: тишина. Артефакт дальше, чем берёт детектор\nЗдоровье 1308/1410';
  assert.equal(quietAction(afterQuietMove, ['👣 Север', 'Юг', ...end]).button.label, 'Юг');
  assert.equal(quietRoute.pending, null);
  assert.equal(quietRoute.turns, 1);
  assert.equal(action('Здоровье 282 / 1 410\nСигнал: 88', ['Запад', 'Пробраться к артефакту', ...end]).button.label, 'Запад');
  assert.equal(action('Здоровье 281 / 1 410\nСигнал: 88', ['Запад', ...end]).button.label, 'Лечение');
  assert.equal(action('Здоровье 1 410 / 1 410\nСигнал: 96', ['Подобрать артефакт', ...end]).button.label, 'Подобрать артефакт');
  const leaveAnomaly = action('Здоровье 1300 / 1410\nСигнал: пусто. В этой вылазке артефактов больше нет', end);
  assert.equal(leaveAnomaly.button.label, 'Выйти из аномалии');
  assert.equal(leaveAnomaly.hold, undefined);
  assert.equal(action('Здоровье 1 410 / 1 410\nСытость: 130/150', ['Исследовать', 'Костёр']).button.label, 'Исследовать');
  assert.equal(action('Здоровье 1220 / 1410\nСытость: 130/150', ['Исследовать', 'Костёр']).button.label, 'Костёр');
  const fish = ['Закинуть ещё', 'Исследовать дальше', 'Уйти', 'Садок'];
  assert.equal(action('Наживка: 7\nСадок: 24/35', fish.slice(0, 3)).button.label, 'Закинуть ещё');
  assert.equal(action('Наживка: 7\nСадок: 34/35', fish).button.label, 'Садок');
  const fullWithoutKeepnet = action('Наживка: 7\nСадок: 34/35', fish.slice(0, 3));
  assert.equal(fullWithoutKeepnet.type, 'pause');
  assert.match(fullWithoutKeepnet.reason, /34\/35.*Откройте садок вручную/u);
  for (const count of [25, 33]) {
    assert.equal(action('Наживка: 7\nСадок: ' + count + '/35', fish.slice(0, 3)).button.label, 'Закинуть ещё');
    assert.equal(action('Наживка: 7\nСадок: ' + count + '/35', fish).button.label, 'Садок');
  }
  assert.equal(action('Наживка: 7\nСадок: 34/35', fish.slice(1)).button.label, 'Садок');
  const soldWithShells = screen('Рыболовный садок рыба 2 / 25', [], { saleComplete: false, gameLink: { label: 'Игра' } });
  const returnToFishing = decide(soldWithShells, { selling: true, saleSent: true }, rules);
  const sellButton = { label: 'Продать всю рыбу (удерж.)' };
  const keepnetBeforeSale = screen('Рыболовный садок рыба 26 / 35', [], { fishSale: sellButton, hasSaleControl: true, gameLink: { label: 'Игра' } });
  assert.equal(decide(keepnetBeforeSale, { selling: true }, rules).hold, true);
  assert.equal(decide(keepnetBeforeSale, { selling: true, saleSent: true }, rules).type, 'wait');
  assert.equal(decide({ ...keepnetBeforeSale, fishSale: null }, { selling: true, saleSent: true }, rules).type, 'wait');
  assert.equal(returnToFishing.button.label, 'Игра');
  assert.equal(returnToFishing.saleReturn, true);
  assert.equal(decide(soldWithShells, { selling: true, saleSent: false }, rules).saleReturn, true);
  assert.equal(decide(screen('Наживка: 1\nСадок: 24/25', fish), { route: new AnomalyRoute(), returnedFromSale: true }, rules).button.label, 'Закинуть ещё');
  assert.equal(action('Наживки осталось: 10\nСадок: 8/25', ['Исследовать дальше', 'Уйти']).timeout, Infinity);
  assert.equal(action('Наживки осталось: 10\nСадок: 8/25', fish).button.label, 'Закинуть ещё');
  assert.equal(action('Наживка: 4\nСадок: 24/25', fish).button.label, 'Садок');
  assert.equal(action('Наживка: 0\nСадок: 14/25', fish).button.label, 'Исследовать дальше');
  assert.equal(action('Подходов осталось: 3', ['Прервать поиск']).type, 'wait');
  const rift = 'Осталось подходов: 0\nРазлом активирован. Подходов: 7.';
  assert.match(action(rift, ['Прервать поиск']).reason, /осталось 7 из 7/u);
  const lastApproach = action(rift + '\nОсталось подходов: 1.', ['Прервать поиск']);
  assert.match(lastApproach.reason, /осталось 1 из 7/u);
  assert.equal(lastApproach.timeout, Infinity);
  assert.equal(action(rift + '\nОсталось подходов: 0.\nЗдоровье: 1410/1410\nСытость: 124/150', ['Исследовать', 'Костёр']).button.label, 'Исследовать');
  assert.equal(action('Обыск займёт 17 мин 30 с', ['Прервать']).type, 'wait');
  assert.equal(action('Непонятное событие', ['Войти в бункер', 'Уйти']).type, 'pause');
  assert.equal(action('Подсечка', ['Исследовать дальше', 'Уйти'], { challenge: { question: 'Загадка', options: [{ label: 'Загадка' }] } }).type, 'pause');
  assert.equal(action('Кофр завис в воздухе. Обыскать?', ['Обыскать', 'Пройти мимо']).button.label, 'Обыскать');
  assert.equal(action('Сумку носит по кругу над воронкой. Обыскать?', ['Обыскать', 'Пройти мимо']).button.label, 'Обыскать');
  assert.equal(action('Шкатулка в инвентаре.', ['Открыть шкатулку']).type, 'pause');
  assert.equal(action('Кровосос 500/500\nАтака врага: 100 → по вам 94\nЗдоровье 1410/1410', ['Боевая готовность', 'Очередь']).button.label, 'Боевая готовность');
  const combat = 'Военный (опытный)\n180 / 180\n100 %\nАтака врага: 25 → по вам 22 93%\nЗдоровье\n1 410 / 1 410\nВаша атака: 107 95%';
  const attack = action(combat, ['Боевая готовность', 'Очередь', 'Действия']);
  assert.equal(attack.button.label, 'Боевая готовность');
  assert.deepEqual(attack.battle, {
    enemy: 'Военный (опытный)', enemyHealth: 180, enemyMaxHealth: 180, enemyDamage: 22,
    enemyAccuracy: 93, playerHealth: 1410, playerMaxHealth: 1410, playerDamage: 107, playerAccuracy: 95,
  });
  assert.equal(action(combat.replace('по вам 22', 'по вам 470'), ['Очередь', 'Убежать']).button.label, 'Очередь');
  const risky = combat.replace('по вам 22', 'по вам 471');
  assert.equal(action(risky, ['Очередь', 'Действия']).button.label, 'Действия');
  assert.equal(action(risky, ['Очередь', 'Убежать']).button.label, 'Убежать');
  assert.equal(action(risky, ['Очередь']).type, 'pause');
  const before = 'Сигнал: 60';
  memory.route.selected('Север', 60, false);
  memory.route.pending.before = before;
  assert.equal(action('Вы пришли с Юга.\nЗдоровье 1400/1410\nСигнал: 56', ['👣 Юг', 'Восток', ...end]).button.label, '👣 Юг');
}

function verifyBoltSupply() {
  const memory = { route: new AnomalyRoute(), anomaly: true, exiting: true };
  const status = '\nЗдоровье 1410/1410\nСытость 124/150';
  const zone = ['Исследовать', 'Костёр'];
  const action = (history, buttons) => decide(screen(history, buttons), memory, rules);
  const start = 'У вас 47 болтов\nЛокация: Опасные окопы' + status;
  const checkpoint = start + '\nЛокация: Старое КПП на свалку' + status;
  const landfill = checkpoint + '\nЛокация: Свалка' + status;
  assert.equal(action(start, [...zone, 'Старое КПП на свалку']).boltDestination, 'Старое КПП на свалку');
  assert.equal(action(checkpoint, [...zone, 'Свалка']).boltDestination, 'Свалка');
  assert.equal(action(landfill, [...zone, 'Добывать ресурсы']).button.label, 'Добывать ресурсы');
  assert.equal(action(landfill, ['Искать болты']).boltSearch, true);
  memory.boltSupply.searchHistory = landfill;
  assert.equal(action(landfill, ['Искать болты']).type, 'wait');
  const firstResult = landfill + '\nВы приступили к поиску болтов!\nДобыто: болты +400\nБолтов в кармане: 447\nОсталось подходов: 0';
  assert.equal(action(firstResult, ['Искать болты']).type, 'wait');
  assert.equal(memory.boltSupply.count, 447);
  assert.equal(action(firstResult, ['Искать болты']).boltSearch, true);
  memory.boltSupply.searchHistory = firstResult;
  const partialResult = firstResult + '\nВы приступили к поиску болтов!\nДобыто: болты +200\nБолтов в кармане: 647\nОсталось подходов: 2';
  assert.match(action(partialResult, ['Прервать поиск']).reason, /647\/1000.*осталось подходов: 2/u);
  const finalResult = partialResult + '\nДобыто: болты +400\nБолтов в кармане: 1 047\nОсталось подходов: 0';
  assert.equal(action(finalResult, ['Прервать поиск']).type, 'wait');
  assert.equal(action(finalResult, [...zone, 'Старое КПП на св.']).type, 'wait');
  assert.equal(memory.boltSupply.count, 1047);
  const back = action(finalResult, [...zone, 'Старое КПП на св.']);
  assert.equal(back.button.label, 'Старое КПП на св.');
  assert.equal(back.boltDestination, 'Старое КПП на свалку');
  assert.equal(action(finalResult + '\nЛокация: Старое КПП на свалку', [...zone, 'Опасные окопы']).boltDestination, 'Опасные окопы');
  assert.equal(action(finalResult + '\nЛокация: Опасные окопы', zone).button.label, 'Исследовать');
  assert.equal(memory.boltSupply, undefined);
  const enough = { route: new AnomalyRoute(), checkBolts: true };
  assert.equal(decide(screen(start.replace('47', '50'), zone), enough, rules).button.label, 'Исследовать');
  assert.equal(enough.boltSupply, undefined);
}

async function verifyPage() {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    const page = await browser.newPage();
    await page.goto('about:blank#/shop');
    await page.setContent('<p>Торговый хаб «Деревня Новичков»</p><a href="#/game">Игра</a><div role="tab" aria-selected="true">Расходники</div><button aria-label="Сгущёнка">Сгущёнка 2 000 за штуку</button><aside aria-label="Сгущёнка"><input aria-label="Сколько купить" value="10"><p>Есть у вас</p><p>0 шт.</p><button aria-label="Купить: удерживайте кнопку">Купить 10 шт. за 20 000</button></aside>');
    const { foodShop } = await capture(page);
    assert.ok(foodShop.inShop && foodShop.village && foodShop.item && foodShop.buy && foodShop.returnLink);
    assert.equal(foodShop.quantity.value, '10');
    assert.equal(foodShop.stock, 0);
    await page.goto('about:blank');
    const oldBite = '<article><div>Задание: нажми кнопку «ОКУНЬ»</div><div>Время на поимку: 12 секунд</div><button>Окунь</button><button>Мормышка</button><button>Отпустить</button></article>';
    const fishingKeys = '<div>ДЕЙСТВИЯ</div><div id="game-kb"><button>Исследовать дальше</button><button>Уйти</button></div>';
    const caught = '<p>Пойман: Бурый Буффало</p><p>Садок: 2/35</p>';
    const nextCast = '<p>Наживки осталось: 2</p>';
    await page.setContent(oldBite + caught + nextCast + fishingKeys);
    const afterCast = await capture(page);
    assert.equal(afterCast.challenge, null);
    assert.equal(decide(afterCast, { route: new AnomalyRoute() }, rules).type, 'wait');
    await page.setContent(oldBite + caught + nextCast + oldBite + fishingKeys);
    const newBite = await capture(page);
    assert.equal(decide(newBite, { route: new AnomalyRoute() }, rules).button.label, 'Окунь');
    await page.setContent('<div id="game-kb"><button>Север</button></div><div role="alert">Ошибка: не удалось выполнить ход.</div>');
    assert.equal((await capture(page)).errorText, 'Ошибка: не удалось выполнить ход.');
    await page.locator('[role="alert"]').evaluate(el => el.remove());
    const recovered = await capture(page);
    assert.equal(recovered.error, false);
    assert.equal(recovered.buttons[0].label, 'Север');
    const challenges = [
      ['нажми кнопку «КОРМУШКА»', '<button>Крючок</button><button>Кормушка</button>', 'Кормушка'],
      ['нажми кнопку со значком 🧲, надпись не важна', '<button>🧲 Шорох</button><button>🌙 Вода</button>', '🧲 Шорох'],
      ['нажми кнопку, которая НЕ красная и НЕ зелёная', '<button style="background:#243023">Розовая</button><button style="background:#331f22">Голубая</button><button style="background:#343320">Зелёная</button>', 'Зелёная'],
      ['нажми ЗЕЛЁНУЮ кнопку', '<button style="background:#343320">Бирюзовая</button><button style="background:#243023">Жёлтая</button><button style="background:#331f22">Чёрная</button>', 'Жёлтая'],
    ];
    const timings = [];
    for (const [question, answers, expected] of challenges) {
      await page.setContent(`<main><p>Время суток: Ночь</p><article><div>Задание: ${question}</div><div>Время на поимку: 12 секунд</div>${answers}<button>Отпустить</button></article><div>ДЕЙСТВИЯ</div><div id="game-kb"><button>Исследовать дальше</button><button>Уйти</button></div></main>`);
      await page.evaluate(() => { document.querySelector('article').addEventListener('click', e => { document.body.dataset.answer = e.target.innerText; }, { once: true }); });
      const start = performance.now();
      const snapshot = await capture(page);
      const action = decide(snapshot, { route: new AnomalyRoute() }, rules);
      assert.equal(action.button?.label, expected);
      await press(page, action, rules.holdMilliseconds);
      const elapsed = performance.now() - start;
      assert.equal(await page.locator('body').getAttribute('data-answer'), expected);
      assert.ok(elapsed < 12000, `Подсечка не уложилась: ${elapsed} мс`);
      timings.push(Math.round(elapsed));
    }
    await page.setContent('<div>ДЕЙСТВИЯ</div><div id="game-kb"><button>Выйти из аномалии</button></div>');
    await page.evaluate(() => {
      const b = document.querySelector('button');
      let began;
      b.onmousedown = () => { began = performance.now(); };
      b.onmouseup = () => { b.dataset.hold = Math.round(performance.now() - began); };
    });
    const { buttons } = await capture(page);
    await press(page, { button: buttons[0], hold: true }, rules.holdMilliseconds);
    assert.ok(Number(await page.locator('#game-kb button').getAttribute('data-hold')) >= 1300);
    console.log(`Подсечки (чтение, решение и нажатие Edge): ${timings.join(', ')} мс. Удержание проверено.`);
  } finally { await browser.close(); }
}

verifyRules();
verifyBoltSupply();
verifyPage().catch(error => { console.error(error); process.exitCode = 1; });

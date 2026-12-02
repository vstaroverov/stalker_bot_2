'use strict';

const norm = value => String(value ?? '').normalize('NFC').replace(/\s+/gu, ' ').trim();
const fold = value => norm(value).toLocaleLowerCase('ru').replace(/ё/g, 'е');
const dirs = { Север: [0, 1], Юг: [0, -1], Восток: [1, 0], Запад: [-1, 0] };
const opposite = { Север: 'Юг', Юг: 'Север', Восток: 'Запад', Запад: 'Восток' };
const direction = label => Object.keys(dirs).find(name => label === name || label === `👣 ${name}`);
const last = (value, re) => Array.from(value.matchAll(re)).at(-1);
const numeric = value => Number(value.replace(/\s/g, ''));
const boltNumber = '([0-9]+(?:[\\u00a0\\u202f ]\\d{3})*)';
const boltTotal = () => new RegExp('(?:У вас\\s+' + boltNumber + '\\s+болт(?:ов|а)?(?![а-яё])|Болтов в кармане:\\s*' + boltNumber + ')', 'giu');
const boltGains = () => new RegExp('(?:^|\\n)\\s*Болты\\s*[×xх]\\s*' + boltNumber + '(?=\\s|$)', 'giu');
const huntSafety = Object.freeze({
  'Опасные окопы': 0.9, 'Старое КПП на свалку': 0.7, 'Свалка': 0.8,
  'Яма на окраинах': 0.6, 'Рыхлые земли': 0.8, 'Тропа на свалку': 0.9,
  'Тоннель под мостом': 0.9, 'Скрытый дол': 0.5, 'Лагерь кладоискателей': 0.8,
  'Обломки у дороги': 0.9, 'Холмы': 0.9, 'Деревня Восход': 1,
  'Элеватор': 0.7, 'Тоннель в деревню Восход': 0.8, 'Лощина': 0.5,
  'Перевалочный пункт': 0.6, 'Опасная роща': 0.8, 'Бункер Сотникова': 1,
  'Тёмная тернистая роща': 0.9, 'Загрязнённая роща': 0.9, 'Рощи у деревни новичков': 0.9,
  'Деревня Новичков': 1, 'Обочина у дороги': 0.9, 'Высокая трава': 0.9,
  'Тайный выход к полю': 0.5, 'Провал в терновнике': 0.5, 'Забытая дорога': 0.5,
  'Старая церковь': 0.6, 'Сгоревший хутор': 0.6, 'Забытый лес': 0.5,
  'Дорога у деревни': 0.9, 'Костёр у дороги': 0.9, 'Каменистые холмы': 0.9,
  'Россыпь камней': 0.9, 'Рыбацкий хутор': 0.6, 'Смотровая вышка': 0.6,
  'Насосная станция': 0.5, 'Дорога на КПП': 1, 'Холм мертвеца': 0.5,
  'Лодочная станция': 0.6, 'Сердце болота': 0.7, 'Тайный проход': 0.5,
  'Тоннель на болота': 0.7, 'Сырые овраги': 0.7, 'Застава у КПП': 0.7,
  'Вход в болотистые сопки': 0.7, 'Тайная вымощенная дорога': 0.7, 'КПП Д-3': 0.6,
});
const beginnerVillage = 'Деревня Новичков';
const mapZones = Object.keys(huntSafety);
const huntZones = Object.freeze(mapZones.filter(zone => zone !== beginnerVillage).sort((a, b) => a.localeCompare(b, 'ru')));
const huntLevels = Object.freeze({ safe: 'Безопасно', quiet: 'Тихо', calm: 'Спокойно', dangerous: 'Настороже' });
const dangerOf = zone => {
  const score = huntSafety[zone];
  return score >= 0.9 ? 'safe' : score >= 0.7 ? 'quiet' : score === 0.6 ? 'calm' : 'dangerous';
};
const zoneName = value => mapZones.find(zone => fold(zone) === fold(value));
const roads = new Map(mapZones.map(zone => [zone, []]));
for (const chain of [
  'Перевалочный пункт|Лощина|Яма на окраинах|Рыхлые земли|Старое КПП на свалку|Опасные окопы|Тропа на свалку|Тоннель под мостом|Элеватор|Тоннель в деревню Восход|Деревня Восход',
  'Тропа на свалку|Скрытый дол',
  'Старое КПП на свалку|Свалка|Рощи у деревни новичков|Деревня Новичков|Обочина у дороги|Обломки у дороги|Тоннель под мостом|Холмы|Высокая трава|Россыпь камней|Холм мертвеца',
  'Свалка|Лагерь кладоискателей',
  'Рощи у деревни новичков|Загрязнённая роща|Тёмная тернистая роща|Опасная роща|Провал в терновнике',
  'Тёмная тернистая роща|Бункер Сотникова',
  'Высокая трава|Тайный выход к полю',
  'Обочина у дороги|Забытая дорога',
  'Обочина у дороги|Костёр у дороги|Дорога у деревни|Деревня Новичков',
  'Костёр у дороги|Каменистые холмы|Россыпь камней',
  'Перевалочный пункт|Рыбацкий хутор|Старая церковь|Сгоревший хутор|Насосная станция|Смотровая вышка|Рыбацкий хутор',
  'Старая церковь|Смотровая вышка|Тоннель на болота|Тайная вымощенная дорога|Вход в болотистые сопки|Сердце болота|Лодочная станция|Перевалочный пункт',
  'Тоннель на болота|Тайный проход',
  'Тоннель на болота|Сырые овраги|Дорога на КПП|Дорога у деревни',
  'Сырые овраги|Застава у КПП|Дорога на КПП',
  'Застава у КПП|КПП Д-3',
]) {
  const stops = chain.split('|');
  for (let index = 1; index < stops.length; index++) {
    roads.get(stops[index - 1]).push(stops[index]);
    roads.get(stops[index]).push(stops[index - 1]);
  }
}

function reachableZones(origin, levels) {
  const visited = new Set([origin]);
  const queue = [origin];
  for (const zone of queue) {
    for (const next of roads.get(zone) ?? []) {
      if (visited.has(next) || (levels && !levels.includes(dangerOf(next)))) continue;
      visited.add(next);
      queue.push(next);
    }
  }
  return visited;
}

function randomHuntZones(history, levels) {
  const origin = zoneName(last(history, /(?:^|\n)[^\S\r\n]*Локация:[^\S\r\n]*([^\r\n]+)/giu)?.[1]);
  const reachable = origin && reachableZones(origin, levels);
  return huntZones.filter(zone => levels.includes(dangerOf(zone)) && (!reachable || reachable.has(zone)));
}

function travelStep(location, target, find, levels) {
  const origin = zoneName(location);
  const allowed = zone => !levels || levels.includes(dangerOf(zone));
  if (!allowed(target)) return null;
  const direct = find(target);
  if (direct) return { button: direct, next: target };
  const aliases = {
    'Старое КПП на свалку': 'Старое КПП на св.',
    'Лагерь кладоискателей': 'В лагерь кладоискателей',
    'Рощи у деревни новичков': 'Рощи у деревни',
  };
  const queue = [];
  const visited = new Set([origin]);
  for (const next of roads.get(origin) ?? []) {
    if (!allowed(next)) continue;
    const button = find(next) || (aliases[next] && find(aliases[next]));
    if (!button) continue;
    queue.push({ zone: next, next, button });
    visited.add(next);
  }
  for (const step of queue) {
    if (step.zone === target) return step;
    for (const next of roads.get(step.zone) ?? []) {
      if (visited.has(next) || !allowed(next)) continue;
      visited.add(next);
      queue.push({ ...step, zone: next });
    }
  }
  return null;
}

function boltStock(history) {
  const total = last(history, boltTotal());
  if (!total) return null;
  return numeric(total[1] ?? total[2]) + Array.from(history.slice(total.index + total[0].length).matchAll(boltGains()))
    .reduce((sum, gain) => sum + numeric(gain[1]), 0);
}

function validateRules(rules) {
  if (rules.version !== 1) throw Error('Неподдерживаемая версия rules.json.');
  for (const [name, min, max] of [['restBelowPercent', 50, 100], ['snackAtOrBelowPercent', 0, 90], ['fishSaleAt', 24, 25], ['anomalyMedkitBelowPercent', 0, 20], ['holdMilliseconds', 800, 2200], ['pollMilliseconds', 100, 1000]]) {
    if (!Number.isInteger(rules[name]) || rules[name] < min || rules[name] > max) throw Error(`Проверьте настройку ${name}.`);
  }
  if (!Array.isArray(rules.fieldRules) || rules.fieldRules.some(r => !r || typeof r.name !== 'string' || typeof r.action !== 'string' || !Array.isArray(r.buttons) || !r.buttons.length || !r.buttons.every(s => typeof s === 'string' && fold(s)) || !r.buttons.includes(r.action) || (r.text !== undefined && (typeof r.text !== 'string' || !fold(r.text))))) throw Error('Проверьте список fieldRules.');
  return rules;
}

function forbidden(label) {
  return /пробраться к артефакту|прервать|отменить|открыть|удалить|купить|продать|перевести|отправить|оплатить|шкатулк/iu.test(label);
}

function canReturnFromSale(screen, memory) {
  return Boolean(memory?.selling && screen?.gameLink &&
    !screen.hasSaleControl && !screen.fishSale &&
    (screen.saleComplete || /рыболовный садок/iu.test(screen.history)));
}

function pair(text, name, changingValue = false) {
  const amount = '(\\d{1,3}(?:[ \\u00a0\\u202f]\\d{3})+|\\d+)';
  const previous = changingValue ? '(?:\\d+(?:[ \\u00a0\\u202f]\\d{3})*[^\\S\\r\\n]*\\r?\\n[^\\S\\r\\n]*)?' : '';
  const m = last(text, new RegExp(name + '\\s*:?\\s*' + previous + amount + '\\s*[/∕]\\s*' + amount, 'giu'));
  if (!m) return null;
  const [current, max] = [numeric(m[1]), numeric(m[2])];
  return max > 0 && current <= max ? { current, max, percent: 100 * current / max } : null;
}

function parseBattle(history) {
  const text = history.slice(-2400);
  const attack = last(text, /Атака врага:[\s\S]{0,80}?по вам[^\S\r\n]*(\d+(?:[ \u00a0\u202f]\d{3})*)(?:[^\S\r\n]+(\d+)\s*%)?/giu);
  if (!attack) return null;
  const before = text.slice(0, attack.index);
  const encounter = last(before, /(?:^|\n)[^\S\r\n]*([^\n\d][^\n]*?)[^\S\r\n]*(?:\n[^\S\r\n]*|[^\S\r\n]+)(\d[\d \u00a0\u202f]*)\s*\/\s*(\d[\d \u00a0\u202f]*)(?:[^\S\r\n]*\n[^\S\r\n]*\d+\s*%)?[^\S\r\n]*(?=\r?\n|$)/gu);
  const after = text.slice(attack.index + attack[0].length);
  const playerAttack = last(after, /Ваша атака:[^\S\r\n]*(\d+(?:[ \u00a0\u202f]\d{3})*)(?:[^\S\r\n]+(\d+)\s*%)?/giu);
  const hp = pair(history, 'Здоровье', true);
  return {
    enemy: encounter?.[1]?.trim(),
    enemyHealth: encounter ? numeric(encounter[2]) : undefined,
    enemyMaxHealth: encounter ? numeric(encounter[3]) : undefined,
    enemyDamage: numeric(attack[1]),
    enemyAccuracy: attack[2] ? Number(attack[2]) : undefined,
    playerHealth: hp?.current,
    playerMaxHealth: hp?.max,
    playerDamage: playerAttack ? numeric(playerAttack[1]) : undefined,
    playerAccuracy: playerAttack?.[2] ? Number(playerAttack[2]) : undefined,
  };
}

function parse(snapshot) {
  const text = snapshot.history;
  const signal = last(text, /Сигнал[^\S\r\n]*:[^\S\r\n]*([^\r\n]*)/giu)?.[1];
  return {
    hp: pair(text, 'Здоровье', true),
    satiety: pair(text, 'Сытость'),
    bag: pair(text, 'Садок'),
    bait: Number(last(text, /Наживк[аи](?:\s+осталось)?\s*:\s*(\d+)/giu)?.[1] ?? NaN),
    signal: /^тишина(?![а-яё])/iu.test(signal ?? '') ? 0 : Number(signal?.match(/^\d+/u)?.[0] ?? NaN),
    tail: snapshot.latest || text.slice(-750),
  };
}

const colorRoots = { красн: 'red', 'зел[её]н': 'green', 'ж[её]лт': 'yellow', син: 'blue', голуб: 'blue' };

function solveFishing(question, options) {
  const line = norm(question);
  const icon = line.match(/(?:со значком|с эмодзи)\s+(.+?)(?:,\s*надпись|[,.!?]?$)/iu)?.[1];
  let matches = [];
  if (icon) {
    const clean = value => norm(value).replace(/[\uFE0E\uFE0F]/gu, '');
    matches = options.filter(button => clean(button.label).startsWith(clean(icon)));
  } else {
    const quoted = line.match(/[«„“"'‘]([^»”"'’]+)[»”"'’]/u)?.[1];
    const requested = [];
    for (const [root, color] of Object.entries(colorRoots)) {
      const match = line.match(new RegExp(`(?<![а-яё])(?:(не)\\s+)?${root}[а-яё]+`, 'iu'));
      if (match) requested.push({ color, negate: Boolean(match[1]) });
    }
    const directColor = /^(?:нажми\s+)?(?:не\s+)?(?:красн|зел[её]н|ж[её]лт|син|голуб)[а-яё]+\s+кнопку(?![а-яё])/iu;
    if (requested.length && (directColor.test(line) || /цвет|которая|кнопку\s+(?:не\s+)?(?:красн|зел|син|ж[её]лт|голуб)/iu.test(line)) && !/^нажми кнопку\s*[«"„“]/iu.test(line)) {
      matches = options.filter(b => b.color && requested.every(({ color, negate }) => negate ? b.color !== color : b.color === color));
    } else if (quoted) {
      matches = options.filter(b => fold(b.label) === fold(quoted));
    }
  }
  return matches.length === 1 ? matches[0] : null;
}

function colorFromCss(value) {
  const rgb = String(value).match(/^rgba?\(\s*(\d+(?:\.\d+)?)\s*[, ]\s*(\d+(?:\.\d+)?)\s*[, ]\s*(\d+(?:\.\d+)?)/u);
  if (!rgb) return null;
  const [r, g, b] = rgb.slice(1, 4).map(Number);
  if (Math.max(r, g, b) - Math.min(r, g, b) < 6) return null;
  if (r > b + 5 && g > b + 5 && r >= g * 0.85 && g >= r * 0.70) return 'yellow';
  if (r > g + 5 && r > b + 5) return 'red';
  if (g > r + 5 && g > b + 5) return 'green';
  if (b > r + 5 && b > g + 3) return 'blue';
  return null;
}

class AnomalyRoute {
  position = '0,0';
  cells = new Map();
  pending = null;
  lastSignal = null;
  turns = 0;

  cell(position = this.position) {
    if (!this.cells.has(position)) this.cells.set(position, { tried: new Set(), parent: null });
    return this.cells.get(position);
  }

  selected(dir, signal, backtrack) {
    const [x, y] = this.position.split(',').map(Number);
    const [dx, dy] = dirs[dir];
    this.pending = { from: this.position, to: `${x + dx},${y + dy}`, dir, signal, backtrack };
  }

  settle(stats, snapshot) {
    const move = this.pending;
    if (!move || !/вы пришли с|вы на краю аномалии/iu.test(stats.tail) || !Number.isFinite(stats.signal)) return;
    if (snapshot.history === move.before) return;
    this.pending = null;
    this.cell(move.from).tried.add(move.dir);
    const isNew = !this.cells.has(move.to);
    this.position = move.to;
    if (isNew) this.cell().parent = opposite[move.dir];
    this.lastSignal = { previous: move.signal, current: stats.signal, backtrack: move.backtrack, reverse: opposite[move.dir] };
    this.turns++;
  }

  resetTarget() {
    for (const cell of this.cells.values()) cell.tried.clear();
    this.lastSignal = null;
  }
}

function decide(snapshot, memory, rules) {
  const stats = parse(snapshot);
  const buttons = snapshot.buttons.filter(b => !b.disabled);
  const find = name => buttons.find(b => fold(b.label) === fold(name));
  const has = name => Boolean(find(name));
  const by = regex => buttons.find(b => regex.test(b.label));
  const choose = (button, reason, extra = {}) => button ? { type: 'click', button, reason, ...extra } : stop('Ожидаемая кнопка исчезла.');
  const click = (name, reason, extra) => choose(find(name), reason, extra);
  const stop = reason => ({ type: 'pause', reason });
  const wait = (reason, timeout = 25000) => ({ type: 'wait', reason, timeout });
  const { hp, satiety, bag, bait, signal, tail } = stats;
  const route = memory.route;
  const inAnomaly = Boolean(by(/^Выйти из аномалии$/iu));
  if (inAnomaly) route.settle(stats, snapshot);

  if (snapshot.error) return stop('Игра сообщила об ошибке. Проверьте последний ход перед продолжением.');
  if (snapshot.pull) return choose(snapshot.pull, 'Вываживаю рыбу', { fishing: true });
  if (snapshot.challenge) {
    const answer = solveFishing(snapshot.challenge.question, snapshot.challenge.options);
    return answer ? choose(answer, 'Подсечка по условию', { fishing: true }) : stop('Не распознал условие подсечки или подходящую кнопку.');
  }

  if (memory.selling) {
    if (snapshot.fishSale && !memory.saleSent) return choose(snapshot.fishSale, 'Удерживаю кнопку продажи рыбы', { sale: true, hold: true });
    if (canReturnFromSale(snapshot, memory)) return choose(snapshot.gameLink, 'Возвращаюсь из садка к рыбалке', { saleReturn: true });
    if (has('Закинуть ещё') || has('Закинуть удочку')) return stop('Не удалось подтвердить открытие садка или продажу.');
    return wait(memory.saleSent ? 'Жду подтверждения продажи рыбы' : 'Ожидаю садок', 20000);
  }

  if (!memory.treating && (inAnomaly || memory.anomaly)) {
    if (memory.exiting && has('Исследовать')) {
      memory.exiting = false;
      delete memory.exitAttempt;
      memory.anomaly = false;
      memory.checkBolts = true;
      if (memory.stopAfterAnomaly) return stop('Вылазка закончена. Персонаж вернулся в локацию.');
    } else if (memory.exiting) {
      const attempt = memory.exitAttempt;
      if (inAnomaly && attempt) {
        if (Date.now() - attempt.time < 10000) return wait('Жду подтверждение выхода · попытка ' + attempt.count + '/10', Infinity);
        if (attempt.count >= 10) return stop('Игра не подтвердила выход из аномалии после 10 попыток.');
        return click('Выйти из аномалии', 'Повторяю выход из аномалии · попытка ' + (attempt.count + 1) + '/10', { exiting: true, exitRetry: true });
      }
      return wait('Возвращаюсь в локацию', 100000);
    }
    else if (!buttons.length) return wait('Иду по аномалии');
    if (has('Исследовать') && !inAnomaly) {
      memory.anomaly = false;
      memory.checkBolts = true;
      if (memory.stopAfterAnomaly) return stop('Вылазка закончена. Персонаж вернулся в локацию.');
    }
  }

  if (memory.treating && !inAnomaly) {
    if (memory.medkitSent && by(/^(?:←\s*)?(?:Назад|Аномалия|Вернуться в аномалию)$/iu)) return choose(by(/^(?:←\s*)?(?:Назад|Аномалия|Вернуться в аномалию)$/iu), 'Возвращаюсь после лечения', { leaveTreatment: true });
    const army = by(/^Армейская(?: аптечка)?(?:\s*\(.+\))?$/iu);
    if (army && !memory.medkitSent && memory.hpBeforeTreatment < rules.anomalyMedkitBelowPercent) return choose(army, 'Здоровье ниже порога. Применяю одну армейскую аптечку', { medkit: true });
    if (memory.medkitSent && has('Назад')) return click('Назад', 'Возвращаюсь после лечения', { leaveTreatment: true });
    if (!buttons.length) return wait('Ожидаю экран лечения');
    return stop('Не удалось подтвердить лечение. Проверьте здоровье и аптечки.');
  }

  if (inAnomaly) {
    if (!hp) return stop('Не удалось прочитать здоровье в аномалии.');
    if (hp.current === 0) return stop('Игра показывает нулевое здоровье.');
    if (hp.percent < rules.anomalyMedkitBelowPercent) {
      const heal = by(/^(?:➕\s*)?Лечение$/iu);
      if (memory.medkitSent || memory.treating || !heal) return stop('Критическое здоровье. Не удалось подтвердить возможность лечения.');
      return choose(heal, 'Открываю лечение при здоровье ниже порога', { treatment: hp.percent });
    }
    if (/Сигнал:\s*пусто|в этой вылазке артефактов больше нет/iu.test(tail)) return click('Выйти из аномалии', 'Артефакты в вылазке закончились', { exiting: true });
    if (has('Подобрать артефакт')) return click('Подобрать артефакт', 'Доступен подбор артефакта');
    if (has('Продолжить поиск')) return click('Продолжить поиск', 'Проверяю следующий сигнал', { resetTarget: true });
    if (route.pending) return wait('Ожидаю итог перехода в аномалии', 16000);
  }

  const fieldRule = rules.fieldRules.find(r => r.buttons.every(has) && (!r.text || fold(tail).includes(fold(r.text))));
  if (fieldRule && !forbidden(fieldRule.action)) return click(fieldRule.action, fieldRule.name);
  if (has('Обыскать') && has('Пройти мимо') && (memory.anomaly || /Обыскать\?/iu.test(tail))) {
    return click('Обыскать', 'Обыскиваю находку');
  }

  if (inAnomaly) {
    if (route.turns >= 120) return stop('Путь не найден за 120 переходов.');
    const exits = buttons.filter(b => direction(b.label));
    const move = (button, why, backtrack = false) => choose(button, why, { move: { dir: direction(button.label), signal, backtrack } });
    const turn = route.lastSignal;
    const noisy = memory.noisy;
    if (!noisy && turn && !turn.backtrack && turn.current < turn.previous && !/другой артефакт|переключил/iu.test(tail)) {
      const back = exits.find(b => direction(b.label) === turn.reverse);
      if (back) return move(back, 'Сигнал ослаб. Возвращаюсь', true);
    }
    const cell = route.cell();
    const candidates = exits.filter(b => !b.label.startsWith('👣') && !cell.tried.has(direction(b.label)));
    const hint = last(snapshot.history, /след в этом поле вед[её]т на (север|юг|восток|запад)/giu)?.[1];
    if (candidates.length) {
      const wanted = candidates.find(b => route.turns === 0 && fold(direction(b.label)) === fold(hint));
      return move(wanted ?? candidates[0], 'Проверяю неразведанный путь по сигналу');
    }
    if (has('Бросить болт')) return click('Бросить болт', 'Разведываю проход болтом');
    const back = exits.find(b => direction(b.label) === cell.parent);
    const cameFrom = last(tail, /Вы пришли с (Севера|Юга|Запада|Востока)(?![а-яё])/giu)?.[1];
    const origin = { севера: 'Север', юга: 'Юг', запада: 'Запад', востока: 'Восток' }[fold(cameFrom)];
    const known = exits.filter(b => b.label.startsWith('👣') && !cell.tried.has(direction(b.label)));
    const onward = known.find(b => direction(b.label) !== (origin ?? turn?.reverse ?? cell.parent));
    if (onward && !noisy && turn?.current > turn?.previous) return move(onward, 'Иду по отмеченному проходу: сигнал крепнет');
    if (back) return move(back, 'Все ветки проверены. Возвращаюсь на развилку', true);
    if (onward) return move(onward, 'Проверяю отмеченный проход', false);
    if (known.length) return move(known[0], 'Возвращаюсь по отмеченному проходу', true);
    return stop('В аномалии не осталось понятного пути.');
  }

  if (has('Осмотреть аномалию')) return click('Осмотреть аномалию', 'Вхожу в аномалию', { entering: true });
  if (has('Активировать разлом')) return click('Активировать разлом', 'Запускаю подходы к разлому');
  if (has('Прервать') && buttons.length === 1 && /обыск займ[её]т/iu.test(tail)) return wait('Жду окончания обыска', 21 * 60 * 1000);

  const zone = has('Исследовать') && by(/^(?:🔥\s*)?Кост[её]р$/iu);
  const locationLine = last(snapshot.history, /(?:^|\n)[^\S\r\n]*(?:Локация:[^\S\r\n]*([^\r\n]+)|(?:🏡\s*)?(Деревня Новичков)[^\S\r\n]*(?=\r?\n|$))/giu);
  const location = (locationLine?.[1] ?? locationLine?.[2])?.trim();
  const foodTrip = memory.foodTrip;
  if (foodTrip) {
    const shop = snapshot.foodShop;
    const village = zoneName(location) === beginnerVillage;
    if (shop?.inShop) {
      if (foodTrip.bought) return wait('Жду возвращение из магазина', 20000);
      if (!shop.village) return wait('Жду магазин Деревни Новичков', 20000);
      if (foodTrip.expectedStock !== undefined) {
        const gameLink = shop.returnLink ?? snapshot.gameLink;
        if (shop.stock >= foodTrip.expectedStock && gameLink) {
          return choose(gameLink, 'Покупка подтверждена. Возвращаюсь в игру', { foodBought: true, foodStoreAction: true });
        }
        return wait('Жду подтверждение покупки 10 банок сгущёнки', 25000);
      }
      if (shop.supplies) return choose(shop.supplies, 'Открываю расходники', { foodStoreAction: true });
      if (!shop.quantity && shop.item) return choose(shop.item, 'Выбираю сгущёнку', { foodStoreAction: true });
      if (shop.quantity && shop.quantity.value !== '10') return choose(shop.quantity, 'Указываю 10 банок', { foodQuantity: 10 });
      if (shop.buy && Number.isInteger(shop.stock)) return choose(shop.buy, 'Покупаю 10 банок сгущёнки', { hold: true, foodPurchase: shop.stock + 10, foodStoreAction: true });
      return wait('Жду доступную покупку сгущёнки', 20000);
    }
    if (foodTrip.destination) {
      if (zoneName(location) !== foodTrip.destination) return wait('Жду прибытия: ' + foodTrip.destination, 120000);
      delete foodTrip.destination;
    }
    const target = foodTrip.bought ? foodTrip.origin : beginnerVillage;
    if (foodTrip.bought && (zone || village && has('Костёр')) && zoneName(location) === target) {
      delete memory.foodTrip;
    } else if (!foodTrip.bought && village && has('Костёр')) {
      if (shop?.link) return choose(shop.link, 'Открываю магазин деревни');
      if (shop?.menu) return choose(shop.menu, 'Открываю меню торговли');
      return wait('Жду ссылку на магазин деревни', 20000);
    } else if (zone || village) {
      const step = travelStep(location, target, find);
      if (!step) return stop('Не найден переход для пополнения еды из «' + location + '» в «' + target + '».');
      return choose(step.button, 'Иду за едой: ' + step.next, { foodDestination: step.next });
    } else {
      return wait('Жду маршрут для пополнения еды', 120000);
    }
  }
  if (memory.checkBolts && memory.boltOrigin && fold(location) === fold('Свалка') && has('Прервать поиск')) {
    const search = last(snapshot.history, /Вы приступили к поиску болтов!/giu);
    if (search && search.index > locationLine.index) {
      const searchHistory = snapshot.history.slice(0, search.index).trimEnd();
      const count = boltStock(searchHistory);
      if (count === null) return stop('Не удалось восстановить исходный запас болтов.');
      memory.boltSupply = { origin: memory.boltOrigin, count, searchHistory };
      memory.checkBolts = false;
      delete memory.boltOrigin;
    }
  }
  if (has('Прервать поиск') && buttons.length === 1 && !memory.boltSupply) {
    const rift = last(snapshot.history, /Разлом активирован\.\s*Подходов:\s*(\d+)/giu);
    const remaining = rift && last(snapshot.history.slice(rift.index), /Осталось подходов:\s*(\d+)/giu)?.[1];
    const progress = rift ? ' · осталось ' + (remaining ?? rift[1]) + ' из ' + rift[1] : '';
    return wait('Жду завершения разлома' + progress, Infinity);
  }
  if (memory.checkBolts && (zone || memory.boltOrigin && fold(location) === fold('Свалка') && has('Искать болты')) && !memory.boltSupply) {
    const count = boltStock(snapshot.history);
    if (count === null || !location) return stop('Не удалось проверить запас болтов или текущую локацию после аномалии.');
    memory.checkBolts = false;
    if (count < 50 || memory.boltOrigin) memory.boltSupply = { origin: memory.boltOrigin ?? location, count };
    delete memory.boltOrigin;
  }
  const supply = memory.boltSupply;
  if (supply) {
    const progress = ' · болты ' + supply.count + '/1000';
    if (supply.destination) {
      if (!zone && has('Идти туда')) return click('Идти туда', 'Подтверждаю переход: ' + supply.destination);
      if (!zone || fold(location) !== fold(supply.destination)) return wait('Жду прибытия: ' + supply.destination, Infinity);
      delete supply.destination;
    }
    if (supply.searchHistory) {
      const previousTail = supply.searchHistory.slice(-250);
      const index = snapshot.history.lastIndexOf(previousTail);
      const update = index < 0 ? '' : snapshot.history.slice(index + previousTail.length);
      const count = boltStock(update);
      if (count !== null) {
        supply.count = count;
        supply.searchConfirmed = true;
      }
      const remaining = last(update, /Осталось подходов:\s*(\d+)/giu)?.[1];
      if (snapshot.history === supply.searchHistory || (!zone && !has('Искать болты'))) {
        return wait('Ищу болты · ' + supply.count + '/1000' + (remaining ? ' · осталось подходов: ' + remaining : ''), Infinity);
      }
      if (!supply.searchConfirmed) return stop('Не удалось прочитать запас болтов после поиска.');
      delete supply.searchHistory;
      delete supply.searchConfirmed;
      return wait('Обновил запас болтов: ' + supply.count + '/1000', Infinity);
    }
    const target = supply.count >= 1000 ? supply.origin : 'Свалка';
    if (zone && fold(location) === fold(supply.origin) && supply.count >= 1000) {
      delete memory.boltSupply;
    } else if (supply.count >= 1000 && !zone && has('Искать болты') && has('Уйти')) {
      return click('Уйти', 'Закончил добычу. Возвращаюсь в «' + supply.origin + '»' + progress);
    } else if (fold(location) === fold('Свалка') && supply.count < 1000) {
      if (has('Искать болты')) return click('Искать болты', 'Ищу болты на Свалке' + progress, { boltSearch: true });
      const resources = by(/^(?:Добыча ресурсов|Добывать ресурсы)$/iu);
      if (resources) return choose(resources, 'Открываю добычу ресурсов' + progress);
      return stop('На Свалке не найдены кнопки добычи ресурсов или поиска болтов.');
    } else if (zone) {
      const step = travelStep(location, target, find);
      if (!step) return stop('Не найден переход из «' + location + '» в «' + target + '».');
      return choose(step.button, 'Иду в локацию «' + step.next + '»' + progress, { boltDestination: step.next });
    } else {
      return wait('Жду экран маршрута за болтами' + progress, Infinity);
    }
  }

  if (has('Исследовать дальше') && has('Уйти')) {
    const cast = by(/^Закинуть (?:удочку|ещ[её])$/iu);
    if (!memory.returnedFromSale && bag) {
      const lastSlot = Math.max(0, bag.max - 1);
      const checkAt = Math.min(lastSlot, bag.max > 25 ? 25 : rules.fishSaleAt);
      if (bag.current >= checkAt && has('Садок')) return click('Садок', 'Открываю садок для продажи рыбы', { selling: true });
      if (bag.current >= lastSlot) return stop('Садок ' + bag.current + '/' + bag.max + ', а кнопки «Садок» нет. Откройте садок вручную и продайте рыбу.');
    }
    if (!cast) return wait('Жду поклёвку или кнопку «Закинуть ещё»', Infinity);
    if (!bag || !Number.isFinite(bait)) return stop('Не удалось прочитать садок или наживку.');
    if (bait === 0) return click('Исследовать дальше', 'Наживка закончилась', { fishingExit: true });
    return choose(cast, 'Закидываю удочку', { cast: true });
  }

  if (has('Забрать хабар')) {
    const free = last(tail, /Свободного места в рюкзаке:\s*(\d+(?:[,.]\d+)?)\s*кг/giu)?.[1];
    return free && Number(free.replace(',', '.')) >= 2 ? click('Забрать хабар', 'Места в рюкзаке достаточно') : stop('Перед подбором нужно проверить свободное место.');
  }

  const strike = ['Боевая готовность', 'Свинцовый шквал', 'Очередь', 'Стрельба на бегу', 'Атака'].find(has);
  const flee = by(/^(?:Побег|Сбежать|Убежать|Бежать|Отступить|Попытаться сбежать|Покинуть бой)$/iu);
  if (zone) memory.fleeMenu = false;
  if (strike || memory.fleeMenu || (flee && has('Действия'))) {
    const battle = parseBattle(snapshot.history);
    if (!hp || hp.current === 0 || !battle) return stop('Не удалось прочитать текущее здоровье или урон врага.');
    const damage = battle.enemyDamage;
    const detail = ' · урон ' + damage + ', здоровье ' + hp.current;
    if (damage * 3 > hp.current) {
      if (flee) return choose(flee, 'Пытаюсь выйти из боя' + detail, { battle, flee: true });
      if (!memory.fleeMenu && has('Действия')) return click('Действия', 'Ищу кнопку побега' + detail, { battle, fleeMenu: true });
      return stop('Урон выше трети здоровья. Кнопка побега не найдена' + detail);
    }
    if (!strike) return stop('Бой можно продолжить. Кнопка атаки не найдена.');
    return click(strike, 'Сражаюсь' + detail, { battle });
  }

  if (memory.huntZone && zoneName(location) === beginnerVillage && !has('Исследовать')) {
    const step = travelStep(location, memory.huntZone, find, memory.huntLevels);
    if (step) return choose(step.button, 'Продолжаю маршрут через «' + step.next + '»', { huntDestination: step.next });
  }
  if (has('Исследовать') && by(/^(?:🔥\s*)?Кост[её]р$/iu)) {
    if (/поручение[^.\n]{0,100}выполнено[.!][^\n]{0,120}сдайте/iu.test(snapshot.history.slice(-2600)) && !memory.questAcknowledged) return stop('Есть выполненное поручение. Сдайте его через лагерь; после возвращения можно продолжить.');
    if (!hp || !satiety) return stop('Не удалось прочитать здоровье или сытость.');
    if (hp.current === 0) return stop('Игра показывает нулевое здоровье.');
    if (hp.percent < rules.restBelowPercent || satiety.percent <= rules.snackAtOrBelowPercent) return choose(by(/^(?:🔥\s*)?Кост[её]р$/iu), 'Восстанавливаю силы у костра');
    if (memory.huntZone) {
      if (!location) return stop('Не удалось прочитать текущую локацию для охоты.');
      if (memory.huntDestination && fold(location) !== fold(memory.huntDestination)) return wait('Жду прибытия: ' + memory.huntDestination);
      delete memory.huntDestination;
      if (fold(location) !== fold(memory.huntZone)) {
        const step = travelStep(location, memory.huntZone, find, memory.huntLevels);
        if (!step) return stop('Не найден маршрут для охоты из «' + location + '» в «' + memory.huntZone + '».');
        return choose(step.button, 'Иду на охоту через «' + step.next + '»', { huntDestination: step.next });
      }
      return click('Исследовать', 'Охочусь в зоне «' + memory.huntZone + '»');
    }
    return click('Исследовать', 'Исследую локацию');
  }
  if (has('Отдохнуть') || has('Перекусить')) {
    if (!hp || !satiety) return stop('Не удалось прочитать показатели у костра.');
    if (hp.percent < rules.restBelowPercent) return click('Отдохнуть', 'Восстанавливаю здоровье у костра');
    if (satiety.percent <= rules.snackAtOrBelowPercent) return click('Перекусить', 'Восстанавливаю сытость');
    return choose(by(/^(?:←\s*)?Зона$/iu), 'Возвращаюсь в локацию');
  }
  const food = buttons.map(button => {
    const label = button.label.match(/^(Сгущ[её]нка|Туш[её]нка)(?:\s*\(\+\s*(\d+)\))?$/iu);
    return label && { button, gain: Number(label[2] ?? (/^сгущ/iu.test(label[1]) ? 20 : 40)) };
  }).filter(Boolean);
  if (food.length && (memory.snacking || has('Назад') && /Что съешь\?/iu.test(tail))) {
    if (!satiety) return stop('Не удалось прочитать результат перекуса.');
    const portion = food.find(item => item.gain > 0 && satiety.current + item.gain <= satiety.max);
    if (portion) return choose(portion.button, 'Восстанавливаю сытость');
    return click('Назад', 'Сытости достаточно', { leaveSnack: true });
  }
  if (has('Назад') && (memory.snacking || /Что съешь\?/iu.test(tail))) {
    if (satiety && satiety.percent > rules.snackAtOrBelowPercent) return click('Назад', 'Сытости достаточно', { leaveSnack: true });
    if (snapshot.canRestock && satiety && zoneName(location) && buttons.length === 1) {
      return click('Назад', 'Еда закончилась. Иду за сгущёнкой', { leaveSnack: true, restockOrigin: zoneName(location) });
    }
    return stop('Закончилась знакомая еда.');
  }
  if (memory.huntDestination) return wait('Жду прибытия: ' + memory.huntDestination, 120000);
  if (!buttons.length || buttons.every(b => /^(Инвентарь|Чат игроков)$/iu.test(b.label))) return wait('Ожидаю следующий экран игры', /восстановится через 30 секунд/iu.test(tail) ? 50000 : 30000);
  return stop('Незнакомый набор действий.');
}

globalThis.StalkerEngine = { norm, fold, forbidden, parse, parseBattle, colorFromCss, solveFishing, decide, AnomalyRoute, validateRules, canReturnFromSale, huntZones, huntSafety, huntLevels, dangerOf, randomHuntZones };

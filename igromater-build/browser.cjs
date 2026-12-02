'use strict';

const { colorFromCss, norm } = require('./engine.cjs');

// Runs against the rendered page. No game endpoints or account data are accessed directly.
function readScreen() {
  const keys = document.getElementById('game-kb');
  const all = 'button, [role="button"], [role="tab"], a[href]';
  const visible = el => el.getClientRects().length > 0 && getComputedStyle(el).visibility === 'visible';
  const onscreen = el => {
    const box = el.getBoundingClientRect();
    return visible(el) && box.bottom > 0 && box.top < innerHeight && box.right > 0 && box.left < innerWidth;
  };
  const path = el => {
    const parts = [];
    while (el && el !== document.body) {
      if (el.id && document.getElementById(el.id) === el) { parts.unshift(`#${CSS.escape(el.id)}`); break; }
      const index = Array.from(el.parentElement.children).indexOf(el) + 1;
      parts.unshift(`${CSS.escape(el.localName)}:nth-child(${index})`);
      el = el.parentElement;
    }
    if (el === document.body) parts.unshift('body');
    return parts.join(' > ');
  };
  const flatten = value => value.replace(/\s+/gu, ' ').trim();
  const iconLabel = el => {
    const rendered = flatten(el.innerText || el.textContent || '');
    const alt = el.querySelector('img[alt]:first-child')?.alt?.trim();
    return alt && !rendered.startsWith(alt) && /^\p{Extended_Pictographic}/u.test(alt) ? `${alt} ${rendered}` : rendered;
  };
  const baseLabel = label => label.replace(/^(?!👣)(?:[\p{Extended_Pictographic}\uFE0F\u200D➕]+|[←➡➝])\s*/u, '').trim();
  const buttonsIn = (root, inline = false) => [...root.querySelectorAll(all)].filter(el => visible(el) && (!inline || onscreen(el))).map(el => {
    const style = getComputedStyle(el);
    const raw = iconLabel(el);
    return { label: inline ? raw : baseLabel(raw), raw, selector: path(el), disabled: Boolean(el.disabled || el.getAttribute('aria-disabled') === 'true'), colors: [style.backgroundColor, style.borderTopColor] };
  }).filter(button => button.label);

  const rawText = document.body.innerText || '';
  const actionIndex = rawText.lastIndexOf('ДЕЙСТВИЯ');
  const history = (actionIndex >= 0 ? rawText.slice(0, actionIndex) : rawText).trim().slice(-10000);
  const latest = history.split(/\n\s*\n/u).at(-1) ?? history;
  const buttons = keys ? buttonsIn(keys) : [];
  const challengeMatch = Array.from(history.matchAll(/Задание:\s*([^\n]+)[\s\S]{0,350}?Время на поимку/giu)).at(-1);
  const fishingBoundary = Array.from(history.matchAll(/Наживки осталось\s*:|Пойман[ао]?\s*:|Сорвалась!/giu)).at(-1);
  let challenge = null;
  let pull = buttons.find(button => button.label === 'Тянуть' && !button.disabled) ?? null;
  if (keys && challengeMatch && challengeMatch.index > (fishingBoundary?.index ?? -1)
      && history.length - challengeMatch.index < 900 && !buttons.some(b => /^Закинуть/u.test(b.label) && !b.disabled)) {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const tasks = [];
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (node.textContent.includes('Задание:') && visible(node.parentElement) && !keys.contains(node.parentElement)) tasks.push(node);
    }
    for (let el = tasks.at(-1)?.parentElement; el && el !== document.body && !el.contains(keys); el = el.parentElement) {
      const options = buttonsIn(el, true).filter(b => !b.disabled);
      if (!options.some(b => baseLabel(b.label) === 'Отпустить')) continue;
      const answers = options.filter(b => baseLabel(b.label) !== 'Отпустить');
      if (answers.length >= 2 && answers.length <= 5) challenge = { question: challengeMatch[1], options: answers };
      break;
    }
  }
  const visibleButtons = buttonsIn(document.body, true);
  const global = visibleButtons.filter(b => !b.disabled);
  if (!pull && !challenge && keys && !buttons.some(b => /^Закинуть/u.test(b.label) && !b.disabled) && /рыб|леск|тянуть/iu.test(history.slice(-420))) {
    const pulls = global.filter(b => baseLabel(b.label) === 'Тянуть');
    if (pulls.length === 1) pull = pulls[0];
  }
  const sale = visibleButtons.filter(b => /^Продать всю рыбу(?:\s*\([^)]+\))?$/iu.test(b.label));
  const game = global.filter(b => baseLabel(b.label) === 'Игра');
  const saleComplete = /рыболовный садок\s+рыба\s+0\s*\/\s*\d+|садок\s*[:\n]?\s*0\s*\/\s*\d+|садок пуст/iu.test(rawText.slice(-3000));
  const errorText = [...document.querySelectorAll('[role="alert"], [role="status"]')]
    .filter(onscreen).map(el => flatten(el.innerText))
    .find(text => /не удалось|ошибка|попробуйте ещ[её] раз/iu.test(text))
    ?? rawText.slice(-400).split('\n').find(text => /Не удалось, попробуйте ещ[её] раз/iu.test(text))?.trim();
  const error = Boolean(errorText);
  const foodShop = {};
  if (location.hash === '#/shop') {
    foodShop.inShop = true;
    foodShop.village = /Торговый хаб\s*[«"]Деревня Новичков[»"]/iu.test(rawText);
    const controls = buttonsIn(document.body);
    const element = control => document.querySelector(control.selector);
    foodShop.returnLink = controls.find(control => control.label === 'Игра' && element(control)?.getAttribute('href') === '#/game');
    const tab = controls.find(control => control.label === 'Расходники' && element(control)?.matches('[role="tab"]'));
    foodShop.supplies = tab && element(tab)?.getAttribute('aria-selected') !== 'true' ? tab : null;
    foodShop.item = controls.find(control => {
      const node = element(control);
      const name = node?.getAttribute('aria-label') || node?.innerText.split('\n')[0].trim();
      return /^Сгущ[её]нка$/iu.test(name ?? '');
    }) ?? null;
    const panel = [...document.querySelectorAll('aside, [role="complementary"]')].find(node =>
      visible(node) && /^Сгущ[её]нка$/iu.test(node.getAttribute('aria-label') ?? ''));
    if (panel) {
      const input = [...panel.querySelectorAll('input')].find(node => visible(node) && node.getAttribute('aria-label') === 'Сколько купить');
      if (input) foodShop.quantity = { label: 'Количество сгущёнки', selector: path(input), value: input.value };
      const stock = (panel.innerText || '').match(/Есть у вас\s*(\d+)\s*шт/iu);
      foodShop.stock = stock ? Number(stock[1]) : null;
      foodShop.buy = buttonsIn(panel).find(control => !control.disabled && /^Купить\s+10\s*шт\./iu.test(control.label)) ?? null;
    }
  } else {
    foodShop.link = global.find(button => button.label === 'Магазин' && document.querySelector(button.selector)?.getAttribute('href') === '#/shop');
    foodShop.menu = global.find(button => button.label === 'Торговля');
  }
  return { history, latest, buttons, challenge, pull, error, errorText, hasKeyboard: Boolean(keys), fishSale: sale.length === 1 && !sale[0].disabled ? sale[0] : null, hasSaleControl: sale.length > 0, saleComplete, gameLink: game.length === 1 ? game[0] : null, foodShop };
}

async function capture(page) {
  const result = await page.evaluate(readScreen);
  for (const button of result.challenge?.options ?? []) {
    button.color = colorFromCss(button.colors[0]) ?? colorFromCss(button.colors[1]);
  }
  // Keep the last several lines even when the browser separates each label with a blank line.
  result.latest = result.history.slice(-1050);
  return result;
}

async function press(page, action, holdMilliseconds) {
  const el = await page.locator(action.button.selector).elementHandle({ timeout: 1000 });
  try {
    const stillMatches = await el.evaluate((node, expected) => {
      const rendered = (node.innerText || node.textContent || '').replace(/\s+/gu, ' ').trim();
      const alt = node.querySelector('img[alt]:first-child')?.alt?.trim();
      return node.isConnected && !node.disabled && node.getAttribute('aria-disabled') !== 'true' && (rendered === expected || `${alt} ${rendered}` === expected);
    }, action.button.raw);
    if (!stillMatches) throw Error(`Кнопка «${norm(action.button.label)}» уже изменилась.`);
    await el.click({ delay: action.hold ? holdMilliseconds : 0, timeout: 2500 });
  } finally {
    await el.dispose();
  }
}

module.exports = { capture, press, readScreen };

'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { chromium } = require('./runtime/playwright-core');
const target = path.join(__dirname, '..', 'Stalker_bot_game_2');
const source = name => fs.readFileSync(path.join(target, name), 'utf8');

async function verify() {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    const game = await browser.newPage();
    const panel = await browser.newPage();
    const memory = { rules: JSON.parse(source('rules.json')) };
    for (const page of [game, panel]) {
      await page.exposeFunction('readStorage', keys => {
        return Object.fromEntries((Array.isArray(keys) ? keys : [keys]).map(key => [key, memory[key]]));
      });
      await page.exposeFunction('writeStorage', values => Object.assign(memory, values));
      await page.evaluate(() => {
        globalThis.chrome = {
          runtime: { id: 'fixture', getManifest: () => globalThis.fixtureManifest, getURL: name => 'chrome-extension://fixture/' + name,
            onMessage: { addListener(fn) { globalThis.receive = message => new Promise(resolve => fn(message, { id: 'fixture' }, resolve)); } } },
          storage: { local: { get: readStorage, set: writeStorage }, onChanged: { addListener() {} } }
        };
      });
    }
    await game.setContent('<p>Локация: Опасные окопы</p><p>Здоровье: 1410/1410</p><p>Сытость: 130/150</p><p>ДЕЙСТВИЯ</p><div id="game-kb"><button id="explore">Исследовать</button><button>Костёр</button></div>');
    await game.locator('#explore').evaluate(button => button.addEventListener('click', () => {
      document.body.dataset.clicked = 'yes';
      button.remove();
    }));
    for (const filename of ['engine.js', 'screen.js', 'runner.js']) await game.addScriptTag({ content: source(filename) });
    let refreshRequests = 0;
    await panel.exposeFunction('sendToGame', message => {
      if (message.type === 'refresh-game') {
        refreshRequests++;
        return { status: { mode: 'chrome', message: 'Обновляю вкладку StalkerBot.' } };
      }
      return game.evaluate(message => receive(message), message);
    });
    await panel.evaluate(() => { chrome.runtime.sendMessage = sendToGame; });
    await panel.setContent(source('panel.html').replace(/<script[^>]*><\/script>/g, '').replace(/<link[^>]*>/g, ''));
    await panel.addStyleTag({ content: source('panel.css') });
    const manifest = JSON.parse(source('manifest.json'));
    await panel.evaluate(value => { globalThis.fixtureManifest = value; }, manifest);
    for (const filename of ['engine.js', 'panel.js']) await panel.addScriptTag({ content: source(filename) });

    await panel.getByText('Готов к запуску', { exact: true }).waitFor();
    assert.equal(await panel.locator('#version').textContent(), 'Версия ' + manifest.version);
    await panel.getByLabel('Тихо', { exact: true }).uncheck();
    assert.equal(await panel.locator('#hunt-zone option').count(), 48);
    assert.equal(await panel.locator('#hunt-zone option[value="Деревня Новичков"]').count(), 0);
    assert.equal(await panel.locator('#hunt-zone option[value="Опасная роща"]').textContent(), 'Опасная роща · Тихо (0,8)');
    const safe = await game.evaluate(() => StalkerEngine.randomHuntZones('Локация: Опасные окопы', ['safe']));
    assert.ok(safe.includes('Тропа на свалку') && !safe.includes('Скрытый дол') && !safe.includes('Старая церковь'));
    assert.ok((await game.evaluate(() => StalkerEngine.randomHuntZones('', ['dangerous']))).includes('Скрытый дол'));
    await panel.getByLabel('Зоны для исследования').selectOption('Опасные окопы');
    await panel.getByRole('button', { name: 'Играть / продолжить' }).click();
    await game.waitForFunction(() => document.body.dataset.clicked === 'yes', {}, { timeout: 12000 });
    await panel.getByRole('button', { name: 'Пауза', exact: true }).click();
    await panel.locator('#mode').filter({ hasText: 'Пауза' }).waitFor();
    assert.ok(memory.journal.some(entry => entry.type === 'click' && entry.button === 'Исследовать'));
    await game.getByRole('button', { name: 'Костёр' }).evaluate(button => {
      button.addEventListener('click', () => {
        const message = document.createElement('p');
        message.textContent = 'Костёр открыт вручную.';
        document.getElementById('game-kb').previousElementSibling.before(message);
      }, { once: true });
    });
    await game.getByRole('button', { name: 'Костёр' }).click();
    for (let attempt = 0; attempt < 30 && !memory.journal.some(entry => entry.type === 'manual-result'); attempt++) {
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    const manual = memory.journal.find(entry => entry.type === 'manual-action');
    assert.equal(manual?.button, 'Костёр');
    assert.ok(memory.journal.some(entry => entry.type === 'manual-result' && entry.observation === manual.observation && entry.text.includes('Костёр открыт вручную.')));
    await game.getByRole('button', { name: 'Костёр' }).evaluate(button => {
      button.addEventListener('click', () => { document.body.dataset.training = 'yes'; }, { once: true });
    });
    await panel.getByRole('region', { name: 'Дообучение' }).getByRole('button', { name: 'Костёр' }).click();
    await panel.getByText('Действие записано в журнал.', { exact: true }).waitFor({ timeout: 5000 });
    assert.equal(await game.locator('body').getAttribute('data-training'), 'yes');
    assert.ok(memory.journal.some(entry => entry.type === 'manual-action' && entry.source === 'panel' && entry.button === 'Костёр'));
    await game.evaluate(() => receive({ type: 'open-panel' }));
    assert.equal(await game.locator('iframe[title="Stalker_bot_game_2"]').count(), 1);
    await game.evaluate(() => receive({ type: 'open-panel' }));
    assert.equal(await game.locator('iframe[title="Stalker_bot_game_2"]').count(), 0);
    await panel.getByRole('button', { name: 'Обновить вкладку' }).click();
    await panel.getByText('Обновляю вкладку StalkerBot.', { exact: true }).waitFor({ timeout: 3000 });
    assert.equal(refreshRequests, 1);
    await game.evaluate(() => {
      document.getElementById('game-kb').innerHTML = '<button>Тянуть</button><button>Уйти</button>';
      document.querySelector('#game-kb button').onclick = event => {
        document.body.dataset.pulled = 'yes';
        event.currentTarget.remove();
      };
    });
    await panel.getByRole('button', { name: 'Играть / продолжить' }).click();
    await game.waitForFunction(() => document.body.dataset.pulled === 'yes', {}, { timeout: 6000 });
    for (let attempt = 0; attempt < 20 && !memory.journal.some(entry => entry.button === 'Тянуть'); attempt++) {
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    const pull = memory.journal.find(entry => entry.type === 'click' && entry.button === 'Тянуть');
    assert.ok(pull?.millisecondsAfterReading >= 1000 && pull.millisecondsAfterReading < 2500);
    console.log('Проверены панель, запуск, пауза, нажатие, журнал и открытие резервной панели.');
  } finally {
    await browser.close();
  }
}
verify().catch(error => { console.error(error.message); process.exitCode = 1; });

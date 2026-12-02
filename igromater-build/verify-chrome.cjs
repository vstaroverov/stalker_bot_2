'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('./runtime/playwright-core');
const { openBridge, extensionOrigin, loopbackPort } = require('./chrome-bridge.cjs');
const manifest = require('./chrome-extension/manifest.json');
const key = Buffer.from(manifest.key, 'base64');
const id = crypto.createHash('sha256').update(key).digest('hex').slice(0, 32).replace(/./gu, digit => String.fromCharCode(97 + parseInt(digit, 16)));
assert.equal(`chrome-extension://${id}`, extensionOrigin);

async function run() {
  const bridge = openBridge();
  await bridge.started;
  const exchange = (body, origin = extensionOrigin) => fetch(`http://127.0.0.1:${loopbackPort}/exchange`, {
    method: 'POST', headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ tab: 1, document: 'fixture-document', url: 'https://stalkerbot.ru/miniapp/', active: true, ...body }),
  });
  let browser;
  try {
    assert.equal((await exchange({}, 'https://stalkerbot.ru')).status, 403);
    assert.equal((await exchange({ url: 'https://example.com/miniapp/' })).status, 403);
    assert.equal(bridge.connected(), false);
    browser = await chromium.launch({ channel: 'chrome', headless: true });
    const page = await browser.newPage();
    await page.setContent('<main><div id="game-kb"><button id="where">Север</button><button id="hold">Выйти из аномалии</button></div></main>');
    await page.evaluate(() => {
      document.getElementById('where').onclick = () => { document.body.dataset.pressed = 'Север'; };
      const hold = document.getElementById('hold');
      let began;
      hold.onpointerdown = () => { began = performance.now(); };
      hold.onpointerup = () => { hold.dataset.elapsed = Math.round(performance.now() - began); };
    });
    await page.exposeFunction('mockChromeExchange', async message => (await exchange({ result: message.result })).json());
    await page.evaluate(() => { window.chrome = { runtime: { sendMessage: window.mockChromeExchange } }; });
    for (const script of ['screen.js', 'game.js']) {
      await page.addScriptTag({ content: fs.readFileSync(path.join(__dirname, 'chrome-extension', script), 'utf8') });
    }
    await new Promise(resolve => setTimeout(resolve, 350));
    assert.equal(bridge.connected(), true);
    const snapshot = await bridge.evaluate();
    assert.equal(snapshot.buttons[0].label, 'Север');
    const pending = bridge.evaluate();
    assert.equal((await (await exchange({ tab: 2 })).json()).command, null);
    assert.equal((await (await exchange({ document: 'different-document' })).json()).command, null);
    await pending;
    await bridge.press({ button: snapshot.buttons[0] }, 1500);
    assert.equal(await page.locator('body').getAttribute('data-pressed'), 'Север');
    await bridge.press({ button: snapshot.buttons[1], hold: true }, 1500);
    assert.ok(Number(await page.locator('#hold').getAttribute('data-elapsed')) >= 1400);
    await page.locator('#game-kb').evaluate(el => { el.hidden = true; });
    assert.deepEqual((await bridge.evaluate()).buttons, []);
    await page.locator('#game-kb').evaluate(el => {
      el.hidden = false;
      el.querySelector('#where').textContent = 'Запад';
    });
    assert.equal((await bridge.evaluate()).buttons[0].label, 'Запад');
    await page.close();
    const now = Date.now;
    try {
      Date.now = () => now() + 7000;
      assert.equal(bridge.connected(), false);
      await exchange({ tab: 2 });
      assert.equal(bridge.connected(), false);
      await exchange({ document: 'replacement-document', active: false });
      assert.equal(bridge.connected(), true);
    } finally { Date.now = now; }
    console.log('Chrome: чтение после пустого экрана и переподключение к тому же табу прошли проверку.');
  } finally {
    if (browser) await browser.close();
    await bridge.close();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });

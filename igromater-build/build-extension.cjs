'use strict';
const fs = require('node:fs');
const path = require('node:path');
const source = __dirname;
const target = path.join(source, '..', 'Stalker_bot_game_2');
const read = name => fs.readFileSync(path.join(source, name), 'utf8').replace(/\r\n/g, '\n');
const write = (name, value) => fs.writeFileSync(path.join(target, name), value);
function between(text, first, last) {
  const begin = text.indexOf(first);
  const end = text.indexOf(last, begin);
  if (begin < 0 || end < 0) throw Error('Не найден фрагмент: ' + first);
  return text.slice(begin, end);
}
function replace(text, old, value) {
  if (!text.includes(old)) throw Error('Не найдена строка: ' + old);
  return text.replace(old, value);
}

const engine = read('engine.cjs');
write('engine.js', replace(engine, 'module.exports =', 'globalThis.StalkerEngine ='));
write('rules.json', read('rules.json'));
write('screen.js', read('chrome-extension/screen.js'));
const press = between(read('chrome-extension/game.js'), '  function resolveButton', '  async function poll()');
const desktop = read('main.cjs');
let runner = between(desktop, 'function freshMemory', '\nrun().catch');
runner = replace(runner, "  writeStatus('chrome', 'Жду вкладку StalkerBot в Chrome и подключение расширения.');\n  const page = openBridge();\n  await page.started;\n  try {", "  writeStatus('ready', 'Вкладка StalkerBot подключена.');");
runner = replace(runner, "      if (Date.now() - fs.statSync(path.join(control, 'heartbeat')).mtimeMs > 12000) return;\n", '');
runner = replace(runner, '    while (true) {', '    while (true) {\n      if (!chrome.runtime.id) return;');
runner = replace(runner, "            rules = validateRules(JSON.parse(fs.readFileSync(path.join(root, 'rules.json'), 'utf8').replace(/^\\uFEFF/u, '')));", '            rules = await loadRules();');
runner = replace(runner, "            log('start', 'Правила загружены из rules.json.', screen);", "            writeStatus('running', 'Игра запущена.', screen);\n            log('start', 'Игровые правила загружены.', screen);");
runner = replace(runner, '  } finally {\n    await page.close().catch(() => {});\n  }\n}', '}');
runner = runner.replaceAll('Текущая вкладка Chrome подключена', 'Вкладка StalkerBot подключена')
  .replaceAll(' в Chrome', ' в Яндекс Браузере').replace('расширения Chrome.', 'вкладки игры.');
write('runner.js', "'use strict';\n(() => {\nconst defaultRules = " + JSON.stringify(JSON.parse(read('rules.json').replace(/^\uFEFF/u, ''))) + ';\n' + read('extension-runtime.js') + '\n' + press + '\n' +
  between(desktop, 'function gameExcerpt', 'function log(') + runner +
  "\nrun().catch(error => writeStatus('closed', error.message));\n})();\n");

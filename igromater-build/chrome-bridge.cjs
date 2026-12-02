'use strict';

const http = require('node:http');
const { randomUUID } = require('node:crypto');
const extensionOrigin = 'chrome-extension://hmnjnafpkfibohjanakigjdpbkhhimbe';
const loopbackPort = 18764;

function openBridge() {
  let tab;
  let tabId;
  let item;
  let heartbeat = 0;
  let closed = false;
  const connected = () => tab !== undefined && Date.now() - heartbeat < 6500;

  const server = http.createServer(async (request, response) => {
    const approve = request.headers.origin === extensionOrigin && request.url === '/exchange';
    if (!approve) { response.writeHead(403).end(); return; }
    response.setHeader('Access-Control-Allow-Origin', extensionOrigin);
    response.setHeader('Vary', 'Origin');
    if (request.method === 'OPTIONS') {
      response.setHeader('Access-Control-Allow-Methods', 'POST');
      response.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      if (request.headers['access-control-request-private-network'] === 'true') response.setHeader('Access-Control-Allow-Private-Network', 'true');
      response.writeHead(204).end();
      return;
    }
    if (request.method !== 'POST' || request.headers['content-type'] !== 'application/json') { response.writeHead(405).end(); return; }
    try {
      let bytes = 0;
      const chunks = [];
      for await (const chunk of request) {
        bytes += chunk.length;
        if (bytes > 128 * 1024) { response.writeHead(413).end(); return; }
        chunks.push(chunk);
      }
      const message = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const url = new URL(message.url);
      if (url.origin !== 'https://stalkerbot.ru' || url.pathname.replace(/\/$/u, '') !== '/miniapp' || !Number.isInteger(message.tab) || typeof message.document !== 'string' || !message.document) { response.writeHead(403).end(); return; }
      const binding = `${message.tab}:${message.document}`;
      if (tab === undefined ? message.active : message.tab === tabId && !item && !connected()) {
        tab = binding;
        tabId = message.tab;
      }
      let command = null;
      if (tab === binding) {
        heartbeat = Date.now();
        if (item && message.result?.id === item.command.id && item.delivered) {
          const done = item;
          item = undefined;
          clearTimeout(done.timer);
          if (message.result.error) done.reject(Error(message.result.error));
          else done.resolve(message.result.value);
        }
        if (item && !item.delivered) { item.delivered = true; command = item.command; }
      }
      response.setHeader('Content-Type', 'application/json');
      response.setHeader('Cache-Control', 'no-store');
      response.end(JSON.stringify({ command }));
    } catch { if (!response.headersSent) response.writeHead(400).end(); }
  });

  const started = new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(loopbackPort, '127.0.0.1', resolve);
  });
  const call = (type, payload) => {
    if (closed || !connected()) return Promise.reject(Error('Вкладка StalkerBot в Chrome не подключена.'));
    if (item) return Promise.reject(Error('В Chrome уже выполняется предыдущая команда.'));
    return new Promise((resolve, reject) => {
      const command = { id: randomUUID(), type, ...payload };
      const timer = setTimeout(() => {
        item = undefined;
        reject(Error('Вкладка Chrome не подтвердила действие. Проверьте игру перед продолжением.'));
      }, 5500);
      item = { command, timer, resolve, reject, delivered: false };
    });
  };
  return {
    started,
    connected,
    evaluate: () => call('read'),
    press: (action, holdMs) => call('press', { button: { label: action.button.label, raw: action.button.raw, selector: action.button.selector }, holdMs: action.hold ? holdMs : 0 }),
    bringToFront: () => call('show'),
    async close() {
      closed = true;
      if (item) { clearTimeout(item.timer); item.reject(Error('Игроматер закрыт.')); item = undefined; }
      await new Promise(resolve => server.close(resolve));
    },
  };
}

module.exports = { openBridge, extensionOrigin, loopbackPort };

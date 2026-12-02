'use strict';

(() => {
  let result;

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

  async function poll() {
    let interval = 150;
    try {
      const response = await chrome.runtime.sendMessage({ type: 'exchange', visible: document.visibilityState === 'visible', result });
      if (response?.offline || !response) interval = 900;
      else result = undefined;
      const command = response?.command;
      if (command) {
        const { id } = command;
        try {
          let value;
          if (command.type === 'read') value = readScreen();
          else if (command.type === 'press') value = await press(command.button, command.holdMs);
          else if (command.type === 'show') value = true;
          else throw Error('Неизвестная команда.');
          result = { id, value };
          interval = 0;
        } catch (error) { result = { id, error: error.message }; }
      }
    } catch { interval = 1000; }
    setTimeout(poll, interval);
  }

  poll();
})();

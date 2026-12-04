import { expect, test } from '@playwright/test';
import { createValikServer } from '../../server.mjs';
import { signedTelegram, TEST_TOKEN } from '../fixtures/sign-telegram.mjs';

const roundTimeout = 28_000;

async function press(page, type, xFraction = .5) {
  await page.locator('#press').evaluate((canvas, { type, xFraction }) => {
    const rect = canvas.getBoundingClientRect();
    canvas.dispatchEvent(new PointerEvent(type, {
      bubbles: true, cancelable: true, pointerId: 7, isPrimary: true, pointerType: 'touch',
      buttons: type === 'pointerup' ? 0 : 1,
      clientX: rect.left + rect.width * xFraction, clientY: rect.top + rect.height * .6
    }));
  }, { type, xFraction });
}

test('prints, exports, shares a seed and rematches in one click', async ({ page }) => {
  test.setTimeout(45_000);
  await page.goto('/?edition=22334400');
  await page.bringToFront();
  await expect(page.getByRole('heading', { name: 'Веди валик за меткой.' })).toBeVisible();
  const original = await page.locator('#edition-code').textContent();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(await page.evaluate(() => innerWidth));
  await press(page, 'pointerdown');
  await expect(page.locator('body')).toHaveAttribute('data-state', 'playing');
  await expect(page.locator('body')).toHaveAttribute('data-state', 'result', { timeout: roundTimeout });
  await expect(page.locator('#impression')).toHaveCSS('animation-duration', '0s');
  expect(Number(await page.locator('#score').textContent())).toBeGreaterThan(10);
  expect(await page.locator('#impression').getAttribute('src')).toMatch(/^data:image\/png/);
  await expect(page.getByRole('link', { name: /Скачать PNG/ })).toHaveAttribute('download', 'valik-22334400.png');
  await page.getByRole('button', { name: /Поделиться демо/ }).click();
  const invite = new URL(await page.locator('#share-url').inputValue());
  expect(invite.searchParams.get('edition')).toBe('22334400');
  expect(invite.searchParams.get('score')).toMatch(/^\d+$/);
  await page.getByRole('button', { name: /Повторить тираж/ }).click();
  await expect(page.locator('body')).toHaveAttribute('data-state', 'playing');
  await expect(page.locator('#edition-code')).toHaveText(original);
  await page.goto(invite.href);
  await expect(page.locator('#intro-tag')).toHaveText('Повтор из веб-демо');
  await expect(page.locator('#edition-code')).toHaveText(original);
});

test('stops sampling while hidden and resumes only on demand', async ({ page }) => {
  await page.goto('/classic.html');
  await page.getByRole('button', { name: 'Начать печать' }).click();
  await expect(page.locator('#machine-state')).toHaveText('Прижми валик');
  await expect(page.getByRole('progressbar')).toHaveAccessibleName('Ход листа');
  await press(page, 'pointerdown');
  await expect(page.locator('#machine-state')).toHaveText('Валик прижат');
  await press(page, 'pointerup');
  await expect(page.locator('#machine-state')).toHaveText('Прижми валик');
  await press(page, 'pointerdown');
  await expect.poll(async () => Number(await page.locator('#progress').getAttribute('aria-valuenow'))).toBeGreaterThan(1);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(page.getByText('Пауза', { exact: true }).last()).toBeVisible();
  const old = await page.locator('#progress').getAttribute('aria-valuenow');
  await page.waitForTimeout(250);
  await expect(page.locator('#progress')).toHaveAttribute('aria-valuenow', old);
  await page.evaluate(() => { delete document.hidden; document.dispatchEvent(new Event('visibilitychange')); });
  await expect(page.getByRole('button', { name: 'Продолжить' })).toBeVisible();
  const resumedStatus = await page.getByRole('button', { name: 'Продолжить' }).evaluate((button) => {
    button.click();
    return document.getElementById('machine-state').textContent;
  });
  expect(resumedStatus).toBe('Прижми валик');
  await expect.poll(async () => Number(await page.locator('#progress').getAttribute('aria-valuenow'))).toBeGreaterThan(Number(old));
});

test('loads the Telegram edition, respects safe insets and uses the server comparison', async ({ page }) => {
  test.setTimeout(45_000);
  await page.route('**/game/runtime.js', (route) => route.fulfill({ contentType: 'text/javascript', body: "export const transport = 'serverless';" }));
  const code = 'p_aaaa0000aaaa0000aaaa0000';
  await page.addInitScript(({ code }) => {
    const events = new Map();
    const calls = [];
    window.valikTest = { events, calls };
    window.Telegram = { WebApp: {
      initData: 'browser-test', initDataUnsafe: { start_param: code },
      safeAreaInset: { top: 21, bottom: 11, left: 3, right: 4 },
      contentSafeAreaInset: { top: 29, bottom: 31, left: 2, right: 3 },
      onEvent(name, action) { events.set(name, action); },
      Serverless: { call(_endpoint, input, cb) {
        calls.push(input);
        const outputs = {
          lookup: { seed: '1122aabb', ownerScore: 77, own: false },
          open: { runId: '000000000000000000000001' },
          finish: { runId: '000000000000000000000001', score: 53, comparison: { ownerScore: 77 } },
          share: { url: `https://t.me/PaintRollerBot?startapp=${code}`, code }
        };
        queueMicrotask(() => cb(null, outputs[input.action]));
      } }
    } };
  }, { code });
  await page.goto('/');
  await expect(page).toHaveURL(/\/classic\.html$/);
  await page.bringToFront();
  await expect(page.getByText('Один тираж на двоих')).toBeVisible();
  await expect(page.locator('#edition-code')).toHaveText('Лист AABB');
  await expect(page.locator('body')).toHaveCSS('padding-top', '50px');
  await expect(page.locator('body')).toHaveCSS('padding-bottom', '42px');
  await page.getByRole('button', { name: 'Начать печать' }).click();
  await page.evaluate(() => window.valikTest.events.get('deactivated')());
  await expect(page.getByRole('button', { name: 'Продолжить' })).toBeVisible();
  await page.evaluate(() => window.valikTest.events.get('activated')());
  await page.getByRole('button', { name: 'Продолжить' }).click();
  await press(page, 'pointerdown');
  await expect(page.locator('body')).toHaveAttribute('data-state', 'result', { timeout: roundTimeout });
  await expect(page.getByText('Автор вызова 77 · у тебя 53')).toBeVisible();
  await expect(page.locator('#score')).toHaveText('53');
  await page.getByRole('button', { name: /Вызвать друга/ }).click();
  await expect(page.locator('#share-url')).toHaveValue(`https://t.me/PaintRollerBot?startapp=${code}`);
  expect(await page.evaluate(() => window.valikTest.calls.find((input) => input.action === 'open'))).toEqual({ action: 'open', seed: '1122aabb' });
});

test('shares a plainly marked web demo inside Telegram without making a signed request', async ({ page }) => {
  test.setTimeout(45_000);
  await page.addInitScript(() => {
    window.fixtureServerlessCalls = 0;
    window.Telegram = { WebApp: {
      initData: 'fixture-only', initDataUnsafe: { start_param: 'p_aaaa0000aaaa0000aaaa0000' },
      openTelegramLink(url) { window.fixtureShareUrl = url; },
      Serverless: { call(_endpoint, _input, callback) {
        window.fixtureServerlessCalls++;
        queueMicrotask(() => callback({ message: 'Should not be called for a demo' }));
      } }
    } };
  });
  const requests = [];
  page.on('request', (request) => { if (new URL(request.url()).pathname === '/api/action') requests.push(request.method()); });
  await page.goto('/?edition=22334400');
  await page.bringToFront();
  await expect(page.getByRole('button', { name: 'Начать печать' })).toBeEnabled();
  await press(page, 'pointerdown');
  await expect(page.locator('body')).toHaveAttribute('data-state', 'result', { timeout: roundTimeout });
  await page.getByRole('button', { name: /Поделиться демо/ }).click();
  await expect(page.getByLabel('Ссылка на тираж в веб-демо')).toBeVisible();
  const link = new URL(await page.locator('#share-url').inputValue());
  expect(link.origin).toBe(new URL(page.url()).origin);
  expect(link.searchParams.get('edition')).toBe('22334400');
  expect(link.searchParams.get('score')).toMatch(/^\d+$/);
  await page.getByRole('button', { name: 'Отправить' }).click();
  const sent = new URL(await page.evaluate(() => window.fixtureShareUrl));
  expect(sent.searchParams.get('url')).toBe(link.href);
  expect(await page.evaluate(() => window.fixtureServerlessCalls)).toBe(0);
  expect(requests).toEqual([]);
});

test('passes an invite between two signed players through the real Node endpoint', async ({ page, browser }) => {
  test.setTimeout(75_000);
  const server = createValikServer({ token: TEST_TOKEN });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}/`;
  const author = signedTelegram(4001);
  let guest;
  try {
    const calls = [];
    page.on('request', (request) => {
      if (new URL(request.url()).pathname === '/api/action') calls.push(request.postDataJSON());
    });
    await page.addInitScript((initData) => { window.Telegram = { WebApp: { initData } }; }, author);
    await page.goto(base + 'classic.html');
    await page.bringToFront();
    await expect(page.getByRole('button', { name: 'Начать печать' })).toBeEnabled();
    await press(page, 'pointerdown');
    await expect(page.locator('body')).toHaveAttribute('data-state', 'result', { timeout: roundTimeout });
    await page.getByRole('button', { name: /Вызвать друга/ }).click();
    await expect(page.getByLabel('Ссылка на вызов в Telegram')).toBeVisible();
    const link = new URL(await page.locator('#share-url').inputValue());
    expect(link.hostname).toBe('t.me');
    const start = link.searchParams.get('startapp');
    expect(start).toMatch(/^p_[a-f0-9]{24}$/);
    const ownerScore = Number(await page.locator('#score').textContent());
    expect(calls.map(({ action }) => action)).toEqual(['open', 'finish', 'share']);
    expect(calls[0]).toEqual({ initData: author, action: 'open', data: { seed: '50415042' } });

    guest = await browser.newPage({ viewport: page.viewportSize() ?? undefined });
    await guest.addInitScript(({ initData, start }) => {
      window.Telegram = { WebApp: { initData, initDataUnsafe: { start_param: start } } };
    }, { initData: signedTelegram(4002, { start }), start });
    await guest.goto(base);
    await guest.bringToFront();
    await expect(guest.getByText('Один тираж на двоих')).toBeVisible();
    await expect(guest.locator('#edition-code')).toHaveText(await page.locator('#edition-code').textContent());
    await press(guest, 'pointerdown', .55);
    await expect(guest.locator('body')).toHaveAttribute('data-state', 'result', { timeout: roundTimeout });
    await expect(guest.locator('#comparison')).toHaveText(new RegExp(`^Автор вызова ${ownerScore} · у тебя [0-9]+$`));
    const friendScore = Number(await guest.locator('#score').textContent());
    await page.bringToFront();
    await page.getByRole('button', { name: 'Проверить ответ' }).click();
    await expect(page.locator('#comparison')).toHaveText(`У тебя ${ownerScore} · ответ друга ${friendScore}`);
  } finally {
    await guest?.close();
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test('gives clean-streak feedback only for a matching held stroke', async ({ page }) => {
  await page.goto('/?edition=50415042');
  await page.bringToFront();
  const feedback = await page.locator('#press').evaluate(async (canvas) => {
    const { createEdition, targetAt } = await import('./game/engine.js');
    const edition = createEdition('50415042');
    const rect = canvas.getBoundingClientRect();
    const dispatch = (type, fraction) => canvas.dispatchEvent(new PointerEvent(type, {
      bubbles: true, cancelable: true, pointerId: 7, isPrimary: true, pointerType: 'touch', buttons: 1,
      clientX: rect.left + rect.width * fraction, clientY: rect.top + rect.height * .6
    }));
    dispatch('pointerdown', .1);
    const position = () => Number(document.getElementById('progress').getAttribute('aria-valuenow'));
    while (position() < 15 && document.body.dataset.state === 'playing') {
      if (document.body.hasAttribute('data-clean')) return 'spill';
      await new Promise(requestAnimationFrame);
    }
    while (document.body.dataset.state === 'playing') {
      dispatch('pointermove', .1 + .8 * targetAt(edition, Math.floor(position() * 1.2) + 1));
      if (document.body.hasAttribute('data-clean')) return document.getElementById('machine-state').textContent;
      await new Promise(requestAnimationFrame);
    }
    return 'none';
  });
  expect(feedback).toBe('Чистая проводка');
});

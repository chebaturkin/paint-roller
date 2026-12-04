import { expect, test } from '@playwright/test';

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
  await page.goto('/?edition=22334400');
  await expect(page.getByRole('heading', { name: 'Веди валик за меткой.' })).toBeVisible();
  const original = await page.locator('#edition-code').textContent();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(await page.evaluate(() => innerWidth));
  await press(page, 'pointerdown');
  await expect(page.locator('body')).toHaveAttribute('data-state', 'playing');
  await expect(page.getByRole('heading', { name: 'Оттиск готов.' })).toBeVisible({ timeout: 17_000 });
  expect(Number(await page.locator('#score').textContent())).toBeGreaterThan(10);
  expect(await page.locator('#impression').getAttribute('src')).toMatch(/^data:image\/png/);
  await expect(page.getByRole('link', { name: /Скачать PNG/ })).toHaveAttribute('download', 'valik-22334400.png');
  await page.getByRole('button', { name: /Вызвать друга/ }).click();
  const invite = new URL(await page.locator('#share-url').inputValue());
  expect(invite.searchParams.get('edition')).toBe('22334400');
  expect(invite.searchParams.get('score')).toMatch(/^\d+$/);
  await page.getByRole('button', { name: /Повторить тираж/ }).click();
  await expect(page.locator('body')).toHaveAttribute('data-state', 'playing');
  await expect(page.locator('#edition-code')).toHaveText(original);
});

test('stops sampling while hidden and resumes only on demand', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Начать печать' }).click();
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
  await page.getByRole('button', { name: 'Продолжить' }).click();
  await expect.poll(async () => Number(await page.locator('#progress').getAttribute('aria-valuenow'))).toBeGreaterThan(Number(old));
});

test('loads the Telegram edition, respects safe insets and uses the server comparison', async ({ page }) => {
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
  await expect(page.getByText('Автор вызова 77 · у тебя 53')).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: /Вызвать друга/ }).click();
  await expect(page.locator('#share-url')).toHaveValue(`https://t.me/PaintRollerBot?startapp=${code}`);
  expect(await page.evaluate(() => window.valikTest.calls.find((input) => input.action === 'open'))).toEqual({ action: 'open', seed: '1122aabb' });
});

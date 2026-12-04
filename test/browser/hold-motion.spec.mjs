import { expect, test } from '@playwright/test';

test('the roller follows the held print, cancels cleanly and reveals the third impression', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.addInitScript(() => {
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (frames, options) {
      const animation = animate.call(this, frames, options);
      if (this.id === 'print-lift') {
        animation.pause();
        animation.currentTime = 90;
      }
      return animation;
    };
    window.motionImpacts = [];
    window.Telegram = { WebApp: {
      initData: 'motion-fixture',
      HapticFeedback: { impactOccurred: intensity => window.motionImpacts.push(intensity) }
    } };
  });
  const start = Date.UTC(2026, 2, 30, 12);
  await page.clock.install({ time: start });
  await page.goto('/');
  await page.clock.pauseAt(start + 60_000);

  const canvas = page.locator('#surface');
  const roller = page.locator('#press-roller');
  const lift = page.locator('#print-lift');
  const haptics = page.getByRole('button', { name: 'Вибрация' });
  if (await haptics.getAttribute('aria-pressed') === 'false') await haptics.click();
  await canvas.focus();
  await page.keyboard.down('Space');
  await expect(roller).toBeVisible();
  const first = await roller.boundingBox();
  await page.clock.runFor(280);
  const expanded = await roller.boundingBox();
  expect(expanded.width).toBeGreaterThan(first.width);
  expect(expanded.y).toBeGreaterThan(first.y);
  await page.keyboard.press('Escape');
  await page.keyboard.up('Space');
  await expect(canvas).toHaveAttribute('data-count', '0');
  await page.clock.runFor(250);
  await expect(roller).toBeHidden();

  for (const wait of [170, 230, 300]) {
    await page.keyboard.down('Space');
    await page.clock.runFor(wait);
    await page.keyboard.up('Space');
  }
  await expect(canvas).toHaveAttribute('data-count', '3');
  expect(await page.evaluate(() => window.motionImpacts)).toEqual(['light', 'light', 'medium']);
  await expect(lift).toBeVisible();
  await expect(page.locator('#retry')).toBeVisible();
  await page.locator('#retry').click();
  await expect(canvas).toHaveAttribute('data-count', '0');
  await expect(lift).toBeHidden();

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await canvas.focus();
  await page.keyboard.down('Space');
  await expect(roller).toBeHidden();
  await page.clock.runFor(160);
  await page.keyboard.up('Space');
  await expect(canvas).toHaveAttribute('data-count', '1');
  expect(await page.evaluate(() => window.motionImpacts)).toHaveLength(3);
});

test('ordinary motion keeps the latest panel and offers a visible share fallback', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async () => { throw new DOMException('Denied', 'NotAllowedError'); } }
    });
    Object.defineProperty(navigator, 'share', {
      value: async () => { throw new DOMException('Unavailable', 'NotSupportedError'); }
    });
  });
  await page.goto('/');
  await page.evaluate(() => {
    for (const name of ['daily', 'collection', 'campaign', 'daily', 'play']) {
      document.querySelector(`[data-panel="${name}"]`).click();
    }
  });
  await expect(page.locator('main > section:not([hidden]):not([inert])')).toHaveCount(1);
  await expect(page.locator('main > section[data-leaving]')).toHaveCount(0);
  await expect(page.locator('[data-panel="play"]')).toHaveAttribute('aria-current', 'page');

  await page.locator('#surface').focus();
  for (let count = 0; count < 3; count++) await page.keyboard.press('Space');
  await page.locator('#challenge').click();
  await page.locator('#copy-share').click();
  await expect(page.locator('#share-status')).toHaveText('Скопируй выделенную ссылку.');
  await expect(page.locator('#share-url')).toBeFocused();
  await page.locator('#send-share').click();
  await expect(page.locator('#share-url')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('#share-panel')).toBeHidden();
  await expect(page.locator('#challenge')).toBeFocused();
});

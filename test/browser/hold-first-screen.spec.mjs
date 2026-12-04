import { expect, test } from '@playwright/test';

test('compact print starts at the sheet and opens secondary sections through one control', async ({ page }) => {
  await page.goto('/');
  const surface = page.locator('#surface');
  const more = page.getByRole('button', { name: 'Режимы' });
  const nav = page.getByRole('navigation', { name: 'Разделы игры' });
  const title = page.getByRole('heading', { name: 'Три круга', exact: true });
  if (page.viewportSize().width >= 800) {
    await expect(nav).toBeVisible();
    await expect(page.locator('.wordmark')).toBeVisible();
    await expect(more).toBeHidden();
    return;
  }
  await expect(page.locator('.wordmark')).toBeHidden();
  await expect(nav).toBeHidden();
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByRole('button', { name: 'Звук' })).toBeVisible();

  const [ink, hint, heading, disclosure] = await Promise.all([
    surface.boundingBox(), page.getByText('Прижми и отпусти', { exact: true }).boundingBox(),
    title.boundingBox(), more.boundingBox()
  ]);
  expect(heading.y).toBeLessThan(80);
  expect(hint.y + hint.height).toBeLessThan(ink.y);
  expect(ink.y + ink.height).toBeLessThan(disclosure.y);
  if (page.viewportSize().width === 320) {
    expect(ink.y).toBeLessThanOrEqual(177);
    expect(ink.y + ink.height).toBeLessThanOrEqual(459);
  }
  await expect(page.locator('.paper-bed')).toHaveCSS('border-radius', '26px');
  await expect(surface).toHaveCSS('border-radius', '20px');

  await page.keyboard.press('Tab');
  await expect(surface).toBeFocused();
  await page.keyboard.press('Space');
  await expect(surface).toHaveAttribute('data-count', '1');

  await more.focus();
  await page.keyboard.press('Enter');
  await expect(nav).toBeVisible();
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  await expect(nav.getByRole('button', { name: 'Уровни' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(nav).toBeHidden();
  await expect(more).toBeFocused();
  await more.click();
  await nav.getByRole('button', { name: 'Уровни' }).click();
  await expect(page.getByRole('heading', { name: 'Уровни' })).toBeFocused();
  await expect(nav).toBeHidden();
  await page.getByRole('button', { name: 'К листу' }).click();
  await expect(surface).toBeFocused();
  await expect(surface).toHaveAttribute('data-count', '1');

  await page.keyboard.press('Space');
  await page.keyboard.press('Space');
  await page.getByRole('button', { name: 'Вызвать друга' }).click();
  await expect(page.locator('#share-panel')).toBeVisible();
  await more.click();
  await page.keyboard.press('Escape');
  await expect(nav).toBeHidden();
  await expect(more).toBeFocused();
  await expect(page.locator('#share-panel')).toBeVisible();
});

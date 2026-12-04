import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { expect, test } from '@playwright/test';
import { createValikServer } from '../../server.mjs';
import { signedTelegram, TEST_TOKEN } from '../fixtures/sign-telegram.mjs';

const precise = [[285, 340, 380], [695, 350, 460], [494, 690, 440]];
const corners = [[10, 10, 450], [980, 35, 560], [950, 970, 610]];
const campaign = [
  precise,
  [[280, 720, 297], [500, 500, 361], [720, 280, 438]],
  [[320, 536, 414], [516, 469, 415], [696, 386, 466]],
  [[495, 273, 306], [255, 642, 340], [743, 632, 406]],
  [[303, 590, 454], [493, 371, 457], [699, 530, 432]],
  [[240, 273, 430], [735, 304, 411], [622, 715, 761]]
];

async function openSection(page, name) {
  const modes = page.getByRole('button', { name: 'Режимы', exact: true });
  if (await modes.isVisible() && await modes.getAttribute('aria-expanded') === 'false') await modes.click();
  await page.getByRole('navigation', { name: 'Разделы игры' }).getByRole('button', { name, exact: true }).click();
}

async function state(page, phase, count) {
  await expect(page.locator('#surface')).toHaveAttribute('data-phase', phase);
  if (count != null) await expect(page.locator('#press-progress')).toHaveJSProperty('value', count);
}

async function pointer(page, type, x, y) {
  await page.locator('#surface').evaluate((surface, point) => {
    const box = surface.getBoundingClientRect();
    surface.dispatchEvent(new PointerEvent(point.type, {
      bubbles: true, cancelable: true, pointerId: 7, isPrimary: true, pointerType: 'touch',
      button: 0, buttons: point.type === 'pointerdown' ? 1 : 0,
      clientX: box.left + box.width * point.x / 1000, clientY: box.top + box.height * point.y / 1000
    }));
  }, { type, x, y });
}

async function manualPrint(page, locations) {
  const manual = page.locator('#manual');
  if (await manual.getAttribute('open') === null) await manual.locator('summary').click();
  for (const [x, y, duration] of locations) {
    await page.locator('#position-x').evaluate((input, value) => { input.value = value; }, x);
    await page.locator('#position-y').evaluate((input, value) => { input.value = value; }, y);
    await page.locator('#pressure').evaluate((input, value) => { input.value = value; }, duration);
    await page.locator('#manual-stamp').click();
  }
  await state(page, 'result', 3);
}

async function pixels(page) {
  return digest(await page.locator('#surface').evaluate(surface => surface.toDataURL('image/png')));
}

const digest = value => createHash('sha256').update(value).digest('hex');

test('three releases produce a saved print, replay the identical PNG and unlock the next level and ink', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const clockStart = Date.UTC(2026, 2, 30, 12);
  await page.clock.install({ time: clockStart });
  await page.goto('/');
  await page.clock.pauseAt(clockStart + 60_000);
  await expect(page.getByRole('heading', { name: 'Три круга' })).toBeVisible();
  await expect(page.locator('#manual')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(await page.evaluate(() => innerWidth));
  await state(page, 'ready', 0);

  const start = await pixels(page);
  await pointer(page, 'pointerdown', ...precise[0]);
  await state(page, 'holding', 0);
  await page.clock.runFor(190);
  expect(await pixels(page)).not.toBe(start);
  await pointer(page, 'pointercancel', ...precise[0]);
  await state(page, 'ready', 0);
  expect(await pixels(page)).toBe(start);

  for (const [index, [x, y, duration]] of precise.entries()) {
    await pointer(page, 'pointerdown', x, y);
    await page.clock.runFor(duration);
    await pointer(page, 'pointerup', x, y);
    await state(page, index === 2 ? 'result' : 'ready', index + 1);
  }
  await expect(page.locator('#medal')).toHaveText('Золото');
  const png = await page.locator('#save-png').getAttribute('href');
  expect(Buffer.from(png.split(',')[1], 'base64').subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  expect(await pixels(page)).toBe(digest(png));
  await page.getByRole('button', { name: 'Разбор', exact: true }).click();
  expect(await pixels(page)).not.toBe(digest(png));
  expect(digest(await page.locator('#save-png').getAttribute('href'))).toBe(digest(png));
  await page.getByRole('button', { name: 'Разбор', exact: true }).click();
  await page.getByRole('button', { name: 'Повтор хода' }).click();
  await state(page, 'replay');
  expect(await pixels(page)).not.toBe(digest(png));
  await page.getByRole('button', { name: 'Следующий прижим' }).click();
  await page.getByRole('button', { name: 'Следующий прижим' }).click();
  expect(await pixels(page)).toBe(digest(png));

  await openSection(page, 'Уровни');
  await expect(page.locator('[data-level=l2]')).toBeEnabled();
  await expect(page.locator('[data-level=l3]')).toBeDisabled();
  await openSection(page, 'Краски');
  await expect(page.locator('[data-palette=vermilion]')).toBeEnabled();
  await expect(page.locator('[data-palette=ochre]')).toBeDisabled();
  await page.locator('[data-palette=vermilion]').click();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Ступени' })).toBeVisible();
  await openSection(page, 'Уровни');
  await page.getByRole('button', { name: 'Последний оттиск' }).click();
  expect(digest(await page.locator('#save-png').getAttribute('href'))).toBe(digest(png));
  await expect(page.locator('#result-title')).toHaveText('Сохранённый оттиск');
  expect(errors).toEqual([]);
});

test('keyboard positioning, daily leaf and the shareable offline challenge point at one print', async ({ page }) => {
  await page.goto('/');
  const surface = page.locator('#surface');
  await surface.focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#input-status')).toContainText('52% слева');
  await page.keyboard.down('Space');
  await state(page, 'holding', 0);
  await page.keyboard.up('Space');
  await state(page, 'ready', 1);

  await openSection(page, 'Сегодня');
  const day = await page.locator('#daily-title').innerText();
  await page.getByRole('button', { name: 'Печатать', exact: true }).click();
  await expect(page.locator('#sheet-kicker')).toContainText('Лист дня');
  const title = await page.locator('#sheet-title').innerText();
  await manualPrint(page, precise);
  await page.getByRole('button', { name: 'Вызвать друга' }).click();
  await expect(page.locator('#share-url')).toHaveValue(/\?print=/);
  const link = new URL(await page.locator('#share-url').inputValue());
  expect(link.searchParams.get('print')).toBeTruthy();
  expect(link.searchParams.has('score')).toBe(false);
  await page.goto(link.href);
  await expect(page.locator('#sheet-title')).toHaveText(title);
  await expect(page.locator('#sheet-kicker')).toContainText('Веб-вызов');
  await state(page, 'ready', 0);
  await expect(page.locator('#print-pair')).toBeHidden();
  await manualPrint(page, corners);
  await expect(page.locator('#comparison')).toContainText('Веб-вызов');
  const pair = page.locator('#print-pair');
  await expect(pair).toBeVisible();
  await expect(pair.locator('img')).toHaveCount(2);
  const [before, own] = await pair.locator('img').evaluateAll(async images => {
    await Promise.all(images.map(image => image.decode()));
    return images.map(image => {
      const sample = document.createElement('canvas');
      sample.width = sample.height = 100;
      const context = sample.getContext('2d');
      context.drawImage(image, 0, 0, 100, 100);
      return { src: image.src, corner: context.getImageData(3, 3, 1, 1).data[0] };
    });
  });
  expect(before.corner).toBeGreaterThan(170);
  expect(own.corner).toBeLessThan(150);
  expect(own.src).toBe(await page.locator('#save-png').getAttribute('href'));
  const align = page.getByRole('button', { name: 'Совместить оттиски' });
  const alignTop = await align.evaluate(element => element.getBoundingClientRect().top + scrollY);
  await align.click();
  expect(await align.evaluate(element => element.getBoundingClientRect().top + scrollY)).toBeCloseTo(alignTop, 0);
  const divider = page.getByRole('slider', { name: 'Граница сравнения' });
  await expect(divider).toBeVisible();
  await divider.press('ArrowRight');
  await expect(divider).toHaveValue('51');
  expect(await pixels(page)).toBe(digest(own.src));
  await openSection(page, 'Сегодня');
  await expect(page.locator('#daily-title')).toHaveText(day);
});

test('Telegram Android opens the same print for PNG download in a browser', async ({ page, browser }) => {
  const mount = await mountPrint();
  const external = await browser.newPage({ acceptDownloads: true });
  try {
    await page.addInitScript(initData => {
      window.Telegram = { WebApp: {
        initData, platform: 'android',
        openLink(url, options) { window.printDownload = { url, options }; }
      } };
    }, signedTelegram(8304));
    await page.goto(mount.url);
    await manualPrint(page, precise);
    const png = await page.locator('#save-png').getAttribute('href');
    await page.getByRole('link', { name: 'Скачать PNG' }).click();
    const opened = await page.evaluate(() => window.printDownload);
    expect(opened).toMatchObject({ options: { try_browser: 'chrome' } });
    const url = new URL(opened.url);
    expect(url.origin + url.pathname).toBe(mount.url);
    expect(url.search).toBe('');

    await external.goto(url.href);
    await state(external, 'result', 3);
    await expect(external.locator('#comparison')).toBeHidden();
    const [download] = await Promise.all([
      external.waitForEvent('download'),
      external.getByRole('link', { name: 'Скачать PNG' }).click()
    ]);
    expect(download.suggestedFilename()).toBe('hold-to-print-l1.png');
    expect(digest(await readFile(await download.path()))).toBe(digest(Buffer.from(png.split(',')[1], 'base64')));
  } finally {
    await external.close();
    await mount.close();
  }
});

test('all six campaign sheets can be finished in sequence and unlock every ink', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/');
  for (const [index, points] of campaign.entries()) {
    await expect(page.locator('#sheet-kicker')).toHaveText(`Лист ${index + 1} из 6`);
    await manualPrint(page, points);
    await expect(page.locator('#medal')).toHaveText('Золото');
    if (index < campaign.length - 1) await page.locator('#next-level').click();
  }
  await expect(page.locator('#next-level')).toBeHidden();
  await openSection(page, 'Краски');
  await expect(page.locator('#collection-status')).toContainText('18 из 18');
  await expect(page.locator('[data-palette=ochre]')).toBeEnabled();
});

test('timed replay grows the same stamps and returns to the saved composition', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.clock.install();
  await page.goto('/');
  await manualPrint(page, precise);
  const png = await page.locator('#save-png').getAttribute('href');
  await page.getByRole('button', { name: 'Повтор хода' }).click();
  await state(page, 'replay');
  await page.clock.runFor(250);
  expect(await pixels(page)).not.toBe(digest(png));
  await page.clock.runFor(4000);
  await state(page, 'result');
  expect(await pixels(page)).toBe(digest(png));
});

test('a later daily print in a second tab keeps the campaign medal already saved by the first', async ({ page }) => {
  const second = await page.context().newPage();
  try {
    await page.goto('/');
    await second.goto('/');
    await manualPrint(page, precise);
    await openSection(second, 'Сегодня');
    await second.getByRole('button', { name: 'Печатать', exact: true }).click();
    await manualPrint(second, corners);
    await second.reload();
    await openSection(second, 'Уровни');
    await expect(second.locator('[data-level=l2]')).toBeEnabled();
    await openSection(second, 'Сегодня');
    await expect(second.locator('#daily-best')).toContainText('из 100');
  } finally {
    await second.close();
  }
});

test('a daily screen left open switches to the new sheet when play starts after midnight UTC', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-03-30T23:59:30Z') });
  await page.goto('/');
  await openSection(page, 'Сегодня');
  await expect(page.locator('#daily-date')).toContainText('30 марта');
  await page.clock.setSystemTime(new Date('2026-03-31T00:00:10Z'));
  await page.getByRole('button', { name: 'Печатать', exact: true }).click();
  await expect(page.locator('#sheet-kicker')).toContainText('31 марта');
});

async function ensureLocalServer() {
  const server = createValikServer({ token: TEST_TOKEN });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { server, url: `http://127.0.0.1:${server.address().port}/` };
}

async function mountPrint(botUsername) {
  const game = createValikServer({ token: TEST_TOKEN, botUsername });
  const prefix = '/print';
  const host = createServer((request, response) => {
    if (!request.url.startsWith(prefix + '/')) return response.writeHead(404).end();
    request.url = request.url.slice(prefix.length);
    game.emit('request', request, response);
  });
  host.once('close', () => game.close());
  await once(host.listen(0, '127.0.0.1'), 'listening');
  return {
    game,
    url: `http://127.0.0.1:${host.address().port}${prefix}/`,
    async close() {
      const closed = once(game, 'close');
      host.close();
      await closed;
    }
  };
}

async function telegramContext(page, player, start, bridge) {
  if (bridge) {
    await page.route('**/game/runtime.js', route => route.fulfill({
      contentType: 'text/javascript', body: "export const transport = 'serverless';"
    }));
  }
  await page.addInitScript(({ initData, start }) => {
    const events = {};
    window.printFixture = { calls: [], events };
    window.Telegram = { WebApp: {
      initData, initDataUnsafe: { start_param: start },
      safeAreaInset: { top: 14, left: 3, right: 3, bottom: 8 },
      contentSafeAreaInset: { top: 20, left: 0, right: 0, bottom: 21 },
      onEvent(name, action) { events[name] = action; },
      Serverless: {
        async call(name, input, callback) {
          window.printFixture.calls.push({ name, input });
          const { action, ...data } = input;
          const response = await fetch('/api/action', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ initData, action, data })
          });
          const body = await response.json();
          if (response.ok) callback(null, body);
          else callback({ parameters: { code: body.code } });
        }
      }
    } };
  }, { initData: signedTelegram(player, { start }), start });
}

test('a shared Node listener serves the game, signed invites and public ranking under /print/', async ({ page, browser }) => {
  const mount = await mountPrint('FixtureHostBot');
  const visitors = await browser.newContext();
  try {
    expect(mount.game.address()).toBeNull();
    const loaded = new Set();
    page.on('response', response => {
      if (response.ok()) loaded.add(new URL(response.url()).pathname);
    });
    await telegramContext(page, 8305);
    await page.goto(mount.url);
    const assets = ['/print/hold.css', '/print/hold/rules.js', '/print/game/runtime.js',
      '/print/assets/manrope-cyrillic-wght-normal.woff2'];
    await expect.poll(() => assets.filter(path => !loaded.has(path))).toEqual([]);
    const latin = new URL('./assets/manrope-latin-wght-normal.woff2', mount.url);
    expect((await page.request.get(latin.href)).ok()).toBe(true);
    const icon = await page.locator('link[rel=icon]').evaluate(link => link.href);
    expect(new URL(icon).pathname).toBe('/print/assets/hold-mark.png');
    expect((await page.request.get(icon)).ok()).toBe(true);

    const todayResponse = page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/api/today'));
    await openSection(page, 'Сегодня');
    const today = await todayResponse;
    expect(new URL(today.url()).pathname).toBe('/print/api/today');
    expect(today.ok()).toBe(true);
    const { sheet } = await today.json();
    await page.locator('#daily-start').click();
    const title = await page.locator('#sheet-title').innerText();
    await manualPrint(page, precise);
    const sentScore = await page.locator('#score').innerText();
    await expect(page.locator('#remote-status')).toContainText('принят в рейтинг');
    await page.locator('#challenge').click();
    await expect(page.locator('#share-url')).toHaveValue(/^https:\/\/t\.me\/FixtureHostBot\?startapp=h_[a-f0-9]{24}$/);
    const code = new URL(await page.locator('#share-url').inputValue()).searchParams.get('startapp');

    const friend = await visitors.newPage();
    await telegramContext(friend, 8306, code);
    await friend.goto(mount.url);
    await expect(friend.locator('#sheet-kicker')).toContainText('Вызов друга');
    await expect(friend.locator('#sheet-title')).toHaveText(title);
    await manualPrint(friend, corners);
    await expect(friend.locator('#comparison')).toContainText('Вызов подтверждён');
    await expect(friend.locator('#print-pair')).toBeVisible();
    await expect(friend.locator('#pair-friend-score')).toHaveText(sentScore);
    await expect(friend.locator('#pair-own-score')).toHaveText(await friend.locator('#score').innerText());

    await page.route('**/print/api/action', route => route.abort());
    await page.keyboard.press('Escape');
    await page.locator('#challenge').click();
    await expect(page.locator('#share-url')).toHaveValue(/^https:\/\/t\.me\/FixtureHostBot\?startapp=h_/);
    await expect(page.getByRole('button', { name: 'Проверить ответ' })).toBeVisible();
    await page.reload();
    await openSection(page, 'Уровни');
    await page.getByRole('button', { name: 'Последний оттиск' }).click();
    await page.locator('#challenge').click();
    await expect(page.locator('#share-url')).toHaveValue(/\/print\/\?print=/);
    const web = await visitors.newPage();
    await web.goto(await page.locator('#share-url').inputValue());
    await expect(web.locator('#sheet-kicker')).toContainText('Веб-вызов');
    await expect(web.locator('#sheet-title')).toHaveText(title);
    await openSection(web, 'Рейтинг');
    await expect(web.locator('#rank-sheet')).toHaveValue(sheet);
    await expect(web.locator('#rank-rows li')).toHaveCount(2);
    expect(mount.game.address()).toBeNull();
  } finally {
    await visitors.close();
    await mount.close();
  }
});

test('a signed invite fixes the sheet, records a friend response and ranks both results', async ({ page, browser }) => {
  const { server, url } = await ensureLocalServer();
  const friendContext = await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true });
  try {
    await telegramContext(page, 8301);
    await page.goto(url);
    await expect(page.locator('html')).toHaveCSS('--telegram-top', '34px');
    await manualPrint(page, precise);
    await expect(page.locator('#remote-status')).toContainText('принят в рейтинг');
    let releaseShare;
    const shareReady = new Promise(resolve => { releaseShare = resolve; });
    await page.route('**/api/action', async route => {
      if (route.request().postDataJSON().action === 'ink.share') await shareReady;
      await route.continue();
    });
    const share = page.getByRole('button', { name: 'Вызвать друга' });
    try {
      await share.focus();
      await page.keyboard.press('Enter');
      await expect(page.locator('#share-status')).toHaveText('Готовим ссылку…', { timeout: 800 });
      await expect(page.locator('#share-status')).toBeVisible();
      await expect(share).toBeFocused();
      await expect(page.locator('#share-url')).toBeHidden();
    } finally { releaseShare(); }
    await expect(page.locator('#share-url')).toHaveValue(/^https:\/\/t\.me\/PaintRollerBot\?startapp=h_/);
    const link = new URL(await page.locator('#share-url').inputValue());
    const code = link.searchParams.get('startapp');
    expect(code).toMatch(/^h_[a-f0-9]{24}$/);
    expect(link.pathname).toBe('/PaintRollerBot');
    const check = page.getByRole('button', { name: 'Проверить ответ' });
    await check.click();
    await expect(page.locator('#share-answer')).toHaveText('Друг ещё не закончил этот лист.');

    const friend = await friendContext.newPage();
    await telegramContext(friend, 8302, code, true);
    await friend.goto(url);
    await expect(friend.locator('#sheet-kicker')).toHaveText('Вызов друга · 97 из 100');
    await expect(friend.locator('#sheet-title')).toHaveText('Три круга');
    await manualPrint(friend, corners);
    await expect(friend.locator('#comparison')).toContainText('Вызов подтверждён');
    await expect(friend.locator('#pair-friend-score')).toHaveText('97');
    await expect(friend.locator('#pair-own-score')).toHaveText('0');
    await expect(friend.locator('#remote-status')).toContainText('принят в рейтинг');
    const calls = await friend.evaluate(() => window.printFixture.calls);
    expect(calls.map(call => call.input.action)).toEqual(['ink.lookup', 'ink.open', 'ink.finish']);
    expect(calls.every(call => call.name === 'press')).toBe(true);

    let releaseLookup;
    const lookupReady = new Promise(resolve => { releaseLookup = resolve; });
    let lookups = 0;
    await page.route('**/api/action', async route => {
      if (route.request().postDataJSON().action === 'ink.lookup') {
        lookups++;
        await lookupReady;
      }
      await route.continue();
    });
    const checkTop = await check.evaluate(element => element.getBoundingClientRect().top + scrollY);
    try {
      await check.focus();
      await page.keyboard.press('Enter');
      await page.keyboard.press('Enter');
      await expect(check).toHaveAttribute('aria-busy', 'true', { timeout: 800 });
      await expect(check).toBeFocused();
      await expect.poll(() => lookups).toBe(1);
    } finally { releaseLookup(); }
    await expect(page.locator('#share-answer')).toContainText('лучший ответ друга', { timeout: 800 });
    expect(await check.evaluate(element => element.getBoundingClientRect().top + scrollY)).toBeCloseTo(checkTop, 0);
    await page.getByRole('button', { name: 'Копировать', exact: true }).click();
    await expect(page.locator('#share-answer')).toContainText('лучший ответ друга');
    await openSection(page, 'Рейтинг');
    await expect(page.locator('#rank-rows li')).toHaveCount(2);
    await expect(page.locator('#rank-status')).toContainText('Твой подтверждённый рекорд');
    const publicResponse = await fetch(url + 'api/leaderboard?sheet=l1');
    expect(publicResponse.ok).toBe(true);
    const publicRank = await publicResponse.json();
    expect(publicRank.entries.map(row => row.score)).toEqual([97, 0]);
    expect(publicRank.entries.every(row => !('own' in row) && /^Печатник [0-9A-F]{6}$/u.test(row.label))).toBe(true);

    await page.reload();
    await openSection(page, 'Уровни');
    await page.getByRole('button', { name: 'Последний оттиск' }).click();
    await page.getByRole('button', { name: 'Вызвать друга' }).click();
    await expect(page.locator('#share-url')).toHaveValue(link.href);
    await page.getByRole('button', { name: 'Проверить ответ' }).click();
    await expect(page.locator('#share-answer')).toContainText('лучший ответ друга');
  } finally {
    await friendContext.close();
    await new Promise(resolve => server.close(resolve));
  }
});

test('a print finished before Telegram loads can retry an interrupted ticket request', async ({ page }) => {
  const { server, url } = await ensureLocalServer();
  let releaseScript;
  const scriptReady = new Promise(resolve => { releaseScript = resolve; });
  let openRequests = 0;
  try {
    await page.route('https://telegram.org/js/**', async route => {
      await scriptReady;
      await route.fulfill({
        contentType: 'text/javascript',
        body: `window.Telegram = { WebApp: { initData: ${JSON.stringify(signedTelegram(8303))} } };`
      });
    });
    await page.route('**/api/action', async route => {
      if (route.request().postDataJSON().action === 'ink.open' && ++openRequests === 1) {
        await route.fulfill({ status: 503, json: { code: 'UNAVAILABLE' } });
      } else await route.continue();
    });
    await page.clock.install();
    await page.goto(url + '#tgWebAppVersion=8.0', { waitUntil: 'domcontentloaded' });
    await manualPrint(page, precise);
    await page.clock.fastForward(4300);
    releaseScript();
    await expect(page.getByRole('button', { name: 'Отправить ещё раз' })).toBeVisible();
    await page.getByRole('button', { name: 'Отправить ещё раз' }).click();
    await expect(page.locator('#remote-status')).toContainText('принят в рейтинг');
    expect(openRequests).toBe(2);
  } finally {
    releaseScript();
    await new Promise(resolve => server.close(resolve));
  }
});

import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { chromium, webkit } from "@playwright/test";

const demo = new URL("./index.html", import.meta.url);
const captures = new URL("./demo/", import.meta.url);
const record = process.env.CAPTURE_ARCADE === "1";

async function openRound(browser, mode, width) {
  const page = await browser.newPage({ viewport: { width, height: 840 }, isMobile: true, hasTouch: true });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.clock.install({ time: new Date("2026-12-04T00:00:00Z") });
  await page.clock.pauseAt(new Date("2026-12-04T00:00:01Z"));
  const url = new URL(demo);
  url.searchParams.set("mode", mode);
  await page.goto(url.href);
  assert.equal(await page.locator("body").evaluate(body => body.scrollWidth), width);
  return { page, errors };
}

async function position(page, selector) {
  const box = await page.locator(selector).boundingBox();
  assert.ok(box, `Control should be visible: ${selector}`);
  return [box.x + box.width / 2, box.y + box.height / 2];
}

async function tap(page, selector) {
  await page.touchscreen.tap(...await position(page, selector));
}

async function hold(page, length, capture) {
  await page.mouse.move(...await position(page, "#hold"));
  await page.mouse.down();
  assert.equal(await page.locator("#hold").getAttribute("aria-pressed"), "true");
  await page.clock.runFor(length);
  if (capture) await screenshot(page, capture);
  await page.mouse.up();
}

async function screenshot(page, name) {
  await mkdir(captures, { recursive: true });
  await page.screenshot({ path: fileURLToPath(new URL(name + ".png", captures)), fullPage: true });
}

async function checkPress(browser, width, capture) {
  const { page, errors } = await openRound(browser, "hold", width);
  try {
    await tap(page, "#hold");
    assert.match(await page.locator("#feedback").innerText(), /слабый/i);
    assert.ok(await page.locator("#timer").evaluate(el => !el.hidden));
    await page.clock.runFor(2800);
    await hold(page, 1080);
    assert.match(await page.locator("#feedback").innerText(), /край залит/i);
    await page.clock.runFor(1720);
    await hold(page, 780, capture && "press-live");
    assert.match(await page.locator("#feedback").innerText(), /чистый слой/i);
    await page.clock.runFor(2020);
    await hold(page, 950);
    assert.match(await page.locator("#feedback").innerText(), /плотный край/i);
    // The result is painted on the first frame after the 14-second deadline.
    await page.clock.runFor(4670);
    assert.match(await page.locator("#result").innerText(), /залит край.*отпусти раньше/is);
    assert.equal(await page.locator(".stripe[data-result='spill']").count(), 1);
    if (capture) await screenshot(page, "press-result");
    await tap(page, "#repeat");
    assert.equal(await page.locator(".stripe[data-result='spill']").count(), 0);
    await page.locator("#hold").focus();
    await page.keyboard.down("Space");
    await page.clock.runFor(1100);
    await page.keyboard.up("Space");
    assert.match(await page.locator("#feedback").innerText(), /плотный край/i);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

async function stampRun(page, sequence, onSecond) {
  for (const [index, cell] of sequence.entries()) {
    if (index) await page.clock.runFor(2000);
    await tap(page, `[data-cell="${cell}"]`);
    if (index === 1 && onSecond) await onSecond();
  }
}

async function checkStamps(browser, width, capture) {
  const { page, errors } = await openRound(browser, "stamps", width);
  try {
    await tap(page, '[data-cell="1"]');
    assert.match(await page.locator("#feedback").innerText(), /первый слой/i);
    assert.match(await page.locator("#feed-state").innerText(), /подача краски/i);
    await tap(page, '[data-cell="2"]');
    assert.equal(await page.locator('[data-cell="2"]').getAttribute("data-layers"), "0");
    await page.clock.runFor(2000);
    await tap(page, '[data-cell="2"]');
    await page.clock.runFor(2000);
    await tap(page, '[data-cell="1"]');
    assert.match(await page.locator("#feedback").innerText(), /та же краска/i);
    assert.equal(await page.locator('[data-cell="1"]').getAttribute("data-stain"), "true");
    await page.clock.runFor(11020);
    assert.match(await page.locator("#result").innerText(), /та же краска.*другая краска/is);
    await tap(page, "#repeat");
    assert.equal(await page.locator('[data-cell="1"]').getAttribute("data-stain"), "false");
    await stampRun(page, [1, 1, 4, 4, 3, 3], capture && (() => screenshot(page, "stamps-live")));
    assert.match(await page.locator("#result").innerText(), /94 очка/);
    assert.equal(await page.locator(".stamp-cell[data-layers='2']").count(), 3);
    if (capture) await screenshot(page, "stamps-result");
    await tap(page, "#repeat");
    await stampRun(page, [1, 1, 2, 3, 4, 5]);
    assert.match(await page.locator("#result").innerText(), /96 очков/);
    assert.match(await page.locator("#result").innerText(), /предыдущий.*94/is);
    assert.equal(await page.locator(".stamp-cell[data-layers='2']").count(), 1);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

async function checkTouchHold(browser) {
  const { page, errors } = await openRound(browser, "hold", 390);
  try {
    const [x, y] = await position(page, "#hold");
    const input = await page.context().newCDPSession(page);
    await input.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    await page.clock.runFor(1000);
    assert.equal(await page.locator("#hold").getAttribute("aria-pressed"), "true");
    await input.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    assert.match(await page.locator("#feedback").innerText(), /чистый слой/i);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

for (const [name, engine] of [["Chromium", chromium], ["WebKit", webkit]]) {
  test(name, async t => {
    const browser = await engine.launch();
    try {
      for (const width of [320, 390]) {
        const capture = record && name === "Chromium" && width === 390;
        await t.test(`hold at ${width}px reacts, records spill and accepts a deliberate retry`, () => checkPress(browser, width, capture));
        await t.test(`stamps at ${width}px explain a duplicate and reward two workable layouts`, () => checkStamps(browser, width, capture));
      }
      if (name === "Chromium") {
        await t.test("a held touch grows the ink until the finger lifts", () => checkTouchHold(browser));
      }
    } finally {
      await browser.close();
    }
  });
}

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  BOARD, DAILY_PREFIX, LEVELS, MAX_PRESS_MS, PRESS_COUNT, dailyKey, paletteAllowed,
  radiusFor, resolveSheet, scorePrint, stampRadiusAt, targetContains, traceTime, validateTrace
} from '../tgcloud/lib/impression-rules.js';

const good = [[285, 340, 380, 0], [695, 350, 460, 120], [494, 690, 440, 120]];
const bad = [[0, 0, 60, 0], [10, 10, 60, 80], [20, 20, 60, 80]];

test('three canonical releases preserve point, hold and gap exactly', () => {
  const trace = validateTrace(good);
  assert.deepEqual(trace, good);
  assert.notEqual(trace[0], good[0]);
  assert.equal(traceTime(trace), 1520);
  assert.equal(PRESS_COUNT, 3);
  assert.equal(validateTrace(good.slice(1)), null);
  assert.deepEqual(validateTrace(good.slice(0, 2), { partial: true }), good.slice(0, 2));
  assert.equal(validateTrace([[500, 300, 330, 1], ...good.slice(1)]), null);
  assert.equal(validateTrace([[500, 300, Infinity, 0], ...good.slice(1)]), null);
  assert.equal(validateTrace([[BOARD + 1, 200, 200, 0], ...good.slice(1)]), null);
  assert.equal(validateTrace([[200.1, 200, 200, 0], ...good.slice(1)]), null);
  assert.equal(validateTrace([[200, 200, 1_800_000, 0], ...good.slice(1)]), null);
});

test('rough ink grows during a hold and stops at saturation', () => {
  assert.ok(radiusFor(0) > 0);
  assert.ok(radiusFor(120) < radiusFor(480));
  assert.ok(radiusFor(480) < radiusFor(MAX_PRESS_MS));
  assert.equal(radiusFor(MAX_PRESS_MS), radiusFor(MAX_PRESS_MS * 10));
  assert.ok(stampRadiusAt(good[0], 0, 0) > 0);
  assert.equal(stampRadiusAt(good[0], 0, Math.PI), stampRadiusAt([...good[0]], 0, Math.PI));
});

test('score rewards both coverage and clean edges, and identical replay earns identical medal', () => {
  const sheet = resolveSheet('l1');
  const neat = scorePrint(sheet, good);
  assert.equal(neat.medal, 'gold');
  assert.ok(neat.coverage > 90 && neat.clean > 90);
  assert.deepEqual(scorePrint(resolveSheet('l1'), validateTrace(good)), neat);
  assert.equal(scorePrint(sheet, bad).score, 0);
  const wide = scorePrint(sheet, good.map(([x, y, , wait]) => [x, y, MAX_PRESS_MS, wait]));
  assert.ok(wide.clean < neat.clean && wide.score < neat.score);
  assert.equal(targetContains(sheet, -1, 340), false);
  assert.equal(targetContains(sheet, 285, 340), true);
});

test('six campaign sheets have distinct geometry and daily sheets resolve by a fixed UTC date', () => {
  assert.equal(LEVELS.length, 6);
  assert.equal(new Set(LEVELS.map(level => JSON.stringify(level.shapes))).size, LEVELS.length);
  assert.deepEqual(LEVELS.map(level => level.key), ['l1', 'l2', 'l3', 'l4', 'l5', 'l6']);
  const date = '2026-03-30';
  const key = dailyKey(Date.parse(date + 'T23:59:59Z'));
  assert.equal(key, DAILY_PREFIX + date);
  assert.deepEqual(resolveSheet(key), resolveSheet(DAILY_PREFIX + date));
  assert.notDeepEqual(resolveSheet(key).shapes, resolveSheet(DAILY_PREFIX + '2026-03-31').shapes);
  assert.equal(resolveSheet('d-2026-02-31'), null);
  assert.equal(resolveSheet('l7'), null);
  assert.equal(paletteAllowed('soot'), true);
  assert.equal(paletteAllowed('__proto__'), false);
});

test('all six campaign sheets admit gold with three distinct presses', () => {
  for (const sheet of LEVELS) {
    const trace = sheet.shapes.map(shape => {
      const area = shape.kind === 'ellipse'
        ? Math.PI * shape.rx * shape.ry
        : 4 * shape.rx * shape.ry - (4 - Math.PI) * shape.corner ** 2;
      const radius = Math.sqrt(area / Math.PI);
      const held = Math.round(MAX_PRESS_MS * (1 - (1 - (radius - 47) / 195) ** (1 / 1.8)));
      return [shape.x, shape.y, held, 0];
    });
    assert.equal(scorePrint(sheet, trace).medal, 'gold', sheet.name);
  }
});

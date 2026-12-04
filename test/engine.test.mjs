import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { createEdition, targetAt, scoreTrace, decodeTrace, ROWS, realRound } from '../tgcloud/lib/engine.js';

test('seed repeats the design and the complete trajectory', () => {
  const seed = '010203ff';
  const first = createEdition(seed);
  assert.deepEqual(first, createEdition(seed));
  assert.notDeepEqual(first.targets, createEdition('010203fe').targets);
  assert.equal(first.targets.length, ROWS);
});

test('centered strokes yield a complete, spotless print', () => {
  const edition = createEdition('12000042');
  const trace = edition.targets.map((_, row) => Math.round(targetAt(edition, row) * 1000));
  assert.deepEqual(scoreTrace(edition, trace), { score: 100, printed: 100, clean: 100, stamped: ROWS });
  assert.equal(realRound(trace), true);
});

test('the same number of strokes makes a mess along an edge', () => {
  const edition = createEdition('12000042');
  const result = scoreTrace(edition, Array(ROWS).fill(0));
  assert.equal(result.printed, 0);
  assert.equal(result.clean, 0);
  assert.equal(result.score, 0);
});

test('waiting without pressure or touching a few rows is not a real run', () => {
  const trace = Array(ROWS).fill(-1);
  assert.equal(realRound(trace), false);
  trace.fill(500, 0, 3);
  assert.equal(realRound(trace), false);
  assert.equal(decodeTrace(trace.slice(1)), null);
  trace[0] = 1001;
  assert.equal(decodeTrace(trace), null);
  trace[0] = 512.3;
  assert.equal(decodeTrace(trace), null);
});

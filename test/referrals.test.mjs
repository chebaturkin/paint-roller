import { strict as assert } from 'node:assert';
import { openStore } from '../server/sqlite.mjs';
import { test } from 'node:test';
import { createEdition, DURATION, ROWS } from '../tgcloud/lib/engine.js';
import { createReferrals } from '../tgcloud/lib/referrals.js';

const seed = '50415042';
const perfect = createEdition(seed).targets.map((point) => Math.round(point * 1000));
const wrong = Array(ROWS).fill(0);

function fixture(t) {
  const db = openStore(':memory:');
  t.after(() => db.close());
  let time = 0;
  const service = createReferrals(db, { clock: () => time, bot: 'PaintRollerBot' });
  const action = (player, name, input = {}, start = undefined) => service({ action: name, ...input }, { player, start });
  const advance = (ms = DURATION) => { time += ms; };
  async function poster(player = 1) {
    const { runId } = await action(player, 'open', { seed });
    advance();
    const result = await action(player, 'finish', { runId, trace: perfect });
    assert.equal(result.score, 100);
    return action(player, 'share', { runId });
  }
  return { action, advance, poster };
}

test('an invite opens the same edition and only counts a completed real round', async (t) => {
  const { action, advance, poster } = fixture(t);
  const invite = await poster();
  assert.equal(invite.url, `https://t.me/PaintRollerBot?startapp=${invite.code}`);
  assert.deepEqual(await action(2, 'lookup', {}, invite.code), { seed, ownerScore: 100, own: false, friendScore: null, activations: null });
  const { runId } = await action(2, 'open', { seed, code: 'fake' }, invite.code);
  assert.equal((await action(1, 'lookup', { code: invite.code })).activations, 0);
  await assert.rejects(() => action(2, 'finish', { runId, trace: wrong }), { code: 'EARLY_ROUND' });
  advance();
  await assert.rejects(() => action(2, 'finish', { runId, trace: Array(ROWS).fill(-1) }), { code: 'INCOMPLETE_ROUND' });
  const done = await action(2, 'finish', { runId, trace: wrong });
  assert.equal(done.score, 0);
  assert.equal(done.activated, true);
  assert.deepEqual(done.comparison, { ownerScore: 100 });
  assert.deepEqual(await action(2, 'finish', { runId, trace: perfect }), done);
  assert.deepEqual(await action(1, 'lookup', { code: invite.code }), { seed, ownerScore: 100, own: true, friendScore: 0, activations: 1 });
});

test('replays, existing players and self-invites leave the activation count unchanged', async (t) => {
  const { action, advance, poster } = fixture(t);
  const invite = await poster();
  await poster(2);
  for (const player of [1, 2]) {
    const { runId } = await action(player, 'open', { seed }, invite.code);
    advance();
    const answer = await action(player, 'finish', { runId, trace: perfect });
    assert.equal(answer.activated, false);
    assert.deepEqual(answer.comparison, player === 1 ? null : { ownerScore: 100 });
  }
  const read = await action(1, 'lookup', { code: invite.code });
  assert.equal(read.activations, 0);
  assert.equal(read.friendScore, 100);
});

test('two simultaneous finishes by a new player activate just once', async (t) => {
  const { action, advance, poster } = fixture(t);
  const invite = await poster();
  const runs = await Promise.all([action(2, 'open', { seed }, invite.code), action(2, 'open', { seed }, invite.code)]);
  advance();
  const results = await Promise.all(runs.map(({ runId }) => action(2, 'finish', { runId, trace: perfect })));
  assert.equal(results.filter((result) => result.activated).length, 1);
  assert.equal((await action(1, 'lookup', { code: invite.code })).activations, 1);
});

test('a round belongs to its authenticated player and a lookup code cannot forge referrals', async (t) => {
  const { action, advance, poster } = fixture(t);
  const invite = await poster();
  const { runId } = await action(2, 'open', { seed, code: invite.code });
  advance();
  await assert.rejects(() => action(3, 'finish', { runId, trace: perfect }), { code: 'UNKNOWN_ROUND' });
  await assert.rejects(() => action(1, 'share', { runId }), { code: 'UNKNOWN_ROUND' });
  const done = await action(2, 'finish', { runId, trace: perfect });
  assert.equal(done.activated, false);
  assert.equal(done.comparison, null);
});

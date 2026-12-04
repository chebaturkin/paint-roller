import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { createValikServer } from '../server.mjs';
import { signedTelegram, TEST_TOKEN } from './fixtures/sign-telegram.mjs';

const OWNER = 3_900_000_001;
const FRIEND = 3_900_000_002;
const OUTSIDER = 3_900_000_003;
const TODAY = 'd-2026-12-04';
const YESTERDAY = 'd-2026-12-03';
const TOMORROW = 'd-2026-12-05';
const LEVEL = 'l1';
const TRACE = [[285, 340, 380, 0], [695, 350, 460, 120], [494, 690, 440, 120]];
const POOR_TRACE = [[0, 0, 60, 0], [10, 10, 60, 80], [20, 20, 60, 80]];
const PALETTE = 'soot';
const MINUTE = 60_000;

async function fixture(t, { persistent = false, botUsername } = {}) {
  let now = Date.UTC(2026, 11, 4, 23, 58);
  let databasePath = ':memory:';
  let directory;
  if (persistent) {
    const root = fileURLToPath(new URL('../.local/', import.meta.url));
    await mkdir(root, { recursive: true });
    directory = await mkdtemp(join(root, 'ink-store-'));
    databasePath = join(directory, 'store.sqlite');
  }
  const start = async () => {
    const server = createValikServer({ token: TEST_TOKEN, databasePath, clock: () => now, botUsername });
    await once(server.listen(0, '127.0.0.1'), 'listening');
    return server;
  };
  let server = await start();
  const close = () => new Promise((resolve, reject) =>
    server.close((error) => error ? reject(error) : resolve()));
  t.after(async () => {
    await close();
    if (directory) await rm(directory, { recursive: true, force: true });
  });
  async function request(path, options) {
    const base = `http://127.0.0.1:${server.address().port}`;
    const response = await fetch(base + path, options);
    return { status: response.status, data: await response.json() };
  }
  return {
    async restart() { await close(); server = await start(); },
    advance(ms = 4000) { now += ms; },
    request,
    post(action, data = {}, { player = OWNER, start, signed = true } = {}) {
      return request('/api/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, data, initData: signed ? signedTelegram(player, { now, start }) : '' })
      });
    },
    async action(action, data, identity) {
      const { status, data: result } = await this.post(action, data, identity);
      assert.equal(status, 200, JSON.stringify(result));
      return result;
    }
  };
}

test('uses UTC daily sheets, allows past sheets and rejects future or invalid sheets', async (t) => {
  const api = await fixture(t);
  assert.deepEqual(await api.request('/api/today'), { status: 200, data: { sheet: TODAY } });
  assert.deepEqual(await api.post('ink.today'), { status: 200, data: { sheet: TODAY } });
  assert.match((await api.action('ink.open', { sheet: YESTERDAY })).runId, /^[a-f0-9]{24}$/);
  for (const sheet of [TOMORROW, 'd-2026-02-31', 'made-up']) {
    assert.deepEqual(await api.post('ink.open', { sheet }), { status: 400, data: { code: 'INVALID_SHEET' } });
  }
  api.advance(2 * MINUTE);
  assert.deepEqual(await api.request('/api/today'), { status: 200, data: { sheet: TOMORROW } });
  assert.deepEqual(await api.action('ink.today'), { sheet: TOMORROW });
  assert.match((await api.action('ink.open', { sheet: TOMORROW })).runId, /^[a-f0-9]{24}$/);
});

test('validates ticket owner, expiry, exactly three actions and palette before ranking', async (t) => {
  const api = await fixture(t);
  assert.equal((await api.post('ink.open', { sheet: TODAY }, { signed: false })).status, 401);
  const ticket = await api.action('ink.open', { sheet: TODAY });
  const play = { ...ticket, trace: TRACE, palette: PALETTE };
  assert.equal((await api.post('ink.finish', play, { signed: false })).status, 401);
  assert.equal((await api.post('ink.finish', { ...play, player: OWNER }, { player: FRIEND })).status, 404);
  assert.equal((await api.post('ink.share', ticket)).status, 404);
  api.advance();
  for (const trace of [TRACE.slice(0, 2), [...TRACE, TRACE[0]], [[-1, 200, 300, 0], ...TRACE.slice(1)]]) {
    assert.equal((await api.post('ink.finish', { ...play, trace })).status, 422);
  }
  assert.equal((await api.post('ink.finish', { ...play, palette: 'unknown-ink' })).status, 400);
  assert.deepEqual(await api.action('ink.rank', { sheet: TODAY }), { sheet: TODAY, entries: [], personalBest: null });
  const outcome = await api.action('ink.finish', { ...play, score: 999 });
  const { resolveSheet, scorePrint } = await import('../tgcloud/lib/impression-rules.js');
  assert.equal(outcome.score, scorePrint(resolveSheet(TODAY), TRACE).score);
  assert.equal(outcome.activated, false);
  assert.equal(outcome.comparison, null);
  assert.deepEqual(await api.action('ink.finish', { ...ticket, trace: [] }), outcome);
  const expired = await api.action('ink.open', { sheet: TODAY });
  api.advance(91 * MINUTE);
  assert.deepEqual(await api.post('ink.finish', { ...play, ...expired }), { status: 409, data: { code: 'EXPIRED_ROUND' } });
});

test('accepts chosen widths and zero-duration taps without a required wait', async (t) => {
  const api = await fixture(t);
  const { resolveSheet, scorePrint } = await import('../tgcloud/lib/impression-rules.js');
  for (const trace of [TRACE, [[0, 0, 0, 0], [300, 450, 0, 0], [700, 600, 0, 0]]]) {
    const ticket = await api.action('ink.open', { sheet: LEVEL });
    const completed = await api.action('ink.finish', { ...ticket, trace, palette: PALETTE });
    assert.equal(completed.score, scorePrint(resolveSheet(LEVEL), trace).score);
  }
});

test('signed print invitations use the configured Node bot username', async (t) => {
  const previous = process.env.TELEGRAM_BOT_NAME;
  t.after(() => {
    if (previous === undefined) delete process.env.TELEGRAM_BOT_NAME;
    else process.env.TELEGRAM_BOT_NAME = previous;
  });
  process.env.TELEGRAM_BOT_NAME = 'FixtureEnvBot';

  for (const [botUsername, name] of [[undefined, 'FixtureEnvBot'], ['FixtureHostBot', 'FixtureHostBot']]) {
    const api = await fixture(t, { botUsername });
    const ticket = await api.action('ink.open', { sheet: LEVEL });
    await api.action('ink.finish', { ...ticket, trace: TRACE, palette: PALETTE });
    const { code, url } = await api.action('ink.share', ticket);
    assert.match(code, /^h_[a-f0-9]{24}$/);
    assert.equal(url, `https://t.me/${name}?startapp=${code}`);
  }
});

test('replays the original print and counts concurrent finishes by an invited friend once', async (t) => {
  const api = await fixture(t, { persistent: true });
  const ownerPalette = 'vermilion';
  const ownerTicket = await api.action('ink.open', { sheet: TODAY });
  api.advance();
  const owner = await api.action('ink.finish', { ...ownerTicket, trace: TRACE, palette: ownerPalette });
  assert.deepEqual(await api.action('ink.finish', { ...ownerTicket, trace: POOR_TRACE, palette: PALETTE }), owner);
  const share = await api.action('ink.share', ownerTicket);
  assert.match(share.code, /^h_[a-f0-9]{24}$/);
  assert.equal(share.url, `https://t.me/PaintRollerBot?startapp=${share.code}`);
  assert.equal((await api.post('ink.share', { ...ownerTicket, player: OWNER }, { player: FRIEND })).status, 404);
  const friend = { player: FRIEND, start: share.code };
  assert.deepEqual(await api.action('ink.lookup', {}, friend), {
    sheet: TODAY, own: false, ownerScore: owner.score, ownerTrace: TRACE, ownerPalette,
    friendScore: null, activations: null
  });
  const [first, second, unrelated, wrongSheet] = await Promise.all([
    api.action('ink.open', { sheet: TODAY }, friend),
    api.action('ink.open', { sheet: TODAY }, friend),
    api.action('ink.open', { sheet: TODAY, code: share.code, start_param: share.code }, { player: OUTSIDER }),
    api.action('ink.open', { sheet: YESTERDAY }, friend)
  ]);
  assert.equal((await api.action('ink.lookup', { code: share.code })).activations, 0);
  await api.restart();
  api.advance();
  const finish = (ticket, identity) => api.action('ink.finish', { ...ticket, trace: TRACE, palette: PALETTE }, identity);
  const [resultA, resultB, outsider, onOtherSheet] = await Promise.all([
    finish(first, friend), finish(second, friend), finish(unrelated, { player: OUTSIDER }), finish(wrongSheet, friend)
  ]);
  assert.equal(Number(resultA.activated) + Number(resultB.activated), 1);
  for (const result of [resultA, resultB]) assert.deepEqual(result.comparison, { ownerScore: owner.score });
  for (const result of [outsider, onOtherSheet]) {
    assert.equal(result.activated, false);
    assert.equal(result.comparison, null);
  }
  assert.deepEqual(await finish(first, friend), resultA);
  await api.restart();
  const signedSelf = { start: share.code };
  const returningFriend = { player: OUTSIDER, start: share.code };
  const self = await api.action('ink.open', { sheet: TODAY }, signedSelf);
  const returning = await api.action('ink.open', { sheet: TODAY }, returningFriend);
  api.advance();
  assert.equal((await finish(self, signedSelf)).comparison, null);
  const returningResult = await finish(returning, returningFriend);
  assert.deepEqual(returningResult.comparison, { ownerScore: owner.score });
  assert.equal(returningResult.activated, false);
  assert.equal((await api.action('ink.lookup', {}, friend)).friendScore, resultA.score);
  const verification = await api.action('ink.lookup', { code: share.code });
  assert.deepEqual(verification.ownerTrace, TRACE);
  assert.equal(verification.ownerPalette, ownerPalette);
  assert.equal(verification.activations, 1);
  assert.equal(verification.friendScore, resultA.score);
  assert.equal((await api.action('ink.share', ownerTicket)).code, share.code);
});

test('public ranking shows only one best print per player with stable ties and private personal best', async (t) => {
  const api = await fixture(t, { persistent: true });
  async function record(player, trace = TRACE, sheet = LEVEL) {
    const identity = { player };
    const ticket = await api.action('ink.open', { sheet }, identity);
    api.advance();
    return (await api.action('ink.finish', { ...ticket, trace, palette: PALETTE }, identity)).score;
  }
  const firstOwnerScore = await record(OWNER, POOR_TRACE);
  const firstOwnerLabel = (await api.action('ink.rank', { sheet: LEVEL })).entries[0].label;
  const ownerScore = await record(OWNER);
  const friendScore = await record(FRIEND);
  await record(OUTSIDER, TRACE, YESTERDAY);
  assert.equal(friendScore, ownerScore);
  assert.ok(firstOwnerScore < ownerScore);
  const path = `/api/leaderboard?sheet=${LEVEL}`;
  const publicBoard = await api.request(path);
  assert.equal(publicBoard.status, 200);
  assert.equal(publicBoard.data.sheet, LEVEL);
  assert.equal(publicBoard.data.entries.length, 2);
  assert.deepEqual(publicBoard.data.entries.map(({ rank, score }) => [rank, score]), [[1, ownerScore], [2, friendScore]]);
  assert.equal(publicBoard.data.entries[0].label, firstOwnerLabel);
  for (const entry of publicBoard.data.entries) {
    assert.deepEqual(Object.keys(entry).sort(), ['label', 'rank', 'score']);
    assert.match(entry.label, /^Печатник [0-9A-F]{6}$/u);
    assert.ok(!JSON.stringify(entry).includes(String(OWNER)));
    assert.ok(!JSON.stringify(entry).includes(String(FRIEND)));
  }
  const personal = await api.action('ink.rank', { sheet: LEVEL }, { player: FRIEND });
  assert.equal(personal.personalBest, friendScore);
  assert.equal(personal.entries[0].own ?? false, false);
  assert.equal(personal.entries[1].own, true);
  assert.equal((await api.action('ink.rank', { sheet: LEVEL }, { player: OUTSIDER })).personalBest, null);
  assert.equal((await api.request(`/api/leaderboard?sheet=${TOMORROW}`)).status, 400);
  await api.restart();
  assert.deepEqual(await api.request(path), publicBoard);
});

test('a same-timestamp completion cannot rename an existing leaderboard entry', async (t) => {
  const api = await fixture(t);
  const tickets = await Promise.all([
    api.action('ink.open', { sheet: LEVEL }),
    api.action('ink.open', { sheet: LEVEL })
  ]);
  tickets.sort((first, second) => first.runId.localeCompare(second.runId));
  const [sortsFirst, sortsLast] = tickets;
  await api.action('ink.finish', { ...sortsLast, trace: POOR_TRACE, palette: PALETTE });
  const before = (await api.action('ink.rank', { sheet: LEVEL })).entries[0];
  await api.action('ink.finish', { ...sortsFirst, trace: TRACE, palette: PALETTE });
  const after = (await api.action('ink.rank', { sheet: LEVEL })).entries[0];
  assert.ok(after.score > before.score);
  assert.equal(after.label, before.label);
});

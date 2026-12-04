import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { createValikServer } from '../server.mjs';
import { createEdition, DURATION, ROWS } from '../tgcloud/lib/engine.js';
import { signedTelegram, TEST_TOKEN } from './fixtures/sign-telegram.mjs';

const seed = '50415042';
const perfect = createEdition(seed).targets.map((point) => Math.round(point * 1000));
const spill = Array(ROWS).fill(0);
const OWNER = 3_900_000_001;
const FRIEND = 3_900_000_002;

async function runServer(server) {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    base,
    close: () => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())),
    async post({ initData, action, data = {} }) {
      const response = await fetch(base + '/api/action', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ initData, action, data })
      });
      assert.equal(response.headers.get('Cache-Control'), 'no-store');
      return { status: response.status, data: await response.json() };
    }
  };
}

async function fixture(t, { file = false } = {}) {
  let now = Date.UTC(2026, 11, 4, 8);
  let databasePath = ':memory:';
  let folder;
  if (file) {
    const temporaryRoot = fileURLToPath(new URL('../.local/', import.meta.url));
    await mkdir(temporaryRoot, { recursive: true });
    folder = await mkdtemp(join(temporaryRoot, 'node-rounds-'));
    databasePath = join(folder, 'valik.sqlite');
  }
  const start = () => runServer(createValikServer({ token: TEST_TOKEN, databasePath, clock: () => now }));
  let server = await start();
  t.after(async () => {
    await server.close();
    if (folder) await rm(folder, { recursive: true, force: true });
  });
  return {
    async restart() { await server.close(); server = await start(); },
    advance(ms = DURATION) { now += ms; },
    get base() { return server.base; },
    sign(player, options) { return signedTelegram(player, { now, ...options }); },
    post: (body) => server.post(body),
    async action(action, data, { player = OWNER, start } = {}) {
      const result = await server.post({ initData: signedTelegram(player, { now, start }), action, data });
      assert.equal(result.status, 200, JSON.stringify(result.data));
      return result.data;
    }
  };
}

test('validates initData, rejects stale, future, mismatched and unsigned input without revealing it', async (t) => {
  const client = await fixture(t);
  const data = { seed, player: OWNER, start_param: 'p_anything' };
  const signed = client.sign(OWNER);
  for (const initData of [
    '',
    signed.replace('fixture%2B', 'changed%2B'),
    `${signed}&hash=bad`,
    client.sign(OWNER, { token: 'wrong-token' }),
    client.sign(OWNER, { now: Date.UTC(2026, 11, 4, 6) }),
    client.sign(OWNER, { now: Date.UTC(2026, 11, 4, 9) })
  ]) {
    assert.deepEqual(await client.post({ initData, action: 'open', data }), {
      status: 401, data: { code: 'UNAUTHENTICATED' }
    });
  }
  assert.match((await client.action('open', data)).runId, /^[a-f0-9]{24}$/);
  const get = await fetch(`${client.base}/api/action?initData=untrusted`, { method: 'GET' });
  assert.equal(get.status, 405);
  const unsigned = await fetch(`${client.base}/api/action?initData=${encodeURIComponent(signed)}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'open', data })
  });
  assert.equal(unsigned.status, 401);
  const unsupported = await fetch(`${client.base}/api/action`, { method: 'POST', body: 'not JSON' });
  assert.equal(unsupported.status, 415);
});

test('persists two signed players, the same edition, server scores and one activation across restarts', async (t) => {
  const client = await fixture(t, { file: true });
  const ownerRun = await client.action('open', { seed, player: FRIEND });
  assert.equal((await client.post({ initData: client.sign(OWNER), action: 'finish', data: { ...ownerRun, trace: perfect } })).status, 409);
  client.advance();
  const initial = await client.action('finish', { ...ownerRun, trace: perfect, score: 0 });
  assert.equal(initial.score, 100);
  assert.equal(initial.activated, false);
  const invite = await client.action('share', ownerRun);
  assert.equal(invite.url, `https://t.me/PaintRollerBot?startapp=${invite.code}`);
  const signedFriend = { player: FRIEND, start: invite.code };
  const lookup = await client.action('lookup', {}, signedFriend);
  assert.deepEqual(lookup, { seed, ownerScore: 100, own: false, friendScore: null, activations: null });

  const unsponsored = await client.action('open', { seed, code: invite.code, start_param: invite.code }, { player: FRIEND });
  const self = await client.action('open', { seed }, { start: invite.code });
  const invited = await client.action('open', { seed, player: OWNER }, signedFriend);
  const unplayed = await client.action('open', { seed }, signedFriend);
  assert.equal((await client.action('lookup', { code: invite.code })).activations, 0);
  await client.restart();
  client.advance();

  const wrongPlayer = await client.post({ initData: client.sign(OWNER), action: 'finish', data: { ...invited, trace: perfect, player: FRIEND } });
  assert.equal(wrongPlayer.status, 404);
  const noInput = await client.post({ initData: client.sign(FRIEND, { start: invite.code }), action: 'finish', data: { ...unplayed, trace: Array(ROWS).fill(-1) } });
  assert.equal(noInput.status, 422);
  assert.equal((await client.action('lookup', { code: invite.code })).activations, 0);

  // Completing an unrelated or self-invited run does not attach it to the invitation.
  const unsignedThird = await client.action('open', { seed, code: invite.code, start_param: invite.code }, { player: 3_900_000_003 });
  client.advance();
  const outside = await client.action('finish', { ...unsignedThird, trace: perfect }, { player: 3_900_000_003 });
  assert.equal(outside.activated, false);
  assert.equal(outside.comparison, null);
  assert.equal((await client.action('finish', { ...self, trace: perfect }, { start: invite.code })).activated, false);
  const outcome = await client.action('finish', { ...invited, trace: spill, score: 100 }, signedFriend);
  assert.deepEqual(outcome, { ...invited, score: 0, activated: true, comparison: { ownerScore: 100 } });
  assert.deepEqual(await client.action('finish', { ...invited, trace: perfect }, signedFriend), outcome);
  const rematch = await client.action('open', { seed }, signedFriend);
  client.advance();
  assert.equal((await client.action('finish', { ...rematch, trace: perfect }, signedFriend)).activated, false);
  assert.equal((await client.action('finish', { ...unsponsored, trace: perfect }, signedFriend)).comparison, null);

  await client.restart();
  assert.deepEqual(await client.action('lookup', { code: invite.code }), { seed, ownerScore: 100, own: true, friendScore: 100, activations: 1 });
  assert.deepEqual(await client.action('finish', { ...invited, trace: perfect }, signedFriend), outcome);
  assert.equal((await client.action('share', ownerRun)).code, invite.code);
});

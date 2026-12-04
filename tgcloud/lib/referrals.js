import { createEdition, decodeTrace, DURATION, normalizeSeed, realRound, RULESET, scoreTrace } from './engine.js';

const MIN_ELAPSED = DURATION - 750;
const RUN_TTL = 90 * 60_000;
const INVITE_TTL = 30 * 24 * 60 * 60_000;
const TOKEN = /^[a-f0-9]{24}$/;
const CODE = /^p_([a-f0-9]{24})$/;

export class PressError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

const fail = (code) => { throw new PressError(code); };
const params = (args) => Object.fromEntries(Object.entries(args).map(([name, value]) => [`:${name}`, value]));
const parseCode = (code) => typeof code === 'string' ? CODE.exec(code)?.[1] : undefined;

export function createReferrals(db, { clock = Date.now, bot }) {
  const get = (sql, args) => db.get(sql, params(args));
  const run = (sql, args) => db.run(sql, params(args));

  function findInvite(caller, code) {
    const parsed = parseCode(code);
    if (!parsed) return null;
    return get(`SELECT code, owner, edition, score FROM challenges WHERE code = :code AND created >= :after`, {
      code: parsed, after: caller.now - INVITE_TTL
    });
  }

  async function lookup(input, caller) {
    const invite = await findInvite(caller, input.code ?? caller.start);
    if (!invite) fail('UNKNOWN_INVITE');
    const own = invite.owner === caller.player;
    const args = { code: invite.code, owner: invite.owner };
    const [friend, count] = own ? await Promise.all([
      get(`SELECT score FROM runs WHERE challenge = :code AND player <> :owner AND completed IS NOT NULL
        ORDER BY completed DESC, id DESC LIMIT 1`, args),
      get(`SELECT count(*) AS total FROM runs WHERE challenge = :code AND player <> :owner AND first_round = 1`, args)
    ]) : [null, null];
    return { seed: invite.edition, ownerScore: invite.score, own, friendScore: friend?.score ?? null, activations: count?.total ?? null };
  }

  async function open(input, caller) {
    const seed = normalizeSeed(input.seed);
    if (!seed) fail('INVALID_EDITION');
    const invite = await findInvite(caller, caller.start);
    const challenge = invite?.edition === seed && invite.owner !== caller.player ? invite.code : null;
    await run(`DELETE FROM runs WHERE player = :player AND completed IS NULL AND opened < :expired`, {
      player: caller.player, expired: caller.now - RUN_TTL
    });
    const created = await run(`INSERT INTO runs (id, player, edition, ruleset, opened, challenge)
      SELECT lower(hex(randomblob(12))), :player, :seed, :ruleset, :opened, :challenge
      WHERE (SELECT count(*) FROM runs WHERE player = :player AND opened >= :minute) < 20
      RETURNING id`, {
      player: caller.player, seed, ruleset: RULESET, opened: caller.now, challenge, minute: caller.now - 60_000
    });
    const id = created.rows[0]?.id;
    if (!id) fail('RATE_LIMITED');
    return { runId: id };
  }

  function findRound(id, player) {
    if (typeof id !== 'string' || !TOKEN.test(id)) fail('UNKNOWN_ROUND');
    return get(`SELECT id, edition, ruleset, opened, challenge, score, completed, first_round
      FROM runs WHERE id = :id AND player = :player`, { id, player });
  }

  async function outcome(record) {
    const invite = record.challenge && await get(`SELECT score FROM challenges WHERE code = :code`, { code: record.challenge });
    return {
      runId: record.id,
      score: record.score,
      activated: Boolean(record.first_round && invite),
      comparison: invite ? { ownerScore: invite.score } : null
    };
  }

  async function finish(input, caller) {
    const record = await findRound(input.runId, caller.player);
    if (!record) fail('UNKNOWN_ROUND');
    if (record.completed !== null) return outcome(record);
    const age = caller.now - record.opened;
    if (age < MIN_ELAPSED) fail('EARLY_ROUND');
    if (age > RUN_TTL || record.ruleset !== RULESET) fail('EXPIRED_ROUND');
    const trace = decodeTrace(input.trace);
    if (!trace || !realRound(trace)) fail('INCOMPLETE_ROUND');
    const { score } = scoreTrace(createEdition(record.edition), trace);
    // SQLite evaluates the first-round test inside the same write that completes the round.
    const result = await run(`UPDATE runs SET score = :score, completed = :completed,
        first_round = CASE WHEN NOT EXISTS (
          SELECT 1 FROM runs AS prior WHERE prior.player = :player AND prior.completed IS NOT NULL
        ) THEN 1 ELSE NULL END
      WHERE id = :id AND player = :player AND completed IS NULL
      RETURNING id, score, challenge, first_round`, {
      id: record.id, player: caller.player, score, completed: caller.now
    });
    return outcome(result.rows[0] ?? await findRound(record.id, caller.player));
  }

  async function share(input, caller) {
    const record = await findRound(input.runId, caller.player);
    if (!record || record.completed === null) fail('UNKNOWN_ROUND');
    const output = await run(`INSERT INTO challenges (code, run_id, owner, edition, score, created)
      VALUES (lower(hex(randomblob(12))), :id, :owner, :edition, :score, :created)
      ON CONFLICT(run_id) DO UPDATE SET created = excluded.created
      RETURNING code`, {
      id: record.id, owner: caller.player, edition: record.edition, score: record.score, created: caller.now
    });
    const code = `p_${output.rows[0].code}`;
    return { code, url: `https://t.me/${bot}?startapp=${code}` };
  }

  const actions = { open, finish, share, lookup };
  return async (input, identity) => {
    if (!Number.isSafeInteger(identity?.player) || identity.player < 1) fail('UNAUTHENTICATED');
    if (!Object.hasOwn(actions, input?.action)) fail('UNKNOWN_ACTION');
    return actions[input.action](input, { ...identity, now: clock() });
  };
}

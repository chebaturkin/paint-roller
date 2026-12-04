import { DEFAULT_PALETTE, RULESET, dailyKey, paletteAllowed, resolveSheet, scorePrint, validateTrace } from './impression-rules.js';
import { PressError } from './referrals.js';

const RUN_TTL = 90 * 60_000;
const INVITE_TTL = 30 * 24 * 60 * 60_000;
const OPEN_LIMIT_PER_MINUTE = 20;
const RANK_LIMIT = 20;
const RUN_ID = /^[a-f0-9]{24}$/;
const INVITE_CODE = /^h_([a-f0-9]{24})$/;

const fail = (code) => { throw new PressError(code); };
const params = (args) => Object.fromEntries(Object.entries(args).map(([name, value]) => [`:${name}`, value]));
const parseCode = (code) => typeof code === 'string' ? INVITE_CODE.exec(code)?.[1] : undefined;

export function createImpressions(db, { clock = Date.now, bot }) {
  const get = (sql, args) => db.get(sql, params(args));
  const all = (sql, args) => db.all(sql, params(args));
  const run = (sql, args) => db.run(sql, params(args));

  function availableSheet(key, now) {
    const sheet = resolveSheet(key);
    if (!sheet || (sheet.key.startsWith('d-') && sheet.key > dailyKey(now))) fail('INVALID_SHEET');
    return sheet;
  }

  function findInvite(code, now) {
    const id = parseCode(code);
    if (!id) return null;
    return get(`SELECT invite.code, result.player AS owner, result.sheet, result.score, result.trace, result.palette
      FROM ink_invites AS invite JOIN ink_runs AS result ON result.id = invite.run_id
      WHERE invite.code = :id AND invite.created >= :after AND result.ruleset = :ruleset`, {
      id, after: now - INVITE_TTL, ruleset: RULESET
    });
  }

  async function lookup(input, caller) {
    const invite = await findInvite(input.code ?? caller.start, caller.now);
    if (!invite) fail('UNKNOWN_INVITE');
    const own = invite.owner === caller.player;
    const stats = own
      ? await get(`SELECT max(score) AS best, count(first_round) AS activations
          FROM ink_runs WHERE challenge = :code AND completed IS NOT NULL`, { code: invite.code })
      : await get(`SELECT max(score) AS best FROM ink_runs
          WHERE challenge = :code AND player = :player AND completed IS NOT NULL`, {
          code: invite.code, player: caller.player
        });
    return {
      sheet: invite.sheet,
      own,
      ownerScore: invite.score,
      ownerTrace: JSON.parse(invite.trace),
      ownerPalette: invite.palette,
      friendScore: stats.best,
      activations: own ? stats.activations : null
    };
  }

  async function open(input, caller) {
    const sheet = availableSheet(input.sheet, caller.now);
    const invite = await findInvite(caller.start, caller.now);
    const challenge = invite?.sheet === sheet.key && invite.owner !== caller.player ? invite.code : null;
    await run(`DELETE FROM ink_runs WHERE player = :player AND completed IS NULL AND opened < :expired`, {
      player: caller.player, expired: caller.now - RUN_TTL
    });
    const created = await run(`INSERT INTO ink_runs (id, player, sheet, ruleset, opened, challenge)
      SELECT lower(hex(randomblob(12))), :player, :sheet, :ruleset, :opened, :challenge
      WHERE (SELECT count(*) FROM ink_runs WHERE player = :player AND opened >= :minute) < :limit
      RETURNING id`, {
      player: caller.player, sheet: sheet.key, ruleset: RULESET, opened: caller.now,
      challenge, minute: caller.now - 60_000, limit: OPEN_LIMIT_PER_MINUTE
    });
    const id = created.rows[0]?.id;
    if (!id) fail('RATE_LIMITED');
    return { runId: id };
  }

  async function findRun(id, player) {
    if (typeof id !== 'string' || !RUN_ID.test(id)) fail('UNKNOWN_ROUND');
    const record = await get(`SELECT id, sheet, ruleset, opened, challenge, score, completed, first_round
      FROM ink_runs WHERE id = :id AND player = :player`, { id, player });
    if (!record) fail('UNKNOWN_ROUND');
    return record;
  }

  async function outcome(record) {
    const invite = record.challenge && await get(`SELECT owner.score FROM ink_invites AS invite
      JOIN ink_runs AS owner ON owner.id = invite.run_id WHERE invite.code = :code`, { code: record.challenge });
    return {
      runId: record.id,
      score: record.score,
      comparison: invite ? { ownerScore: invite.score } : null,
      activated: Boolean(record.first_round && invite)
    };
  }

  async function finish(input, caller) {
    const record = await findRun(input.runId, caller.player);
    if (record.completed !== null) return outcome(record);
    if (caller.now - record.opened > RUN_TTL || record.ruleset !== RULESET) fail('EXPIRED_ROUND');
    // Recorded durations choose ink widths. Accessible input can choose them directly.
    const trace = validateTrace(input.trace);
    if (!trace) fail('INCOMPLETE_ROUND');
    const palette = input.palette ?? DEFAULT_PALETTE;
    if (!paletteAllowed(palette)) fail('INVALID_PALETTE');
    const { score } = scorePrint(availableSheet(record.sheet, caller.now), trace);
    // Completing a player's first verified print and recording it are one SQLite write.
    const result = await run(`UPDATE ink_runs SET score = :score, trace = :trace, palette = :palette, completed = :completed,
        public_label = coalesce((
          SELECT previous.public_label FROM ink_runs AS previous
          WHERE previous.sheet = :sheet AND previous.ruleset = :ruleset AND previous.player = :player
            AND previous.completed IS NOT NULL LIMIT 1
        ), hex(randomblob(3))),
        first_round = CASE WHEN NOT EXISTS (
          SELECT 1 FROM ink_runs AS previous WHERE previous.player = :player AND previous.completed IS NOT NULL
        ) THEN 1 ELSE NULL END
      WHERE id = :id AND player = :player AND completed IS NULL
      RETURNING id, score, challenge, first_round`, {
      id: record.id, player: caller.player, sheet: record.sheet, ruleset: RULESET,
      score, trace: JSON.stringify(trace), palette, completed: caller.now
    });
    return outcome(result.rows[0] ?? await findRun(record.id, caller.player));
  }

  async function share(input, caller) {
    const record = await findRun(input.runId, caller.player);
    if (record.completed === null || record.ruleset !== RULESET) fail('UNKNOWN_ROUND');
    const result = await run(`INSERT INTO ink_invites (code, run_id, created)
      VALUES (lower(hex(randomblob(12))), :id, :created)
      ON CONFLICT(run_id) DO UPDATE SET created = excluded.created
      RETURNING code`, { id: record.id, created: caller.now });
    const code = `h_${result.rows[0].code}`;
    return { code, url: `https://t.me/${bot}?startapp=${code}` };
  }

  async function rank(input, caller) {
    const { key: sheet } = availableSheet(input.sheet, caller.now);
    const rows = await all(`WITH personal AS (
        SELECT player, id, score, completed, public_label,
          row_number() OVER (PARTITION BY player ORDER BY score DESC, completed, id) AS personal_rank
        FROM ink_runs WHERE sheet = :sheet AND ruleset = :ruleset AND completed IS NOT NULL
      ), board AS (
        SELECT player, score, public_label, row_number() OVER (ORDER BY score DESC, completed, id) AS rank
        FROM personal WHERE personal_rank = 1
      )
      SELECT player, score, public_label, rank FROM board WHERE rank <= :limit OR player = :player ORDER BY rank`, {
      sheet, ruleset: RULESET, player: caller.player ?? null, limit: RANK_LIMIT
    });
    const entries = rows.filter((row) => row.rank <= RANK_LIMIT).map((row) => ({
      rank: row.rank,
      label: `Печатник ${row.public_label}`,
      score: row.score,
      ...(row.player === caller.player && { own: true })
    }));
    return caller.player
      ? { sheet, entries, personalBest: rows.find((row) => row.player === caller.player)?.score ?? null }
      : { sheet, entries };
  }

  const actions = {
    'ink.today': (_input, caller) => ({ sheet: dailyKey(caller.now) }),
    'ink.rank': rank,
    'ink.lookup': lookup,
    'ink.open': open,
    'ink.finish': finish,
    'ink.share': share
  };
  return async (input, identity) => {
    if (!Object.hasOwn(actions, input?.action)) fail('UNKNOWN_ACTION');
    const caller = { now: clock() };
    if (Number.isSafeInteger(identity?.player) && identity.player > 0) {
      caller.player = identity.player;
      caller.start = identity.start;
    } else if (input.action !== 'ink.rank' && input.action !== 'ink.today') {
      fail('UNAUTHENTICATED');
    }
    return actions[input.action](input, caller);
  };
}

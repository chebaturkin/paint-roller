import { index, integer, table, text, uniqueIndex } from 'sdk/db';

export const runs = table('runs', {
  id: text('id').primaryKey(),
  player: integer('player').notNull(),
  edition: text('edition').notNull(),
  ruleset: integer('ruleset').notNull(),
  opened: integer('opened').notNull(),
  challenge: text('challenge'),
  score: integer('score'),
  completed: integer('completed'),
  firstRound: integer('first_round')
}, (row) => ({
  first: uniqueIndex('idx_valik_first').on(row.player, row.firstRound),
  playerOpened: index('idx_valik_opened').on(row.player, row.opened),
  challengeDate: index('idx_valik_challenge_completed').on(row.challenge, row.completed)
}));

export const challenges = table('challenges', {
  code: text('code').primaryKey(),
  runId: text('run_id').notNull().unique(),
  owner: integer('owner').notNull(),
  edition: text('edition').notNull(),
  score: integer('score').notNull(),
  created: integer('created').notNull()
});

export const inkRuns = table('ink_runs', {
  id: text('id').primaryKey(),
  player: integer('player').notNull(),
  sheet: text('sheet').notNull(),
  ruleset: integer('ruleset').notNull(),
  opened: integer('opened').notNull(),
  challenge: text('challenge'),
  score: integer('score'),
  trace: text('trace'),
  palette: text('palette'),
  publicLabel: text('public_label'),
  completed: integer('completed'),
  firstRound: integer('first_round')
}, (row) => ({
  first: uniqueIndex('idx_ink_first').on(row.player, row.firstRound),
  playerOpened: index('idx_ink_opened').on(row.player, row.opened),
  challengeDate: index('idx_ink_challenge').on(row.challenge, row.completed),
  rank: index('idx_ink_rank').on(row.sheet, row.ruleset, row.player, row.score, row.completed)
}));

export const inkInvites = table('ink_invites', {
  code: text('code').primaryKey(),
  runId: text('run_id').notNull().unique(),
  created: integer('created').notNull()
});

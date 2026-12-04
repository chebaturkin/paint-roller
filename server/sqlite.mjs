import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export function openStore(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const database = new DatabaseSync(path);
  try {
    database.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS runs (
        id TEXT PRIMARY KEY,
        player INTEGER NOT NULL,
        edition TEXT NOT NULL,
        ruleset INTEGER NOT NULL,
        opened INTEGER NOT NULL,
        challenge TEXT,
        score INTEGER,
        completed INTEGER,
        first_round INTEGER
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_valik_first ON runs (player, first_round);
      CREATE INDEX IF NOT EXISTS idx_valik_opened ON runs (player, opened);
      CREATE INDEX IF NOT EXISTS idx_valik_challenge_completed ON runs (challenge, completed);
      CREATE TABLE IF NOT EXISTS challenges (
        code TEXT PRIMARY KEY,
        run_id TEXT NOT NULL UNIQUE,
        owner INTEGER NOT NULL,
        edition TEXT NOT NULL,
        score INTEGER NOT NULL,
        created INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS ink_runs (
        id TEXT PRIMARY KEY,
        player INTEGER NOT NULL,
        sheet TEXT NOT NULL,
        ruleset INTEGER NOT NULL,
        opened INTEGER NOT NULL,
        challenge TEXT,
        score INTEGER,
        trace TEXT,
        palette TEXT,
        public_label TEXT,
        completed INTEGER,
        first_round INTEGER
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_ink_first ON ink_runs (player, first_round);
      CREATE INDEX IF NOT EXISTS idx_ink_opened ON ink_runs (player, opened);
      CREATE INDEX IF NOT EXISTS idx_ink_challenge ON ink_runs (challenge, completed);
      CREATE INDEX IF NOT EXISTS idx_ink_rank ON ink_runs (sheet, ruleset, player, score, completed);
      CREATE TABLE IF NOT EXISTS ink_invites (
        code TEXT PRIMARY KEY,
        run_id TEXT NOT NULL UNIQUE,
        created INTEGER NOT NULL
      );
    `);
  } catch (error) {
    database.close();
    throw error;
  }
  return {
    get(sql, bindings) { return database.prepare(sql).get(bindings); },
    all(sql, bindings) { return database.prepare(sql).all(bindings); },
    run(sql, bindings) { return { rows: database.prepare(sql).all(bindings) }; },
    close() { database.close(); }
  };
}

import { initDb, openDb } from '../../scripts/db.mjs';

export const TOY_NOW = Date.parse('2026-01-15T09:30:00.000Z');

export function createToyDb(dbPath) {
  initDb(dbPath, { now: TOY_NOW });
  const db = openDb(dbPath);
  try {
    db.prepare("INSERT INTO mails (id, thread_id, sender, subject, date, unread) VALUES ('toy-1', 'toy-thread', 'Toy <toy@example.com>', 'Fixture jetable', '2026-01-15T09:00:00.000Z', 1)").run();
  } finally {
    db.close();
  }
  return dbPath;
}

// The only module that knows the schema. Server and CLI go through these functions.
import { DatabaseSync } from 'node:sqlite';

export const RETENTION_DAYS = 14;
const DAY = 864e5;

export function openStore(path = process.env.DB_PATH || '/data/chats.db') {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    PRAGMA secure_delete = ON;         -- purged messages are overwritten, not just unlinked
    CREATE TABLE IF NOT EXISTS messages (
      id    INTEGER PRIMARY KEY,
      at    INTEGER NOT NULL,          -- unix ms, server receive time
      grp   TEXT NOT NULL,
      title TEXT NOT NULL,
      text  TEXT NOT NULL,
      UNIQUE (grp, title, text)        -- shortcut: drops a sender's exact repeat within 14 days; Android re-posts notifications often
    );
    CREATE INDEX IF NOT EXISTS messages_grp_at ON messages (grp, at);
    CREATE TABLE IF NOT EXISTS cursors (grp TEXT PRIMARY KEY, last_id INTEGER NOT NULL);
  `);
  const q = {
    insert: db.prepare('INSERT OR IGNORE INTO messages (at, grp, title, text) VALUES (?, ?, ?, ?)'),
    countSince: db.prepare('SELECT COUNT(*) AS n FROM messages WHERE grp = ? AND at >= ?'),
    cursor: db.prepare('SELECT last_id FROM cursors WHERE grp = ?'),
    newest: db.prepare('SELECT MAX(id) AS m FROM messages WHERE grp = ? AND id > ?'),
    between: db.prepare('SELECT at, title, text FROM messages WHERE grp = ? AND id > ? AND id <= ? ORDER BY id'),
    // Only ever forward: a stale ack can't re-open already summarised messages.
    ack: db.prepare(`INSERT INTO cursors (grp, last_id) VALUES (?, ?)
                     ON CONFLICT (grp) DO UPDATE SET last_id = excluded.last_id WHERE excluded.last_id > last_id`),
    purge: db.prepare('DELETE FROM messages WHERE at < ?'),
  };
  const cursor = (grp) => q.cursor.get(grp)?.last_id ?? 0;
  return {
    add: (grp, title, text, at = Date.now()) => q.insert.run(at, grp, title, text).changes === 1,
    countLastDay: (grp, now = Date.now()) => q.countSince.get(grp, now - DAY).n,
    cursor,
    newest: (grp) => q.newest.get(grp, cursor(grp)).m ?? 0,
    between: (grp, fromExclusive, toInclusive) => q.between.all(grp, fromExclusive, toInclusive),
    ack: (grp, id) => q.ack.run(grp, id).changes === 1,
    purge: (now = Date.now()) => q.purge.run(now - RETENTION_DAYS * DAY).changes,
    close: () => db.close(),
  };
}

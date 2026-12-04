// The database schema and its migrations, in one place (V5.1.3-A).
//
// The same steps run on both providers: synchronously on node:sqlite (so the
// local server and tests open a ready database at once) and asynchronously on
// Turso. Every step is safe to run again:
//   - tables and indexes use IF NOT EXISTS; a column is added only when missing;
//   - the curriculum skeleton is seeded only into an empty `nodes` table;
//   - the bundled «كنوز مصر» lessons are added only when missing, and lesson 1
//     is marked bundled only while it is the untouched seed draft;
//   - nothing is deleted, no account is created or changed, and no lesson's
//     publication is touched.
// schema_versions records each applied version. A database whose version is
// newer than this code is refused, so older code never writes to it.
import { seedRows } from "./db.mjs";
import { fullContent } from "./demo.mjs";
import { REQUIREMENTS } from "./progressLog.mjs";

export const SCHEMA_VERSION = 7;

export class SchemaError extends Error {
  constructor(message) {
    super(message);
    this.name = "SchemaError";
  }
}

const BASE = [
  "CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,name TEXT NOT NULL,email TEXT UNIQUE NOT NULL,password TEXT NOT NULL,role TEXT NOT NULL DEFAULT 'student',teacher_id TEXT REFERENCES users(id),enrollment TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP)",
  "CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,user_id TEXT REFERENCES users(id) ON DELETE CASCADE,csrf TEXT NOT NULL,expires INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS nodes(id TEXT PRIMARY KEY,parent_id TEXT REFERENCES nodes(id),kind TEXT NOT NULL,title TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'draft',disabled INTEGER NOT NULL DEFAULT 0,sort_order INTEGER NOT NULL DEFAULT 0,version INTEGER NOT NULL DEFAULT 1,content TEXT NOT NULL DEFAULT '{}',updated_at TEXT DEFAULT CURRENT_TIMESTAMP)",
  "CREATE TABLE IF NOT EXISTS history(id INTEGER PRIMARY KEY,node_id TEXT NOT NULL,snapshot TEXT NOT NULL,actor_id TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP)",
  "CREATE TABLE IF NOT EXISTS answers(user_id TEXT REFERENCES users(id),lesson_id TEXT REFERENCES nodes(id),question_id TEXT NOT NULL,correct INTEGER NOT NULL,attempts INTEGER NOT NULL DEFAULT 1,PRIMARY KEY(user_id,lesson_id,question_id))",
  "CREATE TABLE IF NOT EXISTS rewards(user_id TEXT REFERENCES users(id),lesson_id TEXT REFERENCES nodes(id),xp INTEGER NOT NULL,created_at TEXT DEFAULT CURRENT_TIMESTAMP,PRIMARY KEY(user_id,lesson_id))",
  "CREATE TABLE IF NOT EXISTS media(id TEXT PRIMARY KEY,filename TEXT NOT NULL,mime TEXT NOT NULL,size INTEGER NOT NULL,owner_id TEXT REFERENCES users(id),created_at TEXT DEFAULT CURRENT_TIMESTAMP)",
  "CREATE TABLE IF NOT EXISTS schema_versions(version INTEGER PRIMARY KEY,applied_at TEXT DEFAULT CURRENT_TIMESTAMP)",
];
// [version, statements] in order. Versions 1–4 match what earlier releases
// wrote; 5 records the AI usage and admin recovery tables (created since M6).
const VERSIONS = [
  [1, BASE],
  [2, ["CREATE TABLE IF NOT EXISTS learning_state(user_id TEXT REFERENCES users(id) ON DELETE CASCADE,lesson_id TEXT REFERENCES nodes(id),state TEXT NOT NULL DEFAULT '{}',updated_at INTEGER NOT NULL,PRIMARY KEY(user_id,lesson_id))"]],
  [3, [
    "CREATE TABLE IF NOT EXISTS activity_events(id INTEGER PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,lesson_id TEXT NOT NULL,kind TEXT NOT NULL,item_id TEXT NOT NULL,correct INTEGER NOT NULL,created_at INTEGER NOT NULL)",
    "CREATE INDEX IF NOT EXISTS activity_events_user ON activity_events(user_id,created_at)",
    "CREATE TABLE IF NOT EXISTS parent_links(parent_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,created_at INTEGER NOT NULL,PRIMARY KEY(parent_id,student_id))",
    "CREATE TABLE IF NOT EXISTS link_codes(code TEXT PRIMARY KEY,student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,expires INTEGER NOT NULL)",
  ]],
  [4, ["CREATE TABLE IF NOT EXISTS question_support(user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,lesson_id TEXT NOT NULL,question_id TEXT NOT NULL,attempts INTEGER NOT NULL DEFAULT 0,wrong INTEGER NOT NULL DEFAULT 0,levels TEXT NOT NULL DEFAULT '[]',auto_opens INTEGER NOT NULL DEFAULT 0,asked_opens INTEGER NOT NULL DEFAULT 0,outcome TEXT,apply_correct INTEGER,updated_at INTEGER NOT NULL,PRIMARY KEY(user_id,lesson_id,question_id))"]],
  [5, [
    "CREATE TABLE IF NOT EXISTS ai_usage(day TEXT NOT NULL,scope TEXT NOT NULL,key TEXT NOT NULL,requests INTEGER NOT NULL DEFAULT 0,neurons REAL NOT NULL DEFAULT 0,errors INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(day,scope,key))",
    "CREATE TABLE IF NOT EXISTS admin_recovery(secret_hash TEXT PRIMARY KEY,failures INTEGER NOT NULL DEFAULT 0,used_at INTEGER,action TEXT)",
  ]],
  // 6 (V5.1.4): account management. Additive only: an audit log (no foreign
  // key, so an entry outlives nothing it should not) and three user columns.
  // Never holds a password, a hash or a token.
  [6, [
    "CREATE TABLE IF NOT EXISTS audit_log(id INTEGER PRIMARY KEY,actor_id TEXT,action TEXT NOT NULL,target_id TEXT,details TEXT NOT NULL DEFAULT '{}',created_at INTEGER NOT NULL)",
    "CREATE INDEX IF NOT EXISTS audit_log_time ON audit_log(created_at)",
  ]],
  // 7 (V5.1.5): the media library. Additive only: descriptive columns on
  // media (existing rows keep storage 'local') and monthly operation counts
  // of the storage (numbers only).
  [7, ["CREATE TABLE IF NOT EXISTS storage_usage(month TEXT NOT NULL,metric TEXT NOT NULL,value INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(month,metric))"]],
];
// Columns a version adds to an existing table, each only when missing.
const COLUMNS = {
  6: [
    ["users", "must_change_password", "INTEGER NOT NULL DEFAULT 0"],
    ["users", "last_login_at", "INTEGER"],
    ["users", "password_changed_at", "INTEGER"],
  ],
  7: [
    ["media", "original_name", "TEXT"],
    ["media", "title", "TEXT"],
    ["media", "description", "TEXT"],
    ["media", "alt", "TEXT"],
    ["media", "source", "TEXT"],
    ["media", "license", "TEXT"],
    ["media", "kind", "TEXT"],
    ["media", "storage", "TEXT NOT NULL DEFAULT 'local'"],
    ["media", "storage_key", "TEXT"],
    ["media", "unit_id", "TEXT"],
    ["media", "lesson_id", "TEXT"],
    ["media", "updated_at", "INTEGER"],
  ],
};

// The steps as a generator of operations, so one definition serves both the
// synchronous and the asynchronous runner. Each yield is [op, sql, ...args]
// with op get | run; the runner sends back the result.
function* steps({ seed }) {
  for (const [version, statements] of VERSIONS) {
    for (const sql of statements) yield ["run", sql];
    // users.disabled was added after version 1 without a version of its own.
    if (version === 1 && !(yield ["get", "SELECT 1 AS has FROM pragma_table_info('users') WHERE name='disabled'"]))
      yield ["run", "ALTER TABLE users ADD COLUMN disabled INTEGER NOT NULL DEFAULT 0"];
    for (const [table, column, type] of COLUMNS[version] || [])
      if (!(yield ["get", `SELECT 1 AS has FROM pragma_table_info('${table}') WHERE name=?`, column]))
        yield ["run", `ALTER TABLE ${table} ADD COLUMN ${column} ${type}`];
    yield ["run", "INSERT OR IGNORE INTO schema_versions(version) VALUES(?)", version];
  }
  if (seed && !(yield ["get", "SELECT id FROM nodes LIMIT 1"]))
    for (const row of seedRows())
      yield ["run", "INSERT INTO nodes(id,parent_id,kind,title,status,content) VALUES(?,?,?,?,?,?)", ...row];
  // 2026-11-13: the three lessons of «كنوز مصر» open in a student's
  // /classroom with their bundled content once an admin has reviewed and
  // published them. Nothing is published here.
  yield ["run", "UPDATE nodes SET content=json_set(content,'$.bundled',json('true')) WHERE id='lesson-1' AND kind='lesson' AND status='draft' AND version=1 AND json_extract(content,'$.bundled') IS NULL"];
  if (yield ["get", "SELECT 1 AS has FROM nodes WHERE id='egypt-treasures' AND kind='unit'"])
    for (const [i, id] of ["lesson-2", "lesson-3"].entries())
      yield ["run", "INSERT OR IGNORE INTO nodes(id,parent_id,kind,title,status,sort_order,content) VALUES(?,?,?,?,'draft',?,?)",
        id, "egypt-treasures", "lesson", REQUIREMENTS[id].title, i + 2, JSON.stringify({
          bundled: true,
          reviewRequired: true,
          sources: (fullContent(id)?.sources || []).map((s) => ({ ...s, approved: false })),
          questions: [],
          notice: "محتوى هذا الدرس مضمّن في التطبيق؛ راجع مصادره هنا ثم قرّر نشره.",
        })];
}

const VERSION_SQL = "SELECT MAX(version) AS v FROM schema_versions";
const HAS_SCHEMA_SQL = "SELECT 1 AS has FROM sqlite_master WHERE type='table' AND name='schema_versions'";
const tooNew = (v) =>
  new SchemaError(`The database schema is version ${v}, newer than this code (${SCHEMA_VERSION}). Deploy the matching code; nothing was changed.`);

/** node:sqlite: migrate in one transaction, synchronously. */
export function migrateSync(raw, { seed = true } = {}) {
  if (raw.prepare(HAS_SCHEMA_SQL).get()) {
    const v = raw.prepare(VERSION_SQL).get()?.v || 0;
    if (v > SCHEMA_VERSION) throw tooNew(v);
  }
  raw.exec("BEGIN IMMEDIATE");
  try {
    const it = steps({ seed });
    let r = it.next();
    while (!r.done) {
      const [op, sql, ...args] = r.value;
      r = it.next(raw.prepare(sql)[op](...args));
    }
    raw.exec("COMMIT");
  } catch (e) {
    raw.exec("ROLLBACK");
    throw e;
  }
  return SCHEMA_VERSION;
}

/**
 * Any store: migrate in one transaction. `initialize: false` (the server on
 * Turso) refuses a database that was never set up, instead of creating an
 * empty one: run `npm run db:init` for that, once.
 */
export async function migrate(store, { seed = true, initialize = true } = {}) {
  const status = await schemaStatus(store);
  if (status.version > SCHEMA_VERSION) throw tooNew(status.version);
  if (!status.initialized && !initialize)
    throw new SchemaError("The database has no Lamis schema. Run `npm run db:init` once for this database; the server does not create one by itself.");
  await store.transaction(async (tx) => {
    const it = steps({ seed });
    let r = it.next();
    while (!r.done) {
      const [op, sql, ...args] = r.value;
      r = it.next(await tx[op](sql, ...args));
    }
  });
  return SCHEMA_VERSION;
}

/** { initialized, version } of a store. */
export async function schemaStatus(store) {
  if (!(await store.get(HAS_SCHEMA_SQL))) return { initialized: false, version: 0 };
  return { initialized: true, version: (await store.get(VERSION_SQL))?.v || 0 };
}

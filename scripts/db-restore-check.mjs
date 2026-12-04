// Proves a backup can be restored (V5.1.3): loads SQL from stdin into a NEW
// local SQLite file, then checks integrity, foreign keys and the schema, and
// prints row counts to compare with the source. Never writes to the source.
//
//   gpg --batch --decrypt --passphrase-file <key> backup.sql.gpg | \
//     node scripts/db-restore-check.mjs /tmp/restore-check.sqlite
import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { schemaStatus } from "../server/schema.mjs";
import { openSqliteStore } from "../server/store.mjs";

const target = process.argv[2];
if (!target || existsSync(target)) {
  console.error("Give a path for a NEW database file (it must not exist).");
  process.exit(1);
}
let sql = "";
for await (const chunk of process.stdin) sql += chunk;
const raw = new DatabaseSync(target);
raw.exec(sql);
raw.exec("PRAGMA foreign_keys=ON");
const integrity = raw.prepare("PRAGMA integrity_check").get().integrity_check;
const fk = raw.prepare("PRAGMA foreign_key_check").all();
const tables = raw.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map((r) => r.name);
const counts = Object.fromEntries(tables.map((t) => [t, raw.prepare(`SELECT COUNT(*) n FROM "${t}"`).get().n]));
raw.close();
const store = openSqliteStore(target);
const status = await schemaStatus(store);
await store.close();
console.log(JSON.stringify({ integrity, foreignKeyProblems: fk.length, schema: status, counts }, null, 1));
process.exitCode = integrity === "ok" && fk.length === 0 && status.initialized ? 0 : 1;

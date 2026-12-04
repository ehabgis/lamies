// Writes the whole configured database as SQL to stdout (V5.1.3), for an
// encrypted backup. Never write it to a plain file; pipe it into encryption:
//
//   npm run -s db:backup | gpg --batch --symmetric --cipher-algo AES256 \
//     --passphrase-file <key file outside Git> -o lamis-YYYYMMDD.sql.gpg
//
// Reads DB_PROVIDER / LAMIS_DB / TURSO_* like the server. Only reads.
import { resolve } from "node:path";
import { storeConfig, openStore } from "../server/store.mjs";

const lit = (v) => {
  if (v === null || v === undefined) return "NULL";
  if (typeof v === "number" || typeof v === "bigint") return String(v);
  if (v instanceof Uint8Array || v instanceof ArrayBuffer) return `X'${Buffer.from(v).toString("hex")}'`;
  return `'${String(v).replace(/'/g, "''")}'`;
};
const out = (s) => process.stdout.write(s + "\n");
let db;
try {
  db = await openStore(storeConfig(process.env, { defaultPath: resolve("server/data/lamis.sqlite") }));
  // A consistent copy: all reads inside one transaction.
  await db.transaction(async (tx) => {
    const objects = await tx.all("SELECT type,name,sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'libsql_%' AND name NOT LIKE '_litestream%' ORDER BY CASE type WHEN 'table' THEN 0 ELSE 1 END, name");
    out(`-- Lamis database backup ${new Date().toISOString()}`);
    out("PRAGMA foreign_keys=OFF;");
    out("BEGIN;");
    for (const o of objects.filter((x) => x.type === "table")) {
      out(`${o.sql};`);
      const rows = await tx.all(`SELECT * FROM "${o.name}"`);
      for (const r of rows) out(`INSERT INTO "${o.name}"(${Object.keys(r).map((c) => `"${c}"`).join(",")}) VALUES(${Object.values(r).map(lit).join(",")});`);
      out(`-- ${o.name}: ${rows.length} rows`);
    }
    for (const o of objects.filter((x) => x.type !== "table")) out(`${o.sql};`);
    out("COMMIT;");
  });
} catch (e) {
  console.error(`db:backup stopped: ${e.message}`);
  process.exitCode = 1;
} finally {
  await db?.close();
}

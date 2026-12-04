// Sets up or upgrades the Lamis schema in the configured database, once
// (V5.1.3-A). Safe to run again: it only adds what is missing (schema.mjs).
//
//   npm run db:init -- --check   report the schema version, change nothing
//   npm run db:init              create or upgrade the schema
//
// It reads DB_PROVIDER, LAMIS_DB, TURSO_DATABASE_URL and TURSO_AUTH_TOKEN like
// the server. It never creates an account and never prints the URL or token.
import { resolve } from "node:path";
import { storeConfig, openStore, describeStore } from "../server/store.mjs";
import { migrate, schemaStatus, SCHEMA_VERSION } from "../server/schema.mjs";

const checkOnly = process.argv.includes("--check");
let db;
try {
  const config = storeConfig(process.env, { defaultPath: resolve("server/data/lamis.sqlite") });
  db = await openStore(config);
  const before = await schemaStatus(db);
  console.log(`Database: ${describeStore(config)}. Schema: ${before.initialized ? `version ${before.version}` : "none"}; this code: ${SCHEMA_VERSION}.`);
  if (checkOnly) {
    const counts = before.initialized
      ? await db.get("SELECT (SELECT COUNT(*) FROM users) AS users, (SELECT COUNT(*) FROM nodes) AS nodes, (SELECT COUNT(*) FROM nodes WHERE status='published') AS published")
      : null;
    if (counts) console.log(`Rows: ${counts.users} accounts, ${counts.nodes} curriculum nodes (${counts.published} published).`);
  } else {
    await migrate(db, { initialize: true });
    const after = await schemaStatus(db);
    console.log(before.version === after.version ? `Nothing to change: schema version ${after.version}.` : `Schema is now version ${after.version}.`);
  }
} catch (e) {
  console.error(`db:init stopped: ${e.message}`);
  process.exitCode = 1;
} finally {
  await db?.close();
}

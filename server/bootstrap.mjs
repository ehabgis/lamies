import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { storeConfig, openStore, describeStore, isUniqueViolation } from "./store.mjs";
import { migrate } from "./schema.mjs";
import { hashPassword } from "./index.mjs";
const email = String(process.env.ADMIN_EMAIL || "")
  .trim()
  .toLowerCase();
if (!/^\S+@\S+\.\S+$/.test(email)) {
  console.error("Set ADMIN_EMAIL to your administrator email.");
  process.exit(1);
}
let password = process.env.ADMIN_PASSWORD;
if (!password) {
  if (stdin.isTTY) {
    console.error(
      "For a private password prompt use: IFS= read -rs ADMIN_PASSWORD; export ADMIN_PASSWORD (Bash), then run this command. Or pipe the password through stdin.",
    );
    process.exit(1);
  }
  const rl = createInterface({ input: stdin, output: stdout, terminal: false });
  password = await rl.question("");
  rl.close();
}
if (!password || password.length < 12 || password.length > 200) {
  console.error("Administrator password must contain 12–200 characters.");
  process.exit(1);
}
// The same database the server uses (DB_PROVIDER, LAMIS_DB or TURSO_*).
// On Turso the database must already be set up with `npm run db:init`;
// bootstrap never creates a schema there.
let config, db;
try {
  config = storeConfig(process.env, { defaultPath: resolve("server/data/lamis.sqlite") });
  db = await openStore(config);
  await migrate(db, { initialize: config.provider === "sqlite" });
  if (await db.get("SELECT id FROM users WHERE email=?", email)) {
    console.error("Account already exists. Bootstrap does not overwrite users.");
    process.exitCode = 1;
  } else {
    await db.run(
      "INSERT INTO users(id,name,email,password,role) VALUES(?,?,?,?,?)",
      randomBytes(12).toString("hex"),
      process.env.ADMIN_NAME || "مدير المنصة",
      email,
      hashPassword(password),
      "super_admin",
    );
    console.log(`Administrator created in ${describeStore(config)}. Sign in using the configured email and password.`);
  }
} catch (e) {
  console.error(isUniqueViolation(e) ? "Account already exists. Bootstrap does not overwrite users." : `Bootstrap failed: ${e.message}`);
  process.exitCode = 1;
} finally {
  await db?.close();
}

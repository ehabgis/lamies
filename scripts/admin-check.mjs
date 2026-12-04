// Read-only sign-in check for an administrator (V5.1.4). Run it on your own
// computer when the admin cannot sign in; it never changes the database and
// never prints the password or its hash.
//
//   ADMIN_EMAIL=… and the password on stdin (or ADMIN_PASSWORD), with the same
//   DB_PROVIDER / TURSO_* as the server:
//     IFS= read -rs -p 'Admin password: ' ADMIN_PASSWORD; echo; export ADMIN_PASSWORD
//     node scripts/admin-check.mjs; unset ADMIN_PASSWORD
//
// It reports: whether an account has that email, its role and state, whether
// the password matches, and — when it does not — whether the password with
// what Bash `read -s` (without -r) drops would match: backslashes removed and
// spaces trimmed at both ends.
import { createInterface } from "node:readline/promises";
import { stdin } from "node:process";
import { resolve } from "node:path";
import { scryptSync, timingSafeEqual } from "node:crypto";
import { storeConfig, openStore, describeStore } from "../server/store.mjs";

// Same check as the server (server/index.mjs: salt:hash, scrypt 64 bytes).
export function passwordMatches(password, stored) {
  const [salt, hash] = String(stored || "").split(":");
  if (!salt || !hash) return false;
  const want = Buffer.from(hash, "hex");
  const got = scryptSync(String(password), salt, 64);
  return want.length === got.length && timingSafeEqual(got, want);
}
// What `read -s` without -r stores for what was typed.
export const readWithoutR = (typed) => typed.replace(/\\(.)/g, "$1").replace(/\\$/, "").trim();

async function main() {
  const email = String(process.env.ADMIN_EMAIL || "").trim().toLowerCase();
  if (!email) {
    console.error("Set ADMIN_EMAIL to the administrator email.");
    process.exit(1);
  }
  let password = process.env.ADMIN_PASSWORD;
  if (!password && !stdin.isTTY) {
    const rl = createInterface({ input: stdin, terminal: false });
    password = await rl.question("");
    rl.close();
  }
  if (!password) {
    console.error("Give the password through ADMIN_PASSWORD (IFS= read -rs) or stdin.");
    process.exit(1);
  }
  let db;
  try {
    const config = storeConfig(process.env, { defaultPath: resolve("server/data/lamis.sqlite") });
    db = await openStore(config);
    console.log(`Database: ${describeStore(config)}`);
    const u = await db.get("SELECT role, disabled, password FROM users WHERE email=?", email);
    if (!u) {
      const admins = (await db.get("SELECT COUNT(*) AS n FROM users WHERE role='super_admin'")).n;
      console.log(`No account has this email. Administrators in this database: ${admins}. Check the spelling of the email.`);
      process.exitCode = 2;
      return;
    }
    console.log(`Account found. Role: ${u.role}. ${u.disabled ? "DISABLED." : "Enabled."}`);
    if (passwordMatches(password, u.password)) {
      console.log("Password: MATCHES. Signing in with this email and password should work.");
    } else if (readWithoutR(password) !== password && passwordMatches(readWithoutR(password), u.password)) {
      console.log("Password: does not match as typed, but MATCHES with backslashes removed / spaces trimmed:");
      console.log("bootstrap stored it through `read -s` without -r. Sign in with that form of the password.");
    } else {
      console.log("Password: does NOT match. The account and its role are fine; the password typed is not the one stored.");
    }
    if (process.exitCode === undefined && !passwordMatches(password, u.password)) process.exitCode = 3;
  } catch (e) {
    console.error(`Check failed: ${e.message}`);
    process.exitCode = 1;
  } finally {
    await db?.close();
  }
}
if (import.meta.url === `file://${process.argv[1]}`) await main();

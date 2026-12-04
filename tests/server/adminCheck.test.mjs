// V5.1.4: the read-only admin sign-in check (scripts/admin-check.mjs).
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { hashPassword } from "../../server/index.mjs";
import { migrateSync } from "../../server/schema.mjs";
import { passwordMatches, readWithoutR } from "../../scripts/admin-check.mjs";

test("passwordMatches uses the server's hash format", () => {
  const h = hashPassword("Strong-pass-2026");
  assert.equal(passwordMatches("Strong-pass-2026", h), true);
  assert.equal(passwordMatches("Strong-pass-2027", h), false);
  assert.equal(passwordMatches("x", "not-a-hash"), false);
});

test("readWithoutR is what Bash `read -s` (no -r) keeps", () => {
  assert.equal(readWithoutR("ab\\cd\\\\ef"), "abcd\\ef");
  assert.equal(readWithoutR("  pass word  "), "pass word");
  assert.equal(readWithoutR("plain-pass"), "plain-pass");
});

test("the script reports found / match / backslash case / no account, and changes nothing", () => {
  const dir = mkdtempSync(join(tmpdir(), "lamis-admin-check-"));
  const file = join(dir, "t.sqlite");
  const raw = new DatabaseSync(file);
  migrateSync(raw);
  // As if bootstrapped through `read -s`: "My\\Pass-2026!" was typed, "MyPass-2026!" stored.
  raw.prepare("INSERT INTO users(id,name,email,password,role) VALUES(?,?,?,?,?)").run("a1", "مدير", "boss@example.test", hashPassword("MyPass-2026!"), "super_admin");
  const before = raw.prepare("SELECT password FROM users").get().password;
  raw.close();
  const run = (email, password) => spawnSync(process.execPath, ["scripts/admin-check.mjs"], {
    env: { PATH: process.env.PATH, LAMIS_DB: file, ADMIN_EMAIL: email, ADMIN_PASSWORD: password }, encoding: "utf8",
  });
  try {
    let r = run("Boss@Example.test", "MyPass-2026!");
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Role: super_admin\. Enabled\./);
    assert.match(r.stdout, /Password: MATCHES/);
    r = run("boss@example.test", "My\\Pass-2026!");
    assert.equal(r.status, 3);
    assert.match(r.stdout, /MATCHES with backslashes removed/);
    r = run("boss@example.test", "wrong-pass-2026");
    assert.equal(r.status, 3);
    assert.match(r.stdout, /does NOT match/);
    r = run("nobody@example.test", "x-long-password");
    assert.equal(r.status, 2);
    assert.match(r.stdout, /No account has this email\. Administrators in this database: 1/);
    for (const x of [r.stdout, r.stderr]) assert.doesNotMatch(x, /MyPass|[0-9a-f]{64}/);
    const after = new DatabaseSync(file);
    assert.equal(after.prepare("SELECT password FROM users").get().password, before);
    assert.equal(after.prepare("SELECT COUNT(*) n FROM sessions").get().n, 0);
    after.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

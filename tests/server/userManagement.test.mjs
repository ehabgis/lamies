// V5.1.4 account management: administrator password resets, forced change of
// a temporary password, a person's own password change, ending sessions,
// protection of the first platform administrator, re-authentication, audit.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp, hashPassword } from "../../server/index.mjs";
import { passwordProblem } from "../../server/accounts.mjs";

const ADMIN_PW = "admin-pass-2026";

async function boot() {
  const dir = mkdtempSync(join(tmpdir(), "lamis-users-"));
  const app = createApp({ dbPath: join(dir, "db.sqlite"), uploadDir: join(dir, "up") });
  const server = http.createServer(app.handler);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (path, method = "GET", data, who = {}, extra = {}) => {
    const r = await fetch(base + path, {
      method,
      headers: {
        ...(data ? { "Content-Type": "application/json" } : {}),
        ...(who.cookie ? { Cookie: who.cookie, "X-CSRF-Token": who.csrf } : {}),
        ...extra,
      },
      body: data ? JSON.stringify(data) : undefined,
    });
    const text = await r.text();
    return { status: r.status, value: JSON.parse(text || "{}"), text, cookie: r.headers.get("set-cookie")?.split(";")[0] };
  };
  const login = async (email, password) => {
    const r = await call("/api/auth/login", "POST", { email, password });
    return r.status === 200 ? { cookie: r.cookie, csrf: r.value.csrfToken, user: r.value.user } : { status: r.status };
  };
  const add = (id, email, role, password, created = "2026-01-01 00:00:00") =>
    app.db.prepare("INSERT INTO users(id,name,email,password,role,created_at) VALUES(?,?,?,?,?,?)").run(id, `اسم ${id}`, email, hashPassword(password), role, created);
  const close = async () => {
    await new Promise((r) => server.close(r));
    app.close();
    rmSync(dir, { recursive: true, force: true });
  };
  return { app, call, login, add, close };
}

test("password rule: length, letters and digits, no edge spaces", () => {
  assert.match(passwordProblem("short1"), /10/);
  assert.match(passwordProblem("abcdefghijk"), /حروفًا وأرقامًا/);
  assert.match(passwordProblem(" lamis-2026-ok "), /مسافة/);
  assert.equal(passwordProblem("lamis-2026-ok"), "");
  assert.match(passwordProblem("lamis-2026-o", { min: 12 }) || "", /^$/);
  assert.match(passwordProblem("lamis-26-ok", { min: 12 }), /12/);
  assert.match(passwordProblem("maryam2026xyz", { email: "maryam@example.test" }), /اسم الدخول/);
});

test("administrator resets student, teacher and parent passwords safely", async () => {
  const s = await boot();
  try {
    s.add("root", "root@example.test", "super_admin", ADMIN_PW, "2025-01-01 00:00:00");
    s.add("stu", "stu@example.test", "student", "student-pass-1");
    s.add("tch", "tch@example.test", "teacher", "teacher-pass-1");
    s.add("par", "par@example.test", "parent", "parent-pass-11");
    // Progress, points, an achievement-bearing reward and a parent link.
    s.app.db.prepare("INSERT INTO rewards(user_id,lesson_id,xp) VALUES('stu','lesson-1',30)").run();
    s.app.db.prepare("INSERT INTO answers(user_id,lesson_id,question_id,correct,attempts) VALUES('stu','lesson-1','q1',1,2)").run();
    s.app.db.prepare("INSERT INTO learning_state(user_id,lesson_id,state,updated_at) VALUES('stu','lesson-1','{\"mode\":\"quiz\"}',1)").run();
    s.app.db.prepare("INSERT INTO parent_links(parent_id,student_id,created_at) VALUES('par','stu',1)").run();
    const before = JSON.stringify(["rewards", "answers", "learning_state", "parent_links"].map((t) => s.app.db.prepare(`SELECT * FROM ${t}`).all()));

    const admin = await s.login("root@example.test", ADMIN_PW);
    const oldStudent = await s.login("stu@example.test", "student-pass-1");

    // The list never carries a password or its hash.
    const list = await s.call("/api/admin/users", "GET", undefined, admin);
    assert.equal(list.status, 200);
    assert.ok(!/password"\s*:/.test(list.text.replace(/mustChangePassword/g, "")));
    const stored = s.app.db.prepare("SELECT password FROM users WHERE id='stu'").get().password;
    assert.ok(!list.text.includes(stored.split(":")[1].slice(0, 16)));
    const listed = list.value.users.find((u) => u.id === "stu");
    assert.equal(listed.activeSessions, 1);
    assert.ok(listed.lastLoginAt > 0);
    assert.equal(list.value.users.find((u) => u.id === "root").primary, true);

    // Re-authentication: missing or wrong → refused, nothing changed.
    const temp = "Temp-pass-2026x";
    assert.equal((await s.call("/api/admin/users/stu/password", "POST", { password: temp }, admin)).value.reason, "reauth");
    assert.equal((await s.call("/api/admin/users/stu/password", "POST", { password: temp, confirmPassword: "wrong-one-123" }, admin)).status, 403);
    assert.equal(s.app.db.prepare("SELECT password FROM users WHERE id='stu'").get().password, stored);
    // Weak temporary password.
    assert.equal((await s.call("/api/admin/users/stu/password", "POST", { password: "abc", confirmPassword: ADMIN_PW }, admin)).status, 400);
    // CSRF token is still required.
    assert.equal((await s.call("/api/admin/users/stu/password", "POST", { password: temp, confirmPassword: ADMIN_PW }, { cookie: admin.cookie, csrf: "bad" })).value.reason, "csrf");

    for (const [id, email, old] of [["stu", "stu@example.test", "student-pass-1"], ["tch", "tch@example.test", "teacher-pass-1"], ["par", "par@example.test", "parent-pass-11"]]) {
      const r = await s.call(`/api/admin/users/${id}/password`, "POST", { password: temp, mustChange: true, confirmPassword: ADMIN_PW }, admin);
      assert.equal(r.status, 200, id);
      assert.equal(r.value.user.mustChangePassword, true);
      assert.equal((await s.login(email, old)).status, 401, `${id}: old password refused`);
      const fresh = await s.login(email, temp);
      assert.equal(fresh.user.mustChangePassword, true);
      // Only who-am-I, the change itself and sign-out answer until it is changed.
      const blocked = await s.call("/api/catalog", "GET", undefined, fresh);
      assert.equal(blocked.status, 403);
      assert.equal(blocked.value.reason, "password_change");
      assert.equal((await s.call("/api/auth/me", "GET", undefined, fresh)).value.user.mustChangePassword, true);
      const mine = `${id}-Own-pass-77`;
      assert.equal((await s.call("/api/auth/password", "POST", { currentPassword: temp, newPassword: mine }, fresh)).status, 200);
      assert.equal((await s.call("/api/catalog", "GET", undefined, fresh)).status, 200);
      assert.equal((await s.login(email, temp)).status, 401);
      assert.ok((await s.login(email, mine)).cookie);
    }
    // The student's earlier session ended with the reset.
    assert.equal((await s.call("/api/auth/me", "GET", undefined, oldStudent)).value.user, null);
    // Progress, points and the parent link are untouched.
    const after = JSON.stringify(["rewards", "answers", "learning_state", "parent_links"].map((t) => s.app.db.prepare(`SELECT * FROM ${t}`).all()));
    assert.equal(after, before);

    // Audit: one entry per reset, with no password text anywhere in the log.
    const log = await s.call("/api/admin/audit", "GET", undefined, admin);
    assert.equal(log.value.entries.filter((e) => e.action === "password_reset").length, 3);
    assert.ok(log.value.entries.some((e) => e.action === "reauth_failed"));
    const raw = JSON.stringify(s.app.db.prepare("SELECT * FROM audit_log").all());
    for (const secret of [temp, ADMIN_PW, "wrong-one-123", "stu-Own-pass-77"]) assert.ok(!raw.includes(secret), secret);
  } finally {
    await s.close();
  }
});

test("own password change: current password, strength, other sessions end", async () => {
  const s = await boot();
  try {
    s.add("t1", "t1@example.test", "teacher", "teacher-pass-1");
    const a = await s.login("t1@example.test", "teacher-pass-1");
    const b = await s.login("t1@example.test", "teacher-pass-1");
    const wrong = await s.call("/api/auth/password", "POST", { currentPassword: "nope-nope-12", newPassword: "New-pass-2026" }, a);
    assert.equal(wrong.status, 403);
    assert.equal(wrong.value.reason, "current_password");
    assert.equal((await s.call("/api/auth/password", "POST", { currentPassword: "teacher-pass-1", newPassword: "weak" }, a)).status, 400);
    assert.equal((await s.call("/api/auth/password", "POST", { currentPassword: "teacher-pass-1", newPassword: "teacher-pass-1" }, a)).status, 400);
    assert.equal((await s.call("/api/auth/password", "POST", { currentPassword: "teacher-pass-1", newPassword: "New-pass-2026" }, { cookie: a.cookie })).status, 403, "CSRF");
    assert.equal((await s.call("/api/auth/password", "POST", { currentPassword: "teacher-pass-1", newPassword: "New-pass-2026" }, a)).status, 200);
    assert.equal((await s.call("/api/auth/me", "GET", undefined, a)).value.user.id, "t1", "this session stays");
    assert.equal((await s.call("/api/auth/me", "GET", undefined, b)).value.user, null, "the other session ended");
    assert.equal((await s.login("t1@example.test", "teacher-pass-1")).status, 401);
    assert.ok((await s.login("t1@example.test", "New-pass-2026")).cookie);
    // Repeated wrong current passwords are limited.
    let last;
    for (let i = 0; i < 6; i++) last = await s.call("/api/auth/password", "POST", { currentPassword: "nope-nope-12", newPassword: "Other-pass-2026" }, a);
    assert.equal(last.status, 429);
  } finally {
    await s.close();
  }
});

test("only the platform administrator manages accounts; the first one is protected", async () => {
  const s = await boot();
  try {
    s.add("root", "root@example.test", "super_admin", ADMIN_PW, "2025-01-01 00:00:00");
    s.add("sa2", "sa2@example.test", "super_admin", "second-admin-1", "2025-06-01 00:00:00");
    s.add("cad", "cad@example.test", "content_admin", "content-pass-1");
    s.add("tch", "tch@example.test", "teacher", "teacher-pass-1");
    s.add("stu", "stu@example.test", "student", "student-pass-1");
    const body = { password: "Temp-pass-2026x", confirmPassword: "content-pass-1" };
    for (const [email, pw] of [["cad@example.test", "content-pass-1"], ["tch@example.test", "teacher-pass-1"], ["stu@example.test", "student-pass-1"]]) {
      const who = await s.login(email, pw);
      assert.equal((await s.call("/api/admin/users", "GET", undefined, who)).status, 403, email);
      assert.equal((await s.call("/api/admin/users/stu/password", "POST", body, who)).status, 403, email);
      assert.equal((await s.call("/api/admin/users/root/password", "POST", body, who)).status, 403, email);
      assert.equal((await s.call("/api/admin/users/stu/revoke-sessions", "POST", body, who)).status, 403, email);
      assert.equal((await s.call("/api/admin/users/stu", "PUT", { enabled: false, ...body }, who)).status, 403, email);
      assert.equal((await s.call("/api/admin/audit", "GET", undefined, who)).status, 403, email);
    }
    const second = await s.login("sa2@example.test", "second-admin-1");
    const conf = { confirmPassword: "second-admin-1" };
    // Another administrator cannot disable, demote, reset or sign out the first one.
    assert.equal((await s.call("/api/admin/users/root", "PUT", { enabled: false, ...conf }, second)).status, 403);
    assert.equal((await s.call("/api/admin/users/root", "PUT", { role: "teacher", ...conf }, second)).status, 403);
    assert.equal((await s.call("/api/admin/users/root/password", "POST", { password: "Temp-pass-2026x", ...conf }, second)).status, 403);
    assert.equal((await s.call("/api/admin/users/root/revoke-sessions", "POST", conf, second)).status, 403);
    const root = await s.login("root@example.test", ADMIN_PW);
    assert.ok(root.cookie, "the first administrator still signs in");
    // Nobody removes their own administrator role or resets their own password here.
    assert.equal((await s.call("/api/admin/users/root", "PUT", { enabled: false, confirmPassword: ADMIN_PW }, root)).status, 400);
    assert.equal((await s.call("/api/admin/users/root/password", "POST", { password: "Temp-pass-2026x", confirmPassword: ADMIN_PW }, root)).status, 400);
    // Role change and disabling ask for the password; then they apply and end sessions.
    const tch = await s.login("tch@example.test", "teacher-pass-1");
    assert.equal((await s.call("/api/admin/users/tch", "PUT", { role: "content_admin" }, root)).value.reason, "reauth");
    assert.equal((await s.call("/api/admin/users/tch", "PUT", { role: "content_admin", confirmPassword: ADMIN_PW }, root)).status, 200);
    assert.equal((await s.call("/api/auth/me", "GET", undefined, tch)).value.user, null);
    // A name change alone needs no password and keeps sessions.
    const stu = await s.login("stu@example.test", "student-pass-1");
    assert.equal((await s.call("/api/admin/users/stu", "PUT", { name: "اسم جديد" }, root)).value.user.name, "اسم جديد");
    assert.equal((await s.call("/api/auth/me", "GET", undefined, stu)).value.user.name, "اسم جديد");
    // Duplicate sign-in name.
    assert.equal((await s.call("/api/admin/users/stu", "PUT", { email: "tch@example.test", confirmPassword: ADMIN_PW }, root)).status, 409);
    // Ending sessions.
    const ended = await s.call("/api/admin/users/stu/revoke-sessions", "POST", { confirmPassword: ADMIN_PW }, root);
    assert.equal(ended.value.ended, 2, "both of the student's sessions");
    assert.equal((await s.call("/api/auth/me", "GET", undefined, stu)).value.user, null);
    // The second administrator may be disabled while another remains.
    assert.equal((await s.call("/api/admin/users/sa2", "PUT", { enabled: false, confirmPassword: ADMIN_PW }, root)).status, 200);
    // Wrong re-authentication is limited: 5 failures a minute.
    let last;
    for (let i = 0; i < 6; i++) last = await s.call("/api/admin/users/stu/revoke-sessions", "POST", { confirmPassword: "wrong-pass-123" }, root);
    assert.equal(last.status, 429);
  } finally {
    await s.close();
  }
});

test("schema 6 upgrades a version-5 database without touching accounts", async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const { migrateSync, SCHEMA_VERSION } = await import("../../server/schema.mjs");
  const raw = new DatabaseSync(":memory:");
  migrateSync(raw);
  // Back to what V5.1.3 left: no audit log, no new columns, version 5.
  raw.exec("DROP TABLE audit_log");
  for (const c of ["must_change_password", "last_login_at", "password_changed_at"]) raw.exec(`ALTER TABLE users DROP COLUMN ${c}`);
  raw.exec("DELETE FROM schema_versions WHERE version>=6");
  const hash = hashPassword("admin-pass-2026");
  raw.prepare("INSERT INTO users(id,name,email,password,role) VALUES('a','مدير','a@example.test',?,'super_admin')").run(hash);
  const nodes = raw.prepare("SELECT COUNT(*) n FROM nodes").get().n;
  assert.equal(migrateSync(raw), SCHEMA_VERSION);
  assert.ok(SCHEMA_VERSION >= 6);
  const u = raw.prepare("SELECT * FROM users WHERE id='a'").get();
  assert.equal(u.password, hash);
  assert.equal(u.must_change_password, 0);
  assert.equal(u.last_login_at, null);
  assert.equal(raw.prepare("SELECT COUNT(*) n FROM nodes").get().n, nodes);
  assert.equal(raw.prepare("SELECT COUNT(*) n FROM audit_log").get().n, 0);
  // Running it again changes nothing.
  migrateSync(raw);
  assert.equal(raw.prepare("SELECT MAX(version) v FROM schema_versions").get().v, SCHEMA_VERSION);
  raw.close();
});

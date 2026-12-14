// V5.1.3-A: the whole API on each database provider. The same flows run on
// node:sqlite and on the Turso adapter (with fakeLibsql.mjs standing in for
// the network client; not proof of a real Turso connection).
//
// Covered: accounts and password hashing, sessions, a restart keeping data,
// published content, progress, points awarded once under parallel requests,
// parent authorisation, the all-or-nothing content import, AI daily limits
// under concurrency, one-time admin recovery under concurrency, and the
// behaviour when the database is missing, misconfigured or unreachable.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp, startServer, hashPassword } from "../../server/index.mjs";
import { recoveryConfig } from "../../server/adminRecovery.mjs";
import { createAiGuard, estimateNeurons } from "../../server/aiGuard.mjs";
import { openStore, openSqliteStore, storeConfig, StoreConfigError } from "../../server/store.mjs";
import { migrate, migrateSync } from "../../server/schema.mjs";
import { fakeLibsql } from "./fakeLibsql.mjs";

const TURSO_ENV = { DB_PROVIDER: "turso", TURSO_DATABASE_URL: "libsql://lamies-v513-test-example.turso.io", TURSO_AUTH_TOKEN: "test-token-not-real" };
const quiet = () => {};

// One "deployment" of the database that can be opened by several app
// instances in turn (a restart), on either provider.
async function backend(kind) {
  const dir = mkdtempSync(join(tmpdir(), `lamis-persist-${kind}-`));
  if (kind === "sqlite") {
    const dbPath = join(dir, "t.sqlite");
    let current;
    return {
      dir,
      open: (extra = {}) => (current = createApp({ dbPath, uploadDir: join(dir, "up"), aiKey: "", cloudflareAccountId: "", cloudflareToken: "", recoveryLog: quiet, ...extra })),
      sql: () => current.db,
      cleanup: () => rmSync(dir, { recursive: true, force: true }),
    };
  }
  const fake = fakeLibsql({ path: join(dir, "remote.sqlite") });
  // `npm run db:init`, once, before the server starts.
  const init = await openStore(storeConfig(TURSO_ENV), { createClient: fake.createClient, log: quiet });
  await migrate(init, { initialize: true });
  await init.close();
  return {
    dir,
    fake,
    open: (extra = {}) =>
      createApp({ env: TURSO_ENV, storeDeps: { createClient: fake.createClient, log: quiet }, dbPath: join(dir, "must-not-exist.sqlite"), uploadDir: join(dir, "up"), aiKey: "", cloudflareAccountId: "", cloudflareToken: "", recoveryLog: quiet, ...extra }),
    sql: () => fake.raw,
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

async function serve(app) {
  await app.ready;
  const server = http.createServer(app.handler);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const api = async (path, method = "GET", data, who = {}) => {
    const r = await fetch(base + path, {
      method,
      headers: {
        ...(data !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(who.cookie ? { Cookie: who.cookie, "X-CSRF-Token": who.csrf } : {}),
      },
      body: data !== undefined ? JSON.stringify(data) : undefined,
    });
    let value = {};
    try {
      value = await r.json();
    } catch {}
    return { status: r.status, value, cookie: r.headers.get("set-cookie")?.split(";")[0] };
  };
  const login = async (username, password) => {
    const r = await api("/api/auth/login", "POST", { username, password });
    assert.equal(r.status, 200, `login ${username}`);
    return { cookie: r.cookie, csrf: r.value.csrfToken, id: r.value.user.id };
  };
  const stop = async () => {
    await new Promise((r) => server.close(r));
    await app.close();
  };
  const raw = (path, init) => fetch(base + path, init);
  return { api, login, raw, stop };
}

const LESSON = {
  reviewRequired: false,
  sources: [{ id: "s1", title: "مصدر", text: "الحديد مورد معدني.", approved: true }],
  questions: [{ id: "q1", type: "boolean", prompt: "الحديد مورد معدني؟", answer: true, explanation: "نعم." }],
  completionXp: 30,
};

function seedPeople(raw) {
  const add = raw.prepare("INSERT INTO users(id,name,email,password,role,enrollment) VALUES(?,?,?,?,?,?)");
  add.run("adm", "مدير", "admin@example.test", hashPassword("admin-password-1"), "super_admin", null);
  add.run("stu", "طالب", "student@example.test", hashPassword("student-pass-1"), "student", JSON.stringify({ yearId: "grade-5-term-1-2026" }));
  add.run("stu2", "طالب٢", "student2@example.test", hashPassword("student-pass-2"), "student", JSON.stringify({ yearId: "grade-5-term-1-2026" }));
  add.run("par", "ولي", "parent@example.test", hashPassword("parent-pass-1"), "parent", null);
  add.run("par2", "ولي٢", "parent2@example.test", hashPassword("parent-pass-2"), "parent", null);
  raw.prepare("UPDATE nodes SET status='published' WHERE id='egypt-treasures'").run();
  raw.prepare("UPDATE nodes SET status='published',content=? WHERE id='lesson-1'").run(JSON.stringify(LESSON));
}

for (const kind of ["sqlite", "turso"]) {
  test(`${kind}: accounts, hashed passwords and sessions survive a restart; logout ends the session`, async () => {
    const b = await backend(kind);
    let s = await serve(b.open());
    try {
      const reg = await s.api("/api/auth/register", "POST", { name: "طالب جديد", username: "new_student", password: "a-long-password" });
      assert.equal(reg.status, 201);
      const stored = b.sql().prepare("SELECT password FROM users WHERE email='new_student'").get().password;
      assert.match(stored, /^[0-9a-f]{32}:[0-9a-f]{128}$/, "scrypt salt:hash");
      assert.ok(!stored.includes("a-long-password"));
      assert.match(b.sql().prepare("SELECT token FROM sessions").get().token, /^[0-9a-f]{64}$/, "only the cookie's digest is stored");
      const who = { cookie: reg.cookie, csrf: reg.value.csrfToken };
      assert.equal((await s.api("/api/auth/me", "GET", undefined, who)).value.user.username, "new_student");
      assert.equal((await s.api("/api/auth/login", "POST", { username: "new_student", password: "wrong-password" })).status, 401);
      // Restart: the account and its session are still there.
      await s.stop();
      s = await serve(b.open());
      assert.equal((await s.api("/api/auth/me", "GET", undefined, who)).value.user.username, "new_student");
      assert.equal((await s.api("/api/auth/logout", "POST", {}, who)).status, 200);
      assert.equal((await s.api("/api/auth/me", "GET", undefined, who)).value.user, null);
      await s.login("new_student", "a-long-password");
    } finally {
      await s.stop();
      b.cleanup();
    }
  });

  test(`${kind}: ten parallel sign-ups with one username create one account`, async () => {
    const b = await backend(kind);
    // Hold every "is this email taken?" read until all ten have asked, so
    // all of them pass the check and race to insert: the UNIQUE email must
    // turn the losers into 409, never 500 and never a second account.
    const inner = kind === "sqlite" ? openSqliteStore(join(b.dir, "t.sqlite")) : await openStore(storeConfig(TURSO_ENV), { createClient: b.fake.createClient, log: quiet });
    if (kind === "sqlite") migrateSync(inner.raw);
    let waiting = [];
    const store = {
      ...inner,
      get: async (sql, ...args) => {
        if (sql === "SELECT id FROM users WHERE email=?") {
          const r = await inner.get(sql, ...args);
          await new Promise((go) => {
            waiting.push(go);
            if (waiting.length === 10) waiting.forEach((g) => g());
          });
          return r;
        }
        return inner.get(sql, ...args);
      },
    };
    const s = await serve(createApp({ store, uploadDir: join(b.dir, "up"), aiKey: "", cloudflareAccountId: "", cloudflareToken: "", recoveryLog: quiet }));
    try {
      const results = await Promise.all(
        Array.from({ length: 10 }, (_, i) => s.api("/api/auth/register", "POST", { name: `طالب ${i}`, username: "same_name", password: "a-long-password" })),
      );
      assert.equal(waiting.length, 10, "all ten passed the check before any insert");
      assert.deepEqual(results.map((r) => r.status).sort(), [201, ...Array(9).fill(409)]);
      assert.equal((await inner.get("SELECT COUNT(*) n FROM users WHERE email='same_name'")).n, 1);
    } finally {
      await s.stop();
      b.cleanup();
    }
  });

  test(`${kind}: published lesson, progress and points: awarded once under 20 parallel completes; kept after restart`, async () => {
    const b = await backend(kind);
    let s = await serve(b.open());
    try {
      seedPeople(b.sql());
      const student = await s.login("student@example.test", "student-pass-1");
      const catalog = await s.api("/api/catalog", "GET", undefined, student);
      assert.ok(catalog.value.nodes.some((n) => n.id === "lesson-1"));
      const lesson = await s.api("/api/lessons/lesson-1", "GET", undefined, student);
      assert.equal(lesson.status, 200);
      assert.equal(lesson.value.lesson.content.questions[0].answer, undefined, "no answer before trying");
      const ans = await s.api("/api/lessons/lesson-1/answers", "POST", { questionId: "q1", answer: true }, student);
      assert.equal(ans.value.correct, true);
      const done = await Promise.all(Array.from({ length: 20 }, () => s.api("/api/lessons/lesson-1/complete", "POST", {}, student)));
      assert.ok(done.every((r) => r.status === 200), JSON.stringify(done.map((r) => r.status)));
      assert.deepEqual(done.map((r) => r.value.awarded).sort((x, y) => y - x), [30, ...Array(19).fill(0)]);
      assert.ok(done.every((r) => r.value.xp === 30));
      assert.equal(b.sql().prepare("SELECT COUNT(*) n FROM rewards").get().n, 1);
      await s.stop();
      s = await serve(b.open());
      const again = await s.login("student@example.test", "student-pass-1");
      const progress = (await s.api("/api/progress", "GET", undefined, again)).value;
      assert.equal(progress.xp, 30);
      assert.equal(progress.lessons.find((l) => l.lessonId === "lesson-1").completed, true);
      assert.equal(b.sql().prepare("SELECT status FROM nodes WHERE id='lesson-1'").get().status, "published", "a restart never unpublishes");
      // Another student sees none of it.
      const other = await s.login("student2@example.test", "student-pass-2");
      assert.equal((await s.api("/api/progress", "GET", undefined, other)).value.xp, 0);
    } finally {
      await s.stop();
      b.cleanup();
    }
  });

  test(`${kind}: a parent sees only linked children; a code links once`, async () => {
    const b = await backend(kind);
    const s = await serve(b.open());
    try {
      seedPeople(b.sql());
      const student = await s.login("student@example.test", "student-pass-1");
      const parent = await s.login("parent@example.test", "parent-pass-1");
      const parent2 = await s.login("parent2@example.test", "parent-pass-2");
      assert.equal((await s.api("/api/parent/children", "GET", undefined, parent)).value.children.length, 0);
      assert.equal((await s.api("/api/parent/children", "GET", undefined, student)).status, 403);
      const { code } = (await s.api("/api/parent/link-code", "POST", {}, student)).value;
      assert.ok(code);
      // Two parents race for the same code: exactly one gets it.
      const tries = await Promise.all([parent, parent2].map((p) => s.api("/api/parent/link", "POST", { code }, p)));
      assert.deepEqual(tries.map((t) => t.status).sort(), [200, 400]);
      const winner = tries[0].status === 200 ? parent : parent2;
      const loser = winner === parent ? parent2 : parent;
      assert.deepEqual((await s.api("/api/parent/children", "GET", undefined, winner)).value.children.map((c) => c.id ?? c.student?.id ?? c.name).length, 1);
      assert.equal((await s.api("/api/parent/children", "GET", undefined, loser)).value.children.length, 0);
      assert.equal(b.sql().prepare("SELECT COUNT(*) n FROM parent_links").get().n, 1);
    } finally {
      await s.stop();
      b.cleanup();
    }
  });

  test(`${kind}: a content import is all or nothing; a CMS save keeps its history`, async () => {
    const b = await backend(kind);
    const s = await serve(b.open());
    try {
      seedPeople(b.sql());
      const admin = await s.login("admin@example.test", "admin-password-1");
      const before = b.sql().prepare("SELECT COUNT(*) n FROM nodes").get().n;
      const bad = await s.api("/api/admin/import", "POST", {
        nodes: [
          { id: "new-unit", parentId: "grade-5-term-1-2026-social", kind: "unit", title: "وحدة جديدة" },
          { id: "broken", parentId: "nowhere", kind: "lesson", title: "خطأ" },
        ],
      }, admin);
      assert.equal(bad.status, 400);
      assert.equal(b.sql().prepare("SELECT COUNT(*) n FROM nodes").get().n, before, "nothing from the failed import stays");
      assert.equal(b.sql().prepare("SELECT COUNT(*) n FROM history").get().n, 0);
      const good = await s.api("/api/admin/import", "POST", { nodes: [{ id: "new-unit", parentId: "grade-5-term-1-2026-social", kind: "unit", title: "وحدة جديدة" }] }, admin);
      assert.equal(good.status, 200);
      const put = await s.api("/api/admin/nodes/new-unit", "PUT", { title: "وحدة معدلة" }, admin);
      assert.equal(put.value.node.title, "وحدة معدلة");
      assert.equal(put.value.node.version, 2);
      assert.equal(b.sql().prepare("SELECT COUNT(*) n FROM history WHERE node_id='new-unit'").get().n, 1);
      // Permissions are unchanged: a student cannot import.
      const student = await s.login("student@example.test", "student-pass-1");
      assert.equal((await s.api("/api/admin/import", "POST", { nodes: [] }, student)).status, 403);
    } finally {
      await s.stop();
      b.cleanup();
    }
  });

  test(`${kind}: one-time admin recovery under parallel attempts acts once`, async () => {
    const b = await backend(kind);
    const secret = randomBytes(32).toString("base64url");
    const config = recoveryConfig({ ADMIN_RECOVERY_SECRET: secret, ADMIN_RECOVERY_EMAIL: "rescue@example.test", ADMIN_RECOVERY_UNTIL: new Date(Date.now() + 3600000).toISOString() });
    const s = await serve(b.open({ adminRecovery: config }));
    try {
      const tries = await Promise.all(
        Array.from({ length: 5 }, () => s.api("/api/auth/recover-admin", "POST", { secret, password: "Recovered-pass-2026!" })),
      );
      assert.deepEqual(tries.map((t) => t.status).sort(), [200, 404, 404, 404, 404]);
      assert.equal(b.sql().prepare("SELECT COUNT(*) n FROM users WHERE email='rescue@example.test' AND role='super_admin'").get().n, 1);
      assert.ok(b.sql().prepare("SELECT used_at FROM admin_recovery").get().used_at);
    } finally {
      await s.stop();
      b.cleanup();
    }
  });

  test(`${kind}: AI daily limits hold under 50 parallel requests`, async () => {
    const b = await backend(kind);
    const app = b.open();
    await app.ready;
    try {
      const limits = { dailyNeurons: 1e9, visitorDailyNeurons: 1e9, studentDaily: 5, staffDaily: 60, perMinute: 1000, visitorPerMinute: 1000, visitorTabPerMinute: 1000, maxConcurrent: 1000, userConcurrent: 1000, timeoutMs: 15000 };
      const guard = createAiGuard({ db: app.store, limits, log: quiet });
      const ask = (user) => guard.admit({ route: "ask", user, model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast", inputChars: 1000, maxTokens: 100 });
      const user = { id: "stu", role: "student" };
      const results = await Promise.all(Array.from({ length: 50 }, () => ask(user)));
      assert.equal(results.filter((r) => r.ok).length, 5, "exactly the daily allowance");
      assert.ok(results.filter((r) => !r.ok).every((r) => r.reason === "account" && r.status === 429));
      await Promise.all(results.filter((r) => r.ok).map((r) => r.ticket.finish({ promptTokens: 1, completionTokens: 1 })));
      const today = await guard.today();
      assert.equal(today.global.requests, 5);
      assert.equal(today.inFlight, 0, "every slot was released");
      // A project-wide ceiling: 50 different students in parallel, room for 7.
      const each = estimateNeurons({ model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast", inputChars: 1000, maxTokens: 100 });
      const used = (await guard.today()).global.neurons;
      const tight = createAiGuard({ db: app.store, limits: { ...limits, studentDaily: 100, dailyNeurons: used + each * 7.5 }, log: quiet });
      const many = await Promise.all(Array.from({ length: 50 }, (_, i) => tight.admit({ route: "ask", user: { id: `u${i}`, role: "student" }, model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast", inputChars: 1000, maxTokens: 100 })));
      assert.equal(many.filter((r) => r.ok).length, 7, "the daily neuron ceiling is never passed");
      assert.ok(many.filter((r) => !r.ok).every((r) => r.reason === "global"));
    } finally {
      await app.close();
      b.cleanup();
    }
  });
}

// ---------------------------------------------------------------- failures

test("turso: missing settings stop the app before it serves anything", () => {
  assert.throws(() => createApp({ env: { DB_PROVIDER: "turso" } }), StoreConfigError);
  assert.throws(() => createApp({ env: { DB_PROVIDER: "turso", TURSO_DATABASE_URL: "libsql://x.turso.io" } }), StoreConfigError);
  assert.throws(() => createApp({ env: { TURSO_DATABASE_URL: "libsql://x.turso.io", TURSO_AUTH_TOKEN: "t" } }), StoreConfigError);
});

test("turso unreachable: 503 with a safe message, no local database, no writes; startServer refuses to listen", async () => {
  const dir = mkdtempSync(join(tmpdir(), "lamis-down-"));
  const fake = fakeLibsql({ down: () => true });
  const logs = [];
  const dbPath = join(dir, "fallback.sqlite");
  const app = createApp({ env: TURSO_ENV, storeDeps: { createClient: fake.createClient, log: (l) => logs.push(l) }, dbPath, uploadDir: join(dir, "up"), recoveryLog: quiet });
  await assert.rejects(app.ready);
  const server = http.createServer(app.handler);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    for (const [path, method, body] of [
      ["/api/health", "GET"],
      ["/api/auth/me", "GET"],
      ["/api/auth/register", "POST", { name: "طالب", username: "someone", password: "a-long-password" }],
      ["/api/auth/login", "POST", { username: "someone", password: "a-long-password" }],
    ]) {
      const r = await fetch(base + path, { method, headers: body ? { "Content-Type": "application/json" } : {}, body: body && JSON.stringify(body) });
      assert.equal(r.status, 503, path);
      const text = await r.text();
      assert.equal(JSON.parse(text).reason, "database");
      assert.ok(!text.includes("turso.io") && !text.includes(TURSO_ENV.TURSO_AUTH_TOKEN), text);
    }
    assert.equal(existsSync(dbPath), false, "no local SQLite stand-in");
    assert.equal(fake.calls.length, 0, "nothing was written anywhere");
    assert.ok(logs.every((l) => !l.includes(TURSO_ENV.TURSO_AUTH_TOKEN) && !l.includes("turso.io")));
  } finally {
    await new Promise((r) => server.close(r));
    await app.close();
  }
  const errors = [];
  const origError = console.error;
  console.error = (m) => errors.push(String(m));
  try {
    await assert.rejects(startServer({ env: TURSO_ENV, storeDeps: { createClient: fake.createClient, log: quiet }, dbPath, uploadDir: join(dir, "up"), recoveryLog: quiet }));
  } finally {
    console.error = origError;
    process.exitCode = undefined; // startServer marks the process as failed; this test expects that.
  }
  assert.ok(errors.some((m) => m.startsWith("Lamis API did not start")));
  assert.ok(errors.every((m) => !m.includes(TURSO_ENV.TURSO_AUTH_TOKEN)));
  assert.deepEqual(readdirSync(dir).filter((f) => f.endsWith(".sqlite")), []);
  rmSync(dir, { recursive: true, force: true });
});

test("turso: the server never creates a schema; an empty database is refused until db:init", async () => {
  const fake = fakeLibsql();
  const app = createApp({ env: TURSO_ENV, storeDeps: { createClient: fake.createClient, log: quiet }, uploadDir: join(mkdtempSync(join(tmpdir(), "lamis-empty-")), "up"), recoveryLog: quiet });
  await assert.rejects(app.ready, /db:init/);
  assert.equal(fake.raw.prepare("SELECT COUNT(*) n FROM sqlite_master").get().n, 0);
  await app.close();
});

test("sqlite stays the local default: migrated at once and usable synchronously by tools", async () => {
  const dir = mkdtempSync(join(tmpdir(), "lamis-local-"));
  const app = createApp({ env: {}, dbPath: join(dir, "l.sqlite"), uploadDir: join(dir, "up"), recoveryLog: quiet });
  assert.equal(app.store.provider, "sqlite");
  assert.ok(app.db.prepare("SELECT 1 FROM nodes WHERE id='lesson-1'").get());
  await app.close();
  // A store opened elsewhere can be handed in (tools, tests).
  const store = openSqliteStore(join(dir, "l.sqlite"));
  migrateSync(store.raw);
  const again = createApp({ store, uploadDir: join(dir, "up"), recoveryLog: quiet });
  await again.ready;
  assert.equal((await again.store.get("SELECT COUNT(*) n FROM users")).n, 0, "no account was created");
  await again.close();
  rmSync(dir, { recursive: true, force: true });
});

// ---------------------------------------------------------------- uploads (V5.1.3)

const PNG = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(32)]);
for (const [kind, extra, allowed] of [
  ["sqlite", {}, true],
  ["sqlite", { uploadStorage: "ephemeral" }, false],
  ["turso", {}, false],
  ["turso", { uploadStorage: "persistent" }, true],
]) {
  test(`uploads: ${kind}${extra.uploadStorage ? ` + UPLOAD_STORAGE=${extra.uploadStorage}` : ""} → ${allowed ? "allowed" : "refused (no lasting storage)"}`, async () => {
    const b = await backend(kind);
    const s = await serve(b.open(extra));
    try {
      seedPeople(b.sql());
      const admin = await s.login("admin@example.test", "admin-password-1");
      const res = await s.raw("/api/admin/media", { method: "POST", headers: { "Content-Type": "image/png", Cookie: admin.cookie, "X-CSRF-Token": admin.csrf }, body: PNG });
      const body = await res.json();
      if (allowed) {
        assert.equal(res.status, 201);
        assert.ok(body.media.id);
      } else {
        assert.equal(res.status, 409);
        assert.equal(body.reason, "uploads");
        assert.equal(b.sql().prepare("SELECT COUNT(*) n FROM media").get().n, 0);
        assert.ok(!existsSync(join(b.dir, "up")) || readdirSync(join(b.dir, "up")).length === 0, "no file written");
      }
      // A student can never upload, whatever the storage.
      {
        const st = await s.login("student@example.test", "student-pass-1");
        const sr = await s.raw("/api/admin/media", { method: "POST", headers: { "Content-Type": "image/png", Cookie: st.cookie, "X-CSRF-Token": st.csrf }, body: PNG });
        assert.equal(sr.status, 403);
      }
    } finally {
      await s.stop();
      b.cleanup();
    }
  });
}

test("V5.1.8 turso: the AI usage counts reach the database (the gate gets the store once it is ready)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "lamis-turso-usage-"));
  const fake = fakeLibsql({ path: join(dir, "remote.sqlite") });
  const init = await openStore(storeConfig(TURSO_ENV), { createClient: fake.createClient, log: quiet });
  await migrate(init, { initialize: true });
  await init.close();
  const account = "b".repeat(32);
  const app = createApp({
    env: TURSO_ENV,
    storeDeps: { createClient: fake.createClient, log: quiet },
    dbPath: join(dir, "must-not-exist.sqlite"),
    uploadDir: join(dir, "up"),
    recoveryLog: quiet,
    aiLog: quiet,
    aiProvider: "cloudflare",
    aiStudentEnabled: true,
    aiVisitorEnabled: true,
    cloudflareAccountId: account,
    cloudflareToken: "test-token",
    fetchImpl: async () => new Response(JSON.stringify({ success: true, result: { response: "الحديد يدخل في صناعة الصلب.", usage: { prompt_tokens: 500, completion_tokens: 40 } } }), { status: 200 }),
  });
  const { raw, stop } = await serve(app);
  try {
    const H = { "Content-Type": "application/json", "x-help-session": "tab-usage-test-1" };
    assert.equal((await raw("/api/ai/consent", { method: "POST", headers: H, body: JSON.stringify({ consent: true }) })).status, 200);
    const r = await (await raw("/api/demo/lessons/lesson-1/ask", { method: "POST", headers: H, body: JSON.stringify({ message: "ما فائدة الحديد؟", history: [], consent: true }) })).json();
    assert.equal(r.source, "ai");
    const rows = fake.raw.prepare("SELECT scope, requests FROM ai_usage ORDER BY scope").all().map((x) => ({ ...x }));
    assert.deepEqual(rows, [{ scope: "global", requests: 1 }, { scope: "visitors", requests: 1 }]);
  } finally {
    await stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

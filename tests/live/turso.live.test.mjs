// V5.1.3-B: tests against a REAL Turso database (not part of `npm test`).
//
//   TURSO_LIVE_OK=lamies-v513-test DB_PROVIDER=turso \
//   TURSO_DATABASE_URL=libsql://lamies-v513-test-<org>.turso.io TURSO_AUTH_TOKEN=… \
//   npm run test:turso
//
// Safety: it runs only when TURSO_LIVE_OK names the database and the URL's
// host starts with that name, so it can never run against production. Every
// test uses its own id prefix and removes what it created; rows it changes
// temporarily (publishing the sample lesson) are put back exactly.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp, hashPassword } from "../../server/index.mjs";
import { recoveryConfig } from "../../server/adminRecovery.mjs";
import { createAiGuard } from "../../server/aiGuard.mjs";
import { openStore, storeConfig, isUniqueViolation, StoreUnavailableError } from "../../server/store.mjs";
import { schemaStatus, SCHEMA_VERSION } from "../../server/schema.mjs";
import { installMeter } from "./meter.mjs";

const NAME = process.env.TURSO_LIVE_OK || "";
const host = (() => {
  try {
    return new URL(process.env.TURSO_DATABASE_URL).hostname;
  } catch {
    return "";
  }
})();
const enabled = NAME && process.env.DB_PROVIDER === "turso" && host.startsWith(`${NAME}-`) && /test/.test(NAME);
const RUN = `v513b-${Date.now().toString(36)}-${randomBytes(2).toString("hex")}`;
const quiet = () => {};
const meter = installMeter();
let db;

before(async () => {
  if (!enabled) return;
  db = await openStore(storeConfig(process.env));
});
after(async () => {
  await db?.close();
  meter.uninstall();
  console.log(`# turso usage of this run: ${meter.totals.requests} requests, ${meter.totals.rowsRead} rows read, ${meter.totals.rowsWritten} rows written (run ${RUN})`);
});
const live = (name, fn) => test(name, { skip: !enabled && "set TURSO_LIVE_OK and DB_PROVIDER=turso for a test database" }, fn);

// ---------------------------------------------------------------- store level

live("real Turso: connected, schema version 5, foreign keys on", async () => {
  assert.deepEqual(await schemaStatus(db), { initialized: true, version: SCHEMA_VERSION });
  assert.equal((await db.get("PRAGMA foreign_keys")).foreign_keys, 1);
  await assert.rejects(
    db.run("INSERT INTO answers(user_id,lesson_id,question_id,correct) VALUES(?,?,?,1)", `${RUN}-nobody`, "lesson-1", "q"),
    /FOREIGN KEY/i,
  );
});

live("real Turso: values round-trip (integers, real, null, Arabic, 200 KB JSON)", async () => {
  const id = `${RUN}-node`;
  const big = { text: "الخامات المعدنية ومصادر الطاقة ".repeat(6000), n: 42 };
  try {
    const r = await db.run("INSERT INTO nodes(id,parent_id,kind,title,status,sort_order,content) VALUES(?,?,?,?,?,?,?)", id, "grade-5-term-1-2026-social", "unit", "وحدة اختبار «تجريبية»", "draft", 7, JSON.stringify(big));
    assert.equal(r.changes, 1);
    assert.equal(typeof r.lastInsertRowid, "number");
    const row = await db.get("SELECT * FROM nodes WHERE id=?", id);
    assert.equal(row.title, "وحدة اختبار «تجريبية»");
    assert.equal(row.sort_order, 7);
    assert.equal(typeof row.sort_order, "number");
    assert.equal(row.disabled, 0);
    assert.deepEqual(JSON.parse(row.content), big);
    assert.equal((await db.get("SELECT NULL AS x, 1.5 AS y")).x, null);
    assert.equal((await db.get("SELECT NULL AS x, 1.5 AS y")).y, 1.5);
    assert.equal(await db.get("SELECT id FROM nodes WHERE id=?", `${RUN}-none`), undefined);
  } finally {
    await db.run("DELETE FROM nodes WHERE id=?", id);
  }
});

live("real Turso: a transaction commits all or nothing; constraint errors roll back", async () => {
  const t = `t_${RUN.replace(/-/g, "_")}`;
  await db.exec(`CREATE TABLE ${t}(id TEXT PRIMARY KEY, n INTEGER NOT NULL DEFAULT 0)`);
  try {
    await db.transaction(async (tx) => {
      await tx.run(`INSERT INTO ${t}(id) VALUES('a')`);
      await tx.run(`INSERT INTO ${t}(id) VALUES('b')`);
    });
    assert.equal((await db.get(`SELECT COUNT(*) n FROM ${t}`)).n, 2);
    await assert.rejects(
      db.transaction(async (tx) => {
        await tx.run(`INSERT INTO ${t}(id) VALUES('c')`);
        throw new Error("stop");
      }),
      /stop/,
    );
    await assert.rejects(
      db.transaction(async (tx) => {
        await tx.run(`INSERT INTO ${t}(id) VALUES('d')`);
        await tx.run(`INSERT INTO ${t}(id) VALUES('a')`);
      }),
      (e) => isUniqueViolation(e),
    );
    assert.deepEqual((await db.all(`SELECT id FROM ${t} ORDER BY id`)).map((r) => r.id), ["a", "b"]);
    // 50 parallel read-modify-write transactions from this process.
    await db.run(`INSERT INTO ${t}(id,n) VALUES('k',0)`);
    await Promise.all(
      Array.from({ length: 50 }, () =>
        db.transaction(async (tx) => {
          const { n } = await tx.get(`SELECT n FROM ${t} WHERE id='k'`);
          await tx.run(`UPDATE ${t} SET n=? WHERE id='k'`, n + 1);
        }),
      ),
    );
    assert.equal((await db.get(`SELECT n FROM ${t} WHERE id='k'`)).n, 50);
  } finally {
    await db.exec(`DROP TABLE IF EXISTS ${t}`);
  }
});

live("real Turso: two server processes writing at once lose no update", async () => {
  // Two processes = two independent clients, like two server instances.
  const t = `t_${RUN.replace(/-/g, "_")}_x`;
  await db.exec(`CREATE TABLE ${t}(id TEXT PRIMARY KEY, n INTEGER NOT NULL)`);
  await db.run(`INSERT INTO ${t} VALUES('k',0)`);
  const worker = `
    const { openStore, storeConfig } = await import(${JSON.stringify(new URL("../../server/store.mjs", import.meta.url).href)});
    const s = await openStore(storeConfig(process.env), { log: () => {} });
    let ok = 0, busy = 0, other = 0;
    for (let i = 0; i < 15; i++) {
      try {
        await s.transaction(async (tx) => {
          const { n } = await tx.get("SELECT n FROM ${t} WHERE id='k'");
          await tx.run("UPDATE ${t} SET n=? WHERE id='k'", n + 1);
        });
        ok++;
      } catch (e) { if (/BUSY|LOCKED/i.test(String(e.code) + e.message)) busy++; else other++; }
    }
    console.log(JSON.stringify({ ok, busy, other }));
    await s.close();`;
  const runOne = () =>
    new Promise((resolve, reject) => {
      const p = spawn(process.execPath, ["--input-type=module", "-e", worker], { env: process.env, stdio: ["ignore", "pipe", "ignore"] });
      let out = "";
      p.stdout.on("data", (d) => (out += d));
      p.on("error", reject);
      p.on("close", () => resolve(JSON.parse(out.trim().split("\n").pop())));
    });
  try {
    const results = await Promise.all([runOne(), runOne()]);
    const ok = results.reduce((s, r) => s + r.ok, 0);
    const n = (await db.get(`SELECT n FROM ${t} WHERE id='k'`)).n;
    console.log(`# two processes: ${JSON.stringify(results)} final=${n}`);
    assert.equal(n, ok, "every committed increment is counted, none lost");
    assert.ok(results.every((r) => r.other === 0), "no unexpected errors");
  } finally {
    await db.exec(`DROP TABLE IF EXISTS ${t}`);
  }
});

// ---------------------------------------------------------------- failures with the real client

live("real Turso: network lost mid-transaction → 503, server rolls back, nothing committed", async () => {
  const t = `t_${RUN.replace(/-/g, "_")}_o`;
  await db.exec(`CREATE TABLE ${t}(id TEXT PRIMARY KEY)`);
  const logs = [];
  const s = await openStore(storeConfig(process.env), { log: (l) => logs.push(l) });
  const real = globalThis.fetch;
  try {
    await assert.rejects(
      s.transaction(async (tx) => {
        await tx.run(`INSERT INTO ${t} VALUES('lost')`);
        globalThis.fetch = async () => {
          throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } });
        };
      }),
      (e) => e instanceof StoreUnavailableError && e.status === 503,
    );
    globalThis.fetch = real;
    assert.equal(await db.get(`SELECT id FROM ${t}`), undefined, "the open transaction was not committed");
    // The same store works again once the network is back.
    await s.run(`INSERT INTO ${t} VALUES('back')`);
    assert.ok(await db.get(`SELECT id FROM ${t} WHERE id='back'`));
    assert.ok(logs.length && logs.every((l) => /^\[db\] turso unavailable: [A-Za-z_]+$/.test(l) && !l.includes(host)), logs.join("|"));
  } finally {
    globalThis.fetch = real;
    await s.close();
    await db.exec(`DROP TABLE IF EXISTS ${t}`);
  }
});

live("real Turso: a request over the time limit fails with 503 (no hang)", async () => {
  const s = await openStore(storeConfig(process.env), { log: quiet, timeoutMs: 1 }).catch((e) => e);
  assert.ok(s instanceof StoreUnavailableError, String(s));
});

live("real Turso: unreachable host → 503 at start, no local stand-in", async () => {
  const bad = { ...process.env, TURSO_DATABASE_URL: `libsql://${NAME}-does-not-exist-${RUN}.invalid` };
  const t0 = Date.now();
  await assert.rejects(openStore(storeConfig(bad), { log: quiet }), StoreUnavailableError);
  assert.ok(Date.now() - t0 < 15000);
  const dir = mkdtempSync(join(tmpdir(), "lamis-live-down-"));
  const app = createApp({ env: bad, dbPath: join(dir, "fallback.sqlite"), uploadDir: join(dir, "up"), recoveryLog: quiet });
  await assert.rejects(app.ready);
  // Requests meanwhile get 503 (shown with a fake client in persistence.test.mjs).
  await app.close();
  assert.deepEqual(
    (await import("node:fs")).readdirSync(dir).filter((f) => f.endsWith(".sqlite")),
    [],
  );
  rmSync(dir, { recursive: true, force: true });
});

// ---------------------------------------------------------------- the API on real Turso

async function serve() {
  const app = createApp({ env: process.env, uploadDir: join(tmpdir(), `${RUN}-up`), aiKey: "", cloudflareAccountId: "", cloudflareToken: "", recoveryLog: quiet });
  await app.ready;
  const server = http.createServer(app.handler);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const api = async (path, method = "GET", data, who = {}) => {
    const r = await fetch(base + path, {
      method,
      headers: { ...(data !== undefined ? { "Content-Type": "application/json" } : {}), ...(who.cookie ? { Cookie: who.cookie, "X-CSRF-Token": who.csrf } : {}) },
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
    return { cookie: r.cookie, csrf: r.value.csrfToken };
  };
  return { app, api, login, stop: async () => { await new Promise((r) => server.close(r)); await app.close(); } };
}

const LESSON = {
  reviewRequired: false,
  sources: [{ id: "s1", title: "مصدر", text: "الحديد مورد معدني.", approved: true }],
  questions: [{ id: "q1", type: "boolean", prompt: "الحديد مورد معدني؟", answer: true, explanation: "نعم." }],
  completionXp: 30,
};
const P = (x) => `${RUN}-${x}`;
async function people() {
  const add = (id, email, pass, role, enrollment = null) =>
    db.run("INSERT INTO users(id,name,email,password,role,enrollment) VALUES(?,?,?,?,?,?)", P(id), `اختبار ${id}`, `${P(email)}@example.test`, hashPassword(pass), role, enrollment);
  await add("adm", "admin", "admin-password-1", "super_admin");
  await add("stu", "student", "student-pass-1", "student", JSON.stringify({ yearId: "grade-5-term-1-2026" }));
  await add("stu2", "student2", "student-pass-2", "student", JSON.stringify({ yearId: "grade-5-term-1-2026" }));
  await add("par", "parent", "parent-pass-1", "parent");
  await add("par2", "parent2", "parent-pass-2", "parent");
}
async function cleanupPeople() {
  const ids = (await db.all("SELECT id FROM users WHERE id LIKE ? OR email LIKE ?", `${RUN}-%`, `${RUN}%`)).map((r) => r.id);
  for (const id of ids)
    await db.transaction(async (tx) => {
      for (const sql of [
        "DELETE FROM answers WHERE user_id=?",
        "DELETE FROM rewards WHERE user_id=?",
        "DELETE FROM learning_state WHERE user_id=?",
        "DELETE FROM activity_events WHERE user_id=?",
        "DELETE FROM question_support WHERE user_id=?",
        "DELETE FROM sessions WHERE user_id=?",
        "DELETE FROM parent_links WHERE parent_id=? OR student_id=?",
        "DELETE FROM link_codes WHERE student_id=?",
        "DELETE FROM media WHERE owner_id=?",
        "DELETE FROM users WHERE id=?",
      ])
        await tx.run(sql, ...Array((sql.match(/\?/g) || []).length).fill(id));
    });
}
// Publish the sample lesson for one test, then put both rows back exactly.
async function withPublishedLesson(fn) {
  const saved = await db.all("SELECT * FROM nodes WHERE id IN ('egypt-treasures','lesson-1')");
  await db.run("UPDATE nodes SET status='published' WHERE id='egypt-treasures'");
  await db.run("UPDATE nodes SET status='published',content=? WHERE id='lesson-1'", JSON.stringify(LESSON));
  try {
    await fn();
  } finally {
    for (const n of saved)
      await db.run("UPDATE nodes SET status=?,content=?,version=?,updated_at=?,title=?,disabled=?,sort_order=? WHERE id=?", n.status, n.content, n.version, n.updated_at, n.title, n.disabled, n.sort_order, n.id);
  }
}

live("API on real Turso: sign-up, hashed password, session, restart, logout", async () => {
  let s = await serve();
  try {
    const username = P("signup").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 40);
    const reg = await s.api("/api/auth/register", "POST", { name: "طالب حقيقي", username, password: "a-long-password" });
    assert.equal(reg.status, 201);
    const row = await db.get("SELECT password FROM users WHERE email=?", username);
    assert.match(row.password, /^[0-9a-f]{32}:[0-9a-f]{128}$/);
    const who = { cookie: reg.cookie, csrf: reg.value.csrfToken };
    assert.equal((await s.api("/api/auth/login", "POST", { username, password: "wrong-password" })).status, 401);
    await s.stop();
    s = await serve(); // a restart: new process state, same database
    assert.equal((await s.api("/api/auth/me", "GET", undefined, who)).value.user?.username, username);
    assert.equal((await s.api("/api/auth/logout", "POST", {}, who)).status, 200);
    assert.equal((await s.api("/api/auth/me", "GET", undefined, who)).value.user, null);
  } finally {
    await s.stop();
    const u = await db.all("SELECT id FROM users WHERE email LIKE ?", `${RUN.replace(/[^a-zA-Z0-9_-]/g, "_")}%`);
    for (const { id } of u) await db.transaction(async (tx) => { await tx.run("DELETE FROM sessions WHERE user_id=?", id); await tx.run("DELETE FROM users WHERE id=?", id); });
  }
});

live("API on real Turso: ten parallel sign-ups with one username create one account", async () => {
  const s = await serve();
  const username = `${RUN}-same`.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 40);
  try {
    const rs = await Promise.all(Array.from({ length: 10 }, (_, i) => s.api("/api/auth/register", "POST", { name: `طالب ${i}`, username, password: "a-long-password" })));
    const codes = rs.map((r) => r.status).sort();
    assert.equal(codes.filter((c) => c === 201).length, 1, codes.join(","));
    assert.ok(codes.every((c) => c === 201 || c === 409), codes.join(","));
    assert.equal((await db.get("SELECT COUNT(*) n FROM users WHERE email=?", username)).n, 1);
  } finally {
    await s.stop();
    for (const { id } of await db.all("SELECT id FROM users WHERE email=?", username))
      await db.transaction(async (tx) => { await tx.run("DELETE FROM sessions WHERE user_id=?", id); await tx.run("DELETE FROM users WHERE id=?", id); });
  }
});

live("API on real Turso: progress saved, points once under 20 parallel completes, kept after restart", async () => {
  await people();
  try {
    await withPublishedLesson(async () => {
      let s = await serve();
      try {
        const st = await s.login(`${P("student")}@example.test`, "student-pass-1");
        const lesson = await s.api("/api/lessons/lesson-1", "GET", undefined, st);
        assert.equal(lesson.status, 200);
        assert.equal(lesson.value.lesson.content.questions[0].answer, undefined, "no answer before trying");
        assert.equal((await s.api("/api/lessons/lesson-1/state", "PUT", { mode: "map" }, st)).status, 200);
        assert.equal((await s.api("/api/lessons/lesson-1/answers", "POST", { questionId: "q1", answer: true }, st)).value.correct, true);
        const done = await Promise.all(Array.from({ length: 20 }, () => s.api("/api/lessons/lesson-1/complete", "POST", {}, st)));
        assert.ok(done.every((r) => r.status === 200), done.map((r) => r.status).join(","));
        assert.deepEqual(done.map((r) => r.value.awarded).sort((a, b) => b - a), [30, ...Array(19).fill(0)]);
        assert.equal((await db.get("SELECT COUNT(*) n FROM rewards WHERE user_id=?", P("stu"))).n, 1);
        await s.stop();
        s = await serve();
        const again = await s.login(`${P("student")}@example.test`, "student-pass-1");
        const progress = (await s.api("/api/progress", "GET", undefined, again)).value;
        assert.equal(progress.xp, 30);
        assert.equal(progress.lessons.find((l) => l.lessonId === "lesson-1")?.completed, true);
        assert.equal((await s.api("/api/lessons/lesson-1", "GET", undefined, again)).value.progress.state.mode, "map");
        const other = await s.login(`${P("student2")}@example.test`, "student-pass-2");
        assert.equal((await s.api("/api/progress", "GET", undefined, other)).value.xp, 0);
      } finally {
        await s.stop();
      }
    });
  } finally {
    await cleanupPeople();
  }
});

live("API on real Turso: permissions — parents see only linked children; admin APIs refused to others", async () => {
  await people();
  const s = await serve();
  try {
    const st = await s.login(`${P("student")}@example.test`, "student-pass-1");
    const pa = await s.login(`${P("parent")}@example.test`, "parent-pass-1");
    const pb = await s.login(`${P("parent2")}@example.test`, "parent-pass-2");
    assert.equal((await s.api("/api/admin/nodes", "GET", undefined, st)).status, 403);
    assert.equal((await s.api("/api/admin/users", "GET", undefined, pa)).status, 403);
    assert.equal((await s.api("/api/parent/children", "GET", undefined, st)).status, 403);
    const { code } = (await s.api("/api/parent/link-code", "POST", {}, st)).value;
    const tries = await Promise.all([pa, pb].map((p) => s.api("/api/parent/link", "POST", { code }, p)));
    assert.deepEqual(tries.map((t) => t.status).sort(), [200, 400]);
    const [win, lose] = tries[0].status === 200 ? [pa, pb] : [pb, pa];
    assert.equal((await s.api("/api/parent/children", "GET", undefined, win)).value.children.length, 1);
    assert.equal((await s.api("/api/parent/children", "GET", undefined, lose)).value.children.length, 0);
  } finally {
    await s.stop();
    await cleanupPeople();
  }
});

live("API on real Turso: content import is all or nothing; a save keeps history", async () => {
  await people();
  const s = await serve();
  const unit = P("unit");
  try {
    const admin = await s.login(`${P("admin")}@example.test`, "admin-password-1");
    const bad = await s.api("/api/admin/import", "POST", { nodes: [
      { id: unit, parentId: "grade-5-term-1-2026-social", kind: "unit", title: "وحدة" },
      { id: P("broken"), parentId: "nowhere", kind: "lesson", title: "خطأ" },
    ] }, admin);
    assert.equal(bad.status, 400);
    assert.equal(await db.get("SELECT id FROM nodes WHERE id=?", unit), undefined, "rolled back on the server");
    assert.equal((await s.api("/api/admin/import", "POST", { nodes: [{ id: unit, parentId: "grade-5-term-1-2026-social", kind: "unit", title: "وحدة" }] }, admin)).status, 200);
    const put = await s.api(`/api/admin/nodes/${unit}`, "PUT", { title: "وحدة معدلة" }, admin);
    assert.equal(put.value.node.version, 2);
    assert.equal((await db.get("SELECT COUNT(*) n FROM history WHERE node_id=?", unit)).n, 1);
  } finally {
    await s.stop();
    await db.run("DELETE FROM history WHERE node_id LIKE ?", `${RUN}-%`);
    await db.run("DELETE FROM nodes WHERE id LIKE ?", `${RUN}-%`);
    await cleanupPeople();
  }
});

live("API on real Turso: one-time admin recovery under 5 parallel attempts acts once", async () => {
  const secret = randomBytes(32).toString("base64url");
  const email = `${RUN}-rescue@example.test`;
  const config = recoveryConfig({ ADMIN_RECOVERY_SECRET: secret, ADMIN_RECOVERY_EMAIL: email, ADMIN_RECOVERY_UNTIL: new Date(Date.now() + 3600000).toISOString() });
  const app = createApp({ env: process.env, adminRecovery: config, uploadDir: join(tmpdir(), `${RUN}-up`), recoveryLog: quiet });
  await app.ready;
  const server = http.createServer(app.handler);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const tries = await Promise.all(Array.from({ length: 5 }, () =>
      fetch(`${base}/api/auth/recover-admin`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ secret, password: "Recovered-pass-2026!" }) }).then((r) => r.status)));
    assert.deepEqual(tries.sort(), [200, 404, 404, 404, 404]);
    assert.equal((await db.get("SELECT COUNT(*) n FROM users WHERE email=? AND role='super_admin'", email)).n, 1);
  } finally {
    await new Promise((r) => server.close(r));
    await app.close();
    await db.run("DELETE FROM admin_recovery WHERE secret_hash=?", config.secretHash.toString("hex"));
    for (const { id } of await db.all("SELECT id FROM users WHERE email=?", email))
      await db.transaction(async (tx) => { await tx.run("DELETE FROM sessions WHERE user_id=?", id); await tx.run("DELETE FROM users WHERE id=?", id); });
  }
});

live("real Turso: AI daily limits hold under 50 parallel requests (counted on a test day)", async () => {
  // A fixed day far in the past keeps these counts apart from real usage.
  const day = "2000-01-01";
  const limits = { dailyNeurons: 1e9, visitorDailyNeurons: 1e9, studentDaily: 5, staffDaily: 60, perMinute: 1000, visitorPerMinute: 1000, visitorTabPerMinute: 1000, maxConcurrent: 1000, userConcurrent: 1000, timeoutMs: 15000 };
  const guard = createAiGuard({ db, limits, now: () => Date.parse(`${day}T12:00:00Z`), log: quiet });
  try {
    const user = { id: P("ai"), role: "student" };
    const rs = await Promise.all(Array.from({ length: 50 }, () => guard.admit({ route: "ask", user, model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast", inputChars: 1000, maxTokens: 100 })));
    assert.equal(rs.filter((r) => r.ok).length, 5);
    assert.ok(rs.filter((r) => !r.ok).every((r) => r.reason === "account"));
    await Promise.all(rs.filter((r) => r.ok).map((r) => r.ticket.finish({ promptTokens: 1, completionTokens: 1 })));
    const today = await guard.today();
    assert.equal(today.global.requests, 5);
    assert.equal(today.inFlight, 0);
  } finally {
    await db.run("DELETE FROM ai_usage WHERE day=?", day);
  }
});

live("real Turso: nothing from this run is left behind", async () => {
  assert.equal((await db.get("SELECT COUNT(*) n FROM users WHERE id LIKE ? OR email LIKE ?", `${RUN}%`, `${RUN.replace(/[^a-zA-Z0-9_-]/g, "_")}%`)).n, 0);
  assert.equal((await db.get("SELECT COUNT(*) n FROM nodes WHERE id LIKE ?", `${RUN}%`)).n, 0);
  assert.equal((await db.get("SELECT COUNT(*) n FROM sqlite_master WHERE name LIKE ?", `t_${RUN.replace(/-/g, "_")}%`)).n, 0);
  assert.equal((await db.get("SELECT COUNT(*) n FROM ai_usage WHERE day='2000-01-01'")).n, 0);
  assert.equal((await db.get("SELECT status FROM nodes WHERE id='lesson-1'")).status, "draft", "the sample lesson is a draft again");
});

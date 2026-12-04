// V5.1.3: the parent chain is read in one query (a remote database pays per
// round trip) and walked in memory. These pin the rules it must keep:
// every ancestor exists, is published and is not disabled; a loop is never
// visible and never hangs; a student only opens lessons of their year; the
// class report gives each student their own rewards and answers.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp, hashPassword } from "../../server/index.mjs";

const PASSWORD = "test-password-only";

async function start() {
  const dir = mkdtempSync(join(tmpdir(), "lamis-visibility-"));
  const app = createApp({ dbPath: join(dir, "t.sqlite"), uploadDir: join(dir, "up") });
  await app.ready;
  const add = app.db.prepare("INSERT INTO users(id,name,email,password,role,enrollment,teacher_id) VALUES(?,?,?,?,?,?,?)");
  add.run("t", "Teacher", "t@example.test", hashPassword(PASSWORD), "teacher", null, null);
  add.run("s", "Pupil", "s@example.test", hashPassword(PASSWORD), "student", JSON.stringify({ yearId: "grade-5-term-1-2026" }), "t");
  add.run("o", "Other year", "o@example.test", hashPassword(PASSWORD), "student", JSON.stringify({ yearId: "grade-4-term-1-2026" }), "t");
  add.run("x", "Other class", "x@example.test", hashPassword(PASSWORD), "student", JSON.stringify({ yearId: "grade-5-term-1-2026" }), null);
  app.db.prepare("UPDATE nodes SET status='published' WHERE id IN ('egypt-treasures','lesson-1')").run();
  const server = http.createServer(app.handler);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const login = async (email) => {
    const r = await fetch(base + "/api/auth/login", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: email, password: PASSWORD }),
    });
    assert.equal(r.status, 200);
    return r.headers.get("set-cookie").split(";")[0];
  };
  const get = async (path, cookie) => {
    const r = await fetch(base + path, { headers: { Cookie: cookie } });
    return { status: r.status, data: await r.json() };
  };
  const sql = (q, ...a) => app.db.prepare(q).run(...a);
  return {
    app, login, get, sql,
    close: async () => { server.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); },
  };
}

const ids = (catalog) => catalog.data.nodes.map((n) => n.id);

test("catalog and lesson access follow the whole parent chain", async () => {
  const s = await start();
  try {
    const pupil = await s.login("s@example.test");
    const open = async () => ({ catalog: ids(await s.get("/api/catalog", pupil)), lesson: (await s.get("/api/lessons/lesson-1", pupil)).status });

    let r = await open();
    assert.ok(r.catalog.includes("lesson-1") && r.catalog.includes("egypt-treasures"));
    assert.ok(!r.catalog.includes("v-missing"));
    assert.equal(r.lesson, 200);

    // A draft ancestor hides everything under it.
    s.sql("UPDATE nodes SET status='draft' WHERE id='grade-5-term-1'");
    r = await open();
    assert.ok(!r.catalog.includes("grade-5-term-1-2026") && !r.catalog.includes("lesson-1"));
    assert.ok(r.catalog.includes("grade-5") && r.catalog.includes("grade-4-term-1-2026"));
    assert.equal(r.lesson, 403);
    s.sql("UPDATE nodes SET status='published' WHERE id='grade-5-term-1'");

    // So does a disabled ancestor.
    s.sql("UPDATE nodes SET disabled=1 WHERE id='grade-5-term-1-2026-social'");
    r = await open();
    assert.ok(!r.catalog.includes("egypt-treasures") && !r.catalog.includes("lesson-1"));
    assert.equal(r.lesson, 403);
    s.sql("UPDATE nodes SET disabled=0 WHERE id='grade-5-term-1-2026-social'");
    assert.equal((await open()).lesson, 200);

    // A parent that does not exist.
    s.sql("PRAGMA foreign_keys=OFF");
    s.sql("UPDATE nodes SET parent_id='v-missing' WHERE id='egypt-treasures'");
    r = await open();
    assert.ok(!r.catalog.includes("egypt-treasures") && !r.catalog.includes("lesson-1"));
    assert.equal(r.lesson, 403);

    // A loop: answers (no hang) and shows neither node.
    s.sql("UPDATE nodes SET parent_id='lesson-1' WHERE id='egypt-treasures'");
    r = await open();
    assert.ok(!r.catalog.includes("egypt-treasures") && !r.catalog.includes("lesson-1"));
    assert.equal(r.lesson, 403);
    s.sql("UPDATE nodes SET parent_id='grade-5-term-1-2026-social' WHERE id='egypt-treasures'");
    s.sql("PRAGMA foreign_keys=ON");
    assert.equal((await open()).lesson, 200);

    // An unknown lesson is 404, not 403.
    assert.equal((await s.get("/api/lessons/v-nope", pupil)).status, 404);
  } finally {
    await s.close();
  }
});

test("a student opens only lessons of their own year; staff are not limited", async () => {
  const s = await start();
  try {
    const other = await s.login("o@example.test");
    assert.ok(ids(await s.get("/api/catalog", other)).includes("lesson-1"));
    assert.equal((await s.get("/api/lessons/lesson-1", other)).status, 403);
    const teacher = await s.login("t@example.test");
    assert.equal((await s.get("/api/lessons/lesson-1", teacher)).status, 200);
  } finally {
    await s.close();
  }
});

test("the class report gives each student their own rewards and answers", async () => {
  const s = await start();
  try {
    s.sql("INSERT INTO nodes(id,parent_id,kind,title,status,content) VALUES('v-l2','egypt-treasures','lesson','L2','published','{}')");
    s.sql("INSERT INTO rewards(user_id,lesson_id,xp) VALUES('s','lesson-1',30),('s','v-l2',20),('x','lesson-1',30)");
    s.sql("INSERT INTO answers(user_id,lesson_id,question_id,correct,attempts) VALUES('s','lesson-1','q1',1,2),('o','lesson-1','q1',0,1),('x','lesson-1','q9',1,1)");
    const teacher = await s.login("t@example.test");
    const r = await s.get("/api/reports", teacher);
    assert.equal(r.status, 200);
    const byId = Object.fromEntries(r.data.students.map((u) => [u.id, u]));
    // Only this teacher's students.
    assert.deepEqual(Object.keys(byId).sort(), ["o", "s"]);
    assert.equal(byId.s.xp, 50);
    assert.deepEqual(byId.s.completed.map((c) => [c.lessonId, c.xp]).sort(), [["lesson-1", 30], ["v-l2", 20]]);
    assert.ok(byId.s.completed.every((c) => c.completedAt && !("user_id" in c)));
    assert.deepEqual(byId.s.answers, [{ lessonId: "lesson-1", questionId: "q1", correct: 1, attempts: 2 }]);
    assert.equal(byId.o.xp, 0);
    assert.deepEqual(byId.o.completed, []);
    assert.deepEqual(byId.o.answers, [{ lessonId: "lesson-1", questionId: "q1", correct: 0, attempts: 1 }]);
    assert.ok(!("password" in byId.s));
  } finally {
    await s.close();
  }
});

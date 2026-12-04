// V5.1.3-A: the database layer (server/store.mjs) and the schema
// (server/schema.mjs) on both providers. Turso is exercised through
// fakeLibsql.mjs; see that file for what that does and does not prove.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  storeConfig,
  describeStore,
  openStore,
  openSqliteStore,
  isUniqueViolation,
  StoreConfigError,
  StoreUnavailableError,
} from "../../server/store.mjs";
import { migrate, migrateSync, schemaStatus, SCHEMA_VERSION, SchemaError } from "../../server/schema.mjs";
import { fakeLibsql } from "./fakeLibsql.mjs";

const TOKEN = "tok-SECRET-value-123";
const URL_ = "libsql://lamies-v513-test-example.turso.io";

// ---------------------------------------------------------------- config

test("config: sqlite is the default; turso needs a remote URL and a token", () => {
  assert.deepEqual(storeConfig({}, { defaultPath: "/x/lamis.sqlite" }), { provider: "sqlite", path: "/x/lamis.sqlite" });
  assert.equal(storeConfig({ LAMIS_DB: "/y.sqlite" }, { defaultPath: "/x" }).path, "/y.sqlite");
  const t = storeConfig({ DB_PROVIDER: "turso", TURSO_DATABASE_URL: URL_, TURSO_AUTH_TOKEN: TOKEN });
  assert.equal(t.provider, "turso");
  assert.equal(describeStore(t), "turso (lamies-v513-test-example.turso.io)");
  assert.ok(!describeStore(t).includes(TOKEN));
  // https is accepted too; plain http only for a local test server.
  assert.equal(storeConfig({ DB_PROVIDER: "turso", TURSO_DATABASE_URL: "https://db.example.io", TURSO_AUTH_TOKEN: TOKEN }).provider, "turso");
  assert.equal(storeConfig({ DB_PROVIDER: "turso", TURSO_DATABASE_URL: "http://127.0.0.1:8080" }).local, true);
});

test("config: incomplete or unsafe settings stop the start, and never echo the token", () => {
  const bad = [
    { DB_PROVIDER: "mysql" },
    { DB_PROVIDER: "turso" },
    { DB_PROVIDER: "turso", TURSO_DATABASE_URL: URL_ },
    { DB_PROVIDER: "turso", TURSO_AUTH_TOKEN: TOKEN },
    { DB_PROVIDER: "turso", TURSO_DATABASE_URL: "file:local.db", TURSO_AUTH_TOKEN: TOKEN },
    { DB_PROVIDER: "turso", TURSO_DATABASE_URL: "http://db.example.io", TURSO_AUTH_TOKEN: TOKEN },
    { DB_PROVIDER: "turso", TURSO_DATABASE_URL: `${URL_}?authToken=${TOKEN}`, TURSO_AUTH_TOKEN: TOKEN },
    { DB_PROVIDER: "turso", TURSO_DATABASE_URL: `libsql://user:${TOKEN}@db.example.io`, TURSO_AUTH_TOKEN: TOKEN },
    { DB_PROVIDER: "turso", TURSO_DATABASE_URL: "not a url", TURSO_AUTH_TOKEN: TOKEN },
    { DB_PROVIDER: "turso", TURSO_DATABASE_URL: URL_, TURSO_AUTH_TOKEN: TOKEN, LAMIS_DB: "/var/data/lamis.sqlite" },
    // A half-switched setup: Turso variables, but still on SQLite.
    { TURSO_DATABASE_URL: URL_, TURSO_AUTH_TOKEN: TOKEN },
    { DB_PROVIDER: "sqlite", TURSO_AUTH_TOKEN: TOKEN },
  ];
  for (const env of bad) {
    assert.throws(() => storeConfig(env), (e) => {
      assert.ok(e instanceof StoreConfigError, JSON.stringify(env));
      assert.ok(!e.message.includes(TOKEN), "the token is not in the message");
      return true;
    });
  }
});

// ---------------------------------------------------------------- sqlite store

const withSqlite = async (fn) => {
  const dir = mkdtempSync(join(tmpdir(), "lamis-store-"));
  const store = openSqliteStore(join(dir, "s.sqlite"));
  try {
    await store.exec("CREATE TABLE p(id TEXT PRIMARY KEY); CREATE TABLE c(id INTEGER PRIMARY KEY, p TEXT NOT NULL REFERENCES p(id), n INTEGER NOT NULL DEFAULT 0, UNIQUE(p, n))");
    await fn(store);
  } finally {
    await store.close();
    rmSync(dir, { recursive: true, force: true });
  }
};

const withTurso = async (fn, opts = {}) => {
  const fake = fakeLibsql(opts);
  const logs = [];
  const store = await openStore(
    storeConfig({ DB_PROVIDER: "turso", TURSO_DATABASE_URL: URL_, TURSO_AUTH_TOKEN: TOKEN }),
    { createClient: fake.createClient, log: (l) => logs.push(l) },
  );
  try {
    await store.exec("CREATE TABLE p(id TEXT PRIMARY KEY); CREATE TABLE c(id INTEGER PRIMARY KEY, p TEXT NOT NULL REFERENCES p(id), n INTEGER NOT NULL DEFAULT 0, UNIQUE(p, n))");
    await fn(store, { fake, logs });
  } finally {
    await store.close();
  }
};

for (const [name, open] of [["sqlite", withSqlite], ["turso (fake client)", withTurso]]) {
  test(`${name}: async get/all/run return plain rows and counts`, () =>
    open(async (db) => {
      assert.deepEqual(await db.run("INSERT INTO p(id) VALUES(?)", "a"), { changes: 1, lastInsertRowid: 1 });
      await db.run("INSERT INTO p(id) VALUES(?)", "b");
      const r = await db.run("INSERT INTO c(p,n) VALUES(?,?)", "a", 1);
      assert.equal(r.changes, 1);
      assert.equal(typeof r.lastInsertRowid, "number");
      assert.deepEqual({ ...(await db.get("SELECT id FROM p WHERE id=?", "a")) }, { id: "a" });
      assert.equal(await db.get("SELECT id FROM p WHERE id=?", "zz"), undefined);
      assert.deepEqual((await db.all("SELECT id FROM p ORDER BY id")).map((x) => x.id), ["a", "b"]);
      assert.equal((await db.get("SELECT COUNT(*) AS n FROM p")).n, 2);
      assert.equal((await db.run("UPDATE p SET id=id WHERE id='none'")).changes, 0);
    }));

  test(`${name}: a transaction commits all or nothing`, () =>
    open(async (db) => {
      await db.transaction(async (tx) => {
        await tx.run("INSERT INTO p(id) VALUES('t1')");
        await tx.run("INSERT INTO c(p,n) VALUES('t1',1)");
      });
      assert.equal((await db.get("SELECT COUNT(*) AS n FROM c")).n, 1);
      await assert.rejects(
        db.transaction(async (tx) => {
          await tx.run("INSERT INTO p(id) VALUES('t2')");
          await tx.run("INSERT INTO c(p,n) VALUES('t2',1)");
          throw new Error("stop");
        }),
        /stop/,
      );
      assert.equal(await db.get("SELECT id FROM p WHERE id='t2'"), undefined, "rolled back");
      // A constraint error inside the transaction rolls it back too.
      await assert.rejects(
        db.transaction(async (tx) => {
          await tx.run("INSERT INTO p(id) VALUES('t3')");
          await tx.run("INSERT INTO p(id) VALUES('t1')");
        }),
        (e) => isUniqueViolation(e),
      );
      assert.equal(await db.get("SELECT id FROM p WHERE id='t3'"), undefined);
      // The store keeps working after a rollback.
      await db.run("INSERT INTO p(id) VALUES('after')");
      assert.ok(await db.get("SELECT id FROM p WHERE id='after'"));
    }));

  test(`${name}: foreign keys and unique constraints are enforced`, () =>
    open(async (db) => {
      await assert.rejects(db.run("INSERT INTO c(p,n) VALUES('missing',1)"), /FOREIGN KEY/i);
      await db.run("INSERT INTO p(id) VALUES('u')");
      await assert.rejects(db.run("INSERT INTO p(id) VALUES('u')"), (e) => isUniqueViolation(e));
      assert.equal(isUniqueViolation(new Error("other")), false);
    }));

  test(`${name}: inside a transaction, the store itself is refused (use tx)`, () =>
    open(async (db) => {
      await assert.rejects(
        db.transaction(async () => {
          await db.get("SELECT 1");
        }),
        /transaction handle/,
      );
      await assert.rejects(db.transaction(async () => db.transaction(async () => {})), /transaction handle/);
    }));

  test(`${name}: 50 parallel read-modify-write transactions lose no update`, () =>
    open(async (db) => {
      await db.run("INSERT INTO p(id) VALUES('k')");
      await db.run("INSERT INTO c(p,n) VALUES('k',0)");
      await Promise.all(
        Array.from({ length: 50 }, () =>
          db.transaction(async (tx) => {
            const { n } = await tx.get("SELECT n FROM c WHERE p='k'");
            await new Promise((r) => setImmediate(r)); // give the others a chance to interleave
            await tx.run("UPDATE c SET n=? WHERE p='k'", n + 1);
          }),
        ),
      );
      assert.equal((await db.get("SELECT n FROM c WHERE p='k'")).n, 50);
    }));
}

test("sqlite: a query from another request waits for a running transaction", () =>
  withSqlite(async (db) => {
    await db.run("INSERT INTO p(id) VALUES('w')");
    let release;
    const gate = new Promise((r) => (release = r));
    const tx = db.transaction(async (t) => {
      await t.run("INSERT INTO p(id) VALUES('inside')");
      await gate;
      throw new Error("abort");
    });
    // Without the lock this read would see the uncommitted row.
    const read = db.get("SELECT id FROM p WHERE id='inside'");
    release();
    await assert.rejects(tx, /abort/);
    assert.equal(await read, undefined);
  }));

// ---------------------------------------------------------------- turso failures

test("turso: unreachable at start → StoreUnavailableError; no file, no fallback, no URL or token in logs", async () => {
  const logs = [];
  const fake = fakeLibsql({ down: () => true });
  await assert.rejects(
    openStore(storeConfig({ DB_PROVIDER: "turso", TURSO_DATABASE_URL: URL_, TURSO_AUTH_TOKEN: TOKEN }), {
      createClient: fake.createClient,
      log: (l) => logs.push(l),
    }),
    (e) => e instanceof StoreUnavailableError && e.status === 503 && e.reason === "database" && !e.message.includes(TOKEN),
  );
  assert.equal(fake.calls.length, 0, "nothing was written");
  assert.ok(logs.length >= 1);
  for (const l of logs) {
    assert.ok(!l.includes(TOKEN) && !l.includes("turso.io"), l);
  }
  // The real client is created with the token and a remote URL only.
  assert.equal(fake.configs[0].url, URL_);
  assert.equal(fake.configs[0].authToken, TOKEN);
  assert.equal(fake.configs[0].intMode, "number");
});

test("turso: an outage during work fails that call with 503 and rolls back; it works again after", async () => {
  let down = false;
  await withTurso(
    async (db, { logs }) => {
      await db.run("INSERT INTO p(id) VALUES('x')");
      down = true;
      await assert.rejects(db.get("SELECT 1"), StoreUnavailableError);
      await assert.rejects(db.transaction(async (tx) => tx.run("INSERT INTO p(id) VALUES('y')")), StoreUnavailableError);
      down = false;
      // A commit that fails is rolled back, not half-applied.
      await assert.rejects(
        db.transaction(async (tx) => {
          await tx.run("INSERT INTO p(id) VALUES('z')");
          down = true;
        }),
        StoreUnavailableError,
      );
      down = false;
      assert.equal(await db.get("SELECT id FROM p WHERE id IN ('y','z')"), undefined);
      assert.ok(await db.get("SELECT id FROM p WHERE id='x'"));
      assert.ok(logs.every((l) => /^\[db\] turso unavailable: [A-Z_]+$/.test(l)), logs.join("|"));
    },
    { down: () => down },
  );
});

test("turso: the real client module is the remote-only web build", async () => {
  // @libsql/client/web has no local file and no embedded replica.
  const { createClient } = await import("@libsql/client/web");
  assert.throws(() => createClient({ url: "file:local.db" }));
});

// ---------------------------------------------------------------- schema

const counts = (raw) =>
  raw.prepare("SELECT (SELECT COUNT(*) FROM users) u, (SELECT COUNT(*) FROM nodes) n, (SELECT COUNT(*) FROM schema_versions) v, (SELECT COUNT(*) FROM sqlite_master) m").get();

test("schema: a new database gets every version; running again changes nothing", () => {
  const raw = new DatabaseSync(":memory:");
  assert.equal(migrateSync(raw), SCHEMA_VERSION);
  const first = counts(raw);
  assert.equal(first.v, SCHEMA_VERSION);
  assert.equal(first.u, 0, "no account is created");
  for (const t of ["users", "sessions", "nodes", "history", "answers", "rewards", "media", "learning_state", "activity_events", "parent_links", "link_codes", "question_support", "ai_usage", "admin_recovery"])
    assert.ok(raw.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t), t);
  migrateSync(raw);
  migrateSync(raw);
  assert.deepEqual(counts(raw), first);
  raw.close();
});

test("schema: upgrading keeps accounts, passwords, ids, published lessons and progress", () => {
  const raw = new DatabaseSync(":memory:");
  migrateSync(raw);
  // As a database left by V5.1.2: then data, then version 5 not yet recorded.
  raw.prepare("INSERT INTO users(id,name,email,password,role) VALUES('a1','Admin','a@example.test','salt:hash','super_admin')").run();
  raw.prepare("INSERT INTO users(id,name,email,password,role) VALUES('s1','Student','s@example.test','salt2:hash2','student')").run();
  raw.prepare("UPDATE nodes SET status='published', version=4, content=? WHERE id='lesson-1'").run(JSON.stringify({ reviewRequired: false, questions: [{ id: "q" }] }));
  raw.prepare("UPDATE nodes SET status='published' WHERE id IN ('egypt-treasures','lesson-2')").run();
  raw.prepare("INSERT INTO rewards(user_id,lesson_id,xp) VALUES('s1','lesson-1',30)").run();
  raw.exec("DROP TABLE ai_usage; DROP TABLE admin_recovery; DELETE FROM schema_versions WHERE version=5");
  const before = {
    users: raw.prepare("SELECT id,email,password,role FROM users ORDER BY id").all(),
    nodes: raw.prepare("SELECT id,status,version,content FROM nodes ORDER BY id").all(),
  };
  migrateSync(raw);
  assert.deepEqual(raw.prepare("SELECT id,email,password,role FROM users ORDER BY id").all(), before.users);
  assert.deepEqual(raw.prepare("SELECT id,status,version,content FROM nodes ORDER BY id").all(), before.nodes);
  assert.equal(raw.prepare("SELECT status FROM nodes WHERE id='lesson-1'").get().status, "published");
  assert.equal(raw.prepare("SELECT xp FROM rewards WHERE user_id='s1'").get().xp, 30);
  assert.ok(raw.prepare("SELECT 1 FROM sqlite_master WHERE name='ai_usage'").get());
  assert.equal(raw.prepare("SELECT MAX(version) v FROM schema_versions").get().v, SCHEMA_VERSION);
  raw.close();
});

test("schema: an existing curriculum is never seeded over, and edited lessons are left alone", () => {
  const raw = new DatabaseSync(":memory:");
  migrateSync(raw);
  raw.prepare("UPDATE nodes SET title='عنوان المعلم', version=2, content='{}' WHERE id='lesson-1'").run();
  raw.prepare("DELETE FROM nodes WHERE id='lesson-3'").run(); // an admin may remove it... (it comes back only as a draft)
  raw.prepare("UPDATE nodes SET status='published' WHERE id='lesson-2'").run();
  const n = raw.prepare("SELECT COUNT(*) n FROM nodes").get().n;
  migrateSync(raw);
  assert.equal(raw.prepare("SELECT title FROM nodes WHERE id='lesson-1'").get().title, "عنوان المعلم");
  assert.equal(raw.prepare("SELECT content FROM nodes WHERE id='lesson-1'").get().content, "{}");
  assert.equal(raw.prepare("SELECT status FROM nodes WHERE id='lesson-2'").get().status, "published");
  assert.equal(raw.prepare("SELECT COUNT(*) n FROM nodes").get().n, n + 1);
  assert.equal(raw.prepare("SELECT status FROM nodes WHERE id='lesson-3'").get().status, "draft");
  raw.close();
});

test("schema: a database newer than this code is refused and left unchanged", async () => {
  const raw = new DatabaseSync(":memory:");
  migrateSync(raw);
  raw.prepare("INSERT INTO schema_versions(version) VALUES(?)").run(SCHEMA_VERSION + 1);
  const before = counts(raw);
  assert.throws(() => migrateSync(raw), SchemaError);
  assert.deepEqual(counts(raw), before);
  raw.close();
  const store = openSqliteStore(":memory:");
  migrateSync(store.raw);
  await store.run("INSERT INTO schema_versions(version) VALUES(?)", SCHEMA_VERSION + 3);
  await assert.rejects(migrate(store), SchemaError);
  await store.close();
});

test("schema on turso (fake client): the server refuses an empty database; db:init sets it up once", async () => {
  const fake = fakeLibsql();
  const open = () =>
    openStore(storeConfig({ DB_PROVIDER: "turso", TURSO_DATABASE_URL: URL_, TURSO_AUTH_TOKEN: TOKEN }), { createClient: fake.createClient, log: () => {} });
  const store = await open();
  assert.deepEqual(await schemaStatus(store), { initialized: false, version: 0 });
  await assert.rejects(migrate(store, { initialize: false }), /db:init/);
  assert.equal(fake.raw.prepare("SELECT COUNT(*) n FROM sqlite_master").get().n, 0, "nothing was created");
  await migrate(store, { initialize: true });
  const status = await schemaStatus(store);
  assert.deepEqual(status, { initialized: true, version: SCHEMA_VERSION });
  const first = counts(fake.raw);
  await migrate(store, { initialize: false });
  await migrate(store, { initialize: true });
  assert.deepEqual(counts(fake.raw), first);
  // The same schema as the synchronous runner.
  const local = new DatabaseSync(":memory:");
  migrateSync(local);
  const shape = (raw) => raw.prepare("SELECT type,name,sql FROM sqlite_master ORDER BY name").all().map((r) => ({ ...r }));
  assert.deepEqual(shape(fake.raw), shape(local));
  local.close();
  await store.close();
});

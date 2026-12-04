// One way to reach the database (V5.1.3-A, 2026-12-03).
//
// Every server module asks this store, never node:sqlite or @libsql directly:
//   await db.get(sql, ...args)   → first row (plain object) or undefined
//   await db.all(sql, ...args)   → rows
//   await db.run(sql, ...args)   → { changes, lastInsertRowid }
//   await db.exec(sql)           → several statements, no arguments
//   await db.transaction(async (tx) => …)   → one atomic write transaction
//                                  (tx has get/all/run/exec); a throw rolls back.
//
// Two providers, chosen explicitly (storeConfig below):
//   sqlite — node:sqlite in this process: development, tests, offline work,
//            and today's Render Free service (whose disk is temporary).
//   turso  — a remote Turso/libSQL database over HTTPS with @libsql/client/web:
//            direct async calls only. No embedded replica and no local file:
//            the web client refuses file: URLs and has no sync option.
//
// When the configured provider cannot be reached, nothing falls back to the
// other one: no empty local database, no buffered writes. The request fails
// with StoreUnavailableError (HTTP 503) and the log names the error code only,
// never the URL or the token.
import { AsyncLocalStorage } from "node:async_hooks";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

export class StoreConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = "StoreConfigError";
  }
}
export class StoreUnavailableError extends Error {
  constructor(code = "UNAVAILABLE") {
    super("قاعدة البيانات غير متاحة الآن. حاول بعد قليل.");
    this.name = "StoreUnavailableError";
    this.status = 503;
    this.reason = "database";
    this.code = code;
  }
}

const PROVIDERS = ["sqlite", "turso"];
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Reads DB_PROVIDER, LAMIS_DB, TURSO_DATABASE_URL and TURSO_AUTH_TOKEN.
 * Throws StoreConfigError (never containing the token) when they do not make
 * one complete, safe choice.
 */
export function storeConfig(env = process.env, { defaultPath } = {}) {
  const provider = String(env.DB_PROVIDER || "sqlite").trim().toLowerCase();
  if (!PROVIDERS.includes(provider))
    throw new StoreConfigError(`DB_PROVIDER must be sqlite or turso (got "${provider.slice(0, 20)}").`);
  if (provider === "sqlite") {
    if (env.TURSO_DATABASE_URL || env.TURSO_AUTH_TOKEN)
      throw new StoreConfigError("TURSO_* is set but DB_PROVIDER is not turso. Set DB_PROVIDER=turso, or remove the TURSO_* variables.");
    return { provider, path: env.LAMIS_DB || defaultPath };
  }
  const url = String(env.TURSO_DATABASE_URL || "").trim();
  const authToken = String(env.TURSO_AUTH_TOKEN || "").trim();
  if (!url) throw new StoreConfigError("DB_PROVIDER=turso needs TURSO_DATABASE_URL.");
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new StoreConfigError("TURSO_DATABASE_URL is not a URL.");
  }
  const local = LOCAL_HOSTS.has(parsed.hostname);
  if (parsed.protocol === "file:") throw new StoreConfigError("TURSO_DATABASE_URL must be remote (libsql: or https:), not a local file.");
  if (!["libsql:", "https:", "wss:"].includes(parsed.protocol) && !(local && ["http:", "ws:"].includes(parsed.protocol)))
    throw new StoreConfigError("TURSO_DATABASE_URL must start with libsql:// or https:// (http only for a local test server).");
  if (parsed.username || parsed.password || parsed.search)
    throw new StoreConfigError("Put the token in TURSO_AUTH_TOKEN, not in TURSO_DATABASE_URL.");
  if (!authToken && !local) throw new StoreConfigError("DB_PROVIDER=turso needs TURSO_AUTH_TOKEN.");
  if (env.LAMIS_DB) throw new StoreConfigError("LAMIS_DB is a local SQLite path; remove it when DB_PROVIDER=turso.");
  return { provider, url, authToken, local };
}

/** A description safe for logs: provider and host only. */
export function describeStore(config) {
  if (config.provider === "sqlite") return `sqlite (${config.path === ":memory:" ? "memory" : "file"})`;
  return `turso (${new URL(config.url).hostname})`;
}

/** True for a UNIQUE or PRIMARY KEY violation from either provider. */
export function isUniqueViolation(e) {
  const text = `${e?.code || ""} ${e?.message || ""}`;
  return /SQLITE_CONSTRAINT_(UNIQUE|PRIMARYKEY)|UNIQUE constraint failed/i.test(text);
}

// One holder at a time, in arrival order.
class Mutex {
  #tail = Promise.resolve();
  acquire() {
    let release;
    const held = new Promise((r) => (release = r));
    const before = this.#tail;
    this.#tail = before.then(() => held);
    return before.then(() => release);
  }
}

// Inside db.transaction(fn) every query must go through `tx`. A query on the
// store itself from inside fn would wait for the transaction it is part of;
// it is refused at once instead, so the mistake shows in tests.
const insideTransaction = new AsyncLocalStorage();
const refuseNested = () => {
  if (insideTransaction.getStore())
    throw new Error("Use the transaction handle (tx) inside db.transaction().");
};

function sqliteStore(path) {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const raw = new DatabaseSync(path);
  raw.exec("PRAGMA foreign_keys=ON");
  if (path !== ":memory:") raw.exec("PRAGMA journal_mode=WAL");
  const statements = new Map();
  const prep = (sql) => {
    let s = statements.get(sql);
    if (!s) {
      s = raw.prepare(sql);
      if (statements.size > 500) statements.clear();
      statements.set(sql, s);
    }
    return s;
  };
  const run = (sql, args) => {
    const r = prep(sql).run(...args);
    return { changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) };
  };
  const direct = {
    get: async (sql, ...args) => prep(sql).get(...args),
    all: async (sql, ...args) => prep(sql).all(...args),
    run: async (sql, ...args) => run(sql, args),
    exec: async (sql) => void raw.exec(sql),
  };
  // node:sqlite runs on one connection in this process, so a transaction
  // holds the lock and every other query waits until it ends: no request can
  // slip a statement into another request's transaction.
  const lock = new Mutex();
  const locked = (fn) => async (...a) => {
    refuseNested();
    const release = await lock.acquire();
    try {
      return await fn(...a);
    } finally {
      release();
    }
  };
  return {
    provider: "sqlite",
    raw,
    get: locked(direct.get),
    all: locked(direct.all),
    run: locked(direct.run),
    exec: locked(direct.exec),
    async transaction(fn) {
      refuseNested();
      const release = await lock.acquire();
      try {
        raw.exec("BEGIN IMMEDIATE");
        try {
          const result = await insideTransaction.run(true, () => fn(direct));
          raw.exec("COMMIT");
          return result;
        } catch (e) {
          try {
            raw.exec("ROLLBACK");
          } catch {}
          throw e;
        }
      } finally {
        release();
      }
    },
    async ping() {
      return direct.get("SELECT 1 AS ok");
    },
    close: async () => raw.close(),
  };
}

async function tursoStore({ url, authToken }, { createClient, timeoutMs = 10000, log = console.error } = {}) {
  if (!createClient) ({ createClient } = await import("@libsql/client/web"));
  // Each HTTP call gets a deadline, so a stuck network fails the request
  // instead of holding it open.
  const timedFetch = (input, init = {}) =>
    fetch(input, { ...init, signal: init.signal ? AbortSignal.any([init.signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs) });
  const client = createClient({ url, authToken: authToken || undefined, intMode: "number", fetch: timedFetch });
  // SQL errors (constraints, syntax) are the caller's; anything else means the
  // database could not be reached and becomes a 503 without details.
  const wrap = async (work) => {
    try {
      return await work();
    } catch (e) {
      const code = String(e?.code || e?.name || "UNKNOWN");
      if (/^SQLITE_/.test(code) || e?.rawCode !== undefined && /^SQLITE_/.test(code)) throw e;
      if (e instanceof StoreUnavailableError) throw e;
      log(`[db] turso unavailable: ${code.slice(0, 60)}`);
      throw new StoreUnavailableError(code);
    }
  };
  const rowsOf = (rs) => rs.rows.map((row) => Object.fromEntries(rs.columns.map((c, i) => [c, row[i]])));
  const on = (target) => ({
    get: (sql, ...args) => wrap(async () => rowsOf(await target.execute({ sql, args }))[0]),
    all: (sql, ...args) => wrap(async () => rowsOf(await target.execute({ sql, args }))),
    run: (sql, ...args) =>
      wrap(async () => {
        const rs = await target.execute({ sql, args });
        return { changes: Number(rs.rowsAffected), lastInsertRowid: Number(rs.lastInsertRowid ?? 0) };
      }),
    exec: (sql) => wrap(() => target.executeMultiple(sql)),
  });
  const direct = on(client);
  // Write transactions from this process go one at a time (Turso serialises
  // writers anyway); reads outside a transaction do not wait.
  const lock = new Mutex();
  const guard = (fn) => (...a) => {
    refuseNested();
    return fn(...a);
  };
  return {
    provider: "turso",
    raw: null,
    get: guard(direct.get),
    all: guard(direct.all),
    run: guard(direct.run),
    exec: guard(direct.exec),
    async transaction(fn) {
      refuseNested();
      const release = await lock.acquire();
      let tx;
      try {
        tx = await wrap(() => client.transaction("write"));
        try {
          const result = await insideTransaction.run(true, () => fn(on(tx)));
          await wrap(() => tx.commit());
          return result;
        } catch (e) {
          try {
            await tx.rollback();
          } catch {}
          throw e;
        }
      } finally {
        try {
          tx?.close();
        } catch {}
        release();
      }
    },
    ping: () => direct.get("SELECT 1 AS ok"),
    close: async () => client.close(),
  };
}

/** Opens the configured store. For turso this also proves it answers. */
export async function openStore(config, deps = {}) {
  if (config.provider === "sqlite") return sqliteStore(config.path);
  const store = await tursoStore(config, deps);
  await store.ping();
  return store;
}

/** The SQLite store without waiting (tests and today's local server). */
export function openSqliteStore(path) {
  return sqliteStore(path);
}

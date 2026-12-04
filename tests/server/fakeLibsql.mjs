// A stand-in for @libsql/client's createClient, backed by node:sqlite, so the
// Turso adapter in server/store.mjs (row conversion, transactions, error
// mapping, outage handling) runs in tests without a network.
//
// It is NOT proof that a real Turso database works: the real client speaks
// HTTP to a remote server. That is tested separately against the test
// database lamies-v513-test (docs/PERSISTENT_STORAGE_V5.1.3.md).
import { DatabaseSync } from "node:sqlite";

class FakeLibsqlError extends Error {
  constructor(message, code) {
    super(message);
    this.name = "LibsqlError";
    this.code = code;
    this.rawCode = 1;
  }
}

const codeOf = (e) => {
  const m = String(e?.message || "");
  if (/UNIQUE constraint failed/i.test(m)) return "SQLITE_CONSTRAINT_UNIQUE";
  if (/FOREIGN KEY constraint failed/i.test(m)) return "SQLITE_CONSTRAINT_FOREIGNKEY";
  if (/constraint failed/i.test(m)) return "SQLITE_CONSTRAINT";
  return "SQLITE_ERROR";
};

/**
 * options.down: () => boolean — when true, every call fails like a network
 * outage (code "FETCH_FAILED"), as the real client does.
 * Returns { createClient, raw, calls, configs }.
 */
export function fakeLibsql({ down = () => false, path = ":memory:" } = {}) {
  const raw = new DatabaseSync(path);
  raw.exec("PRAGMA foreign_keys=ON");
  const calls = [];
  const configs = [];
  const outage = () => {
    if (down()) throw Object.assign(new TypeError("fetch failed"), { code: "FETCH_FAILED" });
  };
  const execute = async ({ sql, args = [] }) => {
    outage();
    calls.push(sql);
    let stmt;
    try {
      stmt = raw.prepare(sql);
      if (/^\s*(SELECT|PRAGMA|WITH)/i.test(sql) || /\bRETURNING\b/i.test(sql)) {
        const rows = stmt.all(...args);
        const columns = rows.length ? Object.keys(rows[0]) : stmt.columns().map((c) => c.name);
        return { columns, rows: rows.map((r) => columns.map((c) => r[c])), rowsAffected: 0, lastInsertRowid: undefined };
      }
      const r = stmt.run(...args);
      return { columns: [], rows: [], rowsAffected: Number(r.changes), lastInsertRowid: BigInt(r.lastInsertRowid) };
    } catch (e) {
      throw new FakeLibsqlError(e.message, codeOf(e));
    }
  };
  const createClient = (config) => {
    configs.push(config);
    return {
      execute,
      executeMultiple: async (sql) => {
        outage();
        raw.exec(sql);
      },
      transaction: async (mode) => {
        outage();
        if (mode !== "write") throw new Error("fake supports write transactions only");
        raw.exec("BEGIN IMMEDIATE");
        let open = true;
        return {
          execute,
          commit: async () => {
            outage();
            raw.exec("COMMIT");
            open = false;
          },
          rollback: async () => {
            if (open) raw.exec("ROLLBACK");
            open = false;
          },
          close: () => {
            if (open) raw.exec("ROLLBACK");
            open = false;
          },
        };
      },
      close: () => {},
    };
  };
  return { createClient, raw, calls, configs };
}

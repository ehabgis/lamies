// V5.1.3-A: every database call is async now. A call that is not awaited
// returns a Promise, which is truthy: `if (!visible(n))` would let anyone in.
// This reads the server sources and fails on any such call left without
// await (or a direct return / arrow body that hands the Promise on).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const FILES = ["index.mjs", "aiGuard.mjs", "learningSupport.mjs", "adminRecovery.mjs", "progressLog.mjs", "bootstrap.mjs", "aiProvider.mjs", "tutorProvider.mjs", "lessonChat.mjs", "mapReading.mjs"];
// Async functions and methods whose result matters to the caller.
const ASYNC = [
  "visible", "ancestors", "node", "enrollmentAllows", "lessonFor", "validateNode", "saveNode", "saveNodeAtomically",
  "report", "questionCount", "progressFor", "startSession", "record",
  "logEvent", "childReport", "newLinkCode", "useLinkCode", "previewLinkCode",
  "learning\\.check", "learning\\.checkApply", "learning\\.help", "recovery\\.active", "recovery\\.attempt",
  "guard\\.admit", "guard\\.today", "ticket\\.finish", "admit", "save", "read", "write", "prune", "row", "active",
  "db\\.(?:get|all|run|exec|transaction|ping)", "tx\\.(?:get|all|run|exec)", "q\\.(?:get|all|run)",
];
const CALL = new RegExp(`(^|[^\\w.$])(${ASYNC.join("|")})\\(`, "g");

export function findMissing(sources) {
  const missing = [];
  for (const [file, text] of sources) {
    // Inside `await Promise.all([ … ])` a call that starts its own line is an
    // element of the awaited array.
    let inAll = false;
    text.split("\n").forEach((line, i) => {
      const code = line.replace(/\/\/.*$/, "");
      const element = inAll;
      if (/await\s+Promise\.all\(\[\s*$/.test(code)) inAll = true;
      else if (/^\s*\]\)/.test(code)) inAll = false;
      for (const m of code.matchAll(CALL)) {
        const before = code.slice(0, m.index + m[1].length);
        if (element && /^\s*$/.test(before)) continue;
        if (/(async\s+function\s*|function\s+)$/.test(before)) continue;
        if (/(await|return)\s*\(*\s*$/.test(before)) continue;
        if (/=>\s*\(*\s*$/.test(before)) continue;
        missing.push(`${file}:${i + 1}: ${line.trim().slice(0, 120)}`);
      }
    });
  }
  return missing;
}

test("the check itself finds a call left without await", () => {
  const src = "async function f(n) {\n  if (!visible(n)) fail(403);\n  const ok = await visible(n);\n  return lessonFor(id, user);\n  const [a, b] = await Promise.all([\n    db.get(x),\n    db.all(y),\n  ]);\n  const c = Promise.all([\n    db.get(z),\n  ]);\n}";
  assert.deepEqual(findMissing([["sample.mjs", src]]), ["sample.mjs:2: if (!visible(n)) fail(403);", "sample.mjs:10: db.get(z),"]);
});

test("every async database call in the server is awaited or returned", () => {
  const sources = FILES.map((file) => [file, readFileSync(new URL(`../../server/${file}`, import.meta.url), "utf8")]);
  assert.deepEqual(findMissing(sources), []);
});

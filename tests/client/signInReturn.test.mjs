import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { guardTarget, returnAfterSignIn, isStaff, STAFF_ROLES } from "../../src/platform/signInReturn.js";

const as = (role) => ({ id: role, role });

test("staff roles are the three the server lets into /admin", () => {
  assert.deepEqual([...STAFF_ROLES], ["super_admin", "content_admin", "teacher"]);
  for (const r of STAFF_ROLES) assert.equal(isStaff(as(r)), true);
  for (const r of ["student", "parent", undefined]) assert.equal(isStaff(r && as(r)), false);
});

test("a signed-out visitor to /admin goes to sign in, and /admin is remembered", () => {
  assert.deepEqual(guardTarget(null, { admin: true }), { to: "/", state: { account: "login", from: "/admin" } });
});

test("a signed-out visitor to a student page goes to the start page as before", () => {
  assert.deepEqual(guardTarget(null), { to: "/" });
});

test("signed-in staff open /admin", () => {
  for (const r of STAFF_ROLES) assert.equal(guardTarget(as(r), { admin: true }), null);
});

test("students and parents are kept out of /admin, to their own page", () => {
  assert.deepEqual(guardTarget(as("student"), { admin: true }), { to: "/journey" });
  assert.deepEqual(guardTarget(as("parent"), { admin: true }), { to: "/parent" });
});

test("student pages still open for any signed-in account", () => {
  for (const r of ["student", "parent", ...STAFF_ROLES]) assert.equal(guardTarget(as(r)), null);
});

test("after signing in, staff go back to /admin when they asked for it", () => {
  for (const r of STAFF_ROLES) assert.equal(returnAfterSignIn(as(r), "/admin"), "/admin");
  assert.equal(returnAfterSignIn(as("super_admin"), null), null);
});

test("a student or parent who asked for /admin keeps their usual route", () => {
  assert.equal(returnAfterSignIn(as("student"), "/admin"), null);
  assert.equal(returnAfterSignIn(as("parent"), "/admin"), null);
});

test("only /admin is ever returned to (no open redirect)", () => {
  for (const from of ["//evil.example", "https://evil.example/admin", "/admin/../x", "/journey", "", undefined])
    assert.equal(returnAfterSignIn(as("super_admin"), from), null);
});

test("the guard and sign-in use this module; student routing is unchanged", () => {
  const session = readFileSync(new URL("../../src/platform/Session.jsx", import.meta.url), "utf8");
  const entry = readFileSync(new URL("../../src/platform/EntryPage.jsx", import.meta.url), "utf8");
  assert.match(session, /guardTarget\(user, \{ admin \}\)/);
  assert.match(entry, /returnAfterSignIn\(result\.user, returnTo\.current\)/);
  assert.match(entry, /openStudentLearning\(result\.user, setUser\)/);
});

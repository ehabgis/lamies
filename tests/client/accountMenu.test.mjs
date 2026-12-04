import test from "node:test";
import assert from "node:assert/strict";
import { menuFor } from "../../src/platform/accountMenu.js";

const ids = (user) => menuFor(user).map((i) => i.id);

test("a guest sees the existing ways in: sign in, new account, parent", () => {
  assert.deepEqual(ids(null), ["login", "register", "parent"]);
  assert.equal(menuFor(null).find((i) => i.id === "parent").to, "/parent");
});

test("a student's menu: account, journey, achievements, parent link, sign out", () => {
  const m = menuFor({ role: "student" });
  assert.deepEqual(m.map((i) => i.id), ["account", "journey", "progress", "link", "password", "logout"]);
  assert.equal(m[0].to, "/my-progress");
  assert(!m.some((i) => i.to === "/admin"), "no administration link for a student");
});

test("a parent goes to «متابعة أبنائي» and never sees staff or student tools", () => {
  const m = menuFor({ role: "parent" });
  assert.deepEqual(m.map((i) => i.id), ["account", "password", "logout"]);
  assert.equal(m[0].to, "/parent");
});

test("staff get the administration link; the menu adds no other route", () => {
  for (const role of ["teacher", "content_admin", "super_admin"]) {
    const m = menuFor({ role });
    assert.deepEqual(m.map((i) => i.id), ["account", "admin", "password", "logout"]);
    assert(m.every((i) => !i.to || ["/admin"].includes(i.to)));
  }
});

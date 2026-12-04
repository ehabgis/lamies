import test from "node:test";
import assert from "node:assert/strict";
import { passwordIssues, strength, generatePassword } from "../../src/platform/passwordTools.js";
import { passwordProblem } from "../../server/accounts.mjs";

test("generated passwords pass the server rule and are not repeated", () => {
  const seen = new Set();
  for (let i = 0; i < 200; i++) {
    const p = generatePassword();
    assert.equal(p.length, 14);
    assert.equal(passwordProblem(p, { min: 12 }), "", p);
    assert.deepEqual(passwordIssues(p, { min: 12 }), []);
    assert.ok(!/[lIO01]/.test(p), "no look-alike characters");
    seen.add(p);
  }
  assert.equal(seen.size, 200);
});

test("the screen explains the same rule the server applies", () => {
  for (const p of ["short1", "onlyletterslong", "1234567890123", " spaced-pass-12 ", "good-pass-2026"]) {
    assert.equal(passwordIssues(p).length === 0, passwordProblem(p) === "", p);
  }
  assert.equal(strength("").score, 0);
  assert.ok(strength("Strong-Pass-2026!").score >= strength("weakpass12").score);
  assert.equal(strength("aaaaaaaaaaaa").label, "ضعيفة");
});

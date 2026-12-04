// V5.1.4: the Galala climb mounts Site3DView without onClose; Escape there
// threw "onCloseRef.current is not a function". The Escape handler must only
// call onClose when the view has one.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (f) => readFileSync(new URL(`../../src/platform/${f}`, import.meta.url), "utf8");

test("Site3DView calls onClose on Escape only when it was given one", () => {
  const src = read("Site3DView.jsx");
  const handler = src.match(/const onKey = \(e\) => (.+);/)?.[1];
  assert.ok(handler, "Escape handler found");
  assert.match(handler, /e\.key === "Escape"/);
  assert.match(handler, /onCloseRef\.current\?\.\(\)/);
  assert.doesNotMatch(src, /onCloseRef\.current\(\)/);
});

test("the Galala climb still mounts Site3DView without onClose (the case the guard covers)", () => {
  const src = read("GalalaJourney.jsx");
  const view = src.match(/<Site3DView[\s\S]*?\/>/)?.[0];
  assert.ok(view);
  assert.doesNotMatch(view, /onClose=/);
});

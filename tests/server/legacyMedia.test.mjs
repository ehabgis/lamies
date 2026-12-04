// V5.1.5: broken links of the old lesson pages (docs/MEDIA_AUDIT_V5.1.4.md)
// that an existing project file stands in for are redirected to it; each
// stand-in exists and is the same kind of media. Others stay missing.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { LEGACY_MEDIA_REPLACEMENTS, legacyReplacement } from "../../server/legacyMedia.mjs";
import { serveClient } from "../../server/staticFiles.mjs";

const kind = (p) => (/\.(mp4|webm)$/i.test(p) ? "video" : "image");

test("each stand-in exists, is the same kind, and its original is really missing", () => {
  assert.equal(Object.keys(LEGACY_MEDIA_REPLACEMENTS).length, 9);
  for (const [from, to] of Object.entries(LEGACY_MEDIA_REPLACEMENTS)) {
    assert.ok(existsSync(new URL(`../../public${to}`, import.meta.url)), to);
    assert.ok(!existsSync(new URL(`../../public${from}`, import.meta.url)), from);
    assert.equal(kind(from), kind(to), from);
  }
  assert.equal(legacyReplacement("/lesson-media/lesson2_desalination.webm"), null);
  assert.equal(legacyReplacement(encodeURI("/lesson-media/lesson1_sukari.jpg")), "/lesson-media/sites/gold-sukari.jpg");
});

test("the static server redirects a missing legacy path, and only then", () => {
  const dir = mkdtempSync(join(tmpdir(), "lamis-legacy-"));
  try {
    mkdirSync(join(dir, "lesson-media"));
    writeFileSync(join(dir, "index.html"), "<!doctype html>");
    writeFileSync(join(dir, "lesson-media", "lesson1_phosphate.jpg"), "real");
    const run = (path) => {
      const out = { status: 0, headers: {} };
      const res = Object.assign(new PassThrough(), { writeHead: (s, h) => Object.assign(out, { status: s, headers: h || {} }) });
      res.resume();
      const req = { method: "GET", headers: { accept: "image/*" } };
      const handled = serveClient(req, res, path, dir);
      return { handled, ...out };
    };
    const r = run(encodeURI("/الدرسالاول الجديد/176480-أعمال-التعدين-بالصحراء-الشرقية-.jpg"));
    assert.equal(r.status, 302);
    assert.equal(decodeURI(r.headers.Location), "/lesson-media/sites/gold-sukari.jpg");
    // A file a teacher later adds under the old name wins over the stand-in.
    const real = run("/lesson-media/lesson1_phosphate.jpg");
    assert.equal(real.status, 200);
    // Without a stand-in the path stays missing.
    assert.equal(run("/lesson-media/lesson3_toshka.jpg").handled, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

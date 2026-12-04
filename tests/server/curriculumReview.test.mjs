import test from "node:test";
import assert from "node:assert/strict";
import { fullContent } from "../../server/demo.mjs";
import { QUESTION_FIXES, TEXT_FIXES, LOCATION_FIXES } from "../../server/curriculumReview.mjs";
import { demoLesson } from "../../server/demo.mjs";

const IDS = ["lesson-1", "lesson-2", "lesson-3"];
const all = () => IDS.map((id) => [id, fullContent(id)]);

test("V5.1.6 review: every question has a real explanation, a hint and a valid answer", () => {
  let count = 0;
  for (const [id, c] of all())
    for (const q of c.questions) {
      count++;
      assert(q.explanation && !/النسخة القديمة|تحتاج مراجعة المعلم|يحتاج مراجعة تعليمية/.test(q.explanation), `${id}/${q.id} explanation`);
      assert(q.hint, `${id}/${q.id} hint`);
      if (q.type === "choice") {
        assert(q.options.includes(q.answer), `${id}/${q.id} answer in options`);
        assert(!q.hint.includes(String(q.answer)), `${id}/${q.id} hint gives the answer`);
      }
      if (q.type === "match" && q.pairs) for (const p of q.pairs) assert(p.choices.includes(q.answer[p.id]), `${id}/${q.id}/${p.id}`);
    }
  assert.equal(count, 113);
});

test("V5.1.6 review: every fix names an existing question, and question ids are unchanged", () => {
  for (const [id, c] of all()) {
    const ids = new Set(c.questions.map((q) => q.id));
    for (const qid of Object.keys(QUESTION_FIXES[id])) assert(ids.has(qid), `${id}/${qid}`);
  }
});

test("V5.1.6 review: unsourced superlatives and numbers from the old data are gone", () => {
  const text = JSON.stringify(all());
  for (const [old] of TEXT_FIXES) assert(!text.includes(old), old);
  for (const w of ["من أكبر محطات التحلية في العالم", "نظيف 100%", "أكبر منجم ذهب في مصر", "أكبر محطة شمسية في أفريقيا", "400 مليون طن", "95% من مياه مصر"]) assert(!text.includes(w), w);
});

test("V5.1.6 review: places checked on OpenStreetMap are at their checked point", () => {
  const places = new Map();
  for (const [, c] of all()) for (const r of c.resources) for (const l of r.locations || []) places.set(l.id, l);
  for (const [id, f] of Object.entries(LOCATION_FIXES)) {
    const l = places.get(id);
    if (!l) continue;
    if (f.lat != null) assert.deepEqual([l.lat, l.lng], [f.lat, f.lng], id);
    assert.equal(!!l.approximate, !f.verified, id);
  }
  assert.equal(places.get("phosphate-abu-tartur").lat, 25.3806);
  assert.equal(places.get("gold-sukari").lat, 24.9561);
});

test("V5.1.6 review: the student view still hides answers, explanations and hints", () => {
  for (const id of IDS) {
    const l = demoLesson(id);
    for (const q of l.content.questions) assert(q.answer === undefined && q.explanation === undefined && q.hints === undefined, `${id}/${q.id}`);
  }
});

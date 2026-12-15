// V5.1.8 hint audit: every prepared hint — the map-reading stages, the
// tutor's prepared practice questions and the question bank — guides to a
// symbol, a place or a relation and never gives the answer away: not its
// words, not its first letter or word, not a near-copy of the reference.
// Hints of one question are graded and not repeated in wording or meaning.
import test from "node:test";
import assert from "node:assert/strict";
import { missionsData, leaks } from "../../server/mapReading.mjs";
import { preparedPractice, lessonContext } from "../../server/lessonChat.mjs";
import { fullContent, gradedHint, DEMO_IDS } from "../../server/demo.mjs";
import { likeness, normalizeArabic, FIRST_PART, readMentions } from "../../server/arabicMeaning.mjs";

const has = (text, w) => ` ${normalizeArabic(text)} `.includes(normalizeArabic(w));

test("the 12 map-reading stages: three hints each, none leaks, none repeats, then a way of thinking", () => {
  let count = 0;
  for (const [id, m] of Object.entries(missionsData())) {
    assert.equal(m.stages.length, 4, id);
    m.stages.forEach((s, i) => {
      const where = `${id} stage ${i + 1}`;
      assert.equal(s.hints.length, 3, where);
      assert.ok(s.secret.length, `${where} has answer words to guard`);
      for (const h of s.hints) {
        count++;
        assert.equal(leaks(s, h), false, `${where} hint leaks: ${h}`);
        assert.doesNotMatch(h, FIRST_PART, `${where} names the first part: ${h}`);
        assert.ok(h.length >= 20 && /[؀-ۿ]/.test(h), `${where} hint is a real Arabic sentence`);
      }
      for (let a = 0; a < 3; a++)
        for (let b = a + 1; b < 3; b++) assert.ok(likeness(s.hints[a], s.hints[b]) < 0.5, `${where} hints ${a + 1} and ${b + 1} repeat`);
      assert.ok(s.explain && s.hints.every((h) => likeness(h, s.explain) < 0.5), `${where} explains the way of thinking, not a fourth hint`);
    });
  }
  assert.equal(count, 36);
});

test("the desalination hint guides by geography, not by the name's first word", () => {
  const s = missionsData()["lesson-3"].stages[0];
  for (const h of s.hints) assert.ok(!has(h, "العين") && !has(h, "السخنة"), h);
  assert.match(s.hints[2], /خليج السويس|الساحل/);
});

test("the tutor's prepared practice questions: hints never carry the answer and differ from each other", () => {
  let count = 0;
  for (const id of DEMO_IDS) {
    const content = fullContent(id);
    const ctx = lessonContext(content, "");
    const asked = [];
    for (let q = preparedPractice(content, ctx, asked); q; q = preparedPractice(content, ctx, asked)) {
      asked.push(q.question);
      count++;
      const guards = [...(q.accept || []), ...(q.keywords || [])].filter((w) => normalizeArabic(w).length >= 3);
      if (q.renewable !== undefined) guards.push(q.renewable ? "متجدد" : "غير متجدد");
      const steps = [q.hint, q.topicHint, q.explain].filter(Boolean);
      assert.equal(steps.length, 3, q.question);
      for (const h of steps) {
        assert.doesNotMatch(h, FIRST_PART, h);
        const named = guards.filter((w) => !has(q.question, w) && readMentions(h, { a: [w] }, { exact: true }).some((x) => !x.neg));
        // A renewable hint defines both kinds alike; it does not pick one.
        if (q.renewable === undefined) assert.deepEqual(named, [], `${q.question} → ${h}`);
        assert.ok(likeness(h, q.answer) < 0.5, `${q.question} → ${h}`);
      }
      assert.ok(likeness(steps[0], steps[1]) < 0.5 && likeness(steps[1], steps[2]) < 0.5, q.question);
    }
  }
  assert.ok(count >= 12, `prepared questions: ${count}`);
});

test("the 113 bank questions: no graded hint names the answer or its first letter", () => {
  let count = 0;
  for (const id of DEMO_IDS)
    for (const q of fullContent(id).questions) {
      const label = (o) => (typeof o === "object" ? o.label || o.name || o.id : o);
      const right = (q.options || []).find((o) => (typeof o === "object" ? o.id : o) === q.answer);
      const answer = right ? label(right) : typeof q.answer === "string" ? q.answer : null;
      for (let attempt = 1; attempt <= 3; attempt++) {
        const h = gradedHint(q, attempt, "__none");
        count++;
        assert.doesNotMatch(h, FIRST_PART, `${q.id}: ${h}`);
        if (answer && String(answer).length > 2) assert.ok(!has(h, String(answer)), `${q.id}: ${h}`);
      }
    }
  assert.ok(count >= 339);
});

test("V5.1.8: a prepared place question never names its answer («مشروع بنبان…» → «بنبان»)", () => {
  for (const id of DEMO_IDS) {
    const content = fullContent(id);
    const ctx = lessonContext(content, "");
    const asked = [];
    for (let q = preparedPractice(content, ctx, asked); q; q = preparedPractice(content, ctx, asked)) {
      asked.push(q.question);
      if (q.renewable !== undefined) continue; // «متجدد أم غير متجدد» names both choices
      for (const a of String(q.answer).split(" أو ")) assert.ok(!has(q.question, a), `${q.question} → ${a}`);
    }
  }
});

test("V5.1.8: a resource card shows its place under «أين يوجد؟» (description) and its use under «لماذا هو مهم؟» (importance)", async () => {
  const { fullContent } = await import("../../server/demo.mjs");
  const iron = fullContent("lesson-1").resources.find((r) => r.id === "iron");
  assert.equal(iron.description, "يُستخرج من الواحات البحرية بالصحراء الغربية.");
  assert.equal(iron.importance, "الحديد أساس الصناعة الحديثة، ويدخل في صناعات كثيرة منها السكك الحديدية والآلات الثقيلة.");
  // No card says where it is found under «لماذا هو مهم؟».
  const PLACE = /^(يُستخرج من|من مشروعاتها|من أشهر حقوله|من أهم محطاتها|من أضخم مشروعاتها|من المناطق التي تم تطويرها)/;
  for (const id of ["lesson-1", "lesson-2", "lesson-3"])
    for (const r of fullContent(id).resources) {
      assert.doesNotMatch(r.importance || "", PLACE, `${id}/${r.id}: the place is under «لماذا هو مهم؟»`);
      if (PLACE.test(r.description || "")) assert.equal(r.placeInDescription, true, `${id}/${r.id}`);
    }
  const slum = fullContent("lesson-3").resources.find((r) => r.id === "slum-development");
  assert.match(slum.description, /السيدة زينب/);
});

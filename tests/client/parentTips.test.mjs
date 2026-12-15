import test from "node:test";
import assert from "node:assert/strict";
import { helpTips, currentLesson, pct, codeChars } from "../../src/platform/parentTips.js";

const DAY = 86400000;
const NOW = Date.UTC(2026, 11, 3, 12);
const lesson = (id, over = {}) => ({
  id,
  title: `درس ${id}`,
  status: "new",
  percent: 0,
  steps: [
    { short: "الاستكشاف", label: "يستكشف الموارد", done: false },
    { short: "النشاط", label: "يكمل النشاط", done: false },
    { short: "الأسئلة", label: "يجيب عن 5 أسئلة", done: false },
  ],
  questions: { answered: 0, right: 0 },
  activities: { journey: false, activity: false, buildMap: false },
  review: null,
  lastAt: null,
  wrong: [],
  ...over,
});
const child = (lessons, over = {}) => ({
  name: "مريم أحمد",
  lastActive: lessons.reduce((m, l) => Math.max(m, l.lastAt || 0), 0) || null,
  totals: { lessons: { done: lessons.filter((l) => l.status === "done").length, total: lessons.length } },
  lessons,
  certificates: lessons.map((l) => ({ id: l.id, title: l.title, earned: l.activities.journey })),
  ...over,
});

test("no activity yet: no tips (the page shows its «لا توجد بيانات كافية» note)", () => {
  assert.deepEqual(helpTips(child([lesson("a"), lesson("b")]), NOW), []);
});

test("the next step of the lesson in progress comes from the report", () => {
  const c = child([lesson("a", { status: "active", lastAt: NOW - DAY, steps: [{ label: "يستكشف", done: true }, { label: "يكمل نشاط التصنيف", done: false }] })]);
  const tips = helpTips(c, NOW);
  assert.equal(tips[0].id, "next");
  assert.match(tips[0].text, /يكمل نشاط التصنيف/);
});

test("a topic to review comes first, in the soft follow-up tone", () => {
  const c = child([lesson("a", { status: "active", lastAt: NOW - DAY, review: "الطاقة", wrong: ["سؤال"], questions: { answered: 4, right: 1 } })]);
  const [first] = helpTips(c, NOW);
  assert.equal(first.id, "review");
  assert.equal(first.tone, "follow");
  assert.match(first.text, /الطاقة/);
});

test("praise only with enough first-try answers mostly right", () => {
  const good = child([lesson("a", { status: "active", lastAt: NOW, questions: { answered: 5, right: 4 } })]);
  assert(helpTips(good, NOW).some((t) => t.id === "praise"));
  const few = child([lesson("a", { status: "active", lastAt: NOW, questions: { answered: 2, right: 2 } })]);
  assert(!helpTips(few, NOW).some((t) => t.id === "praise"));
});

test("a week away suggests a short session together; a recent day does not", () => {
  const away = child([lesson("a", { status: "active", lastAt: NOW - 8 * DAY })]);
  assert(helpTips(away, NOW).some((t) => t.id === "back"));
  const recent = child([lesson("a", { status: "active", lastAt: NOW - DAY })]);
  assert(!helpTips(recent, NOW).some((t) => t.id === "back"));
});

test("at most three tips and no negative labels about the child", () => {
  const busy = child(
    [lesson("a", { status: "done", lastAt: NOW - 9 * DAY, review: "المياه", wrong: ["س"], questions: { answered: 10, right: 9 }, activities: { journey: true, activity: true, buildMap: true } })],
  );
  const tips = helpTips(busy, NOW);
  assert(tips.length <= 3);
  for (const t of tips) assert.doesNotMatch(t.text, /ضعيف|كسول|فاشل|سيئ|متأخر/);
  assert.equal(tips[0].id, "all", "a finished unit is celebrated first");
});

test("current lesson and percentages read the report as it is", () => {
  const c = child([lesson("a", { lastAt: 5 }), lesson("b", { lastAt: 9 }), lesson("c")]);
  assert.equal(currentLesson(c).id, "b");
  assert.equal(currentLesson(child([lesson("a")])), null);
  assert.equal(pct(3, 4), 75);
  assert.equal(pct(0, 0), 0);
});

test("V5.1.8: the link code is read as the server reads it (Arabic-Indic digits, any case)", () => {
  assert.equal(codeChars("ab٢٣c۴"), "AB23C4");
  assert.equal(codeChars(" k7-m2 9q "), "K7M29Q");
  assert.equal(codeChars("أبت"), "", "Arabic letters are not part of a code");
  assert.equal(codeChars(""), "");
});

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DEFAULT_CURRICULUM, studentStart, enrollmentInCatalog } from "../../src/platform/defaultCurriculum.js";

// The catalog as GET /api/catalog returns it (published nodes only).
const chain = [
  { id: "primary", parentId: null, kind: "stage" },
  { id: "grade-5", parentId: "primary", kind: "grade" },
  { id: "grade-5-term-1", parentId: "grade-5", kind: "term" },
  { id: "grade-5-term-1-2026", parentId: "grade-5-term-1", kind: "year", title: "2026 / 2027" },
  { id: "grade-5-term-1-2026-social", parentId: "grade-5-term-1-2026", kind: "subject" },
  { id: "grade-4", parentId: "primary", kind: "grade" },
  { id: "grade-4-term-1", parentId: "grade-4", kind: "term" },
  { id: "grade-4-term-1-2026", parentId: "grade-4-term-1", kind: "year" },
];
const unit = { id: "egypt-treasures", parentId: "grade-5-term-1-2026-social", kind: "unit" };
const lesson = (id) => ({ id, parentId: "egypt-treasures", kind: "lesson" });
const published = [...chain, unit, lesson("lesson-1"), lesson("lesson-2"), lesson("lesson-3")];
const DEFAULT_ENROLL = { stageId: "primary", gradeId: "grade-5", termId: "grade-5-term-1", yearId: "grade-5-term-1-2026" };

test("the default curriculum names the seeded catalog IDs (unit 3 «كنوز مصر», lesson 1)", () => {
  const seed = readFileSync(new URL("../../server/db.mjs", import.meta.url), "utf8");
  for (const id of ["egypt-treasures", "grade-5-term-1-2026-social", "lesson-1"]) assert(seed.includes(`"${id}"`), id);
  assert.match(seed, /grade-\$\{g\}-term-\$\{t\}/);
  assert.deepEqual(DEFAULT_CURRICULUM, { ...DEFAULT_ENROLL, unitId: "egypt-treasures", firstLessonId: "lesson-1" });
});

test("a new student without a grade: enrolled in the default and sent to lesson 1", () => {
  const s = studentStart({ user: { role: "student", enrollment: null }, nodes: published, progress: { lastLessonId: null } });
  assert.deepEqual(s, { href: "/classroom/lesson-1", enroll: DEFAULT_ENROLL, reason: "first" });
});

test("a student with progress resumes the last saved lesson of the unit", () => {
  const s = studentStart({ user: { role: "student", enrollment: DEFAULT_ENROLL }, nodes: published, progress: { lastLessonId: "lesson-2" } });
  assert.deepEqual(s, { href: "/classroom/lesson-2", enroll: null, reason: "resume" });
});

test("a last lesson that is no longer published is not opened; lesson 1 is", () => {
  const nodes = published.filter((n) => n.id !== "lesson-2");
  const s = studentStart({ user: { role: "student", enrollment: DEFAULT_ENROLL }, nodes, progress: { lastLessonId: "lesson-2" } });
  assert.equal(s.href, "/classroom/lesson-1");
});

test("an enrollment with no published lessons is replaced by the default", () => {
  const other = { stageId: "primary", gradeId: "grade-4", termId: "grade-4-term-1", yearId: "grade-4-term-1-2026" };
  const s = studentStart({ user: { role: "student", enrollment: other }, nodes: published, progress: null });
  assert.deepEqual(s.enroll, DEFAULT_ENROLL);
  assert.equal(s.href, "/classroom/lesson-1");
});

test("an enrollment that has its own published lessons is kept (future curricula)", () => {
  const g4 = { stageId: "primary", gradeId: "grade-4", termId: "grade-4-term-1", yearId: "grade-4-term-1-2026" };
  const nodes = [...published, { id: "g4-subject", parentId: "grade-4-term-1-2026", kind: "subject" }, { id: "g4-unit", parentId: "g4-subject", kind: "unit" }, { id: "g4-l1", parentId: "g4-unit", kind: "lesson" }];
  const s = studentStart({ user: { role: "student", enrollment: g4 }, nodes, progress: { lastLessonId: "lesson-1" } });
  assert.deepEqual(s, { href: "/classroom/g4-l1", enroll: null, reason: "first" });
});

test("unpublished unit: «رحلتي» with reason unpublished; no lesson is opened around it", () => {
  const s = studentStart({ user: { role: "student", enrollment: null }, nodes: chain, progress: null });
  assert.equal(s.href, "/journey");
  assert.equal(s.reason, "unpublished");
  assert.deepEqual(s.enroll, DEFAULT_ENROLL, "the default grade is still saved, so lessons appear once published");
});

test("no enrollment is proposed when the default grade itself is not in the catalog", () => {
  const s = studentStart({ user: { role: "student", enrollment: null }, nodes: chain.filter((n) => n.id !== "grade-5-term-1"), progress: null });
  assert.equal(s.enroll, null);
  assert.equal(s.reason, "unpublished");
});

test("enrollment checks need the whole stage › grade › term › year chain", () => {
  const byId = new Map(published.map((n) => [n.id, n]));
  assert(enrollmentInCatalog(DEFAULT_ENROLL, byId));
  assert(!enrollmentInCatalog({ ...DEFAULT_ENROLL, termId: "grade-4-term-1" }, byId));
  assert(!enrollmentInCatalog(null, byId));
});

test("V5.1.8: login, sign-up and «أكمل التعلّم» open «رحلتي» (grade → term → unit → lesson); only an explicit button resumes a lesson", () => {
  const entry = readFileSync(new URL("../../src/platform/EntryPage.jsx", import.meta.url), "utf8");
  assert.equal((entry.match(/openStudentLearning\(/g) || []).length, 2, "auth (login + sign-up), continue");
  assert.equal((entry.match(/resumeStudentLesson\(/g) || []).length, 1, "«الدرس الحالي» only");
  assert.match(entry, /const HOME_OF = \{ student: "\/journey", parent: "\/parent" \}/);
  const start = readFileSync(new URL("../../src/platform/startStudent.js", import.meta.url), "utf8");
  assert.match(start, /export async function openStudentLearning\(\) \{\n  return "\/journey";\n\}/);
  assert.doesNotMatch(start, /"\/enrollment"/, "no enrollment is saved on the student's behalf");
  const journey = readFileSync(new URL("../../src/platform/JourneyPage.jsx", import.meta.url), "utf8");
  assert.doesNotMatch(journey, /studentStart\(/);
  // The only enrollment write is the student's own choice (saveEnrollment).
  assert.equal((journey.match(/"\/enrollment"/g) || []).length, 1);
  assert.match(journey, /setStep\(0\);\n        \} else \{/, "a saved grade and term open on the first step, chosen");
});

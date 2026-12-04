// Shared names and the curriculum seed. The schema and its migrations are in
// schema.mjs; every query goes through the store (store.mjs).
import { existsSync, readFileSync } from "node:fs";
export const roles = [
  "super_admin",
  "content_admin",
  "teacher",
  "student",
  "parent",
];
export const kinds = [
  "stage",
  "grade",
  "term",
  "year",
  "subject",
  "unit",
  "lesson",
];
export function unpack(n) {
  return n
    ? {
        id: n.id,
        parentId: n.parent_id,
        kind: n.kind,
        title: n.title,
        status: n.status,
        disabled: !!n.disabled,
        order: n.sort_order,
        version: n.version,
        content: JSON.parse(n.content),
        updatedAt: n.updated_at,
      }
    : null;
}
// The curriculum skeleton for an empty database: the real stages, grades and
// terms, with «كنوز مصر» and lesson 1 as drafts (not test data). Rows are
// [id, parent_id, kind, title, status, content JSON].
export function seedRows() {
  const rows = [];
  const add = (id, parent, kind, title, content = {}, status = "published") =>
    rows.push([id, parent, kind, title, status, JSON.stringify(content)]);
  add("primary", null, "stage", "المرحلة الابتدائية");
  add("preparatory", null, "stage", "المرحلة الإعدادية");
  add("secondary", null, "stage", "المرحلة الثانوية");
  for (const g of [4, 5, 6]) {
    add(`grade-${g}`, "primary", "grade", `الصف ${g} الابتدائي`);
    for (const t of [1, 2]) {
      const term = `grade-${g}-term-${t}`,
        year = `${term}-2026`;
      add(term, `grade-${g}`, "term", t === 1 ? "الفصل الدراسي الأول" : "الفصل الدراسي الثاني");
      add(year, term, "year", "2026 / 2027");
      add(`${year}-social`, year, "subject", "الدراسات الاجتماعية");
    }
  }
  add("egypt-treasures", "grade-5-term-1-2026-social", "unit", "كنوز مصر", {}, "draft");
  let lesson1 = {
    reviewRequired: true,
    objectives: ["تمييز الخامات المعدنية ومصادر الطاقة", "ربط المورد بموقعه الجغرافي"],
    sources: [],
    resources: [],
    questions: [],
    completionXp: 30,
    notice: "مسودة تجريبية تحتاج مراجعة المعلم وإضافة مصادر معتمدة قبل النشر.",
  };
  const seedFile = new URL("./seed-content.json", import.meta.url);
  if (existsSync(seedFile)) {
    const content = JSON.parse(readFileSync(seedFile, "utf8"));
    lesson1 = { ...(content.content || content), reviewRequired: true };
  }
  add("lesson-1", "egypt-treasures", "lesson", "الخامات المعدنية ومصادر الطاقة في مصر", lesson1, "draft");
  return rows;
}

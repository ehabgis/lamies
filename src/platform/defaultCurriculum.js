// The curriculum students study now (V5.1.1, 2026-12-03): one place to change
// when a new grade, term or unit is added. The IDs are the catalog's own
// (server/db.mjs seed): المرحلة الابتدائية › الصف الخامس › الفصل الدراسي الأول
// › 2026 / 2027 › الدراسات الاجتماعية › الوحدة الثالثة «كنوز مصر».
export const DEFAULT_CURRICULUM = Object.freeze({
  stageId: "primary",
  gradeId: "grade-5",
  termId: "grade-5-term-1",
  yearId: "grade-5-term-1-2026",
  unitId: "egypt-treasures",
  firstLessonId: "lesson-1",
});

const ENROLLMENT = ["stageId", "gradeId", "termId", "yearId"];
const KINDS = ["stage", "grade", "term", "year"];

// The year above a node, walking the catalog's parents.
function yearOf(id, byId) {
  let n = byId.get(id);
  for (let i = 0; n && n.kind !== "year" && i < 12; i++) n = byId.get(n.parentId);
  return n?.kind === "year" ? n.id : null;
}

// True when the four enrollment IDs exist in this catalog and are chained.
export function enrollmentInCatalog(enrollment, byId) {
  if (!enrollment) return false;
  let parent = null;
  return ENROLLMENT.every((field, i) => {
    const n = byId.get(enrollment[field]);
    const ok = !!n && n.kind === KINDS[i] && (i === 0 || n.parentId === parent);
    parent = n?.id;
    return ok;
  });
}

// Where a signed-in student starts, from what the server already returned:
// `nodes` is GET /api/catalog (published nodes this student may see) and
// `progress` is GET /api/progress. Nothing here grants access: the server
// still checks every lesson and every enrollment.
//
// - A saved grade and term that has published lessons is kept (the choice
//   stays theirs once more grades are published).
// - Otherwise the default curriculum is used, and `enroll` asks the caller to
//   save it through PUT /api/enrollment (the server validates it).
// - The last lesson worked on opens again when it is still in reach;
//   otherwise the first lesson of the unit.
// - When the unit has no published lesson for them, the answer is «رحلتي»
//   with reason "unpublished" — nothing is opened around the publication.
export function studentStart({ user, nodes = [], progress = null, curriculum = DEFAULT_CURRICULUM }) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const lessons = nodes.filter((n) => n.kind === "lesson");
  const inYear = (yearId) => lessons.filter((l) => yearOf(l.id, byId) === yearId);

  const own = user?.enrollment;
  const ownLessons = enrollmentInCatalog(own, byId) ? inYear(own.yearId) : [];
  const useOwn = ownLessons.length > 0;

  const defaultReady = enrollmentInCatalog(curriculum, byId);
  const enroll =
    !useOwn && defaultReady && !(own && ENROLLMENT.every((f) => own[f] === curriculum[f]))
      ? Object.fromEntries(ENROLLMENT.map((f) => [f, curriculum[f]]))
      : null;

  const reach = useOwn ? ownLessons : lessons.filter((l) => l.parentId === curriculum.unitId);
  if (!reach.length) return { href: "/journey", enroll, reason: "unpublished" };

  const last = progress?.lastLessonId;
  if (last && reach.some((l) => l.id === last)) return { href: `/classroom/${last}`, enroll, reason: "resume" };
  const first = reach.find((l) => l.id === curriculum.firstLessonId) || reach[0];
  return { href: `/classroom/${first.id}`, enroll, reason: "first" };
}

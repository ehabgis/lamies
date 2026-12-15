import { api } from "./api";
import { studentStart } from "./defaultCurriculum";

// V5.1.8: signing in, signing up and «أكمل التعلّم» open «رحلتي» (/journey):
// grade → term → unit → lesson, the student's own grade and term chosen
// beforehand when they have one. Nothing is saved for the student here (no
// enrollment is written on their behalf), and no lesson opens by itself.
export async function openStudentLearning() {
  return "/journey";
}

// «الدرس الحالي» and «تابع آخر درس»: an explicit button. The lesson the
// student last worked on, while it is still in their grade and term; else
// «رحلتي». Never saves an enrollment.
export async function resumeStudentLesson(user) {
  try {
    const [catalog, progress] = await Promise.all([api("/catalog"), api("/progress").catch(() => null)]);
    const start = studentStart({ user, nodes: catalog.nodes, progress });
    return start.reason === "resume" && !start.enroll ? start.href : "/journey";
  } catch {
    return "/journey";
  }
}

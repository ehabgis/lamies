import { api } from "./api";
import { studentStart } from "./defaultCurriculum";

// The one way a student is sent into their learning: after signing in, after
// signing up, «أكمل التعلّم», «الدرس الحالي» and «رحلتي». Reads the student's
// own catalog and progress, saves the default grade and term when they have
// none that works (the server validates it), and returns the page to open.
// On any error it falls back to «رحلتي», which shows what went wrong.
export async function openStudentLearning(user, setUser) {
  try {
    const [catalog, progress] = await Promise.all([api("/catalog"), api("/progress").catch(() => null)]);
    const start = studentStart({ user, nodes: catalog.nodes, progress });
    if (start.enroll) {
      const saved = await api("/enrollment", { method: "PUT", body: start.enroll });
      if (saved.user) setUser?.(saved.user);
    }
    return start.href;
  } catch {
    return "/journey";
  }
}

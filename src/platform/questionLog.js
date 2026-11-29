// «تقدّمي في الدرس»: what happened with each question of a lesson, for the
// student using this device (see guestProfile.js studentKey). Only answers
// the server graded are written here, once per real try (a repeated answer
// is not a try). For a signed-in student the server keeps its own record
// (answers: correct, attempts) for the teacher's and parent's reports.
import { studentKey } from "./guestProfile.js";

const key = (lessonId) => studentKey(`lamis.qlog.${lessonId}.v1`);
export function readLog(lessonId) {
  try {
    return JSON.parse(localStorage.getItem(key(lessonId)) || "{}") || {};
  } catch {
    return {};
  }
}
// One graded try: tries counts every try, first keeps the first result.
export function logTry(lessonId, questionId, correct, topic) {
  const log = readLog(lessonId);
  const now = log[questionId] || { tries: 0, first: null, done: false };
  if (now.done) return;
  now.tries += 1;
  if (now.first === null) now.first = Boolean(correct);
  if (correct) now.done = true;
  if (topic) now.topic = topic;
  log[questionId] = now;
  try {
    localStorage.setItem(key(lessonId), JSON.stringify(log));
  } catch {}
  listeners.forEach((fn) => fn());
}
const listeners = new Set();
export function onLog(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// The book part a question belongs to: its own resource, or the resources it
// is about (sort/match/order), or its words.
export function topicOf(q, sections) {
  if (!sections?.length) return null;
  const parts = sections.filter((s) => s.id !== "goals" && s.spread !== "goals");
  const ids = [
    q.resourceId,
    ...Object.values(q.optionResources || {}),
    ...(q.pairs || []).map((p) => p.id),
  ].filter(Boolean);
  const votes = new Map();
  for (const r of ids) {
    const s = parts.find((p) => (p.cards || []).some((c) => (typeof c === "string" ? c : c?.resource?.id || c?.id) === r));
    if (s) votes.set(s.id, (votes.get(s.id) || 0) + 1);
  }
  // A sort of renewable and non-renewable sources is about energy as a whole.
  if (votes.size > 1) {
    const energy = parts.find((p) => p.id === "energy");
    if (energy && [...votes.keys()].every((k) => ["renewable", "non-renewable"].includes(k))) return energy.id;
  }
  if (votes.size) return [...votes.entries()].sort((a, b) => b[1] - a[1])[0][0];
  const text = `${q.title || ""} ${q.prompt || ""}`;
  const byWords = parts.find((p) => p.title && text.includes(p.title.replace(/^ال/, "")));
  if (byWords) return byWords.id;
  if (/دور|المواطن|الدولة|ترشيد/.test(text)) return parts.find((p) => p.id === "roles")?.id || null;
  return null;
}

// The four counts and the part to review. A question solved before this log
// existed counts as right the first time.
export function summarize(questions, solved, log, sections) {
  const out = { total: questions.length, done: 0, first: 0, later: 0, stuck: 0, fresh: 0, review: null };
  const trouble = new Map();
  for (const q of questions) {
    const l = log[q.id];
    const isDone = solved.includes(q.id) || l?.done;
    const topic = l?.topic || topicOf(q, sections);
    if (isDone) {
      out.done += 1;
      if (l && l.first === false) out.later += 1;
      else out.first += 1;
    } else if (l?.tries) out.stuck += 1;
    else out.fresh += 1;
    // Difficulty: wrong tries on the way, even if solved in the end.
    if (topic && l && l.first === false) trouble.set(topic, (trouble.get(topic) || 0) + (l.tries - (l.done ? 1 : 0)) + (l.done ? 0 : 1));
  }
  if (trouble.size) {
    const [id] = [...trouble.entries()].sort((a, b) => b[1] - a[1])[0];
    const s = sections.find((x) => x.id === id);
    if (s) out.review = { id: s.id, title: s.title, index: sections.indexOf(s) };
  }
  return out;
}

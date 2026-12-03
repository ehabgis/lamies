// «كيف أساعد طفلي؟» on the parent page (V5.1, 2026-12-03): short tips from
// fixed rules over the server's report (/api/parent/children). No AI, no
// paid service, and no labels about the child; with too little data the
// list is empty and the page says so.

export const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);

// The lesson the child worked in last (the same rule as the server summary).
export function currentLesson(child) {
  return [...child.lessons].filter((l) => l.lastAt).sort((a, b) => b.lastAt - a.lastAt)[0] || null;
}

// «كيف أساعد طفلي؟»: short tips from fixed rules over the report; no AI and
// no labels about the child. Returns [] when there is too little data.
export function helpTips(child, now = Date.now()) {
  const tips = [];
  const t = child.totals;
  const started = child.lessons.some((l) => l.status !== "new");
  if (!started) return tips;
  const review = child.lessons.find((l) => l.review);
  if (review)
    tips.push({
      tone: "follow",
      id: "review",
      text: `راجعا معًا «${review.review}» في ${review.title}؛ يمكنك الاطلاع على الأسئلة التي تحتاج مراجعة.`,
      lesson: review,
    });
  const active = currentLesson(child);
  const left = active && active.status !== "done" ? active.steps.find((s) => !s.done) : null;
  if (left)
    tips.push({ tone: "info", id: "next", text: `شجّعه على الخطوة التالية في ${active.title}: ${left.label}.` });
  const days = child.lastActive ? Math.floor((now - child.lastActive) / 86400000) : null;
  if (days !== null && days >= 7)
    tips.push({ tone: "follow", id: "back", text: "مرّ أسبوع أو أكثر منذ آخر نشاط؛ جلسة قصيرة معًا تساعده على العودة إلى رحلته." });
  const allAnswered = child.lessons.reduce((n, l) => n + l.questions.answered, 0);
  const allRight = child.lessons.reduce((n, l) => n + l.questions.right, 0);
  if (allAnswered >= 5 && allRight / allAnswered >= 0.8)
    tips.push({ tone: "good", id: "praise", text: "إجاباته من المحاولة الأولى صحيحة في أغلبها؛ امدح اجتهاده واطلب منه أن يشرح لك ما تعلّمه." });
  const cert = child.certificates.find((c) => c.earned);
  if (cert) tips.push({ tone: "good", id: "cert", text: `حصل على شهادة «${cert.title}»؛ يمكنه عرضها وطباعتها من صفحة «إنجازاتي».` });
  if (t.lessons.done === t.lessons.total)
    tips.unshift({ tone: "good", id: "all", text: "أكمل جميع دروس الوحدة؛ شاركه فرحة الإنجاز واطلب منه أن يعرض لك خريطته." });
  return tips.slice(0, 3);
}

import { useEffect, useState } from "react";
import { X, BookOpen, Play, ArrowLeft, Trophy } from "phosphor-react";
import RobotGuide from "../components/Map/RobotGuide";
import { api } from "./api";
import { readLog, onLog, summarize } from "./questionLog";
import "./progress-panel.css";

// «تقدّمي في الدرس»: opened from «أكملت درسي» on the map's dock. Counts come
// from this student's graded tries (questionLog.js) and the solved list; the
// part to review is the book part whose questions needed the most tries,
// even when they were answered right in the end. No stars or badges here
// (they live in «إنجازاتي»).
const ORDER = ["lesson-1", "lesson-2", "lesson-3"];

export default function ProgressPanel({ lessonId, lessonTitle, questions, solved, demo, place, name, onClose, onResume, onReview, onGo }) {
  const [sections, setSections] = useState([]);
  const [log, setLog] = useState(() => readLog(lessonId));
  useEffect(() => onLog(() => setLog(readLog(lessonId))), [lessonId]);
  useEffect(() => {
    let on = true;
    api(`${demo ? "/demo" : ""}/lessons/${encodeURIComponent(lessonId)}/book`)
      .then((d) => on && setSections(d.book?.sections || []))
      .catch(() => {});
    return () => {
      on = false;
    };
  }, [lessonId, demo]);

  const s = summarize(questions, solved, log, sections);
  const percent = s.total ? Math.round((s.done / s.total) * 100) : 0;
  const started = s.done + s.stuck > 0;
  const all = s.total > 0 && s.done === s.total;
  const who = name ? `يا ${String(name).trim().split(/\s+/)[0]}` : "يا مستكشف";
  const next = ORDER[ORDER.indexOf(lessonId) + 1];

  let say;
  if (!started) say = `هيا ${who}، ابدأ أسئلة الدرس`;
  else if (all) say = `أحسنت ${who}! لقد أكملت أسئلة الدرس${s.review ? `. أنصحك بمراجعة «${s.review.title}» لتعزيز فهمك.` : "."}`;
  else if (s.review) say = `أحسنت ${who}! أنصحك بمراجعة «${s.review.title}» لتعزيز فهمك.`;
  else say = `أحسنت ${who}! استمر في رحلتك التعليمية`;

  const cards = [
    ["is-first", s.first, "صحيحة من المحاولة الأولى"],
    ["is-later", s.later, "صحيحة بعد عدة محاولات"],
    ["is-stuck", s.stuck, "لم تصل لإجابتها الصحيحة بعد"],
    ["is-fresh", s.fresh, "لم تبدأ الإجابة عنها"],
  ];

  return (
    <aside className="pp" role="dialog" aria-labelledby="pp-title" dir="rtl" onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <header>
        <div>
          <h2 id="pp-title">تقدّمي في الدرس</h2>
          <p>{lessonTitle}</p>
        </div>
        <button type="button" className="pp-x" aria-label="إغلاق تقدّمي في الدرس" onClick={onClose} autoFocus>
          <X size={18} weight="bold" />
        </button>
      </header>

      <div className="pp-bar">
        <p>
          أكملت <b>{s.done}</b> من <b>{s.total}</b> سؤالًا ونشاطًا
          <span>{percent}%</span>
        </p>
        <span className="pp-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-label="نسبة الإنجاز">
          <span style={{ width: `${percent}%` }} />
        </span>
      </div>

      <ul className="pp-cards">
        {cards.map(([cls, n, label]) => (
          <li key={cls} className={cls}>
            <b>{n}</b>
            <span>{label}</span>
          </li>
        ))}
      </ul>

      <section className="pp-next" aria-labelledby="pp-next-title">
        <span className="pp-robot" aria-hidden="true">
          <RobotGuide />
        </span>
        <div>
          <h3 id="pp-next-title">خطوتك القادمة</h3>
          <p>{say}</p>
        </div>
      </section>

      <div className="pp-actions">
        {started && s.review && (
          <button type="button" className="pp-main" onClick={() => onReview(s.review)}>
            <BookOpen size={20} weight="duotone" aria-hidden="true" /> راجع معلوماتك
          </button>
        )}
        {!started ? (
          <button type="button" className="pp-main" onClick={onResume}>
            <Play size={18} weight="fill" aria-hidden="true" /> ابدأ الأسئلة
          </button>
        ) : !all ? (
          <button type="button" className={s.review ? "pp-soft" : "pp-main"} onClick={onResume}>
            <Play size={18} weight="fill" aria-hidden="true" /> استكمل درسك
          </button>
        ) : next ? (
          <button type="button" className={s.review ? "pp-soft" : "pp-main"} onClick={() => onGo(`${place}/${next}`)}>
            انتقل إلى الدرس التالي <ArrowLeft size={18} aria-hidden="true" />
          </button>
        ) : (
          <button type="button" className={s.review ? "pp-soft" : "pp-main"} onClick={() => onGo("/achievements")}>
            <Trophy size={18} weight="fill" aria-hidden="true" /> انتقل إلى إنجازاتي
          </button>
        )}
      </div>
    </aside>
  );
}

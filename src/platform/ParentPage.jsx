import { useEffect, useState } from "react";
import {
  BookOpen,
  CheckCircle,
  ChartBar,
  Clock,
  Info,
  CircleNotch,
  Medal,
  UserPlus,
  Users,
  Eye,
  EyeSlash,
  LinkSimple,
  Trophy,
  CalendarBlank,
  ListBullets,
  Lightbulb,
  X,
} from "phosphor-react";
import { api } from "./api";
import { useSession } from "./Session";
import AppBar from "./AppBar";
import { currentLesson, helpTips, pct } from "./parentTips";
import RobotGuide from "../components/Map/RobotGuide";
import "./parent.css";
import "./parent-dashboard.css";

const STATUS = {
  done: { label: "مكتمل", Icon: CheckCircle },
  active: { label: "قيد التعلم", Icon: CircleNotch },
  new: { label: "لم يبدأ بعد", Icon: Clock },
};
const PERIODS = [
  ["week", "هذا الأسبوع"],
  ["month", "هذا الشهر"],
  ["all", "منذ البداية"],
];
const first = (name) => String(name || "").trim().split(/\s+/)[0];
const when = (t) => {
  if (!t) return "لا يوجد بعد";
  const days = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(t).setHours(0, 0, 0, 0)) / 86400000);
  if (days === 0) return "اليوم";
  if (days === 1) return "أمس";
  return new Date(t).toLocaleDateString("ar-EG", { day: "numeric", month: "long" });
};

// Parent area, all inside the app: the portal (sign in / create account),
// «إضافة ابني» with a check of the child's name, then «متابعة تقدم طفلك».
export default function ParentPage() {
  const { user, loading } = useSession();
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [childId, setChildId] = useState(null);
  const [period, setPeriod] = useState("week");
  const [adding, setAdding] = useState(false);

  const load = (p = period) =>
    api(`/parent/children?period=${p}`)
      .then((d) => {
        setData(d);
        setChildId((id) => (d.children.some((c) => c.id === id) ? id : d.children[0]?.id || null));
      })
      .catch((e) => setError(e.message));
  useEffect(() => {
    if (user?.role === "parent") load();
  }, [user?.id]);

  if (loading) return <Shell />;
  // «متابعة ولي الأمر» always opens the portal; signing in as a parent here
  // replaces a student's session on a shared device.
  if (!user || user.role !== "parent")
    return (
      <Shell>
        <Portal other={user} />
      </Shell>
    );

  if (error)
    return (
      <Shell>
        <p className="pr-empty" role="alert">
          تعذر تحميل التقدم. {error}
        </p>
      </Shell>
    );
  if (!data)
    return (
      <Shell>
        <p className="pr-empty" role="status">
          نجمع تقدم طفلك…
        </p>
      </Shell>
    );
  if (!data.children.length || adding)
    return (
      <Shell>
        <AddChild
          canGoBack={data.children.length > 0}
          onBack={() => setAdding(false)}
          onLinked={() => {
            setAdding(false);
            load();
          }}
        />
      </Shell>
    );
  const child = data.children.find((c) => c.id === childId) || data.children[0];
  return (
    <Shell>
      <Dashboard
        child={child}
        all={data.children}
        onChild={setChildId}
        period={period}
        onPeriod={(p) => {
          setPeriod(p);
          load(p);
        }}
        onAdd={() => setAdding(true)}
      />
    </Shell>
  );
}

function Shell({ children }) {
  return (
    <div className="pr-page pd-page" dir="rtl">
      <AppBar title="متابعة أبنائي" home />
      <main className="pr-main">{children}</main>
    </div>
  );
}

// ---------------------------------------------------------------- portal
function Portal({ other }) {
  const { setUser } = useSession();
  const [mode, setMode] = useState("login");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(e) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError("");
    try {
      const email = String(f.get("email") || "").trim();
      const r = await api(`/auth/${mode}`, {
        method: "POST",
        body:
          mode === "login"
            ? { email, username: email, password: f.get("password") }
            : { name: f.get("name"), email, password: f.get("password"), role: "parent" },
      });
      setUser(r.user);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="pr-portal">
      <span className="pr-peek-robot" aria-hidden="true">
        <RobotGuide />
      </span>
      <div className="pr-sheet">
        <span className="pr-sheet-icon" aria-hidden="true">
          <Users size={44} />
        </span>
        <h1>بوابة ولي الأمر</h1>
        <p>{mode === "login" ? "سجّل الدخول لمتابعة تقدم طفلك" : "أنشئ حسابًا لمتابعة تقدم طفلك"}</p>
        {other && (
          <p className="pr-other" role="note">
            هذا الجهاز مسجّل الآن باسم «{other.name || other.username}». دخول ولي الأمر هنا يُنهي تلك الجلسة.
          </p>
        )}
        <div className="pr-seg" role="tablist" aria-label="الدخول أو إنشاء حساب">
          <button type="button" role="tab" aria-selected={mode === "login"} onClick={() => (setMode("login"), setError(""))}>
            تسجيل الدخول
          </button>
          <button type="button" role="tab" aria-selected={mode === "register"} onClick={() => (setMode("register"), setError(""))}>
            إنشاء حساب
          </button>
        </div>
        <form onSubmit={submit} className="pr-form" aria-busy={busy}>
          {mode === "register" && (
            <label>
              اسم ولي الأمر
              <input name="name" required minLength={2} maxLength={60} autoComplete="name" />
            </label>
          )}
          <label>
            البريد الإلكتروني
            <input name="email" type={mode === "register" ? "email" : "text"} required dir="ltr" autoComplete="email" placeholder="example@email.com" />
          </label>
          <label>
            كلمة المرور
            <span className="pr-pass">
              <input
                name="password"
                type={show ? "text" : "password"}
                required
                minLength={mode === "register" ? 10 : 1}
                maxLength={128}
                autoComplete={mode === "register" ? "new-password" : "current-password"}
                dir="ltr"
              />
              <button type="button" aria-label={show ? "إخفاء كلمة المرور" : "إظهار كلمة المرور"} onClick={() => setShow(!show)}>
                {show ? <EyeSlash size={22} /> : <Eye size={22} />}
              </button>
            </span>
            {mode === "register" && <small>10 أحرف على الأقل</small>}
          </label>
          {error && (
            <p className="pr-error" role="alert">
              {error}
            </p>
          )}
          <button className="pr-dark-btn" disabled={busy}>
            {busy ? "لحظة…" : mode === "login" ? "تسجيل الدخول" : "إنشاء الحساب"}
          </button>
        </form>
        <p className="pr-switch">
          <span>{mode === "login" ? "ليس لديك حساب؟" : "لديك حساب بالفعل؟"}</span>
          <button type="button" onClick={() => (setMode(mode === "login" ? "register" : "login"), setError(""))}>
            {mode === "login" ? "إنشاء حساب" : "تسجيل الدخول"}
          </button>
        </p>
      </div>
      <ul className="pr-features" aria-label="ما الذي تتابعه">
        <li>
          <i className="tone-blue">
            <BookOpen size={30} />
          </i>
          تقدم الدروس
        </li>
        <li>
          <i className="tone-green">
            <ChartBar size={30} weight="fill" />
          </i>
          نتائج الأنشطة
        </li>
        <li>
          <i className="tone-amber">
            <Trophy size={30} weight="fill" />
          </i>
          الإنجازات
        </li>
      </ul>
    </section>
  );
}

// ---------------------------------------------------------------- add a child
function AddChild({ canGoBack, onBack, onLinked }) {
  const [code, setCode] = useState("");
  const [child, setChild] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function run(path, then) {
    if (!code.trim()) return setError("اكتب رمز الربط أولًا");
    setBusy(true);
    setError("");
    try {
      then(await api(path, { method: "POST", body: { code } }));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="pr-portal">
      <span className="pr-peek-robot" aria-hidden="true">
        <RobotGuide />
      </span>
      <div className="pr-sheet pr-add">
        <span className="pr-sheet-icon" aria-hidden="true">
          <LinkSimple size={42} />
        </span>
        <h1>إضافة ابني</h1>
        <p>اربط حساب طفلك لبدء متابعة تقدمه</p>
        <div className="pr-howto">
          <b>من حساب الطالب:</b>
          <span>اضغط على زر «ربط ولي الأمر» أعلى الشاشة لعرض رمز الربط، ثم أدخل الرمز هنا.</span>
        </div>
        <label className="pr-form">
          رمز ربط الطالب
          <input
            className="pr-code"
            value={code}
            onChange={(e) => {
              setCode(e.target.value.toUpperCase());
              setChild(null);
              setError("");
            }}
            maxLength={8}
            dir="ltr"
            autoComplete="off"
            spellCheck={false}
            aria-invalid={!!error}
            aria-describedby={error ? "pr-code-error" : undefined}
          />
        </label>
        {!child && (
          <button type="button" className="pr-outline-btn" disabled={busy} onClick={() => run("/parent/link/preview", (r) => setChild(r.child))}>
            {busy ? "لحظة…" : "التحقق من الرمز"}
          </button>
        )}
        {error && (
          <p id="pr-code-error" className="pr-error" role="alert">
            {error}
          </p>
        )}
        {child && (
          <>
            <div className="pr-found" role="status">
              <span className="pr-avatar" aria-hidden="true">
                {child.name.trim()[0]}
              </span>
              <span>
                <b>{child.name}</b>
                <span>{child.grade}</span>
                <small>تأكد من اسم الطالب قبل تأكيد الربط</small>
              </span>
            </div>
            <button type="button" className="pr-dark-btn" disabled={busy} onClick={() => run("/parent/link", onLinked)}>
              {busy ? "لحظة…" : "تأكيد الربط"}
            </button>
          </>
        )}
        {canGoBack && (
          <button type="button" className="pr-text-btn" onClick={onBack}>
            العودة إلى حسابي
          </button>
        )}
        <small className="pr-once">الربط يتم مرة واحدة فقط</small>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- dashboard
// «متابعة أبنائي» (V5.1, 2026-12-03): the child's card, then three parts:
// A the learning progress, B results and achievements, C how to help.
// Every number comes from /api/parent/children for this parent's own linked
// children (the server checks the link). Nothing here is estimated or made up.
const ORDINAL = ["الدرس الأول", "الدرس الثاني", "الدرس الثالث"];
const PERIOD_NAME = { week: "هذا الأسبوع", month: "هذا الشهر", all: "منذ البداية" };

function Dashboard({ child, all, onChild, period, onPeriod, onAdd }) {
  const [open, setOpen] = useState(null);
  const [mistakes, setMistakes] = useState(false);
  const [table, setTable] = useState(false);
  const t = child.totals;
  const now = currentLesson(child);
  const overall = Math.round(child.lessons.reduce((n, l) => n + l.percent, 0) / child.lessons.length);
  const left = t.lessons.total - t.lessons.done;
  const rate = pct(t.right, t.answered);
  const earned = child.certificates.filter((c) => c.earned).length;
  const tips = helpTips(child);
  const reviewLesson = child.lessons.find((l) => l.review && l.wrong.length);
  const answeredAny = child.lessons.some((l) => l.questions.answered);
  return (
    <section className="pd" aria-labelledby="pd-title">
      <h1 id="pd-title" className="sr-only">
        متابعة أبنائي: {child.name}
      </h1>

      {/* ------------------------------------------------ the child's card */}
      <div className="pd-card pd-child">
        <span className="pd-child-pic" aria-hidden="true">
          {[...child.name.trim()][0]}
        </span>
        <div className="pd-child-text">
          <b className="pd-child-name">{child.name}</b>
          <span>{child.grade}</span>
          <dl>
            <div>
              <dt>الدرس الحالي</dt>
              <dd>{now ? now.title : "لم يبدأ الدروس بعد"}</dd>
            </div>
            <div>
              <dt>آخر نشاط</dt>
              <dd>
                <i className={child.lastActive ? "is-on" : ""} aria-hidden="true" /> {when(child.lastActive)}
              </dd>
            </div>
          </dl>
        </div>
        <div className="pd-child-tools">
          {all.length > 1 && (
            <div className="pd-switch" role="group" aria-label="اختر الابن">
              {all.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  aria-pressed={c.id === child.id}
                  onClick={() => {
                    onChild(c.id);
                    setOpen(null);
                    setMistakes(false);
                  }}
                >
                  {first(c.name)}
                </button>
              ))}
            </div>
          )}
          <div className="pd-child-actions">
            <label className="pd-period">
              <CalendarBlank size={20} aria-hidden="true" />
              <span className="sr-only">فترة النتائج</span>
              <select value={period} onChange={(e) => onPeriod(e.target.value)}>
                {PERIODS.map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" className="pd-link-btn" onClick={onAdd}>
              <UserPlus size={20} aria-hidden="true" /> إضافة ابن
            </button>
          </div>
        </div>
      </div>

      {/* ------------------------------------------------ A: progress */}
      <section className="pd-card pd-a" aria-labelledby="pd-a">
        <h2 id="pd-a">
          <BookOpen size={24} weight="duotone" aria-hidden="true" /> التقدم التعليمي
        </h2>
        <div className="pd-a-top">
          <Ring value={overall} />
          <ul className="pd-facts">
            <li>
              <b>{t.lessons.done}</b> دروس مكتملة
            </li>
            <li>
              <b>{left}</b> دروس متبقية
            </li>
            <li className="pd-fact-wide">
              <small>الدرس الحالي</small> {now ? now.title : "لم يبدأ بعد"}
            </li>
          </ul>
        </div>
        <ul className="pd-lessons">
          {child.lessons.map((l, i) => {
            const st = STATUS[l.status];
            return (
              <li key={l.id} className={`is-${l.status}`}>
                <div className="pd-lesson">
                  <span className="pd-lesson-name">
                    <small>{ORDINAL[i]}</small>
                    <b>{l.title}</b>
                  </span>
                  <span className={`pd-status is-${l.status}`}>
                    <st.Icon size={16} weight="fill" aria-hidden="true" /> {st.label}
                  </span>
                  <span className="pd-bar" role="progressbar" aria-label={`تقدم ${l.title}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={l.percent}>
                    <i style={{ width: `${l.percent}%` }} />
                  </span>
                  <b className="pd-lesson-pct">
                    <bdi>{l.percent}%</bdi>
                  </b>
                  <button type="button" className="pd-more" aria-expanded={open === l.id} onClick={() => setOpen(open === l.id ? null : l.id)}>
                    التفاصيل
                  </button>
                </div>
                <small className="pd-lesson-line">{progressLine(l)}</small>
                {open === l.id && <LessonDetail lesson={l} />}
              </li>
            );
          })}
        </ul>
      </section>

      {/* ------------------------------------------------ B: results */}
      <section className="pd-card pd-b" aria-labelledby="pd-b">
        <h2 id="pd-b">
          <ChartBar size={24} weight="duotone" aria-hidden="true" /> الأداء والإنجازات
        </h2>
        <p className="pd-sub">الأسئلة: {PERIOD_NAME[period]} · الأنشطة والشهادات: منذ البداية</p>
        <ul className="pd-tiles">
          <li>
            <small>الأنشطة المكتملة</small>
            <b>
              <bdi>{t.activities.done}</bdi> من <bdi>{t.activities.total}</bdi>
            </b>
          </li>
          <li>
            <small>الأسئلة المجاب عنها</small>
            <b>
              <bdi>{t.answered}</bdi>
            </b>
          </li>
          <li className="is-good">
            <small>الإجابات الصحيحة</small>
            <b>
              <bdi>{t.right}</bdi>
              {t.answered > 0 && <em> ({rate}%)</em>}
            </b>
          </li>
          <li className="is-gold">
            <small>الشهادات</small>
            <b>
              <bdi>{earned}</bdi> من <bdi>{child.certificates.length}</bdi>
            </b>
          </li>
        </ul>
        {answeredAny ? (
          <figure className="pd-chart">
            <figcaption>الإجابات الصحيحة من المحاولة الأولى في كل درس (منذ البداية)</figcaption>
            <ul>
              {child.lessons.map((l, i) => (
                <li key={l.id}>
                  <span>{ORDINAL[i]}</span>
                  <span className="pd-chart-bar" aria-hidden="true">
                    <i style={{ width: `${pct(l.questions.right, l.questions.answered)}%` }} />
                  </span>
                  <b>
                    {l.questions.answered ? (
                      <>
                        <bdi>{l.questions.right}</bdi> من <bdi>{l.questions.answered}</bdi>
                      </>
                    ) : (
                      "—"
                    )}
                  </b>
                </li>
              ))}
            </ul>
          </figure>
        ) : (
          <p className="pd-empty">تظهر نتائج الأسئلة هنا بعد أن يجيب عن أسئلة الدروس.</p>
        )}
        <ul className="pd-certs" aria-label="الشهادات">
          {child.certificates.map((c, i) => (
            <li key={c.id} className={c.earned ? "is-earned" : ""}>
              <Medal size={30} weight={c.earned ? "fill" : "duotone"} aria-hidden="true" />
              <span>
                <b>شهادة {ORDINAL[i]}</b>
                <small>{c.earned ? "حصل عليها؛ يعرضها ويطبعها من «إنجازاتي»" : "بعد إتمام رحلة الاستكشاف في هذا الدرس"}</small>
              </span>
            </li>
          ))}
        </ul>
        <button type="button" className="pd-more pd-table-toggle" aria-expanded={table} onClick={() => setTable(!table)}>
          <ListBullets size={20} aria-hidden="true" /> {table ? "إخفاء نتائج الأنشطة لكل درس" : "نتائج الأنشطة لكل درس"}
        </button>
        {table && (
          <div className="pd-table-wrap">
            <table className="pd-table">
              <thead>
                <tr>
                  <th>الدرس</th>
                  <th>رحلة الاستكشاف</th>
                  <th>النشاط الرئيسي</th>
                  <th>ابنِ خريطتك</th>
                  <th>الأسئلة</th>
                </tr>
              </thead>
              <tbody>
                {child.lessons.map((l) => (
                  <tr key={l.id}>
                    <th scope="row">{l.title}</th>
                    <td>{l.activities.journey ? "✓ مكتملة" : "—"}</td>
                    <td>{l.activities.activity ? "✓ مكتمل" : "—"}</td>
                    <td>{l.activities.buildMap ? "✓ مكتمل" : "—"}</td>
                    <td>
                      {l.questions.answered ? (
                        <>
                          <bdi>{l.questions.right}</bdi> صحيحة من <bdi>{l.questions.answered}</bdi>
                        </>
                      ) : (
                        "—"
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* ------------------------------------------------ C: how to help */}
      <section className="pd-card pd-c" aria-labelledby="pd-c">
        <h2 id="pd-c">
          <Lightbulb size={24} weight="duotone" aria-hidden="true" /> كيف أساعد طفلي؟
        </h2>
        {tips.length ? (
          <ul className="pd-tips">
            {tips.map((tip) => (
              <li key={tip.id} className={`is-${tip.tone}`}>
                <p>{tip.text}</p>
                {tip.id === "review" && reviewLesson && (
                  <>
                    <button type="button" className="pd-more" aria-expanded={mistakes} onClick={() => setMistakes(!mistakes)}>
                      {mistakes ? "إخفاء الأسئلة" : "الأسئلة التي تحتاج مراجعة"}
                    </button>
                    {mistakes && (
                      <ul className="pd-mistakes">
                        {reviewLesson.wrong.map((w, i) => (
                          <li key={i}>{w}</li>
                        ))}
                      </ul>
                    )}
                  </>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="pd-empty" role="note">
            <Info size={20} aria-hidden="true" /> لا توجد بيانات كافية بعد لاقتراح خطوات. تظهر الاقتراحات هنا بعد أن يبدأ {first(child.name)} أنشطة الدروس.
          </p>
        )}
        <p className="pd-foot">
          <Info size={18} aria-hidden="true" /> اقتراحات ثابتة مبنية على نشاطه في المنصة فقط، دون ذكاء اصطناعي.
        </p>
      </section>
    </section>
  );
}

// The overall share of the lesson steps met, as a ring (server percents).
function Ring({ value }) {
  const r = 42;
  const c = 2 * Math.PI * r;
  return (
    <div className="pd-ring" role="img" aria-label={`التقدم الكلي ${value}%`}>
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <circle cx="50" cy="50" r={r} className="pd-ring-track" />
        <circle cx="50" cy="50" r={r} className="pd-ring-fill" strokeDasharray={`${(c * value) / 100} ${c}`} transform="rotate(-90 50 50)" />
      </svg>
      <span aria-hidden="true">
        <b>
          <bdi>{value}%</bdi>
        </b>
        <small>التقدم الكلي</small>
      </span>
    </div>
  );
}

function LessonDetail({ lesson }) {
  const q = lesson.questions;
  return (
    <div className="pr-detail">
      <h3>متطلبات إتمام الدرس</h3>
      <ul>
        {lesson.steps.map((s) => (
          <li key={s.label} className={s.done ? "is-done" : ""}>
            {s.done ? <CheckCircle size={20} weight="fill" aria-label="مكتمل" /> : <X size={18} aria-label="لم يكتمل" />}
            {s.label}
            {s.detail && !s.done && <small> ({s.detail})</small>}
          </li>
        ))}
      </ul>
      <p>
        {q.answered ? `أجاب عن ${q.answered} أسئلة؛ منها ${q.right} إجابات صحيحة من المحاولة الأولى.` : "لم يُجب عن أسئلة هذا الدرس بعد."}{" "}
        {lesson.review ? <b>يُنصح بمراجعة {lesson.review}.</b> : q.answered >= 3 ? "مستوى الفهم جيد." : ""}
      </p>
    </div>
  );
}

// «أكمل المحتوى والنشاط • التقييم لم يكتمل»
const join = (list) => (list.length > 1 ? `${list.slice(0, -1).join("، ")} و${list[list.length - 1]}` : list[0]);
function progressLine(l) {
  if (l.status === "new") return "لم يبدأ أنشطة هذا الدرس";
  const done = l.steps.filter((s) => s.done).map((s) => s.short);
  const left = l.steps.filter((s) => !s.done).map((s) => s.short);
  return [done.length && `أكمل ${join(done)}`, left.length && `${join(left)} لم يكتمل`].filter(Boolean).join(" • ");
}

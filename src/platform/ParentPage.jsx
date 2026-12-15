import { useEffect, useRef, useState } from "react";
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
  ChartLineUp,
  ListChecks,
  WarningCircle,
  ArrowClockwise,
} from "phosphor-react";
import { api } from "./api";
import { useSession } from "./Session";
import AppBar from "./AppBar";
import { codeChars, currentLesson, helpTips, pct } from "./parentTips";
import RobotGuide from "../components/Map/RobotGuide";
import "./parent.css";
import "./parent-dashboard.css";
import "./parent-v2.css";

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
  const [error, setError] = useState(null);
  const [childId, setChildId] = useState(null);
  const [period, setPeriod] = useState("week");
  const [adding, setAdding] = useState(false);
  const [linked, setLinked] = useState("");

  const load = (p = period) => {
    setError(null);
    return api(`/parent/children?period=${p}`)
      .then((d) => {
        setData(d);
        setChildId((id) => (d.children.some((c) => c.id === id) ? id : d.children[0]?.id || null));
      })
      .catch((e) => setError(e));
  };
  useEffect(() => {
    if (user?.role === "parent") load();
  }, [user?.id]);

  if (loading) return <Shell><Waiting /></Shell>;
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
        <div className="pv-state" role="alert">
          <WarningCircle size={40} weight="duotone" aria-hidden="true" />
          <h1>{offline(error) ? "لا يوجد اتصال الآن" : "تعذر تحميل متابعة أبنائي"}</h1>
          <p>{offline(error) ? NO_CONNECTION : error.message}</p>
          <button type="button" className="pv-primary" onClick={() => load()}>
            <ArrowClockwise size={20} aria-hidden="true" /> إعادة المحاولة
          </button>
        </div>
      </Shell>
    );
  if (!data) return <Shell><Waiting /></Shell>;
  if (!data.children.length || adding)
    return (
      <Shell>
        <AddChild
          canGoBack={data.children.length > 0}
          onBack={() => setAdding(false)}
          onLinked={(name) => {
            setAdding(false);
            setLinked(name || "ابنك");
            load();
          }}
        />
      </Shell>
    );
  const child = data.children.find((c) => c.id === childId) || data.children[0];
  return (
    <Shell>
      {linked && (
        <p className="pv-success" role="status">
          <CheckCircle size={24} weight="fill" aria-hidden="true" />
          <span>تم ربط حساب {linked}. يظهر تقدمه هنا كلما تعلّم على المنصة.</span>
          <button type="button" aria-label="إخفاء الرسالة" onClick={() => setLinked("")}>
            <X size={18} />
          </button>
        </p>
      )}
      <ChildrenOverview
        all={data.children}
        selected={child.id}
        onOpen={(id) => {
          setChildId(id);
          requestAnimationFrame(() => document.getElementById("pd-report")?.scrollIntoView({ behavior: "smooth", block: "start" }));
        }}
        onAdd={() => setAdding(true)}
      />
      <Dashboard
        key={child.id}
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

// Loading: the page's shape, quietly, until the data is here.
function Waiting() {
  return (
    <div className="pv-wait" role="status" aria-live="polite">
      <CircleNotch size={28} className="pv-spin" aria-hidden="true" />
      <span>جارٍ تحميل متابعة أبنائي…</span>
    </div>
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

// ---------------------------------------------------------------- shared parts
// V5.1.8 parent redesign: the intro (why follow your child) beside the task
// (sign in, sign up, or link a child). The benefits are stops on a map route
// that ends at the platform's robot, as on the lesson maps.
function ParentIntro() {
  return (
    <>
      <header className="pv-head">
        <h2 id="pv-intro-title">كن شريكًا في رحلة تعلم أبنائك</h2>
        <p>تابع إنجازاتهم وتقدمهم الدراسي خطوة بخطوة.</p>
      </header>
      <ul className="pv-benefits" aria-labelledby="pv-intro-title">
        <li>
          <span className="pv-stop tone-blue" aria-hidden="true">
            <ChartLineUp size={22} weight="bold" />
          </span>
          متابعة المستوى الدراسي
        </li>
        <li>
          <span className="pv-stop tone-amber" aria-hidden="true">
            <Trophy size={22} weight="fill" />
          </span>
          الاطلاع على الإنجازات
        </li>
        <li>
          <span className="pv-stop tone-green" aria-hidden="true">
            <ListChecks size={22} weight="bold" />
          </span>
          متابعة الأنشطة والاختبارات
        </li>
      </ul>
      <div className="pv-robot" aria-hidden="true">
        <RobotGuide />
      </div>
    </>
  );
}

// A failed request with no answer from the server is a lost connection.
const offline = (err) => !err?.status;
const NO_CONNECTION = "تعذر الاتصال بالخادم. تحقق من اتصالك بالإنترنت ثم حاول مرة أخرى.";

function Alert({ children, id }) {
  return (
    <p id={id} className="pv-alert" role="alert">
      <WarningCircle size={22} weight="fill" aria-hidden="true" />
      <span>{children}</span>
    </p>
  );
}

// ---------------------------------------------------------------- portal
function Portal({ other }) {
  const { setUser } = useSession();
  const [mode, setMode] = useState("login");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [field, setField] = useState({});
  const register = mode === "register";
  // Checks beside each field (the server checks again on submit).
  const check = (name, value) => {
    const v = String(value || "").trim();
    if (name === "name") return v.length >= 2 ? "" : "اكتب اسمك (حرفان على الأقل).";
    if (name === "email")
      return !v ? "اكتب البريد الإلكتروني." : register && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? "اكتب بريدًا إلكترونيًا صحيحًا، مثل name@example.com." : "";
    if (name === "password") return !value ? "اكتب كلمة المرور." : register && value.length < 10 ? "كلمة المرور قصيرة: 10 أحرف على الأقل." : "";
    return "";
  };
  const blur = (e) => setField((f) => ({ ...f, [e.target.name]: check(e.target.name, e.target.value) }));
  const switchTo = (m) => {
    setMode(m);
    setError("");
    setField({});
  };
  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    const f = new FormData(e.currentTarget);
    const names = register ? ["name", "email", "password"] : ["email", "password"];
    const found = Object.fromEntries(names.map((n) => [n, check(n, f.get(n))]));
    setField(found);
    const firstBad = names.find((n) => found[n]);
    if (firstBad) {
      e.currentTarget.elements[firstBad]?.focus();
      return;
    }
    setBusy(true);
    setError("");
    try {
      const email = String(f.get("email") || "").trim();
      const r = await api(`/auth/${mode}`, {
        method: "POST",
        body: register
          ? { name: f.get("name"), email, password: f.get("password"), role: "parent" }
          : { email, username: email, password: f.get("password") },
      });
      setUser(r.user);
    } catch (err) {
      setError(offline(err) ? NO_CONNECTION : err.message);
    } finally {
      setBusy(false);
    }
  }
  const hint = (name) =>
    field[name] ? (
      <small id={`pv-${name}-msg`} className="pv-field-msg is-bad">
        {field[name]}
      </small>
    ) : null;
  return (
    <section className="pv-split" aria-labelledby="pv-form-title">
      <ParentIntro />
      <div className="pv-form">
        <h1 id="pv-form-title">{register ? "إنشاء حساب ولي أمر" : "دخول ولي الأمر"}</h1>
        <p className="pv-lead">{register ? "حساب واحد تتابع منه كل أبنائك." : "سجّل الدخول لمتابعة تقدم أبنائك."}</p>
        {other && (
          <p className="pv-note" role="note">
            هذا الجهاز مسجّل الآن باسم «{other.name || other.username}». دخول ولي الأمر هنا يُنهي تلك الجلسة.
          </p>
        )}
        <div className="pv-seg" role="tablist" aria-label="الدخول أو إنشاء حساب">
          <button type="button" role="tab" aria-selected={!register} onClick={() => switchTo("login")}>
            تسجيل الدخول
          </button>
          <button type="button" role="tab" aria-selected={register} onClick={() => switchTo("register")}>
            إنشاء حساب
          </button>
        </div>
        <form onSubmit={submit} className="pv-fields" aria-busy={busy} noValidate>
          {register && (
            <label className="pv-field">
              <span>اسم ولي الأمر</span>
              <input name="name" maxLength={60} autoComplete="name" onBlur={blur} aria-invalid={!!field.name} aria-describedby={field.name ? "pv-name-msg" : undefined} />
              {hint("name")}
            </label>
          )}
          <label className="pv-field">
            <span>البريد الإلكتروني</span>
            <input
              name="email"
              type={register ? "email" : "text"}
              inputMode="email"
              dir="ltr"
              autoComplete={register ? "email" : "username"}
              placeholder="name@example.com"
              onBlur={blur}
              aria-invalid={!!field.email}
              aria-describedby={field.email ? "pv-email-msg" : undefined}
            />
            {hint("email")}
          </label>
          <label className="pv-field">
            <span>كلمة المرور</span>
            <span className="pv-pass">
              <input
                name="password"
                type={show ? "text" : "password"}
                maxLength={128}
                autoComplete={register ? "new-password" : "current-password"}
                dir="ltr"
                onBlur={blur}
                aria-invalid={!!field.password}
                aria-describedby={[register ? "pv-pass-rule" : "", field.password ? "pv-password-msg" : ""].join(" ").trim() || undefined}
              />
              <button type="button" aria-label={show ? "إخفاء كلمة المرور" : "إظهار كلمة المرور"} aria-pressed={show} onClick={() => setShow(!show)}>
                {show ? <EyeSlash size={22} /> : <Eye size={22} />}
              </button>
            </span>
            {register && !field.password && (
              <small id="pv-pass-rule" className="pv-field-msg">
                10 أحرف على الأقل. استخدم كلمة لا تستخدمها في مواقع أخرى.
              </small>
            )}
            {hint("password")}
          </label>
          {error && <Alert>{error}</Alert>}
          <button className="pv-primary" disabled={busy}>
            {busy ? "لحظة…" : register ? "إنشاء الحساب" : "تسجيل الدخول"}
          </button>
        </form>
        {register && (
          <p className="pv-next">
            <LinkSimple size={20} aria-hidden="true" />
            <span>بعد إنشاء الحساب تضيف ابنك برمز الربط الذي يظهر في حسابه.</span>
          </p>
        )}
        <p className="pv-switch">
          <span>{register ? "لديك حساب بالفعل؟" : "ليس لديك حساب؟"}</span>
          <button type="button" onClick={() => switchTo(register ? "login" : "register")}>
            {register ? "تسجيل الدخول" : "إنشاء حساب"}
          </button>
        </p>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- link code
// The code from the student's account: six letters and digits (server
// progressLog.mjs). Arabic-Indic digits are read as digits; the server checks
// the code, its expiry and its single use.
const CODE_LENGTH = 6;
function CodeBoxes({ value, onChange, disabled, invalid, describedBy }) {
  const boxes = useRef([]);
  const chars = Array.from({ length: CODE_LENGTH }, (_, i) => value[i] || "");
  const focus = (i) => boxes.current[Math.max(0, Math.min(CODE_LENGTH - 1, i))]?.focus();
  const put = (at, text) => {
    const add = codeChars(text);
    if (!add) return;
    const next = [...chars];
    let i = at;
    for (const c of add) {
      if (i >= CODE_LENGTH) break;
      next[i++] = c;
    }
    onChange(next.join("").slice(0, CODE_LENGTH));
    focus(i >= CODE_LENGTH ? CODE_LENGTH - 1 : i);
  };
  const keyDown = (i, e) => {
    if (e.key === "Backspace") {
      e.preventDefault();
      const next = [...chars];
      if (next[i]) next[i] = "";
      else if (i > 0) {
        next[i - 1] = "";
        focus(i - 1);
      }
      onChange(next.join(""));
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      focus(i - 1);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      focus(i + 1);
    }
  };
  return (
    // The code reads left to right, as the student's account shows it.
    <div className="pv-code" dir="ltr" role="group" aria-labelledby="pv-code-label" aria-describedby={describedBy}>
      {chars.map((c, i) => (
        <input
          key={i}
          ref={(el) => (boxes.current[i] = el)}
          value={c}
          data-filled={c ? "" : undefined}
          disabled={disabled}
          inputMode="text"
          autoCapitalize="characters"
          autoCorrect="off"
          autoComplete={i === 0 ? "one-time-code" : "off"}
          spellCheck={false}
          aria-label={`الخانة ${i + 1} من ${CODE_LENGTH}`}
          aria-invalid={invalid || undefined}
          onChange={(e) => {
            const typed = e.target.value.replace(c, "") || e.target.value;
            if (!codeChars(typed)) return;
            put(i, typed);
          }}
          onKeyDown={(e) => keyDown(i, e)}
          onPaste={(e) => {
            e.preventDefault();
            const text = codeChars(e.clipboardData.getData("text"));
            put(text.length >= CODE_LENGTH ? 0 : i, text);
          }}
          onFocus={(e) => e.target.select()}
        />
      ))}
    </div>
  );
}

function LinkSteps() {
  return (
    <ol className="pv-steps" aria-label="خطوات ربط حساب ابنك">
      <li>
        <b aria-hidden="true">1</b>
        <span>افتح حساب الطالب.</span>
      </li>
      <li>
        <b aria-hidden="true">2</b>
        <span>اضغط على زر «ربط ولي الأمر» أعلى الشاشة.</span>
      </li>
      <li>
        <b aria-hidden="true">3</b>
        <span>أدخل رمز الربط هنا.</span>
      </li>
    </ol>
  );
}

// ---------------------------------------------------------------- add a child
function AddChild({ canGoBack, onBack, onLinked }) {
  const [code, setCode] = useState("");
  const [child, setChild] = useState(null);
  const [state, setState] = useState("idle"); // idle | checking | found | linking
  const [error, setError] = useState("");
  const tried = useRef("");
  // One request at a time, even for quick repeated taps (state updates later).
  const inFlight = useRef(false);
  const busy = state === "checking" || state === "linking";
  async function run(path, next) {
    setError("");
    try {
      return await api(path, { method: "POST", body: { code } });
    } catch (err) {
      setError(offline(err) ? NO_CONNECTION : `${err.message} الرمز يُستخدم مرة واحدة فقط.`);
      setState(next);
      return null;
    } finally {
      inFlight.current = false;
    }
  }
  async function preview() {
    if (busy || inFlight.current) return;
    if (code.length < CODE_LENGTH) return setError("أدخل الخانات الست من رمز الربط.");
    tried.current = code;
    inFlight.current = true;
    setState("checking");
    const r = await run("/parent/link/preview", "idle");
    if (r) {
      setChild(r.child);
      setState("found");
    }
  }
  async function confirm() {
    if (busy || inFlight.current) return;
    inFlight.current = true;
    setState("linking");
    const r = await run("/parent/link", "found");
    if (r) onLinked(child?.name || "");
  }
  // The six boxes filled: checked once, without a button.
  useEffect(() => {
    if (code.length === CODE_LENGTH && state === "idle" && tried.current !== code) preview();
  }, [code, state]);
  return (
    <section className="pv-split" aria-labelledby="pv-form-title">
      <ParentIntro />
      <div className="pv-form">
        <h1 id="pv-form-title">إضافة ابني</h1>
        <p className="pv-lead">اربط حساب ابنك لتتابع تقدمه من حسابك.</p>
        <LinkSteps />
        <div className="pv-code-field">
          <span id="pv-code-label" className="pv-label">
            رمز الربط
          </span>
          <CodeBoxes
            value={code}
            disabled={state === "linking"}
            invalid={!!error}
            describedBy={error ? "pv-code-error" : "pv-code-hint"}
            onChange={(v) => {
              setCode(v);
              if (state === "found") setState("idle");
              setChild(null);
              setError("");
            }}
          />
          <small id="pv-code-hint" className="pv-field-msg">
            6 حروف وأرقام بالإنجليزية كما تظهر في حساب ابنك. يمكنك لصق الرمز كاملًا.
          </small>
        </div>
        <p className="pv-status" role="status" aria-live="polite">
          {state === "checking" && (
            <>
              <CircleNotch size={20} className="pv-spin" aria-hidden="true" /> جارٍ التحقق من الرمز…
            </>
          )}
          {state === "linking" && (
            <>
              <CircleNotch size={20} className="pv-spin" aria-hidden="true" /> جارٍ ربط الحساب…
            </>
          )}
        </p>
        {error && <Alert id="pv-code-error">{error}</Alert>}
        {child && (
          <div className="pv-found">
            <span className="pv-avatar" aria-hidden="true">
              {[...child.name.trim()][0]}
            </span>
            <span>
              <b>{child.name}</b>
              <span>{child.grade}</span>
              <small>تأكد من اسم ابنك قبل تأكيد الربط.</small>
            </span>
          </div>
        )}
        {child ? (
          <button type="button" className="pv-primary" disabled={busy} onClick={confirm}>
            {state === "linking" ? "جارٍ الربط…" : "تأكيد الربط"}
          </button>
        ) : (
          <button type="button" className="pv-primary" disabled={busy || code.length < CODE_LENGTH} onClick={() => ((tried.current = ""), preview())}>
            {state === "checking" ? "جارٍ التحقق…" : "التحقق من الرمز"}
          </button>
        )}
        <p className="pv-once">
          <Info size={18} aria-hidden="true" /> الرمز صالح لمدة 7 أيام ويُستخدم مرة واحدة فقط.
        </p>
        {canGoBack && (
          <button type="button" className="pv-text-btn" onClick={onBack}>
            العودة إلى متابعة أبنائي
          </button>
        )}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- overview
// One card per linked child, from the same report as the details below.
function ChildrenOverview({ all, selected, onOpen, onAdd }) {
  return (
    <section className="pv-kids" aria-labelledby="pv-kids-title">
      <h1 id="pv-kids-title">متابعة أبنائي</h1>
      <ul>
        {all.map((c) => {
          const overall = Math.round(c.lessons.reduce((n, l) => n + l.percent, 0) / c.lessons.length);
          const earned = c.certificates.filter((x) => x.earned).length;
          return (
            <li key={c.id} className={c.id === selected ? "is-open" : ""}>
              <div className="pv-kid-top">
                <span className="pv-avatar" aria-hidden="true">
                  {[...c.name.trim()][0]}
                </span>
                <span className="pv-kid-name">
                  <b>{c.name}</b>
                  <small>{c.grade}</small>
                </span>
                <MiniRing value={overall} />
              </div>
              <dl className="pv-kid-stats">
                <div>
                  <dt>الدروس</dt>
                  <dd>
                    {c.totals.lessons.done} من {c.totals.lessons.total}
                  </dd>
                </div>
                <div>
                  <dt>النقاط</dt>
                  <dd>{c.totals.xp ?? 0}</dd>
                </div>
                <div>
                  <dt>النجوم</dt>
                  <dd>{c.totals.stars ?? 0}</dd>
                </div>
                <div>
                  <dt>الشهادات</dt>
                  <dd>
                    {earned} من {c.certificates.length}
                  </dd>
                </div>
              </dl>
              <p className="pv-kid-last">
                <Clock size={18} aria-hidden="true" /> آخر نشاط: {when(c.lastActive)}
              </p>
              <button type="button" className="pv-secondary" aria-pressed={c.id === selected} onClick={() => onOpen(c.id)}>
                <ListBullets size={20} aria-hidden="true" /> عرض التقرير التفصيلي
              </button>
            </li>
          );
        })}
        <li className="pv-kid-add">
          <button type="button" onClick={onAdd}>
            <UserPlus size={30} aria-hidden="true" />
            <b>إضافة ابن آخر</b>
            <small>برمز الربط من حسابه</small>
          </button>
        </li>
      </ul>
    </section>
  );
}

function MiniRing({ value }) {
  const r = 22;
  const c = 2 * Math.PI * r;
  return (
    <span className="pv-ring" role="img" aria-label={`التقدم الكلي ${value}%`}>
      <svg viewBox="0 0 54 54" aria-hidden="true">
        <circle cx="27" cy="27" r={r} className="pv-ring-track" />
        <circle cx="27" cy="27" r={r} className="pv-ring-fill" strokeDasharray={`${(c * value) / 100} ${c}`} transform="rotate(-90 27 27)" />
      </svg>
      <b>{value}%</b>
    </span>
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
    <section className="pd" id="pd-report" aria-labelledby="pd-title" tabIndex={-1}>
      <h2 id="pd-title" className="sr-only">
        التقرير التفصيلي: {child.name}
      </h2>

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
          {/* The children's cards above choose the child (V5.1.8). */}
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

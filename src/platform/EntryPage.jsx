import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import {
  ArrowLeft,
  User,
  Lock,
  Eye,
  EyeSlash,
  SignIn,
  SignOut,
  Play,
  SpeakerHigh,
  Users,
  UserPlus,
  Path,
  Check,
  Flag,
  ChartBar,
  BookOpen,
  CaretLeft,
  Trophy,
  Medal,
  Star,
  Crown,
  X,
  Key,
} from "phosphor-react";
// The older start-page sheets stay imported: other pages may rely on their
// global rules. The new home (2026-12-03) is styled only in home-v5.css,
// under its own root class.
import "./entry-experience.css";
import "./platform-polish.css";
import "./entry-v2.css";
import "./entry-motion.css";
import "./home-v3.css";
import "./home-v4.css";
import "./home-v5.css";
import { api } from "./api";
import { useSession } from "./Session";
import BrandMark from "./BrandMark";
import { play } from "./sfx";
import * as narrator from "./narrator";
import { loadGuest, saveGuest, rememberAvatar, avatarFor } from "./guestProfile";
import WelcomeArt from "./WelcomeArt";
import AppBar from "./AppBar";
import { ChangePasswordDialog } from "./PasswordChange";
import { readAchievements, JOURNEYS } from "./achievements";
import { LESSONS_HREF } from "./links";
import { openStudentLearning, resumeStudentLesson } from "./startStudent";
import { DEFAULT_CURRICULUM } from "./defaultCurriculum";
import { returnAfterSignIn } from "./signInReturn";

// The start page (approved design, 2026-12-03): the programme's name and logo
// once, the explorer and robot by the turning globe, the sign-in card, the
// three ways in, the explorer's own progress and rewards, and the journey.
// Every number on it is read from the system: the server's progress for a
// signed-in student, this device's saved journeys for a guest. Nothing is
// made up, and nothing plays sound on its own.
const HOME_OF = { student: "/journey", parent: "/parent" };
const homeOf = (u) => HOME_OF[u.role] || "/admin";
const ROLE = { student: "طالب", parent: "ولي أمر", teacher: "معلم", admin: "مسؤول", super_admin: "مسؤول" };
const WELCOME = "أهلًا بك في الخرائط التعليمية الذكية. اكتشف جغرافية بلادك مع المعلم الذكي.";

export default function EntryPage() {
  const { setUser, user, logout } = useSession();
  const navigate = useNavigate();
  const location = useLocation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [showPass, setShowPass] = useState(false);
  const [forgot, setForgot] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);
  const [registerOpen, setRegisterOpen] = useState(false);
  const [guestOpen, setGuestOpen] = useState(false);
  const [guest, setGuest] = useState(loadGuest);
  const [nameError, setNameError] = useState("");
  const [voice, setVoice] = useState(narrator.getSettings());
  const [a] = useState(readAchievements);
  const [server, setServer] = useState(null);
  const [shown, setShown] = useState(false); // the progress bar fills after the first paint
  useEffect(() => narrator.subscribe(setVoice), []);
  useEffect(() => () => narrator.stop(), []);
  // The robot glows hello for a moment when the page opens (no sound).
  const [hello, setHello] = useState(true);
  useEffect(() => {
    const t = requestAnimationFrame(() => setShown(true));
    const h = setTimeout(() => setHello(false), 3300);
    return () => {
      cancelAnimationFrame(t);
      clearTimeout(h);
    };
  }, []);
  // The phone's account menu (AppBar) on another page asks for the sign-in
  // field or the new-account window here.
  const focusLogin = () => {
    const field = document.querySelector('.h5-login input[name="username"]');
    field?.scrollIntoView({ block: "center", behavior: "smooth" });
    field?.focus({ preventScroll: true });
  };
  // The admin dashboard, when a guarded page sent a signed-out visitor here
  // (V5.1.2): after signing in, staff go back to it.
  const returnTo = useRef(location.state?.from || null);
  useEffect(() => {
    const want = location.state?.account;
    if (location.state?.from) returnTo.current = location.state.from;
    if (!want || user) return;
    if (want === "register") setRegisterOpen(true);
    else requestAnimationFrame(focusLogin);
    navigate(".", { replace: true, state: null });
  }, [location.state]);
  useEffect(() => {
    setServer(null);
    if (user?.role !== "student") return undefined;
    let alive = true;
    api("/progress")
      .then((p) => alive && setServer(p))
      .catch(() => alive && setServer(null));
    return () => {
      alive = false;
    };
  }, [user?.id, user?.role]);

  async function auth(mode, body) {
    setBusy(true);
    setError("");
    try {
      const result = await api(`/auth/${mode}`, { method: "POST", body });
      setUser(result.user);
      // A student chooses grade, term, unit and lesson in «رحلتي» (V5.1.8);
      // others go to their page.
      const back = returnAfterSignIn(result.user, returnTo.current);
      returnTo.current = null;
      navigate(
        back ||
          (result.user.role === "student" ? await openStudentLearning(result.user, setUser) : homeOf(result.user)),
      );
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  function login(e) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const name = String(f.get("username") || "").trim();
    auth("login", {
      ...(name.includes("@") ? { email: name } : { username: name }),
      password: f.get("password"),
    });
  }

  // «أكمل التعلّم»: a signed-in person goes to their own page; a guest says
  // their name first (their progress is kept under it), then goes on from
  // where they stopped, or to the lessons on the first visit.
  const resumeHref = a.started && a.next ? a.next.href : "/explore";
  function goGuest(profile = guest) {
    narrator.stop();
    saveGuest(profile);
    rememberAvatar(profile.name, profile.avatar === "girl" ? "girl" : "boy");
    play("project");
    navigate(resumeHref);
  }
  function continueLearning() {
    if (user) {
      play("open");
      if (user.role === "student") openStudentLearning(user, setUser).then((href) => navigate(href));
      else navigate(homeOf(user));
      return;
    }
    if (String(guest.name || "").trim()) goGuest();
    else {
      play("open");
      setGuestOpen(true);
    }
  }
  // The cards and journey stops ask a nameless guest for a name first too.
  const enter = (href) => (e) => {
    if (user) return;
    if (!String(guest.name || "").trim()) {
      e.preventDefault();
      setGuestOpen(href);
      return;
    }
    saveGuest(guest);
    play("open");
  };

  const progress = progressOf(user, server, a);
  const rewards = rewardsOf(user, server, a);
  const total = a.journeys.length;
  const done = a.journeysDone;
  const nowIndex = (() => {
    const k = a.journeys.findIndex((j) => a.next?.id === j.id && a.next.href === j.href);
    if (k >= 0) return k;
    return done === total ? total : 0;
  })();
  const avatar = guest.avatar === "girl" ? "girl" : "boy";
  const shownName = user ? user.name || user.username || "" : guest.name || "";
  const first = shownName.trim().split(/\s+/)[0];

  return (
    <div className="home5" dir="rtl">
      <AppBar mobileOnly onLogin={focusLogin} onRegister={() => setRegisterOpen(true)} />
      {changingPassword && <ChangePasswordDialog onClose={() => setChangingPassword(false)} />}
      <main className="h5-main">
        {/* ---------------------------------------------------- hero */}
        <section className="h5-hero" aria-labelledby="h5-title">
          <div className="h5-intro">
            <h1 id="h5-title" className="h5-title">
              <BrandMark size={72} className="h5-logo" />
              <span>الخرائط التعليمية الذكية</span>
            </h1>
            <p className="h5-lead">اكتشف وتعلّم جغرافية بلادك والعالم من خلال خرائط تفاعلية وكتب رقمية وأنشطة ممتعة.</p>
            <div className="h5-go-row">
              <button type="button" className="h5-go" onClick={continueLearning}>
                <Play size={22} weight="fill" aria-hidden="true" /> أكمل التعلّم
              </button>
              <span className="h5-flight" aria-hidden="true">
                <svg viewBox="0 0 170 96">
                  <path d="M4 88 C 30 96, 58 84, 54 66 C 50 48, 84 44, 98 58 C 112 72, 128 52, 136 34" />
                </svg>
                <img src="/welcome/home/paper-plane.webp" alt="" width="70" height="58" />
              </span>
            </div>
          </div>

          <div className="h5-art">
            <span className="h5-floor" aria-hidden="true" />
            <div className="h5-stage">
              <WelcomeArt resting={false} greeting={hello || voice.state === "speaking"} />
              <BooksArt />
              <img className="h5-pencils" src="/welcome/home/hero-pencils.webp" alt="" aria-hidden="true" width="58" height="76" />
            </div>
            {voice.available && !voice.muted && (
              <button
                type="button"
                className="h5-listen"
                aria-label="استمع للترحيب"
                title="استمع للترحيب"
                onClick={() => narrator.speak(WELCOME)}
              >
                <SpeakerHigh size={20} weight="bold" />
              </button>
            )}
          </div>

          <aside className="h5-login" aria-labelledby="h5-login-title">
            <header className="h5-login-head">
              <User size={26} weight="fill" aria-hidden="true" />
              <h2 id="h5-login-title">{user ? "حسابي" : "تسجيل الدخول"}</h2>
            </header>
            {user ? (
              <div className="h5-login-body h5-me">
                <p className="h5-me-hi">
                  <Avatar kind={avatar} />
                  <span>
                    مرحبًا يا {first || "بطل"}!<small>{ROLE[user.role] || "حساب"}</small>
                  </span>
                </p>
                <Link className="h5-submit" to={homeOf(user)}>
                  <SignIn size={22} weight="bold" aria-hidden="true" /> افتح حسابي
                </Link>
                <button type="button" className="h5-link" onClick={() => setChangingPassword(true)}>
                  <Key size={18} aria-hidden="true" /> تغيير كلمة المرور
                </button>
                <button type="button" className="h5-link" onClick={() => logout()}>
                  <SignOut size={18} aria-hidden="true" /> تسجيل الخروج
                </button>
              </div>
            ) : (
              <form className="h5-login-body" onSubmit={login} aria-busy={busy}>
                <label className="h5-field">
                  <span className="sr-only">اسم المستخدم</span>
                  <User size={22} weight="fill" className="h5-field-icon" aria-hidden="true" />
                  <input
                    name="username"
                    required
                    minLength={3}
                    maxLength={254}
                    autoComplete="username"
                    placeholder="اسم المستخدم"
                    aria-describedby={error ? "h5-login-error" : undefined}
                  />
                </label>
                <label className="h5-field">
                  <span className="sr-only">كلمة المرور</span>
                  <Lock size={22} weight="fill" className="h5-field-icon" aria-hidden="true" />
                  <input
                    name="password"
                    type={showPass ? "text" : "password"}
                    required
                    minLength={10}
                    maxLength={128}
                    autoComplete="current-password"
                    placeholder="كلمة المرور"
                  />
                  <button
                    type="button"
                    className="h5-eye"
                    aria-label={showPass ? "إخفاء كلمة المرور" : "إظهار كلمة المرور"}
                    aria-pressed={showPass}
                    onClick={() => setShowPass(!showPass)}
                  >
                    {showPass ? <EyeSlash size={22} /> : <Eye size={22} />}
                  </button>
                </label>
                {error && (
                  <p id="h5-login-error" className="h5-error" role="alert">
                    {error}
                  </p>
                )}
                <button className="h5-submit" disabled={busy}>
                  {busy ? "جارٍ الدخول…" : "دخول"} <SignIn size={22} weight="bold" aria-hidden="true" />
                </button>
                <button type="button" className="h5-link" aria-expanded={forgot} onClick={() => setForgot(!forgot)}>
                  نسيت كلمة المرور؟
                </button>
                {forgot && (
                  <p className="h5-note" role="status">
                    تواصل مع معلمك أو مسؤول المنصة (أو اطلب ذلك من ولي أمرك): يستطيع المسؤول تعيين كلمة مرور مؤقتة لحسابك، ثم تختار كلمتك الجديدة عند الدخول.
                  </p>
                )}
                <nav className="h5-accounts" aria-label="حسابات أخرى">
                  <button type="button" onClick={() => setRegisterOpen(true)}>
                    <UserPlus size={17} aria-hidden="true" /> حساب جديد
                  </button>
                  <Link to="/parent">
                    <Users size={17} aria-hidden="true" /> ولي الأمر
                  </Link>
                </nav>
              </form>
            )}
          </aside>
        </section>

        {/* ---------------------------------------------------- cards */}
        <section className="h5-row" aria-label="ابدأ من هنا">
          <nav className="h5-cards" aria-label="أقسام المنصة">
            {CARDS.map((c) => (
              <Link key={c.id} to={c.href} className={`h5-card is-${c.id}`} onClick={enter(c.href)}>
                <img src={c.icon} alt="" aria-hidden="true" width="180" height="102" />
                <strong>{c.title}</strong>
                <span className="h5-card-text">{c.text}</span>
                <span className="h5-card-btn">
                  {c.action} <CaretLeft size={18} weight="bold" aria-hidden="true" />
                </span>
              </Link>
            ))}
          </nav>

          <div className="h5-side">
            <section className="h5-progress" aria-labelledby="h5-progress-title">
              <h2 id="h5-progress-title">
                <ChartBar size={24} weight="fill" aria-hidden="true" /> تقدمي التعليمي
              </h2>
              {progress.percent === null ? (
                <p className="h5-empty">{progress.note}</p>
              ) : (
                <div className="h5-meter">
                  <b>{progress.percent}%</b>
                  <span
                    className="h5-bar"
                    role="progressbar"
                    aria-label="نسبة التقدم"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={progress.percent}
                  >
                    <i style={{ width: `${shown ? progress.percent : 0}%` }} />
                  </span>
                </div>
              )}
              {progress.lesson && (
                <Link
                  className="h5-now"
                  to={progress.lesson.href}
                  onClick={
                    user?.role === "student"
                      ? (e) => {
                          // An explicit «resume»: the saved lesson in their grade, else «رحلتي».
                          e.preventDefault();
                          resumeStudentLesson(user).then((href) => navigate(href));
                        }
                      : enter(progress.lesson.href)
                  }
                >
                  <span>
                    <small>
                      <BookOpen size={15} aria-hidden="true" /> الدرس الحالي
                    </small>
                    <b>{progress.lesson.title}</b>
                  </span>
                  <CaretLeft size={18} weight="bold" aria-hidden="true" />
                </Link>
              )}
            </section>

            <section className="h5-rewards" aria-labelledby="h5-rewards-title">
              <h2 id="h5-rewards-title">
                <Link to="/achievements" onClick={enter("/achievements")}>
                  <Trophy size={24} weight="fill" aria-hidden="true" /> إنجازاتي ومكافآتي
                </Link>
              </h2>
              {rewards ? (
                <ul>
                  {rewards.items.map((r) => (
                    <li key={r.label}>
                      <r.Icon size={22} weight="fill" aria-hidden="true" className={`is-${r.tone}`} />
                      <b>{r.value}</b>
                      <span>{r.label}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="h5-empty">تابع أبناءك أو طلابك من حسابك.</p>
              )}
              {rewards?.note && <p className="h5-small">{rewards.note}</p>}
            </section>
          </div>
        </section>

        {/* ---------------------------------------------------- journey */}
        <section className="h5-path" aria-labelledby="h5-path-title" style={{ "--reach": nowIndex / total }}>
          <img className="h5-path-hills" src="/welcome/home/path-hills.webp" alt="" aria-hidden="true" />
          <img className="h5-path-books" src="/welcome/home/path-books.webp" alt="" aria-hidden="true" />
          <div className="h5-path-head">
            <h2 id="h5-path-title">
              <Path size={34} weight="bold" aria-hidden="true" /> رحلتي التعليمية
            </h2>
            <p>خطوات منظمة لاكتساب المعرفة وتنمية مهاراتك.</p>
          </div>
          <ol className="h5-road">
            {a.journeys.map((j, i) => {
              const now = i === nowIndex;
              const cls = j.done ? "is-done" : now ? "is-now" : "is-next";
              return (
                <li key={j.id} className={cls}>
                  <Link to={j.href} onClick={enter(j.href)} aria-current={now ? "step" : undefined}>
                    <span className="h5-stop" aria-hidden="true">
                      {j.done && <Check size={16} weight="bold" />}
                    </span>
                    <b>{STOP_NAMES[i]}</b>
                    <span className="sr-only">
                      {j.lesson}: {j.done ? "مكتملة" : now ? "محطتك الحالية" : STATUS[j.status]}
                    </span>
                  </Link>
                </li>
              );
            })}
            <li className={`is-flag ${done === total ? "is-done" : ""}`}>
              <Link to="/achievements" onClick={enter("/achievements")}>
                <span className="h5-stop" aria-hidden="true">
                  <Flag size={20} weight="fill" />
                </span>
                <b>شهاداتي</b>
                <span className="sr-only">{done === total ? "الشهادة جاهزة" : "شهادة لكل رحلة تكملها"}</span>
              </Link>
            </li>
          </ol>
        </section>
      </main>

      {guestOpen && (
        <Dialog title="ما اسمك يا مستكشف؟" onClose={() => setGuestOpen(false)}>
          <form
            className="h5-dialog-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (!String(guest.name || "").trim()) {
                setNameError("اكتب اسمك أولًا يا مستكشف");
                return;
              }
              const href = typeof guestOpen === "string" ? guestOpen : null;
              setGuestOpen(false);
              if (href) {
                saveGuest(guest);
                rememberAvatar(guest.name, avatar);
                play("open");
                navigate(href);
              } else goGuest(guest);
            }}
          >
            <label className="h5-dialog-label">
              اسمك أو اسم مستعار
              <input
                autoFocus
                value={guest.name || ""}
                maxLength={30}
                autoComplete="nickname"
                aria-invalid={Boolean(nameError)}
                aria-describedby={nameError ? "h5-name-error" : undefined}
                onChange={(e) => {
                  const name = e.target.value;
                  const known = avatarFor(name);
                  setGuest({ ...guest, name, ...(known ? { avatar: known } : {}) });
                  setNameError("");
                }}
              />
            </label>
            {nameError && (
              <p id="h5-name-error" className="h5-error" role="alert">
                {nameError}
              </p>
            )}
            <fieldset className="h5-avatars">
              <legend>اختر صورتك</legend>
              {[
                ["boy", "ولد"],
                ["girl", "بنت"],
              ].map(([kind, label]) => (
                <label key={kind} className={avatar === kind ? "is-on" : ""}>
                  <input
                    type="radio"
                    name="avatar"
                    value={kind}
                    checked={avatar === kind}
                    onChange={() => {
                      play("select");
                      setGuest({ ...guest, avatar: kind });
                    }}
                  />
                  <Avatar kind={kind} small />
                  <span>{label}</span>
                </label>
              ))}
            </fieldset>
            <button className="h5-submit">
              <Play size={20} weight="fill" aria-hidden="true" /> ابدأ
            </button>
            <p className="h5-small">يُحفظ تقدمك على هذا الجهاز. لحفظه على الخادم سجّل الدخول بحسابك.</p>
          </form>
        </Dialog>
      )}

      {registerOpen && !user && (
        <RegisterDialog busy={busy} error={error} onClose={() => setRegisterOpen(false)} onSubmit={(body) => auth("register", body)} />
      )}
    </div>
  );
}

// ------------------------------------------------------------ the numbers
const LESSON_IDS = JOURNEYS.map((j) => j.id);
const lessonTitle = (id) => JOURNEYS.find((j) => j.id === id)?.lessonTitle || id;
// Stars a journey can give on this device (see achievements.js): lesson 1
// has nine resources and the final task; lessons 2 and 3 have three stops.
const JOURNEY_STARS = { "lesson-1": 10, "lesson-2": 3, "lesson-3": 3 };

function progressOf(user, server, a) {
  if (user && user.role !== "student")
    return { percent: null, note: user.role === "parent" ? "تابع تقدم أبنائك من حساب ولي الأمر." : "تقارير الطلاب في لوحة المعلم." };
  if (user) {
    if (!server) return { percent: null, note: "جارٍ قراءة تقدمك…" };
    const byId = Object.fromEntries(server.lessons.map((l) => [l.lessonId, l]));
    const percent = Math.round(
      LESSON_IDS.reduce((s, id) => s + (byId[id]?.completed ? 100 : Math.min(100, byId[id]?.percent || 0)), 0) / LESSON_IDS.length,
    );
    // The lesson the student last worked on opens in their classroom; before
    // any lesson, the first lesson of the default unit (defaultCurriculum.js).
    const last = server.lastLessonId;
    const title = server.lessons.find((l) => l.lessonId === last)?.title;
    const first = DEFAULT_CURRICULUM.firstLessonId;
    const lesson = last
      ? { title: title || lessonTitle(last), href: `/classroom/${last}` }
      : { title: lessonTitle(first), href: `/classroom/${first}` };
    return { percent, lesson };
  }
  // A guest: the journeys saved on this device.
  const percent = Math.round(
    (100 * a.journeys.reduce((s, j) => s + Math.min(1, j.stars / (JOURNEY_STARS[j.id] || 3)), 0)) / a.journeys.length,
  );
  const next = a.journeys.find((j) => !j.done) || a.journeys[0];
  return { percent, lesson: { title: next.lessonTitle, href: next.href } };
}

function rewardsOf(user, server, a) {
  if (user && user.role !== "student") return null;
  const badges = a.badges.filter((b) => b.earned).length;
  if (user)
    return {
      items: [
        { label: "إنجازات", value: server ? server.lessons.filter((l) => l.completed).length : "…", Icon: Medal, tone: "red" },
        { label: "نقطة", value: server ? server.xp : "…", Icon: Star, tone: "gold" },
        { label: "شارة", value: badges, Icon: Crown, tone: "gold" },
      ],
    };
  return {
    items: [
      { label: "إنجازات", value: a.journeysDone + a.mapsDone, Icon: Medal, tone: "red" },
      { label: "نجمة", value: a.stars, Icon: Star, tone: "gold" },
      { label: "شارة", value: badges, Icon: Crown, tone: "gold" },
    ],
    note: a.started ? "محفوظة على هذا الجهاز؛ سجّل الدخول لتُحفظ في حسابك." : "ابدأ أول رحلة لتجمع النجوم والشارات.",
  };
}

// ------------------------------------------------------------ dialogs
function Dialog({ title, onClose, children }) {
  const box = useRef(null);
  useEffect(() => {
    const back = document.activeElement;
    return () => back?.focus?.();
  }, []);
  return (
    <div className="h5-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={box}
        className="h5-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="h5-dialog-title"
        onKeyDown={(e) => e.key === "Escape" && onClose()}
      >
        <header>
          <h2 id="h5-dialog-title">{title}</h2>
          <button type="button" className="h5-close" aria-label="إغلاق" onClick={onClose}>
            <X size={20} weight="bold" />
          </button>
        </header>
        {children}
      </div>
    </div>
  );
}

function RegisterDialog({ busy, error, onClose, onSubmit }) {
  const [asParent, setAsParent] = useState(false);
  return (
    <Dialog title="حساب جديد" onClose={onClose}>
      <form
        className="h5-dialog-form"
        aria-busy={busy}
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          onSubmit({
            username: f.get("username"),
            password: f.get("password"),
            name: f.get("name") || f.get("username"),
            ...(asParent ? { role: "parent" } : {}),
          });
        }}
      >
        <fieldset className="h5-who">
          <legend>من يسجّل؟</legend>
          <label>
            <input type="radio" name="who" checked={!asParent} onChange={() => setAsParent(false)} /> طالب
          </label>
          <label>
            <input type="radio" name="who" checked={asParent} onChange={() => setAsParent(true)} /> ولي أمر
          </label>
        </fieldset>
        <label className="h5-dialog-label">
          {asParent ? "اسمك" : "اسم مستعار"}
          <input name="name" required maxLength={40} autoComplete="nickname" placeholder="مثل: مستكشف النيل" />
        </label>
        <label className="h5-dialog-label">
          اسم المستخدم
          <input name="username" required minLength={3} maxLength={40} dir="ltr" autoComplete="username" placeholder="explorer_25" />
          <small>حروف إنجليزية وأرقام.</small>
        </label>
        <label className="h5-dialog-label">
          كلمة المرور
          <input name="password" type="password" required minLength={10} maxLength={128} autoComplete="new-password" />
          <small>10 أحرف على الأقل؛ استعن بولي أمرك.</small>
        </label>
        {error && (
          <p className="h5-error" role="alert">
            {error}
          </p>
        )}
        <button className="h5-submit" disabled={busy}>
          {busy ? "جارٍ إنشاء الحساب…" : "أنشئ حسابك وابدأ"} <ArrowLeft size={20} aria-hidden="true" />
        </button>
        <p className="h5-small">الحساب يحفظ التقدم والنتائج على الخادم. لا نطلب بريدًا أو هاتفًا.</p>
      </form>
    </Dialog>
  );
}

// Two books under the explorer's arm, drawn in the approved picture's style:
// a blue book on a yellow one, rounded covers with a light top edge, two
// bands on the spine and a white page block with soft shading.
const Book = ({ y, w, x, light, mid, dark, band, id }) => (
  <g>
    <linearGradient id={`${id}-c`} x1="0" y1="0" x2="0" y2="1">
      <stop stopColor={light} />
      <stop offset=".55" stopColor={mid} />
      <stop offset="1" stopColor={dark} />
    </linearGradient>
    <linearGradient id={`${id}-p`} x1="0" y1="0" x2="0" y2="1">
      <stop stopColor="#ffffff" />
      <stop offset="1" stopColor="#dfe6f0" />
    </linearGradient>
    <rect x={x} y={y} width={w} height="27" rx="8" fill={`url(#${id}-c)`} />
    <rect x={x + 3} y={y + 1.5} width={w - 8} height="3.2" rx="1.6" fill="#fff" opacity=".35" />
    <rect x={x + 38} y={y + 5} width={w - 42} height="17" rx="3.5" fill={`url(#${id}-p)`} />
    <path
      d={`M${x + 42} ${y + 9.5}h${w - 50}M${x + 42} ${y + 13.5}h${w - 50}M${x + 42} ${y + 17.5}h${w - 50}`}
      stroke="#cfd8e6"
      strokeWidth=".8"
    />
    <rect x={x + 10} y={y} width="3" height="27" fill={band} opacity=".9" />
    <rect x={x + 16} y={y} width="3" height="27" fill={band} opacity=".9" />
    <rect x={x} y={y + 22} width={w} height="5" rx="2.5" fill={dark} opacity=".55" />
  </g>
);
const BooksArt = () => (
  <svg className="h5-books" viewBox="0 0 140 64" aria-hidden="true">
    <ellipse cx="70" cy="60" rx="64" ry="3.6" fill="#0a2a6b" opacity=".14" />
    <Book id="h5-bk-y" x={3} y={31} w={132} light="#ffe46b" mid="#ffc21f" dark="#e09a00" band="#fff1b3" />
    <Book id="h5-bk-b" x={9} y={5} w={122} light="#5cb2ff" mid="#2384f5" dark="#0b4fc9" band="#bfe0ff" />
  </svg>
);

const CARDS = [
  { id: "map", title: "الخريطة التفاعلية", text: "اكتشف المواقع والموارد الجغرافية على خرائط ذكية.", action: "استكشف الخريطة", href: "/demo/lesson-1", icon: "/welcome/home/icon-map.webp" },
  { id: "book", title: "كتابي التفاعلي", text: "استكشف محتوى الدرس بشكل رقمي تفاعلي وسهل.", action: "افتح الكتاب", href: LESSONS_HREF, icon: "/welcome/home/icon-book.webp" },
  { id: "play", title: "الأنشطة التفاعلية", text: "تحديات وألغاز تختبر بها معلوماتك.", action: "ابدأ الأنشطة", href: "/demo/trips", icon: "/welcome/home/icon-activities.webp" },
];
// The journey's stops as the start page names them, right to left.
const STOP_NAMES = ["الخامات المعدنية ومصادر الطاقة", "المياه في مصر", "المشروعات القومية"];

// ------------------------------------------------------------ the explorer's picture
const STATUS = { new: "لم تبدأ", active: "قيد الاستكشاف", done: "مكتملة" };

// The picture beside the name: the child picks a boy or a girl (a name alone
// can be either: نور، ملك). The choice is kept on this device with the name,
// so it comes back next time.
// The boy is the painted explorer. The girl uses /welcome/kid-girl.webp when
// that painting is added; until then a simple drawing stands in for it.
function Avatar({ kind, small }) {
  const [painted, setPainted] = useState(true);
  const cls = `h5-avatar ${small ? "is-small" : ""}`;
  if (kind === "boy") return <img className={cls} src="/welcome/kid-explorer.webp" alt="" width="84" height="84" loading="lazy" />;
  return painted ? (
    <img className={cls} src="/welcome/kid-girl.webp" alt="" width="84" height="84" loading="lazy" onError={() => setPainted(false)} />
  ) : (
    <span className={cls} aria-hidden="true">
      <GirlDrawing />
    </span>
  );
}
const GirlDrawing = () => (
  <svg viewBox="0 0 100 100">
    <circle cx="50" cy="50" r="50" fill="#ffe7a3" />
    <path d="M22 58 Q18 22 50 18 Q82 22 78 58 Q80 80 70 92 L30 92 Q20 80 22 58z" fill="#4a2a17" />
    <path d="M26 100 Q28 78 50 76 Q72 78 74 100z" fill="#2c63c9" />
    <path d="M44 70 h12 v8 h-12z" fill="#f2c29b" />
    <ellipse cx="50" cy="52" rx="20" ry="22" fill="#f6cfaa" />
    <path d="M30 46 Q34 26 52 28 Q68 30 70 46 Q60 36 46 38 Q36 40 30 46z" fill="#4a2a17" />
    <circle cx="42" cy="53" r="3.2" fill="#2b1a10" />
    <circle cx="58" cy="53" r="3.2" fill="#2b1a10" />
    <circle cx="43" cy="52" r="1" fill="#fff" />
    <circle cx="59" cy="52" r="1" fill="#fff" />
    <path d="M43 63 Q50 69 57 63" stroke="#b5523b" strokeWidth="2.4" fill="none" strokeLinecap="round" />
    <circle cx="36" cy="60" r="3.5" fill="#f4a3a3" opacity="0.6" />
    <circle cx="64" cy="60" r="3.5" fill="#f4a3a3" opacity="0.6" />
    <circle cx="70" cy="34" r="5" fill="#ffc83d" />
  </svg>
);

import { useEffect, useId, useMemo, useState } from "react";
import {
  MagnifyingGlass,
  UserPlus,
  PencilSimple,
  Key,
  Prohibit,
  CheckCircle,
  SignOut,
  ShieldCheck,
  Copy,
  Sparkle,
  ClockCounterClockwise,
  ArrowsClockwise,
} from "phosphor-react";
import { api } from "./api";
import Modal from "./Modal";
import { PasswordInput, StrengthHint, ChangePasswordDialog } from "./PasswordChange";
import { generatePassword, passwordIssues } from "./passwordTools";
import "./account.css";
import "./users-admin.css";

// Account management for the platform administrator (V5.1.4). Every rule is
// the server's: only super_admin reaches these routes, sensitive actions ask
// the administrator's own password again, and the first administrator is
// protected. This screen only explains and asks.
export const ROLES = [
  ["super_admin", "مشرف رئيسي"],
  ["content_admin", "مدير المحتوى"],
  ["teacher", "معلم"],
  ["parent", "ولي أمر"],
  ["student", "طالب"],
];
const ROLE_LABEL = Object.fromEntries(ROLES);
const ACTIONS = {
  user_create: "إنشاء حساب",
  user_update: "تعديل حساب",
  password_reset: "إعادة تعيين كلمة المرور",
  password_change: "تغيير كلمة المرور الشخصية",
  password_change_failed: "محاولة تغيير بكلمة حالية خاطئة",
  sessions_revoke: "إنهاء الجلسات",
  reauth_failed: "تأكيد بكلمة مرور خاطئة",
};
const FIELD_LABEL = { name: "الاسم", email: "البريد", role: "النوع", enabled: "الحالة", teacher: "المعلم" };

const dateOf = (v) => {
  if (!v) return null;
  const d = typeof v === "number" ? new Date(v) : new Date(String(v).replace(" ", "T") + (/[zZ+]/.test(String(v).slice(10)) ? "" : "Z"));
  return Number.isNaN(d.getTime()) ? null : d;
};
const fmt = (v, withTime = false) => {
  const d = dateOf(v);
  if (!d) return "—";
  return new Intl.DateTimeFormat("ar-EG", withTime ? { dateStyle: "medium", timeStyle: "short" } : { dateStyle: "medium" }).format(d);
};
const nameOf = (a) => a?.name || a?.email || "";

export default function UsersAdmin({ me }) {
  const [accounts, setAccounts] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [query, setQuery] = useState("");
  const [role, setRole] = useState("all");
  const [status, setStatus] = useState("all");
  const [dialog, setDialog] = useState(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const searchId = useId();

  async function load() {
    try {
      const d = await api("/api/admin/users");
      setAccounts(d.users || []);
      setError("");
    } catch (e) {
      setError(e.message);
    } finally {
      setLoaded(true);
    }
  }
  useEffect(() => {
    load();
  }, []);
  const done = async (message) => {
    setDialog(null);
    setNotice(message);
    await load();
  };

  const counts = useMemo(() => {
    const c = { all: accounts.length };
    for (const [r] of ROLES) c[r] = accounts.filter((a) => a.role === r).length;
    return c;
  }, [accounts]);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return accounts.filter(
      (a) =>
        (role === "all" || a.role === role) &&
        (status === "all" ||
          (status === "enabled" && a.enabled !== false) ||
          (status === "disabled" && a.enabled === false) ||
          (status === "temporary" && a.mustChangePassword)) &&
        (!q || `${a.name} ${a.email}`.toLowerCase().includes(q)),
    );
  }, [accounts, query, role, status]);
  const teachers = accounts.filter((a) => a.role === "teacher");

  return (
    <section className="cms-panel ua" aria-labelledby="ua-title">
      <header className="ua-head">
        <div>
          <h2 id="ua-title">إدارة المستخدمين</h2>
          <p className="cms-help">
            ابحث عن الحساب، ثم عدّل بياناته أو أعد تعيين كلمة مروره. العمليات الحساسة تطلب كلمة مرورك للتأكيد وتُسجَّل في سجل العمليات.
          </p>
        </div>
        <div className="ua-head-actions">
          <button type="button" onClick={load} aria-label="تحديث القائمة" title="تحديث القائمة">
            <ArrowsClockwise size={20} aria-hidden="true" />
          </button>
          <button type="button" className="cms-primary" onClick={() => setDialog({ kind: "create" })}>
            <UserPlus size={20} aria-hidden="true" /> حساب جديد
          </button>
        </div>
      </header>

      <div className="ua-filters">
        <div className="ua-search">
          <label htmlFor={searchId} className="sr-only">بحث بالاسم أو البريد</label>
          <MagnifyingGlass size={20} aria-hidden="true" />
          <input
            id={searchId}
            type="search"
            placeholder="ابحث بالاسم أو البريد"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <label className="ua-status">
          <span>الحالة</span>
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="all">كل الحالات</option>
            <option value="enabled">مفعّل</option>
            <option value="disabled">معطّل</option>
            <option value="temporary">كلمة مرور مؤقتة</option>
          </select>
        </label>
      </div>
      <div className="ua-roles" role="group" aria-label="نوع الحساب">
        {[["all", "الكل"], ...ROLES].map(([r, label]) => (
          <button key={r} type="button" aria-pressed={role === r} onClick={() => setRole(r)}>
            {label} <span className="ua-count">{counts[r] ?? 0}</span>
          </button>
        ))}
      </div>

      {error && <div role="alert" className="cms-alert">{error}</div>}
      {notice && <div role="status" className="cms-notice">{notice}</div>}

      <p className="ua-summary" aria-live="polite">
        {loaded ? `${shown.length} من ${accounts.length} حساب` : "جارٍ تحميل الحسابات…"}
      </p>

      <div className="ua-table-wrap">
        <table className="ua-table">
          <thead>
            <tr>
              <th scope="col">المستخدم</th>
              <th scope="col">النوع</th>
              <th scope="col">الحالة</th>
              <th scope="col">التسجيل</th>
              <th scope="col">آخر دخول</th>
              <th scope="col">الجلسات</th>
              <th scope="col"><span className="sr-only">الإجراءات</span></th>
            </tr>
          </thead>
          <tbody>
            {shown.map((a) => {
              const self = a.id === me?.id;
              const locked = a.primary && !self;
              return (
                <tr key={a.id} className={a.enabled === false ? "is-off" : ""}>
                  <td data-label="المستخدم">
                    <b className="ua-name">
                      {nameOf(a)}
                      {self && <span className="ua-tag is-me">أنت</span>}
                      {a.primary && (
                        <span className="ua-tag is-primary" title="لا يعدّله إلا صاحبه">
                          <ShieldCheck size={14} aria-hidden="true" /> المشرف الأول
                        </span>
                      )}
                    </b>
                    <small dir="ltr" className="ua-email">{a.email}</small>
                    {a.role === "student" && a.teacherId && (
                      <small className="ua-sub">المعلم: {nameOf(teachers.find((t) => t.id === a.teacherId)) || "—"}</small>
                    )}
                  </td>
                  <td data-label="النوع">
                    <span className={`ua-role is-${a.role}`}>{ROLE_LABEL[a.role] || a.role}</span>
                  </td>
                  <td data-label="الحالة">
                    <span className={`ua-state ${a.enabled === false ? "is-off" : "is-on"}`}>
                      {a.enabled === false ? "معطّل" : "مفعّل"}
                    </span>
                    {a.mustChangePassword && <span className="ua-state is-temp">كلمة مرور مؤقتة</span>}
                  </td>
                  <td data-label="التسجيل">{fmt(a.createdAt)}</td>
                  <td data-label="آخر دخول">{a.lastLoginAt ? fmt(a.lastLoginAt, true) : "لم يدخل بعد"}</td>
                  <td data-label="الجلسات">{a.activeSessions || 0}</td>
                  <td data-label="الإجراءات" className="ua-actions">
                    {locked ? (
                      <small className="ua-locked">محمي: يعدّله صاحبه فقط</small>
                    ) : (
                      <>
                        <button type="button" onClick={() => setDialog({ kind: "edit", account: a })} aria-label={`تعديل ${nameOf(a)}`} title="تعديل البيانات">
                          <PencilSimple size={19} aria-hidden="true" /> <span>تعديل</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setDialog({ kind: self ? "own-password" : "password", account: a })}
                          aria-label={self ? "تغيير كلمة مروري" : `إعادة تعيين كلمة مرور ${nameOf(a)}`}
                          title={self ? "تغيير كلمة مروري" : "إعادة تعيين كلمة المرور"}
                        >
                          <Key size={19} aria-hidden="true" /> <span>كلمة المرور</span>
                        </button>
                        {!self && (
                          <button
                            type="button"
                            className={a.enabled === false ? "" : "ua-danger"}
                            onClick={() => setDialog({ kind: a.enabled === false ? "enable" : "disable", account: a })}
                            aria-label={`${a.enabled === false ? "تفعيل" : "تعطيل"} ${nameOf(a)}`}
                            title={a.enabled === false ? "تفعيل الحساب" : "تعطيل الحساب"}
                          >
                            {a.enabled === false ? <CheckCircle size={19} aria-hidden="true" /> : <Prohibit size={19} aria-hidden="true" />}
                            <span>{a.enabled === false ? "تفعيل" : "تعطيل"}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={!a.activeSessions || (self && a.activeSessions < 2)}
                          onClick={() => setDialog({ kind: "revoke", account: a })}
                          aria-label={`إنهاء جلسات ${nameOf(a)}`}
                          title={self ? "إنهاء جلساتي الأخرى" : "إنهاء الجلسات النشطة"}
                        >
                          <SignOut size={19} aria-hidden="true" /> <span>إنهاء الجلسات</span>
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {loaded && !shown.length && (
          <div className="ua-empty">
            <p>لا توجد حسابات تطابق البحث.</p>
            {(query || role !== "all" || status !== "all") && (
              <button type="button" onClick={() => { setQuery(""); setRole("all"); setStatus("all"); }}>
                مسح البحث والفلاتر
              </button>
            )}
          </div>
        )}
      </div>

      <AuditLog />

      {dialog?.kind === "create" && (
        <CreateDialog teachers={teachers} onClose={() => setDialog(null)} onDone={(m) => done(m)} />
      )}
      {dialog?.kind === "edit" && (
        <EditDialog account={dialog.account} me={me} teachers={teachers} onClose={() => setDialog(null)} onDone={(m) => done(m)} />
      )}
      {dialog?.kind === "password" && (
        <ResetDialog account={dialog.account} onClose={() => setDialog(null)} onDone={() => load()} />
      )}
      {dialog?.kind === "own-password" && <ChangePasswordDialog onClose={() => setDialog(null)} />}
      {["enable", "disable", "revoke"].includes(dialog?.kind) && (
        <ConfirmDialog kind={dialog.kind} account={dialog.account} self={dialog.account.id === me?.id} onClose={() => setDialog(null)} onDone={(m) => done(m)} />
      )}
    </section>
  );
}

// The administrator's own password, asked again before a sensitive action.
function ConfirmPassword({ value, onChange }) {
  return (
    <div className="ua-reauth">
      <PasswordInput label="كلمة مرورك للتأكيد" name="confirm-admin" value={value} onChange={onChange} autoComplete="current-password" />
      <small>تُطلب للعمليات الحساسة فقط، ولا تُحفظ.</small>
    </div>
  );
}

function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = async (fn) => {
    setBusy(true);
    setError("");
    try {
      return await fn();
    } catch (e) {
      setError(e.message || "تعذر تنفيذ الطلب. أعد المحاولة.");
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, setError, run };
}

function Who({ account }) {
  return (
    <dl className="ua-who">
      <div><dt>الاسم</dt><dd>{nameOf(account)}</dd></div>
      <div><dt>البريد</dt><dd dir="ltr">{account.email}</dd></div>
      <div><dt>النوع</dt><dd>{ROLE_LABEL[account.role]}</dd></div>
    </dl>
  );
}

function ResetDialog({ account, onClose, onDone }) {
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [mustChange, setMustChange] = useState(true);
  const [confirm, setConfirm] = useState("");
  const [saved, setSaved] = useState(null);
  const [copied, setCopied] = useState(false);
  const { busy, error, setError, run } = useAction();
  const hint = useId();
  const issues = passwordIssues(password, { min: 12 });
  const generate = () => {
    const p = generatePassword();
    setPassword(p);
    setAgain(p);
  };
  async function submit(e) {
    e.preventDefault();
    if (issues.length) return setError(`كلمة المرور المؤقتة تحتاج: ${issues.join("، ")}.`);
    if (password !== again) return setError("كلمتا المرور غير متطابقتين.");
    if (!confirm) return setError("اكتب كلمة مرورك للتأكيد.");
    await run(async () => {
      await api(`/api/admin/users/${account.id}/password`, {
        method: "POST",
        body: { password, mustChange, confirmPassword: confirm },
      });
      setSaved({ password, mustChange });
      setConfirm("");
      onDone();
    });
  }
  return (
    <Modal className="acc-modal" title="إعادة تعيين كلمة المرور" onClose={onClose}>
      <div className="ua-dialog">
        <Who account={account} />
        {saved ? (
          <div role="status" className="ua-saved">
            <p className="acc-ok">تم حفظ كلمة المرور المؤقتة وأُغلقت جلسات الحساب.</p>
            <p>أبلغ صاحب الحساب بها بطريقة آمنة. لن تظهر هنا مرة أخرى بعد إغلاق النافذة.</p>
            <div className="ua-secret">
              <code dir="ltr">{saved.password}</code>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(saved.password);
                    setCopied(true);
                  } catch {
                    setCopied(false);
                  }
                }}
              >
                <Copy size={18} aria-hidden="true" /> {copied ? "نُسخت" : "نسخ"}
              </button>
            </div>
            {saved.mustChange && <p className="acc-help">سيُطلب منه اختيار كلمة مرور جديدة عند أول دخول.</p>}
            <div className="acc-actions">
              <button type="button" className="acc-primary" onClick={onClose} autoFocus>تم</button>
            </div>
          </div>
        ) : (
          <form className="acc-form" onSubmit={submit} aria-busy={busy} noValidate>
            <div className="ua-gen">
              <PasswordInput label="كلمة المرور المؤقتة" name="temp-password" value={password} onChange={setPassword} describedBy={hint} autoFocus />
              <button type="button" className="acc-secondary" onClick={generate}>
                <Sparkle size={18} aria-hidden="true" /> توليد كلمة مرور قوية
              </button>
            </div>
            <StrengthHint id={hint} password={password} min={12} />
            <PasswordInput label="تأكيد كلمة المرور المؤقتة" name="temp-password-again" value={again} onChange={setAgain} />
            {again && password !== again && <p className="acc-warn">كلمتا المرور غير متطابقتين بعد.</p>}
            <label className="ua-check">
              <input type="checkbox" checked={mustChange} onChange={(e) => setMustChange(e.target.checked)} />
              <span>إلزام المستخدم بتغيير كلمة المرور عند أول تسجيل دخول</span>
            </label>
            <p className="ua-note">
              تُغلق كل جلسات هذا الحساب. لا يتغيّر التقدم الدراسي ولا النقاط ولا الإنجازات ولا ربط ولي الأمر.
            </p>
            <ConfirmPassword value={confirm} onChange={(v) => { setConfirm(v); setError(""); }} />
            {error && <p className="acc-error" role="alert">{error}</p>}
            <div className="acc-actions">
              <button type="submit" className="acc-primary" disabled={busy}>
                <Key size={20} aria-hidden="true" /> {busy ? "جارٍ الحفظ…" : "تأكيد إعادة التعيين"}
              </button>
              <button type="button" className="acc-secondary" onClick={onClose}>إلغاء</button>
            </div>
          </form>
        )}
      </div>
    </Modal>
  );
}

function EditDialog({ account, me, teachers, onClose, onDone }) {
  const [form, setForm] = useState({
    name: account.name || "",
    email: account.email || "",
    role: account.role,
    teacherId: account.teacherId || "",
    enabled: account.enabled !== false,
  });
  const [confirm, setConfirm] = useState("");
  const { busy, error, run } = useAction();
  const self = account.id === me?.id;
  const sensitive =
    form.email.trim().toLowerCase() !== account.email ||
    form.role !== account.role ||
    form.enabled !== (account.enabled !== false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value });
  async function submit(e) {
    e.preventDefault();
    await run(async () => {
      const body = { name: form.name, email: form.email, role: form.role, enabled: form.enabled };
      if (form.role === "student") body.teacherId = form.teacherId || null;
      if (sensitive) body.confirmPassword = confirm;
      await api(`/api/admin/users/${account.id}`, { method: "PUT", body });
      onDone(sensitive ? "تم حفظ التعديل وأُغلقت جلسات الحساب ليطبَّق عند الدخول التالي." : "تم حفظ التعديل.");
    });
  }
  return (
    <Modal className="acc-modal" title="تعديل بيانات الحساب" onClose={onClose}>
      <form className="acc-form ua-dialog" onSubmit={submit} aria-busy={busy}>
        <label className="ua-field">
          <span>الاسم المعروض</span>
          <input required minLength={2} maxLength={100} value={form.name} onChange={set("name")} />
        </label>
        <label className="ua-field">
          <span>البريد أو اسم الدخول</span>
          <input required dir="ltr" maxLength={254} value={form.email} onChange={set("email")} autoComplete="off" />
        </label>
        <label className="ua-field">
          <span>نوع الحساب</span>
          <select value={form.role} onChange={set("role")} disabled={self}>
            {ROLES.map(([r, label]) => (
              <option key={r} value={r}>{label}</option>
            ))}
          </select>
          {self && <small>لا يمكنك تغيير نوع حسابك.</small>}
          {!self && form.role !== account.role && ["super_admin", "content_admin"].includes(form.role) && (
            <small className="acc-warn">
              {form.role === "super_admin" ? "المشرف الرئيسي يدير كل الحسابات والمحتوى." : "مدير المحتوى يعدّل الدروس وينشرها، ولا يدير الحسابات."}
            </small>
          )}
        </label>
        {form.role === "student" && (
          <label className="ua-field">
            <span>المعلم المسؤول</span>
            <select value={form.teacherId} onChange={set("teacherId")}>
              <option value="">بدون تعيين</option>
              {teachers.map((t) => (
                <option key={t.id} value={t.id}>{nameOf(t)}</option>
              ))}
            </select>
          </label>
        )}
        {!self && (
          <label className="ua-check">
            <input type="checkbox" checked={form.enabled} onChange={set("enabled")} />
            <span>الحساب مفعّل</span>
          </label>
        )}
        {sensitive && (
          <>
            <p className="ua-note">تغيير البريد أو النوع أو الحالة يغلق جلسات الحساب.</p>
            <ConfirmPassword value={confirm} onChange={setConfirm} />
          </>
        )}
        {error && <p className="acc-error" role="alert">{error}</p>}
        <div className="acc-actions">
          <button type="submit" className="acc-primary" disabled={busy || (sensitive && !confirm)}>
            {busy ? "جارٍ الحفظ…" : "حفظ التعديل"}
          </button>
          <button type="button" className="acc-secondary" onClick={onClose}>إلغاء</button>
        </div>
      </form>
    </Modal>
  );
}

const CONFIRM_TEXT = {
  disable: { title: "تعطيل الحساب", button: "تعطيل الحساب", body: "لن يستطيع صاحب الحساب الدخول، وتُغلق جلساته. تبقى بياناته وتقدمه محفوظة، ويمكن تفعيله لاحقًا." },
  enable: { title: "تفعيل الحساب", button: "تفعيل الحساب", body: "يستطيع صاحب الحساب الدخول مرة أخرى بكلمة مروره الحالية." },
  revoke: { title: "إنهاء الجلسات النشطة", button: "إنهاء الجلسات", body: "يُطلب من صاحب الحساب تسجيل الدخول من جديد على كل أجهزته." },
};

function ConfirmDialog({ kind, account, self, onClose, onDone }) {
  const [confirm, setConfirm] = useState("");
  const { busy, error, run } = useAction();
  const t = CONFIRM_TEXT[kind];
  async function submit(e) {
    e.preventDefault();
    await run(async () => {
      if (kind === "revoke") {
        const r = await api(`/api/admin/users/${account.id}/revoke-sessions`, { method: "POST", body: { confirmPassword: confirm } });
        onDone(`أُنهيت ${r.ended} جلسة${self ? "، وبقيت جلستك هذه" : ""}.`);
      } else {
        await api(`/api/admin/users/${account.id}`, { method: "PUT", body: { enabled: kind === "enable", confirmPassword: confirm } });
        onDone(kind === "enable" ? "تم تفعيل الحساب." : "تم تعطيل الحساب وأُغلقت جلساته.");
      }
    });
  }
  return (
    <Modal className="acc-modal" title={t.title} onClose={onClose}>
      <form className="acc-form ua-dialog" onSubmit={submit} aria-busy={busy}>
        <Who account={account} />
        <p className="ua-note">{self && kind === "revoke" ? "تُغلق جلساتك على الأجهزة الأخرى، وتبقى هذه الجلسة." : t.body}</p>
        <ConfirmPassword value={confirm} onChange={setConfirm} />
        {error && <p className="acc-error" role="alert">{error}</p>}
        <div className="acc-actions">
          <button type="submit" className={`acc-primary ${kind === "enable" ? "" : "is-danger"}`} disabled={busy || !confirm}>
            {busy ? "جارٍ التنفيذ…" : t.button}
          </button>
          <button type="button" className="acc-secondary" onClick={onClose} autoFocus>إلغاء</button>
        </div>
      </form>
    </Modal>
  );
}

function CreateDialog({ teachers, onClose, onDone }) {
  const [form, setForm] = useState({ name: "", email: "", role: "student", teacherId: "", mustChange: true });
  const [password, setPassword] = useState("");
  const { busy, error, setError, run } = useAction();
  const hint = useId();
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value });
  const issues = passwordIssues(password, { min: 12 });
  async function submit(e) {
    e.preventDefault();
    if (issues.length) return setError(`كلمة المرور المؤقتة تحتاج: ${issues.join("، ")}.`);
    await run(async () => {
      await api("/api/admin/users", {
        method: "POST",
        body: {
          name: form.name,
          email: form.email,
          password,
          role: form.role,
          teacherId: form.role === "student" ? form.teacherId || undefined : undefined,
          mustChange: form.mustChange,
        },
      });
      onDone("تم إنشاء الحساب. أبلغ صاحبه بكلمة المرور المؤقتة بطريقة آمنة.");
    });
  }
  return (
    <Modal className="acc-modal" title="حساب جديد" onClose={onClose}>
      <form className="acc-form ua-dialog" onSubmit={submit} aria-busy={busy}>
        <label className="ua-field">
          <span>الاسم المعروض</span>
          <input required minLength={2} maxLength={100} value={form.name} onChange={set("name")} autoFocus />
        </label>
        <label className="ua-field">
          <span>البريد الإلكتروني للدخول</span>
          <input required type="email" dir="ltr" maxLength={254} value={form.email} onChange={set("email")} autoComplete="off" />
        </label>
        <label className="ua-field">
          <span>نوع الحساب</span>
          <select value={form.role} onChange={set("role")}>
            {ROLES.map(([r, label]) => (
              <option key={r} value={r}>{label}</option>
            ))}
          </select>
        </label>
        {form.role === "student" && (
          <label className="ua-field">
            <span>المعلم المسؤول</span>
            <select value={form.teacherId} onChange={set("teacherId")}>
              <option value="">بدون تعيين</option>
              {teachers.map((t) => (
                <option key={t.id} value={t.id}>{nameOf(t)}</option>
              ))}
            </select>
          </label>
        )}
        <div className="ua-gen">
          <PasswordInput label="كلمة مرور مؤقتة" name="new-account-password" value={password} onChange={setPassword} describedBy={hint} />
          <button type="button" className="acc-secondary" onClick={() => setPassword(generatePassword())}>
            <Sparkle size={18} aria-hidden="true" /> توليد كلمة مرور قوية
          </button>
        </div>
        <StrengthHint id={hint} password={password} min={12} />
        <label className="ua-check">
          <input type="checkbox" checked={form.mustChange} onChange={set("mustChange")} />
          <span>إلزام المستخدم بتغيير كلمة المرور عند أول تسجيل دخول</span>
        </label>
        {error && <p className="acc-error" role="alert">{error}</p>}
        <div className="acc-actions">
          <button type="submit" className="acc-primary" disabled={busy}>
            <UserPlus size={20} aria-hidden="true" /> {busy ? "جارٍ الإنشاء…" : "إنشاء الحساب"}
          </button>
          <button type="button" className="acc-secondary" onClick={onClose}>إلغاء</button>
        </div>
      </form>
    </Modal>
  );
}

// The last 100 account actions: who, what, on whom, when. Never a password.
function AuditLog() {
  const [entries, setEntries] = useState(null);
  const [error, setError] = useState("");
  const load = async () => {
    try {
      setEntries((await api("/api/admin/audit")).entries || []);
      setError("");
    } catch (e) {
      setError(e.message);
    }
  };
  return (
    <details className="ua-audit" onToggle={(e) => e.currentTarget.open && load()}>
      <summary>
        <ClockCounterClockwise size={20} aria-hidden="true" /> سجل عمليات الحسابات
      </summary>
      {error && <p className="acc-error" role="alert">{error}</p>}
      {entries === null && !error && <p>جارٍ التحميل…</p>}
      {entries && !entries.length && <p>لا توجد عمليات مسجلة بعد.</p>}
      {entries?.length > 0 && (
        <ol>
          {entries.map((e) => (
            <li key={e.id}>
              <time>{fmt(e.at, true)}</time>
              <span>
                <b>{e.actorName || "—"}</b> · {ACTIONS[e.action] || e.action}
                {e.targetName && e.targetId !== e.actorId ? <> · {e.targetName}</> : null}
                {e.details?.fields?.length ? <> ({e.details.fields.map((f) => FIELD_LABEL[f] || f).join("، ")})</> : null}
                {e.details?.to ? <> → {ROLE_LABEL[e.details.to] || e.details.to}</> : null}
              </span>
            </li>
          ))}
        </ol>
      )}
    </details>
  );
}

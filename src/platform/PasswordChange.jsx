import { useId, useState } from "react";
import { Eye, EyeSlash, LockKey, SignOut } from "phosphor-react";
import { api } from "./api";
import { useSession } from "./Session";
import Modal from "./Modal";
import { passwordIssues, strength } from "./passwordTools";
import "./account.css";

// A password field with a show/hide button (the eye), used by every account
// screen. `describedBy` links the hint under it.
export function PasswordInput({ label, value, onChange, autoComplete = "new-password", describedBy, name, autoFocus = false }) {
  const [shown, setShown] = useState(false);
  const id = useId();
  return (
    <div className="acc-field">
      <label htmlFor={id}>{label}</label>
      <div className="acc-pass">
        <input
          id={id}
          name={name}
          type={shown ? "text" : "password"}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoComplete={autoComplete}
          aria-describedby={describedBy}
          maxLength={200}
          dir="ltr"
          spellCheck={false}
          autoFocus={autoFocus}
          required
        />
        <button
          type="button"
          className="acc-eye"
          aria-label={shown ? `إخفاء ${label}` : `إظهار ${label}`}
          aria-pressed={shown}
          onClick={() => setShown(!shown)}
        >
          {shown ? <EyeSlash size={20} aria-hidden="true" /> : <Eye size={20} aria-hidden="true" />}
        </button>
      </div>
    </div>
  );
}

// The strength bar and what is still missing, read out as it changes.
export function StrengthHint({ id, password, min = 10 }) {
  const { score, label } = strength(password);
  const issues = passwordIssues(password, { min });
  return (
    <div className="acc-strength" id={id} aria-live="polite">
      <span className="acc-meter" data-score={score} aria-hidden="true">
        <i /><i /><i /><i />
      </span>
      <small>
        {password ? <>القوة: <b>{label}</b>{issues.length ? ` · ينقصها: ${issues.join("، ")}` : ""}</> : `${min} أحرف على الأقل، حروف وأرقام معًا.`}
      </small>
    </div>
  );
}

// Current password, the new one twice. On success the server has ended the
// account's other sessions; this one stays.
export function ChangePasswordForm({ onDone, forced = false }) {
  const { setUser } = useSession();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const hintId = useId();
  const issues = passwordIssues(next);
  const mismatch = again && next !== again;
  async function submit(e) {
    e.preventDefault();
    setError("");
    if (issues.length) return setError(`كلمة المرور الجديدة تحتاج: ${issues.join("، ")}.`);
    if (next !== again) return setError("كلمتا المرور الجديدتان غير متطابقتين.");
    if (next === current) return setError("اختر كلمة مرور مختلفة عن الحالية.");
    setBusy(true);
    try {
      const r = await api("/auth/password", { method: "POST", body: { currentPassword: current, newPassword: next } });
      setUser(r.user);
      onDone?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="acc-form" onSubmit={submit} aria-busy={busy} noValidate>
      <PasswordInput
        label={forced ? "كلمة المرور المؤقتة" : "كلمة المرور الحالية"}
        name="current-password"
        value={current}
        onChange={setCurrent}
        autoComplete="current-password"
        autoFocus
      />
      <PasswordInput label="كلمة المرور الجديدة" name="new-password" value={next} onChange={setNext} describedBy={hintId} />
      <StrengthHint id={hintId} password={next} />
      <PasswordInput label="تأكيد كلمة المرور الجديدة" name="confirm-password" value={again} onChange={setAgain} />
      {mismatch && <p className="acc-warn">كلمتا المرور غير متطابقتين بعد.</p>}
      {error && <p className="acc-error" role="alert">{error}</p>}
      <p className="acc-help">بعد التغيير تُغلق جلساتك على الأجهزة الأخرى، وتبقى هذه الجلسة مفتوحة.</p>
      <div className="acc-actions">
        <button type="submit" className="acc-primary" disabled={busy || !current || !next || !again}>
          <LockKey size={20} aria-hidden="true" /> {busy ? "جارٍ الحفظ…" : "حفظ كلمة المرور"}
        </button>
        {!forced && onDone && (
          <button type="button" className="acc-secondary" onClick={onDone}>إلغاء</button>
        )}
      </div>
    </form>
  );
}

export function ChangePasswordDialog({ onClose }) {
  const [done, setDone] = useState(false);
  return (
    <Modal className="acc-modal" title="تغيير كلمة المرور" onClose={onClose}>
      {done ? (
        <div className="acc-done" role="status">
          <p>تم تغيير كلمة المرور. استعملها في المرة القادمة.</p>
          <button type="button" className="acc-primary" onClick={onClose} autoFocus>تم</button>
        </div>
      ) : (
        <ChangePasswordForm onDone={() => setDone(true)} />
      )}
    </Modal>
  );
}

// After an administrator set a temporary password, nothing else opens until
// the person chooses their own (the server refuses other requests too).
export function ForcedPasswordChange() {
  const { user, logout } = useSession();
  return (
    <main className="acc-gate" dir="rtl">
      <section className="acc-card" aria-labelledby="acc-gate-title">
        <span className="acc-badge" aria-hidden="true"><LockKey size={30} weight="duotone" /></span>
        <h1 id="acc-gate-title">اختر كلمة مرور جديدة</h1>
        <p>
          مرحبًا {user?.name}. عيّن مسؤول المنصة كلمة مرور مؤقتة لحسابك؛ اختر كلمة مرورك الخاصة لتكمل.
        </p>
        <ChangePasswordForm forced />
        <button type="button" className="acc-link" onClick={() => logout()}>
          <SignOut size={18} aria-hidden="true" /> تسجيل الخروج
        </button>
      </section>
    </main>
  );
}

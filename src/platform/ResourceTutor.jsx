import { useEffect, useRef, useState } from "react";
import { X, PaperPlaneRight, SpeakerHigh, ArrowCounterClockwise, WarningCircle } from "phosphor-react";
import * as narrator from "./narrator";
import RobotGuide from "../components/Map/RobotGuide";
import { api } from "./api";
import { helpHeaders } from "./QuestionHelp";
import { getConsent, isCurrent, onConsent, registerReset, setConsent, track } from "./privateState";
import { play } from "./sfx";
import "./read-map.css";

// «المعلم الذكي» for the resource chosen from the map key (2026-12-01): in the
// resource card's place, a short conversation about this resource and its
// lesson. The question goes to the server's lesson chat (/ask) with the
// resource and the conversation so far; the server sends it to the model
// (Cloudflare Workers AI) only with the student's consent, never with a name.

// One conversation per lesson and resource, kept for the visit; cleared when
// the person in the tab changes.
const talks = new Map();
registerReset(() => talks.clear());

export default function ResourceTutor({ lessonId, demo, resource, onClose }) {
  const key = `${demo ? "demo" : "class"}:${lessonId}:${resource.id}`;
  const [chat, setChat] = useState(() => talks.get(key) || []);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [canAsk, setCanAsk] = useState(null);
  const [consent, setConsentShown] = useState(getConsent);
  const closeRef = useRef(null);
  const input = useRef(null);
  const end = useRef(null);
  const keep = (next) => {
    talks.set(key, next);
    setChat(next);
  };

  useEffect(() => onConsent(setConsentShown), []);
  useEffect(() => {
    input.current?.focus({ preventScroll: true });
    api("/ai/chat-status", { headers: helpHeaders() })
      .then((s) => {
        setCanAsk(Boolean(s.canAsk));
        setConsent(s.consent);
      })
      .catch(() => setCanAsk(false));
    return () => narrator.stop();
  }, []);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "nearest" });
  }, [chat.length, busy]);

  async function ask(question, before = chat) {
    if (busy || !question) return;
    const history = before.filter((t) => !t.failed).map(({ role, text: t }) => ({ role, text: t })).slice(-8);
    const mine = [...before, { role: "user", text: question }];
    keep(mine);
    setText("");
    setBusy(true);
    const request = track();
    try {
      const r = await api(`${demo ? "/demo" : ""}/lessons/${lessonId}/ask`, {
        method: "POST",
        headers: helpHeaders(),
        signal: request.signal,
        body: { message: question, history, resourceId: resource.id, consent: getConsent() },
      });
      if (!isCurrent(request.generation)) return;
      if (r.canAsk !== undefined) setCanAsk(r.canAsk);
      if (r.consent !== undefined) setConsent(r.consent);
      // A practice answer marked here, or a request that bends the rules, is
      // answered here by design: no note about the online teacher.
      const note =
        r.source === "ai" || ["local", "rules"].includes(r.fallbackReason)
          ? ""
          : r.aiError || r.note
            ? r.note
            : r.limited
              ? r.note || "وصل المعلم الذكي إلى حد الاستخدام الآن؛ هذه معلومات من الدرس."
              : r.canAsk
                ? "هذه معلومات من نص الدرس. علّم على الموافقة بالأسفل ليجيبك المعلم الذكي عن أي سؤال."
                : "المعلم الذكي المتصل غير مفعّل على الخادم الآن؛ هذه معلومات من نص الدرس.";
      keep([...mine, { role: "assistant", text: r.answer, note, retry: Boolean(r.aiError || r.limited) }]);
    } catch {
      if (isCurrent(request.generation))
        keep([...mine, { role: "assistant", failed: true, text: "تعذّر الاتصال بالمعلم الذكي الآن. تأكد من الاتصال بالإنترنت ثم أعد المحاولة.", retry: true }]);
    } finally {
      request.done();
      if (isCurrent(request.generation)) setBusy(false);
    }
  }
  // Ask the last question again, in place of the reply that failed.
  function retry() {
    const at = chat.length - 1;
    const question = chat[at - 1]?.text;
    if (question) ask(question, chat.slice(0, at - 1));
  }
  async function changeConsent(value) {
    try {
      const r = await api("/ai/consent", { method: "POST", headers: helpHeaders(), body: { consent: value } });
      setConsent(r.consent);
    } catch {
      setConsent(false);
    }
  }
  function submit(e) {
    e.preventDefault();
    const q = text.trim();
    if (!q) return input.current?.focus();
    play("select");
    ask(q);
  }
  const lastAnswer = [...chat].reverse().find((t) => t.role === "assistant" && !t.failed);

  return (
    <section className="read-map-card rt-card" role="dialog" aria-labelledby="rt-title">
      <header className="rm-head">
        <RobotGuide style={{ width: 46, height: 50 }} />
        <h2 id="rt-title">
          المعلم الذكي
          <small>{resource.label}</small>
        </h2>
        <button ref={closeRef} type="button" className="rm-close" aria-label={`إغلاق المعلم الذكي والعودة إلى بطاقة ${resource.label}`} onClick={onClose}>
          <X weight="bold" />
        </button>
      </header>
      <div className="rt-log" aria-live="polite">
        <p className="rt-bubble is-teacher">هل تريد معرفة المزيد عن {resource.label}؟ اسألني وسأساعدك.</p>
        {chat.map((t, i) =>
          t.role === "user" ? (
            <p key={i} className="rt-bubble is-student">
              {t.text}
            </p>
          ) : (
            <div key={i} className={`rt-bubble is-teacher ${t.failed ? "is-error" : ""}`}>
              {t.failed && <WarningCircle weight="fill" aria-hidden="true" />}
              <p>{t.text}</p>
              {t.note && <small>{t.note}</small>}
              <div className="rt-tools">
                {!t.failed && (
                  <button type="button" className="rm-soft" onClick={() => narrator.speak(t.text)}>
                    <SpeakerHigh /> استمع
                  </button>
                )}
                {t.retry && i === chat.length - 1 && (
                  <button type="button" className="rm-soft" disabled={busy} onClick={retry}>
                    <ArrowCounterClockwise /> أعد المحاولة
                  </button>
                )}
              </div>
            </div>
          ),
        )}
        {busy && <p className="rt-bubble is-teacher rt-thinking">المعلم الذكي يفكر…</p>}
        <span ref={end} />
      </div>
      <form className="rm-form rt-form" onSubmit={submit}>
        <label className="sr-only" htmlFor="rt-question">
          سؤالك عن {resource.label}
        </label>
        <textarea
          id="rt-question"
          ref={input}
          rows={2}
          maxLength={500}
          value={text}
          placeholder={`اكتب سؤالك عن ${resource.label}…`}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) submit(e);
          }}
        />
        <div className="rm-actions">
          <button type="submit" className="rm-main" disabled={busy}>
            <PaperPlaneRight weight="fill" /> {busy ? "لحظة…" : "إرسال"}
          </button>
          <button type="button" className="rm-soft" disabled={!lastAnswer} onClick={() => lastAnswer && narrator.speak(lastAnswer.text)}>
            <SpeakerHigh /> استمع
          </button>
        </div>
        {canAsk && !consent && (
          <label className="rm-consent">
            <input type="checkbox" checked={consent} onChange={(e) => changeConsent(e.target.checked)} />
            أوافق على إرسال سؤالي للمعلم الذكي، من غير اسمي.
          </label>
        )}
      </form>
    </section>
  );
}

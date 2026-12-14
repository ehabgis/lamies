import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import { X, PaperPlaneRight, Lightbulb, SpeakerHigh, ArrowLeft, ArrowCounterClockwise, MapTrifold, CheckCircle, WarningCircle } from "phosphor-react";
import * as narrator from "./narrator";
import RobotGuide from "../components/Map/RobotGuide";
import { api } from "./api";
import { helpHeaders } from "./QuestionHelp";
import { getConsent, isCurrent, onConsent, setConsent, track } from "./privateState";
import { play } from "./sfx";
import { DirectionCompass } from "./MapTeacher";
import "./read-map.css";

// «اقرأ الخريطة معي» (2026-12-01): a card in the place of the resource card.
// One stage at a time — لاحظ، حلّل، استنتج، طبّق — with one question each.
// The server holds the reference answers and reads each answer for its
// meaning (correct, incorrect, partially_correct, unclear); with the student's
// consent it asks the smart teacher (Cloudflare Workers AI) only when its own
// rules cannot judge the words, and for the wording of «ساعدني». The places shown and the directions come from the map data.

/** Small folded map with the robot's head: the dock button's icon. */
export function ReadMapIcon(props) {
  return (
    <svg viewBox="0 0 32 32" width="26" height="26" aria-hidden="true" {...props}>
      <path d="M3 9l7-3 8 3 7-3v17l-7 3-8-3-7 3z" fill="#e8f3ff" stroke="#1d63d8" strokeWidth="1.8" strokeLinejoin="round" />
      <path d="M10 6v17M18 9v17" stroke="#1d63d8" strokeWidth="1.4" />
      <path d="M13.5 14.5c0-2 1.6-3.4 3.4-3.4s3.4 1.4 3.4 3.4c0 2.6-3.4 5.6-3.4 5.6s-3.4-3-3.4-5.6z" fill="#f2a417" stroke="#fff" strokeWidth="1" />
      <rect x="20" y="1.5" width="10.5" height="8" rx="3" fill="#1d63d8" />
      <circle cx="23.5" cy="5.5" r="1.3" fill="#fff" />
      <circle cx="27" cy="5.5" r="1.3" fill="#fff" />
    </svg>
  );
}

const STAGE_NAMES = ["لاحظ", "حلّل", "استنتج", "طبّق"];
const reduced = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

let nileData = null;
const loadNile = () => (nileData ||= fetch("/geodata/egypt-nile.geojson").then((r) => (r.ok ? r.json() : null)).catch(() => null));

/** The stage's places and river on the map; the other symbols are dimmed. */
export function ReadMapLayer({ map, focus, compass }) {
  const key = JSON.stringify(focus);
  useEffect(() => {
    if (!map || !focus) return;
    if (!map.getPane("read-map")) {
      map.createPane("read-map");
      map.getPane("read-map").style.zIndex = "655";
    }
    const pane = "read-map";
    const group = L.layerGroup().addTo(map);
    let gone = false;
    const box = map.getContainer();
    box.classList.add("mt-dir-dim");
    const bounds = L.latLngBounds(focus.points.map((p) => [p.lat, p.lng]));
    if (focus.nile) {
      loadNile().then((geo) => {
        if (gone || !geo) return;
        const feats = geo.features.filter((f) => focus.nile === "all" || f.properties.name === "Damietta Branch");
        for (const f of feats) {
          const lines = f.geometry.type === "MultiLineString" ? f.geometry.coordinates : [f.geometry.coordinates];
          for (const line of lines) {
            const ll = line.map(([lng, lat]) => [lat, lng]);
            L.polyline(ll, { pane, color: "#ffffff", weight: 9, opacity: 0.55, interactive: false }).addTo(group);
            L.polyline(ll, { pane, color: "#1d8bff", weight: 5, opacity: 0.95, interactive: false, className: "rm-river" }).addTo(group);
          }
        }
        if (focus.nile === "damietta" && feats[0]) {
          const pts = feats.flatMap((f) => (f.geometry.type === "MultiLineString" ? f.geometry.coordinates.flat() : f.geometry.coordinates));
          const top = pts.reduce((a, b) => (b[1] > a[1] ? b : a));
          L.tooltip({ permanent: true, direction: "right", offset: [10, 0], className: "mt-map-label", pane })
            .setLatLng([top[1], top[0]])
            .setContent("مصب فرع دمياط")
            .addTo(group);
          L.circleMarker([top[1], top[0]], { pane, radius: 7, color: "#ffffff", weight: 3, fillColor: "#1d8bff", fillOpacity: 1, interactive: false }).addTo(group);
        }
      });
    }
    for (const p of focus.points)
      L.circleMarker([p.lat, p.lng], { pane, radius: 13, color: "#ffe066", weight: 5, fillColor: "#1d63d8", fillOpacity: 1, interactive: false, className: "mt-dir-glow rm-pulse" })
        .bindTooltip(p.name, { permanent: true, direction: "bottom", offset: [0, 14], className: "mt-map-label" })
        .addTo(group);
    // The whole Nile in Egypt when the stage is about it; else the places.
    const view = focus.nile === "all" ? bounds.extend([22, 31.2]).extend([31.6, 31.2]) : focus.nile === "damietta" ? bounds.extend([31.55, 31.85]) : bounds.pad(0.6);
    const phone = window.innerWidth <= 850;
    if (phone) {
      // A phone's card is a sheet over the map's lower part: centre the stage's
      // places in the strip above it (Leaflet's padding fails when it is this
      // short, and the map's bounds stop a far zoom-out from shifting enough).
      const sheet = (document.querySelector(".read-map-card")?.offsetHeight || 300) + 12;
      const zoom = Math.max(6, Math.min(7, map.getBoundsZoom(bounds.pad(0.4), false, L.point(24, sheet + 60))));
      map.setView(map.unproject(map.project(bounds.getCenter(), zoom).add([0, (sheet - 60) / 2]), zoom), zoom, { animate: false });
    } else
      map.flyToBounds(view, {
        paddingTopLeft: [90, 60],
        paddingBottomRight: [Math.min(500, window.innerWidth * 0.38) + 40, 90],
        maxZoom: 7,
        animate: !reduced(),
        duration: 0.9,
      });
    return () => {
      gone = true;
      map.removeLayer(group);
      box.classList.remove("mt-dir-dim");
    };
  }, [map, key]);
  return compass ? <DirectionCompass highlight={null} /> : null;
}

export default function ReadMap({ lessonId, demo, onFocus, onClose }) {
  const [mission, setMission] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [stage, setStage] = useState(0);
  const [answer, setAnswer] = useState("");
  const [tries, setTries] = useState([]); // this stage's earlier answers
  const [reply, setReply] = useState(null); // { verdict, message, source, note, aiError, help }
  const [busy, setBusy] = useState(false);
  const [finished, setFinished] = useState(false);
  const [canAsk, setCanAsk] = useState(false);
  const [consent, setConsentShown] = useState(getConsent);
  const lastRequest = useRef(null);
  const closeRef = useRef(null);
  const input = useRef(null);
  const base = `${demo ? "/demo" : ""}/lessons/${lessonId}/map-read`;

  useEffect(() => onConsent(setConsentShown), []);
  useEffect(() => {
    closeRef.current?.focus({ preventScroll: true });
    api("/ai/chat-status", { headers: helpHeaders() })
      .then((s) => {
        setCanAsk(Boolean(s.canAsk));
        setConsent(s.consent);
      })
      .catch(() => {});
    return () => narrator.stop();
  }, []);
  function loadMission() {
    setLoadError("");
    api(base)
      .then((r) => setMission(r.mission))
      .catch(() => setLoadError("تعذّر تحميل مهمة قراءة الخريطة. تأكد من الاتصال وأعد المحاولة."));
  }
  useEffect(loadMission, [base]);

  const current = mission?.stages[stage];
  useEffect(() => {
    if (!current) return;
    onFocus({ ...current.focus, compass: current.key === "analyse" || (lessonId === "lesson-1" && current.key === "apply") });
  }, [mission, stage]);
  useEffect(() => () => onFocus(null), []);

  async function send(body) {
    if (busy) return;
    lastRequest.current = body;
    setBusy(true);
    const request = track();
    try {
      const r = await api(base, { method: "POST", headers: helpHeaders(), signal: request.signal, body: { ...body, stage, previous: tries, consent: getConsent() } });
      if (!isCurrent(request.generation)) return;
      if (r.canAsk !== undefined) setCanAsk(r.canAsk);
      if (r.consent !== undefined) setConsent(r.consent);
      setReply({ ...r, help: Boolean(body.help) });
      if (!body.help) {
        setTries((t) => [...t, body.answer]);
        if (r.verdict === "correct") play("correct");
        else if (r.verdict === "incorrect") play("wrong");
      }
    } catch (e) {
      if (isCurrent(request.generation)) setReply({ verdict: null, failed: true, message: "تعذّر الاتصال بالمعلم الذكي الآن.", note: e.message });
    } finally {
      request.done();
      if (isCurrent(request.generation)) setBusy(false);
    }
  }
  function submit(e) {
    e.preventDefault();
    const text = answer.trim();
    if (!text) {
      input.current?.focus();
      return;
    }
    send({ answer: text });
  }
  function next() {
    play("select");
    narrator.stop();
    if (stage >= 3) {
      setFinished(true);
      onFocus(null);
      return;
    }
    setStage((s) => s + 1);
    setAnswer("");
    setTries([]);
    setReply(null);
    requestAnimationFrame(() => input.current?.focus({ preventScroll: true }));
  }
  function restart() {
    play("select");
    setFinished(false);
    setStage(0);
    setAnswer("");
    setTries([]);
    setReply(null);
  }
  async function changeConsent(value) {
    try {
      const r = await api("/ai/consent", { method: "POST", headers: helpHeaders(), body: { consent: value } });
      setConsent(r.consent);
    } catch {
      setConsent(false);
    }
  }
  const listen = () => {
    if (!current) return;
    const text = [current.say, current.question, reply?.message].filter(Boolean).join(" ");
    narrator.speak(text);
  };
  const correct = reply?.verdict === "correct";

  return (
    <section className="read-map-card" role="dialog" aria-labelledby="read-map-title">
      <header className="rm-head">
        <RobotGuide style={{ width: 46, height: 50 }} />
        <h2 id="read-map-title">اقرأ الخريطة معي</h2>
        <button ref={closeRef} type="button" className="rm-close" aria-label="إغلاق اقرأ الخريطة معي" onClick={onClose}>
          <X weight="bold" />
        </button>
      </header>
      {!mission && !loadError && <p className="rm-wait">جارٍ تجهيز المهمة…</p>}
      {loadError && (
        <div className="rm-feedback is-error" role="alert">
          <WarningCircle weight="fill" />
          <p>{loadError}</p>
          <button type="button" className="rm-soft" onClick={loadMission}>
            <ArrowCounterClockwise /> أعد المحاولة
          </button>
        </div>
      )}
      {mission && finished && (
        <div className="rm-done">
          <CheckCircle weight="fill" />
          <p>{mission.done}</p>
          <div className="rm-actions">
            <button type="button" className="rm-main" onClick={restart}>
              <ArrowCounterClockwise /> إعادة المهمة
            </button>
            <button type="button" className="rm-soft" onClick={onClose}>
              <MapTrifold /> العودة إلى الخريطة
            </button>
          </div>
        </div>
      )}
      {mission && !finished && current && (
        <>
          <p className="rm-hello">هيا نقرأ الخريطة معًا ونستنتج منها معلومات جديدة.</p>
          <ol className="rm-stages" aria-label="مراحل المهمة">
            {STAGE_NAMES.map((n, i) => (
              <li key={n} className={i === stage ? "is-now" : i < stage ? "is-done" : ""} aria-current={i === stage ? "step" : undefined}>
                {i < stage && <CheckCircle weight="fill" aria-hidden="true" />}
                {n}
              </li>
            ))}
          </ol>
          <div className="rm-task" aria-live="polite">
            <p className="rm-say">{current.say}</p>
            <p className="rm-question">{current.question}</p>
          </div>
          <form className="rm-form" onSubmit={submit}>
            <label className="sr-only" htmlFor="rm-answer">
              إجابتك
            </label>
            <textarea
              id="rm-answer"
              ref={input}
              rows={2}
              maxLength={300}
              value={answer}
              disabled={correct}
              placeholder="اكتب إجابتك هنا…"
              onChange={(e) => setAnswer(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) submit(e);
              }}
            />
            {reply && (
              <div className={`rm-feedback ${reply.failed ? "is-error" : correct ? "is-correct" : reply.help ? "is-hint" : reply.verdict === "partially_correct" ? "is-partial" : "is-retry"}`} role="status">
                {reply.failed ? <WarningCircle weight="fill" /> : correct ? <CheckCircle weight="fill" /> : <Lightbulb weight="fill" />}
                <p>
                  {reply.message}
                  {(reply.aiError || reply.failed) && <small> {reply.failed ? "" : reply.note}</small>}
                </p>
                {(reply.aiError || reply.failed) && (
                  <button type="button" className="rm-soft" disabled={busy} onClick={() => lastRequest.current && send(lastRequest.current)}>
                    <ArrowCounterClockwise /> أعد المحاولة
                  </button>
                )}
              </div>
            )}
            <div className="rm-actions">
              {correct ? (
                <button type="button" className="rm-main" onClick={next}>
                  {stage >= 3 ? "إنهاء المهمة" : "التالي"} <ArrowLeft weight="bold" />
                </button>
              ) : (
                <button type="submit" className="rm-main" disabled={busy}>
                  <PaperPlaneRight weight="fill" /> {busy ? "لحظة…" : "إرسال"}
                </button>
              )}
              {!correct && (
                <button type="button" className="rm-soft" disabled={busy} onClick={() => send({ help: true })}>
                  <Lightbulb /> ساعدني
                </button>
              )}
              <button type="button" className="rm-soft" onClick={listen}>
                <SpeakerHigh /> استمع
              </button>
            </div>
          </form>
          {canAsk && !consent && (
            <label className="rm-consent">
              <input type="checkbox" checked={consent} onChange={(e) => changeConsent(e.target.checked)} />
              أوافق على إرسال إجابتي للمعلم الذكي ليحللها، من غير اسمي.
            </label>
          )}
        </>
      )}
    </section>
  );
}

import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import { X, BookOpen, MapPin, Compass, Ruler, ChatText, PaperPlaneRight, ArrowRight, SpeakerHigh, CheckCircle, XCircle, Lightbulb, Play } from "phosphor-react";
import * as narrator from "./narrator";
import RobotGuide from "../components/Map/RobotGuide";
import { api } from "./api";
import { helpHeaders } from "./QuestionHelp";
import { getConsent, isCurrent, onConsent, privateKey, registerReset, setConsent, track } from "./privateState";
import { play } from "./sfx";
import "./map-teacher.css";

// «المعلم الذكي» on the lesson map: a small panel beside the map (which stays
// usable). The student picks the help they need; the guidance is written here
// and follows what they do on the map (the chosen symbol, the place found).
// Only a typed question that fits none of the helps goes to the AI assistant,
// which runs on the server with the student's consent.
const CAIRO = { id: "cairo", name: "القاهرة", lat: 30.0444, lng: 31.2357 };
const HELPS = [
  ["symbol", "فهم رمز في المفتاح", BookOpen],
  ["find", "العثور على مكان", MapPin],
  ["direction", "تحديد الاتجاه", Compass],
  ["measure", "قياس المسافة", Ruler],
];

// The lesson conversation, one per person, kind of lesson (demo or class) and
// lesson, kept for the visit (and the tab). Cleared when the person changes.
const chats = new Map();
registerReset(() => chats.clear());
const chatKey = (scope, lessonId) => privateKey("lamis.chat", scope, lessonId);
function chatFor(key) {
  if (!chats.has(key)) {
    let saved = [];
    try {
      saved = JSON.parse(sessionStorage.getItem(key) || "[]");
    } catch {}
    chats.set(key, Array.isArray(saved) ? saved : []);
  }
  return chats.get(key);
}
function keepChat(key, list) {
  chats.set(key, list);
  try {
    sessionStorage.setItem(key, JSON.stringify(list.slice(-20)));
  } catch {}
}
const first = (text) => String(text || "").split(/[.،؛]/)[0].trim();
const km = (a, b) => {
  const r = (d) => (d * Math.PI) / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  return Math.round(2 * 6371 * Math.asin(Math.sqrt(h)));
};
// Where a place lies from Cairo, in the words the book uses.
function direction(p) {
  const ns = p.lat > CAIRO.lat + 0.3 ? "شمال" : p.lat < CAIRO.lat - 0.3 ? "جنوب" : "";
  const ew = p.lng > CAIRO.lng + 0.3 ? "شرق" : p.lng < CAIRO.lng - 0.3 ? "غرب" : "";
  if (!ns && !ew) return "قريب جدًا من القاهرة";
  return `${ns && ew ? `${ns} ${ew}` : ns || ew} القاهرة`;
}
// `seeing`: ready questions about what is on the map now (e.g. Toshka's
// fields), each with its answer and an optional map action.
export default function MapTeacher({ name, lessonId, lessonTitle, demo, reviewReady, resources, resource, location, kindName, keyOpen, seeing = [], onSeeing, onFocusSite, onOpenKey, onMeasure, onDirection = () => {}, onClose }) {
  const [view, setView] = useState("menu");
  const [said, setSaid] = useState([]);
  const [waiting, setWaiting] = useState(null); // help waiting for a symbol from the key
  const [typed, setTyped] = useState("");
  const [query, setQuery] = useState("");
  // «المعلم الذكي» for the whole lesson: any question, a resource chosen or not.
  const scope = demo ? "demo" : "class";
  const [chat, setChat] = useState(() => chatFor(chatKey(scope, lessonId)));
  const [thinking, setThinking] = useState(false);
  const [canAsk, setCanAsk] = useState(false);
  // Consent lives on the server for this session; this only mirrors it.
  const [consent, setConsentShown] = useState(getConsent);
  const [consentBusy, setConsentBusy] = useState(false);
  useEffect(() => setChat(chatFor(chatKey(scope, lessonId))), [scope, lessonId]);
  useEffect(() => onConsent(setConsentShown), []);
  // Another person now uses this tab: show nothing of the previous one.
  useEffect(
    () =>
      registerReset(() => {
        setChat([]);
        setThinking(false);
        setCanAsk(false);
      }),
    [],
  );
  useEffect(() => {
    let on = true;
    api("/ai/chat-status", { headers: helpHeaders() })
      .then((s) => {
        if (!on) return;
        setCanAsk(Boolean(s.canAsk));
        setConsent(s.consent);
      })
      .catch(() => {});
    return () => {
      on = false;
    };
  }, []);
  async function changeConsent(value) {
    setConsentBusy(true);
    try {
      const r = await api("/ai/consent", { method: "POST", headers: helpHeaders(), body: { consent: value } });
      setConsent(r.consent);
    } catch {
      setConsent(false);
    } finally {
      setConsentBusy(false);
    }
  }
  async function sendChat(text) {
    if (thinking) return;
    const key = chatKey(scope, lessonId);
    const history = chat.map(({ role, text: t }) => ({ role, text: t })).slice(-8);
    const mine = [...chat, { role: "user", text }];
    keepChat(key, mine);
    setChat(mine);
    setView("chat");
    setThinking(true);
    const request = track();
    // An answer that arrives after the person changed is dropped, not shown.
    const keep = (next) => {
      if (!isCurrent(request.generation)) return;
      keepChat(key, next);
      setChat(next);
    };
    try {
      const r = await api(`${demo ? "/demo" : ""}/lessons/${lessonId}/ask`, {
        method: "POST",
        headers: helpHeaders(),
        signal: request.signal,
        body: { message: text, history, resourceId: resource?.id || null, consent: getConsent() },
      });
      if (!isCurrent(request.generation)) return;
      if (r.canAsk !== undefined) setCanAsk(r.canAsk);
      if (r.consent !== undefined) setConsent(r.consent);
      keep([...mine, { role: "assistant", text: r.answer, note: r.note || (r.source === "prepared" && !["local", "rules"].includes(r.fallbackReason) ? (r.canAsk ? "إجابة من نص الدرس. علّم على الموافقة تحت عشان يجاوبك المعلم المتصل." : "إجابة من نص الدرس؛ المعلم المتصل غير مفعّل هنا.") : "") }]);
    } catch (e) {
      keep([...mine, { role: "assistant", text: "معلش، مقدرتش أوصل للمعلم الذكي دلوقتي. راجع بطاقة المورد على الخريطة، وجرّب تسأل تاني بعد شوية.", note: e.message }]);
    } finally {
      request.done();
      if (isCurrent(request.generation)) setThinking(false);
    }
  }
  const sites = resources.flatMap((r) => (r.locations || []).map((l) => ({ ...l, resource: r })));
  const places = [CAIRO, ...sites];
  const [from, setFrom] = useState("cairo");
  const [to, setTo] = useState(location?.id || resource?.locations?.[0]?.id || sites[0]?.id || "");
  const [dirFrom, setDirFrom] = useState("");
  const [dirTo, setDirTo] = useState("");
  const closeRef = useRef(null);
  const end = useRef(null);
  const say = (text) => setSaid((s) => [...s, text]);
  useEffect(() => {
    closeRef.current?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "nearest" });
  }, [said.length, view, chat.length, thinking]);
  useEffect(() => () => (onMeasure(null), onDirection(null)), []);

  const explain = (r) =>
    say(
      `ده رمز ${r.label}${kindName(r) ? ` (${kindName(r)})` : ""}. ${first(r.description)}. اضغط عليه وشوف مكانه على الخريطة؛ هتلاقي نفس الرمز منوّر هناك.`,
    );
  const placeOf = (r, l) => l || (r?.locations?.[0] && { ...r.locations[0], resource: r });
  const tellDirection = (r, l) => {
    const p = placeOf(r, l);
    if (p) say(`${p.name} يقع ${direction(p)}. الشمال دايمًا لفوق في الخريطة، والشرق ناحية اليمين.`);
  };

  // The student answered with the map key: continue the help that asked for it.
  useEffect(() => {
    if (!waiting || !resource) return;
    if (waiting === "symbol") explain(resource);
    if (waiting === "direction") tellDirection(resource, location);
    setWaiting(null);
  }, [resource?.id]);

  function answerSeeing(h) {
    play("select");
    setView("seeing");
    setSaid([`«${h.q}»`, h.a]);
    onMeasure(null);
    onSeeing?.(h);
  }
  function start(id, text = "") {
    play("select");
    setView(id);
    setSaid([]);
    setWaiting(null);
    if (id !== "measure") onMeasure(null);
    if (id !== "direction") onDirection(null);
    if (id === "symbol") {
      if (resource) say(`تحب أشرح لك رمز ${resource.label}، ولا تختار رمزًا تاني؟`);
      else {
        say("اضغط على الرمز اللي عايز تعرف معناه في مفتاح الخريطة.");
        setWaiting("symbol");
        onOpenKey();
      }
    }
    if (id === "find") say("اكتب اسم المكان أو اختاره من القائمة، وأنا أوريهولك على الخريطة.");
    if (id === "direction") {
      setDirFrom("");
      setDirTo("");
    }
    if (id === "measure") {
      say("اختار المكانين، واضغط «قيس المسافة». هرسم خط مستقيم بينهما على الخريطة وأقولك طوله تقريبًا.");
      const p = placeOf(resource, location);
      if (p) setTo(p.id);
    }
  }
  function measure() {
    const a = places.find((p) => p.id === from),
      b = places.find((p) => p.id === to);
    if (!a || !b || a.id === b.id) return say("اختار مكانين مختلفين.");
    onMeasure({ a, b, km: km(a, b) });
    say(`المسافة بخط مستقيم بين ${a.name} و${b.name} حوالي ${km(a, b)} كم. الطريق الحقيقي غالبًا أطول من الخط المستقيم.`);
  }
  const found = query.trim()
    ? sites.filter((s) => `${s.name} ${s.resource.label}`.includes(query.trim())).slice(0, 6)
    : sites.slice(0, 6);

  // On phones the panel tucks down to its title while the map key is open.
  return (
    <aside
      className={`mt-panel ${keyOpen ? "is-tucked" : ""}`}
      aria-label="المعلم الذكي"
      dir="rtl"
      onKeyDown={(e) => {
        // Escape closes the teacher (not the map key behind it).
        if (e.key !== "Escape") return;
        e.stopPropagation();
        onClose();
      }}
    >
      <header>
        <span className="mt-robot" aria-hidden="true">
          <RobotGuide />
        </span>
        <h2>
          المعلم الذكي
          {lessonTitle && <small className="mt-lesson">{lessonTitle}</small>}
        </h2>
        {/* A small cross with a comfortable 44px area around it. */}
        <button ref={closeRef} type="button" className="mt-x" aria-label="إغلاق المعلم الذكي" onClick={onClose}>
          <X size={16} weight="bold" />
        </button>
      </header>

      <div className="mt-body">
        {view === "menu" ? (
          <>
            <p className="mt-hello">
              أهلًا يا {name}! اكتبي سؤالك عن الدرس، أو اختاري مساعدة على الخريطة.
            </p>
            {chat.length > 0 && (
              <button type="button" className="mt-back" onClick={() => setView("chat")}>
                <ChatText size={16} aria-hidden="true" /> كمّل محادثتك عن الدرس
              </button>
            )}
            {seeing.length > 0 && (
              <>
                <b className="mt-seeing-title">أسئلة عن اللي شايفه:</b>
                <ul className="mt-seeing">
                  {seeing.map((h) => (
                    <li key={h.q}>
                      <button type="button" onClick={() => answerSeeing(h)}>
                        {h.q}
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}
            <b className="mt-helps-title">مساعدة على الخريطة</b>
            <ul className="mt-helps">
              {HELPS.map(([id, label, Icon]) => (
                <li key={id}>
                  <button type="button" onClick={() => start(id)}>
                    <Icon size={22} aria-hidden="true" /> {label}
                  </button>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <>
            <button type="button" className="mt-back" onClick={() => (setView("menu"), onMeasure(null), onDirection(null), setWaiting(null))}>
              <ArrowRight size={16} aria-hidden="true" /> كل المساعدات
            </button>
            {view === "chat" && (
              <div className="mt-chat is-lesson" aria-live="polite">
                {chat.map((m, i) => (
                  <p key={i} className={`mt-say ${m.role === "user" ? "is-me" : ""}`}>
                    {m.text}
                    {m.note && <small className="mt-note">{m.note}</small>}
                  </p>
                ))}
                {thinking && <p className="mt-say is-thinking">المعلم بيفكّر…</p>}
              </div>
            )}
            <div className="mt-chat" aria-live="polite" hidden={view === "direction"}>
              {said.map((t, i) => (
                <p key={i} className={`mt-say ${view === "seeing" && i === 0 ? "is-me" : ""}`}>
                  {t}
                </p>
              ))}
            </div>
            {view === "symbol" && resource && said.length === 1 && !waiting && (
              <div className="mt-choices">
                <button type="button" onClick={() => explain(resource)}>
                  اشرح رمز {resource.label}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    say("اضغط على الرمز اللي عايز تعرف معناه في مفتاح الخريطة.");
                    setWaiting("symbol");
                    onOpenKey();
                  }}
                >
                  أختار رمزًا تاني
                </button>
              </div>
            )}
            {view === "find" && (
              <div className="mt-find">
                <label>
                  <span className="sr-only">اسم المكان</span>
                  <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="مثلًا: بنبان" />
                </label>
                <ul>
                  {found.map((s) => (
                    <li key={s.id}>
                      <button
                        type="button"
                        onClick={() => {
                          onFocusSite(s);
                          say(`لقيته! ${s.name} منوّر على الخريطة دلوقتي. ده من «${s.resource.label}».`);
                        }}
                      >
                        <MapPin size={16} weight="fill" aria-hidden="true" /> {s.name}
                        <small>{s.resource.label}</small>
                      </button>
                    </li>
                  ))}
                  {!found.length && <li className="mt-none">مش لاقي المكان ده في خريطة الدرس.</li>}
                </ul>
              </div>
            )}
            {view === "direction" && (
              <DirectionHelp
                places={places}
                from={dirFrom}
                to={dirTo}
                setFrom={setDirFrom}
                setTo={setDirTo}
                onDirection={onDirection}
                onEnd={() => {
                  play("select");
                  onDirection(null);
                  setView("menu");
                }}
              />
            )}
            {view === "measure" && (
              <div className="mt-measure">
                <label>
                  من
                  <select value={from} onChange={(e) => setFrom(e.target.value)}>
                    {places.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  إلى
                  <select value={to} onChange={(e) => setTo(e.target.value)}>
                    {places.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
                <button type="button" className="mt-main" onClick={measure}>
                  <Ruler size={20} aria-hidden="true" /> قيس المسافة
                </button>
              </div>
            )}
            <span ref={end} />
          </>
        )}
      </div>

      {canAsk && view !== "direction" && (
        <label className="mt-consent">
          <input
            type="checkbox"
            checked={consent}
            disabled={consentBusy}
            onChange={(e) => changeConsent(e.target.checked)}
          />
          أوافق على إرسال سؤالي للمعلم الذكي، من غير اسمي. (تقدر تلغي العلامة في أي وقت.)
        </label>
      )}
      <form
        hidden={view === "direction"}
        className="mt-type"
        onSubmit={(e) => {
          e.preventDefault();
          const text = typed.trim();
          if (!text || thinking) return;
          setTyped("");
          // A question about what is on the map now gets its ready answer;
          // anything else goes to the lesson's smart teacher.
          const ready = seeing.find((h) => h.match?.test(text));
          if (ready) answerSeeing(ready);
          else sendChat(text);
        }}
      >
        <label className="sr-only" htmlFor="mt-question">
          اكتب سؤالك عن الدرس
        </label>
        <input id="mt-question" value={typed} maxLength={500} onChange={(e) => setTyped(e.target.value)} placeholder="اكتب سؤالك عن الدرس" />
        <button type="submit" className="mt-send" disabled={thinking || !typed.trim()}>
          إرسال <PaperPlaneRight size={18} weight="fill" mirrored aria-hidden="true" />
        </button>
      </form>
    </aside>
  );
}

// The measured line on the map, with its length at the middle.
export function MeasureLine({ map, a, b, km: length }) {
  useEffect(() => {
    if (!map.getPane("teacher-measure")) {
      map.createPane("teacher-measure");
      map.getPane("teacher-measure").style.zIndex = "650";
    }
    const group = L.layerGroup().addTo(map);
    const line = [
      [a.lat, a.lng],
      [b.lat, b.lng],
    ];
    L.polyline(line, { pane: "teacher-measure", color: "#ffffff", weight: 7, opacity: 0.9, interactive: false }).addTo(group);
    L.polyline(line, { pane: "teacher-measure", color: "#0a62d6", weight: 4, dashArray: "10 8", interactive: false }).addTo(group);
    for (const p of [a, b])
      L.circleMarker([p.lat, p.lng], { pane: "teacher-measure", radius: 7, color: "#ffffff", weight: 3, fillColor: "#0a62d6", fillOpacity: 1, interactive: false })
        .bindTooltip(p.name, { permanent: true, direction: "top", offset: [0, -8], className: "mt-map-label" })
        .addTo(group);
    L.tooltip({ permanent: true, direction: "center", className: "mt-km", pane: "teacher-measure" })
      .setLatLng([(a.lat + b.lat) / 2, (a.lng + b.lng) / 2])
      .setContent(`<bdi>${length}</bdi> كم`)
      .addTo(group);
    map.flyToBounds(line, {
      paddingTopLeft: [60, 120],
      paddingBottomRight: [window.innerWidth <= 850 ? 60 : 400, 120],
      maxZoom: 9,
      animate: !window.matchMedia("(prefers-reduced-motion: reduce)").matches,
      duration: 0.8,
    });
    return () => map.removeLayer(group);
  }, [map, a.id, b.id]);
  return null;
}

// ---------------------------------------------------------------- direction
// «تحديد الاتجاه»: two places from the lesson map, the direction from the
// first to the second worked out from their real coordinates (initial
// bearing, eight compass points), shown on the map, then a short try with the
// way back. Nothing here is graded or saved.
export const DIRECTIONS = ["شمال", "شمال شرق", "شرق", "جنوب شرق", "جنوب", "جنوب غرب", "غرب", "شمال غرب"];
export function bearing(a, b) {
  const r = (d) => (d * Math.PI) / 180;
  const y = Math.sin(r(b.lng - a.lng)) * Math.cos(r(b.lat));
  const x = Math.cos(r(a.lat)) * Math.sin(r(b.lat)) - Math.sin(r(a.lat)) * Math.cos(r(b.lat)) * Math.cos(r(b.lng - a.lng));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}
export const sectorOf = (a, b) => Math.round(bearing(a, b) / 45) % 8;
const STEPS = ["اختر المكانين", "حدد الاتجاه", "شاهد على الخريطة", "جرّب بنفسك"];

function DirectionHelp({ places, from, to, setFrom, setTo, onDirection, onEnd }) {
  const [stage, setStage] = useState("pick"); // pick → shown → quiz
  const [answer, setAnswer] = useState(null);
  const a = places.find((p) => p.id === from);
  const b = places.find((p) => p.id === to);
  const ready = a && b && a.id !== b.id;
  const sector = ready ? sectorOf(a, b) : 0;
  const back = (sector + 4) % 8;
  const options = ready
    ? (() => {
        const list = [back, sector, (back + 6) % 8];
        const turn = (a.id.length + b.id.length) % 3; // a fixed, pair-dependent order
        return [...list.slice(turn), ...list.slice(0, turn)];
      })()
    : [];
  const step = stage === "quiz" ? 3 : stage === "shown" ? 2 : ready ? 1 : 0;

  // The two places glow on the map as soon as both are chosen.
  useEffect(() => {
    setStage("pick");
    setAnswer(null);
    onDirection(ready ? { a, b, mode: "picked", sector } : null);
  }, [from, to]);

  const explain = ready ? `تقع ${b.name} ${DIRECTIONS[sector]} ${a.name}. لاحظ اتجاه السهم على الخريطة.` : "";
  const show = () => {
    play("select");
    setStage("shown");
    onDirection({ a, b, mode: "arrow", sector });
  };
  const tryIt = () => {
    play("select");
    narrator.stop();
    setAnswer(null);
    setStage("quiz");
    onDirection({ a, b, mode: "quiz", sector });
  };
  const pick = (s) => {
    setAnswer(s);
    if (s === back) {
      play("correct");
      onDirection({ a: b, b: a, mode: "arrow", sector: back, quiet: true });
    } else play("wrong");
  };
  const again = () => {
    play("select");
    setFrom("");
    setTo("");
  };

  return (
    <section className="mt-dir" aria-labelledby="mt-dir-title">
      <h3 id="mt-dir-title">
        <Compass size={22} weight="duotone" aria-hidden="true" /> تحديد الاتجاه
      </h3>
      <ol className="mt-dir-steps" aria-label="الخطوات">
        {STEPS.map((t, i) => (
          <li key={t} className={i === step ? "is-on" : i < step ? "is-past" : ""} aria-current={i === step ? "step" : undefined}>
            <b>{i + 1}</b> {t}
          </li>
        ))}
      </ol>

      {stage === "pick" && (
        <>
          <p className="mt-dir-note">{ready ? "تم اختيار المكانين. اضغط على الزر لتحديد الاتجاه بينهما." : "اختر نقطتي البداية والنهاية لتتعرف على الاتجاه بينهما."}</p>
          <label className="mt-dir-field">
            <span>من</span>
            <select value={from} onChange={(e) => setFrom(e.target.value)}>
              <option value="">اختر نقطة البداية…</option>
              {places.map((p) => (
                <option key={p.id} value={p.id} disabled={p.id === to}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label className="mt-dir-field">
            <span>إلى</span>
            <select value={to} onChange={(e) => setTo(e.target.value)}>
              <option value="">اختر نقطة النهاية…</option>
              {places.map((p) => (
                <option key={p.id} value={p.id} disabled={p.id === from}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <button type="button" className="mt-main" disabled={!ready} onClick={show}>
            <Compass size={20} aria-hidden="true" /> حدد الاتجاه
          </button>
          <p className="mt-dir-tip">
            <Lightbulb size={18} weight="fill" aria-hidden="true" /> مثال: من القاهرة إلى الواحات البحرية.
          </p>
        </>
      )}

      {stage === "shown" && (
        <>
          <p className="mt-dir-badge">
            الاتجاه: <b>{DIRECTIONS[sector]}</b>
          </p>
          <p className="mt-dir-say">{explain}</p>
          <div className="mt-dir-row">
            <button type="button" className="mt-soft" onClick={() => narrator.speak(explain)}>
              <SpeakerHigh size={20} aria-hidden="true" /> استمع
            </button>
            <button type="button" className="mt-main" onClick={tryIt}>
              <Play size={18} weight="fill" aria-hidden="true" /> جرّب بنفسك
            </button>
          </div>
        </>
      )}

      {stage === "quiz" && (
        <>
          <p className="mt-dir-say">
            إذا كنت في {b.name} وأردت الذهاب إلى {a.name}، فما الاتجاه؟
          </p>
          <div className="mt-dir-options" role="group" aria-label="اختر الاتجاه">
            {options.map((s) => {
              const mine = answer === s;
              const right = s === back;
              return (
                <button
                  key={s}
                  type="button"
                  className={mine ? (right ? "is-right" : "is-wrong") : ""}
                  aria-pressed={mine}
                  disabled={answer === back && !mine}
                  onClick={() => answer !== back && pick(s)}
                >
                  {mine && (right ? <CheckCircle size={20} weight="fill" aria-hidden="true" /> : <XCircle size={20} weight="fill" aria-hidden="true" />)}
                  {DIRECTIONS[s]}
                </button>
              );
            })}
          </div>
          {answer != null && (
            <p className={`mt-dir-feedback ${answer === back ? "is-right" : "is-wrong"}`} role="status">
              {answer === back
                ? `أحسنت! تقع ${a.name} ${DIRECTIONS[back]} ${b.name}.`
                : `لاحظ موقع ${a.name} بالنسبة لـ${b.name}، واستعن بالبوصلة لتحديد الاتجاه.`}
            </p>
          )}
          <div className="mt-dir-row">
            <button type="button" className="mt-soft" onClick={again}>
              اختيار موقعين آخرين
            </button>
            <button type="button" className="mt-main" onClick={onEnd}>
              إنهاء
            </button>
          </div>
        </>
      )}
    </section>
  );
}

// On the map: the two places glow with their names; then an arrow that moves
// from the first to the second with the direction beside it, the other
// symbols dimmed, and a small eight-point compass (bottom left; north is
// always up on this map).
export function DirectionLayer({ map, a, b, mode, sector, quiet }) {
  useEffect(() => {
    if (!map.getPane("teacher-direction")) {
      map.createPane("teacher-direction");
      map.getPane("teacher-direction").style.zIndex = "655";
    }
    const pane = "teacher-direction";
    const group = L.layerGroup().addTo(map);
    const line = [
      [a.lat, a.lng],
      [b.lat, b.lng],
    ];
    for (const p of [a, b])
      L.circleMarker([p.lat, p.lng], { pane, radius: 11, color: "#ffe066", weight: 5, fillColor: "#1d63d8", fillOpacity: 1, interactive: false, className: "mt-dir-glow" })
        .bindTooltip(p.name, { permanent: true, direction: "top", offset: [0, -12], className: "mt-map-label" })
        .addTo(group);
    if (mode === "picked")
      L.polyline(line, { pane, color: "#ffffff", weight: 3, dashArray: "2 8", lineCap: "round", interactive: false }).addTo(group);
    if (mode === "arrow") {
      L.polyline(line, { pane, color: "#ffffff", weight: 8, opacity: 0.85, interactive: false }).addTo(group);
      L.polyline(line, { pane, color: "#1d63d8", weight: 5, dashArray: "14 10", interactive: false, className: "mt-dir-run" }).addTo(group);
      const pa = map.latLngToLayerPoint(line[0]);
      const pb = map.latLngToLayerPoint(line[1]);
      const deg = (Math.atan2(pb.y - pa.y, pb.x - pa.x) * 180) / Math.PI;
      // The head just before the end, so the place's own marker stays clear.
      const near = [a.lat + (b.lat - a.lat) * 0.9, a.lng + (b.lng - a.lng) * 0.9];
      L.marker(near, {
        pane,
        zIndexOffset: 1000,
        interactive: false,
        keyboard: false,
        icon: L.divIcon({
          className: "mt-dir-head",
          html: `<span style="transform:rotate(${deg}deg)"><svg viewBox="0 0 24 24" width="34" height="34"><path d="M2 5 L22 12 L2 19 L7 12z" fill="#1d63d8" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg></span>`,
          iconSize: [34, 34],
          iconAnchor: [17, 17],
        }),
      }).addTo(group);
      if (!quiet)
        L.tooltip({ permanent: true, direction: "center", className: "mt-dir-label", pane })
          .setLatLng([(a.lat + b.lat) / 2, (a.lng + b.lng) / 2])
          .setContent(DIRECTIONS[sector])
          .addTo(group);
    }
    const box = map.getContainer();
    box.classList.toggle("mt-dir-dim", mode !== "picked");
    map.flyToBounds(line, {
      paddingTopLeft: [window.innerWidth <= 850 ? 40 : 210, 120],
      paddingBottomRight: [window.innerWidth <= 850 ? 40 : 440, window.innerWidth <= 850 ? 280 : 150],
      maxZoom: 8,
      animate: !window.matchMedia("(prefers-reduced-motion: reduce)").matches,
      duration: 0.8,
    });
    return () => {
      map.removeLayer(group);
      box.classList.remove("mt-dir-dim");
    };
  }, [map, a.id, b.id, mode, quiet]);
  if (mode === "picked") return null;
  const highlight = mode === "arrow" ? sector : null;
  return <DirectionCompass highlight={highlight} />;
}

export function DirectionCompass({ highlight }) {
  return (
    <div className="mt-compass" aria-hidden="true">
      <svg viewBox="-60 -60 120 120">
        {DIRECTIONS.map((d, i) => {
          const ang = ((i * 45 - 90) * Math.PI) / 180;
          const long = i % 2 === 0;
          const r = long ? 34 : 24;
          const x = Math.cos(ang) * r;
          const y = Math.sin(ang) * r;
          const px = Math.cos(ang + Math.PI / 2) * (long ? 7 : 5);
          const py = Math.sin(ang + Math.PI / 2) * (long ? 7 : 5);
          return <path key={d} d={`M${x} ${y} L${px} ${py} L${-px} ${-py}z`} className={i === highlight ? "is-on" : long ? "is-main" : ""} />;
        })}
        <circle r="4" fill="#fff" stroke="#0b2a5b" strokeWidth="1.5" />
      </svg>
      {DIRECTIONS.map((d, i) => (
        <span key={d} className={`mt-compass-${i} ${i === highlight ? "is-on" : ""} ${i % 2 ? "is-sub" : ""}`}>
          {d}
        </span>
      ))}
    </div>
  );
}

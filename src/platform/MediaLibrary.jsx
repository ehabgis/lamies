import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  UploadSimple,
  MagnifyingGlass,
  Image as ImageIcon,
  FilmStrip,
  MusicNotes,
  FilePdf,
  PencilSimple,
  Trash,
  Copy,
  CheckCircle,
  WarningCircle,
  ArrowsClockwise,
  X,
  HardDrives,
  LinkSimple,
} from "phosphor-react";
import { api } from "./api";
import Modal from "./Modal";
import {
  KINDS,
  KIND_LABEL,
  ACCEPT_ATTR,
  formatBytes,
  fileProblem,
  lighterImage,
  uploadWithProgress,
} from "./mediaTools";
import "./account.css";
import "./media-library.css";

// The media library (V5.1.5). Every rule is the server's: who may upload, the
// real type and size of each file, the storage ceiling, and that a file a
// lesson uses cannot be deleted. This screen helps and explains.
const KIND_ICON = { image: ImageIcon, video: FilmStrip, audio: MusicNotes, pdf: FilePdf };
const STORAGE_NAME = { r2: "Cloudflare R2 (تخزين دائم)", supabase: "Supabase Storage المجاني (تخزين دائم)", local: "قرص الخادم", off: "غير متاح" };
const OFF_REASON = {
  r2_config: "إعداد R2 على الخادم غير مكتمل؛ أضف المتغيرات المطلوبة في Render ثم أعد النشر.",
  supabase_config: "إعداد Supabase على الخادم غير مكتمل؛ أضف SUPABASE_URL وSUPABASE_SERVICE_ROLE_KEY في Render ثم أعد النشر.",
  no_lasting_storage: "لا يوجد تخزين دائم بعد؛ الملفات على قرص Render المؤقت كانت ستضيع بعد إعادة التشغيل.",
  ephemeral: "الرفع متوقف بإعداد الخادم (UPLOAD_STORAGE=ephemeral).",
};
const fmtDate = (v) => {
  if (!v) return "—";
  const d = new Date(typeof v === "number" ? v : String(v).replace(" ", "T") + (/[zZ+]/.test(String(v).slice(10)) ? "" : "Z"));
  return Number.isNaN(d.getTime()) ? "—" : new Intl.DateTimeFormat("ar-EG", { dateStyle: "medium" }).format(d);
};

// Units and lessons, to file each medium under its place in the curriculum.
function usePlaces() {
  const [places, setPlaces] = useState({ units: [], lessons: [] });
  useEffect(() => {
    let live = true;
    api("/api/admin/nodes")
      .then((d) => {
        if (!live) return;
        const nodes = d.nodes || [];
        const title = new Map(nodes.map((n) => [n.id, n.title]));
        const units = nodes.filter((n) => n.kind === "unit").sort((a, b) => (a.order || 0) - (b.order || 0));
        const lessons = nodes
          .filter((n) => n.kind === "lesson")
          .sort((a, b) => (a.order || 0) - (b.order || 0))
          .map((n) => ({ ...n, label: `${n.title}${title.get(n.parentId) ? ` — ${title.get(n.parentId)}` : ""}` }));
        setPlaces({ units, lessons });
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  return places;
}

function StorageMeter({ storage }) {
  if (!storage) return null;
  const pct = Math.min(100, (storage.bytes / storage.limits.stopBytes) * 100);
  const levelText = {
    ok: "ضمن الحدود",
    warn: "تنبيه: اقتربت المساحة من الحد الاحترازي",
    warn2: "تنبيه ثانٍ: المساحة قريبة جدًا من إيقاف الرفع",
    stopped: "توقف الرفع الجديد: بلغت المساحة الحد الاحترازي",
  }[storage.level];
  const m = storage.month;
  return (
    <section className="ml-storage" aria-labelledby="ml-storage-title" data-level={storage.level}>
      <div className="ml-storage-head">
        <HardDrives size={22} aria-hidden="true" />
        <h3 id="ml-storage-title">مساحة التخزين</h3>
        <span className="ml-driver">{STORAGE_NAME[storage.driver] || storage.driver}</span>
      </div>
      <div className="ml-meter" role="meter" aria-valuemin={0} aria-valuemax={storage.limits.stopBytes} aria-valuenow={storage.bytes} aria-valuetext={`${formatBytes(storage.bytes)} من ${formatBytes(storage.limits.stopBytes)}`} aria-label="المساحة المستخدمة">
        <span style={{ width: `${pct}%` }} />
        <i style={{ insetInlineStart: `${(storage.limits.warnBytes / storage.limits.stopBytes) * 100}%` }} aria-hidden="true" />
        <i style={{ insetInlineStart: `${(storage.limits.warn2Bytes / storage.limits.stopBytes) * 100}%` }} aria-hidden="true" />
      </div>
      <p className="ml-storage-line">
        <b>{formatBytes(storage.bytes)}</b> مستخدمة في {storage.files} ملف · يتوقف الرفع عند {formatBytes(storage.limits.stopBytes)} · <span className="ml-level">{levelText}</span>
      </p>
      {storage.driver === "r2" && (
        <p className="ml-storage-line">
          عمليات هذا الشهر: كتابة {m.classA.toLocaleString("ar-EG")} من {storage.limits.classAStop.toLocaleString("ar-EG")} · قراءة {m.classB.toLocaleString("ar-EG")} من {storage.limits.classBStop.toLocaleString("ar-EG")}
        </p>
      )}
      {storage.driver === "supabase" && storage.limits.egressStop && (
        <p className="ml-storage-line">
          نقل البيانات هذا الشهر: {formatBytes(m.bytesOut)} من {formatBytes(storage.limits.egressStop)}
          {storage.egressLevel === "stopped" ? " · توقف عرض الملفات المرفوعة حتى الشهر القادم" : storage.egressLevel === "warn" ? " · اقترب من الحد" : ""}
        </p>
      )}
      <p className="ml-note">
        {storage.driver === "supabase"
          ? "الخطة المجانية لـ Supabase بلا وسيلة دفع: ‏1 جيجابايت تخزين و5 جيجابايت نقل بيانات شهريًا. تتوقف المنصة عند 80% من كل حد، وعند التجاوز يقيّد Supabase الخدمة ولا يحتسب رسومًا. يتوقف المشروع المجاني بعد أسبوع بلا نشاط."
          : "هذه حدود احترازية داخل المنصة، وليست سقف فوترة مضمونًا لدى Cloudflare. الخطة المجانية لـ R2: ‏10 جيجابايت، ومليون عملية كتابة و10 ملايين قراءة شهريًا."}
      </p>
      {!storage.uploads && (
        <p className="acc-warn ml-off" role="status">
          <WarningCircle size={18} aria-hidden="true" /> الرفع متوقف: {OFF_REASON[storage.reason] || "التخزين غير متاح."}
        </p>
      )}
    </section>
  );
}

function PlaceSelects({ places, unitId, lessonId, onChange, idPrefix }) {
  return (
    <div className="ml-two">
      <label className="cms-field" htmlFor={`${idPrefix}-unit`}>
        <span>الوحدة</span>
        <select id={`${idPrefix}-unit`} value={unitId || ""} onChange={(e) => onChange({ unitId: e.target.value || null, lessonId })}>
          <option value="">بلا وحدة</option>
          {places.units.map((u) => (
            <option key={u.id} value={u.id}>{u.title}</option>
          ))}
        </select>
      </label>
      <label className="cms-field" htmlFor={`${idPrefix}-lesson`}>
        <span>الدرس</span>
        <select
          id={`${idPrefix}-lesson`}
          value={lessonId || ""}
          onChange={(e) => {
            const l = places.lessons.find((x) => x.id === e.target.value);
            onChange({ lessonId: e.target.value || null, unitId: l?.parentId || unitId });
          }}
        >
          <option value="">بلا درس</option>
          {places.lessons.map((l) => (
            <option key={l.id} value={l.id}>{l.label}</option>
          ))}
        </select>
      </label>
    </div>
  );
}

// Drop or choose several files; each is checked, made lighter if it is a very
// large photo, uploaded with its own progress bar, then described.
function Uploader({ storage, places, onUploaded }) {
  const [queue, setQueue] = useState([]);
  const [over, setOver] = useState(false);
  const [batch, setBatch] = useState({ unitId: null, lessonId: null, source: "", license: "" });
  const [rights, setRights] = useState(false);
  const [optimize, setOptimize] = useState(true);
  const input = useRef(null);
  const controllers = useRef(new Map());
  const id = useId();
  const disabled = !storage?.uploads || storage?.level === "stopped";
  const update = (key, patch) => setQueue((q) => q.map((it) => (it.key === key ? { ...it, ...patch } : it)));

  async function send(item) {
    const ctrl = new AbortController();
    controllers.current.set(item.key, ctrl);
    try {
      let file = item.file;
      if (optimize && file.type.startsWith("image/")) {
        update(item.key, { state: "preparing" });
        file = await lighterImage(file);
      }
      update(item.key, { state: "uploading", progress: 0, finalSize: file.size });
      const media = await uploadWithProgress(file, { signal: ctrl.signal, onProgress: (p) => update(item.key, { progress: p }) });
      // The batch's place, source and rights, then the record is complete.
      const meta = Object.fromEntries(Object.entries(batch).filter(([, v]) => v));
      const saved = Object.keys(meta).length
        ? (await api(`/api/admin/media/${media.id}`, { method: "PUT", body: meta })).media
        : media;
      update(item.key, { state: "done", progress: 1, media: saved });
      onUploaded();
    } catch (e) {
      update(item.key, { state: e.aborted ? "cancelled" : "error", error: e.message });
    } finally {
      controllers.current.delete(item.key);
    }
  }

  function add(files) {
    if (disabled) return;
    const items = [...files].map((file, i) => ({
      key: `${Date.now()}-${i}-${file.name}`,
      file,
      problem: fileProblem(file, storage?.limits?.maxBytes),
      state: "waiting",
      progress: 0,
    }));
    setQueue((q) => [...items, ...q].slice(0, 50));
  }
  async function start() {
    if (!rights) return;
    // One at a time: steady progress, and the server checks quota per file.
    for (const it of queue.filter((x) => x.state === "waiting" && !x.problem)) await send(it);
  }
  const waiting = queue.filter((x) => x.state === "waiting" && !x.problem).length;
  const busy = queue.some((x) => ["preparing", "uploading"].includes(x.state));

  return (
    <section className="ml-upload cms-panel" aria-labelledby={`${id}-title`}>
      <h3 id={`${id}-title`}>رفع ملفات جديدة</h3>
      <div
        className="ml-drop"
        data-over={over || undefined}
        data-disabled={disabled || undefined}
        onDragOver={(e) => {
          e.preventDefault();
          if (!disabled) setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          add(e.dataTransfer.files);
        }}
      >
        <UploadSimple size={34} aria-hidden="true" />
        <p>
          <b>اسحب الملفات وأفلتها هنا</b>
          <br />
          أو اخترها من جهازك. يمكن اختيار عدة ملفات معًا.
        </p>
        <button type="button" className="cms-primary" onClick={() => input.current?.click()} disabled={disabled}>
          اختيار ملفات
        </button>
        <input
          ref={input}
          type="file"
          multiple
          accept={ACCEPT_ATTR}
          className="ml-hidden-input"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(e) => {
            add(e.target.files);
            e.target.value = "";
          }}
        />
        <small>
          صور (JPG، PNG، WebP) حتى {formatBytes(storage?.limits?.maxBytes?.image)} · فيديو (MP4، WebM) حتى {formatBytes(storage?.limits?.maxBytes?.video)} · صوت (MP3، OGG) حتى {formatBytes(storage?.limits?.maxBytes?.audio)} · PDF حتى {formatBytes(storage?.limits?.maxBytes?.pdf)}
        </small>
      </div>

      {queue.length > 0 && (
        <>
          <fieldset className="ml-batch">
            <legend>بيانات الدفعة (تُضاف لكل ملف بعد رفعه، ويمكن تعديلها لاحقًا)</legend>
            <PlaceSelects places={places} unitId={batch.unitId} lessonId={batch.lessonId} idPrefix={`${id}-b`} onChange={(p) => setBatch((b) => ({ ...b, ...p }))} />
            <div className="ml-two">
              <label className="cms-field">
                <span>مصدر الوسائط</span>
                <input value={batch.source} maxLength={500} onChange={(e) => setBatch((b) => ({ ...b, source: e.target.value }))} placeholder="مثال: تصوير المعلم، Wikimedia Commons" />
              </label>
              <label className="cms-field">
                <span>حقوق الاستخدام</span>
                <input value={batch.license} maxLength={200} onChange={(e) => setBatch((b) => ({ ...b, license: e.target.value }))} placeholder="مثال: CC BY-SA 4.0، ملكية المدرسة" />
              </label>
            </div>
            <label className="cms-check">
              <input type="checkbox" checked={optimize} onChange={(e) => setOptimize(e.target.checked)} />
              تصغير الصور الكبيرة جدًا (أكثر من 2560 بكسل أو 2 م.ب) مع الحفاظ على وضوحها، وحذف بيانات الكاميرا المخفية
            </label>
            <label className="cms-check ml-rights">
              <input type="checkbox" checked={rights} onChange={(e) => setRights(e.target.checked)} />
              أؤكد أن الملفات تعليمية، ولا تحتوي على صور طلاب أو بيانات شخصية، ولدينا حق استخدامها.
            </label>
          </fieldset>
          <ul className="ml-queue" aria-label="قائمة الرفع">
            {queue.map((it) => (
              <li key={it.key} data-state={it.problem ? "error" : it.state}>
                <span className="ml-q-name" dir="auto">{it.file.name}</span>
                <span className="ml-q-size">{formatBytes(it.finalSize || it.file.size)}</span>
                {it.problem ? (
                  <span className="ml-q-msg">{it.problem}</span>
                ) : it.state === "done" ? (
                  <span className="ml-q-msg ml-ok"><CheckCircle size={18} aria-hidden="true" /> تم الرفع</span>
                ) : it.state === "error" || it.state === "cancelled" ? (
                  <span className="ml-q-msg">{it.error}</span>
                ) : it.state === "preparing" ? (
                  <span className="ml-q-msg">جارٍ تجهيز الصورة…</span>
                ) : it.state === "uploading" ? (
                  <progress max={1} value={it.progress} aria-label={`تقدم رفع ${it.file.name}`}>{Math.round(it.progress * 100)}%</progress>
                ) : (
                  <span className="ml-q-msg">في الانتظار</span>
                )}
                {it.state === "uploading" ? (
                  <button type="button" className="ml-icon" aria-label={`إلغاء رفع ${it.file.name}`} onClick={() => controllers.current.get(it.key)?.abort()}>
                    <X size={18} />
                  </button>
                ) : it.state !== "preparing" ? (
                  <button type="button" className="ml-icon" aria-label={`إزالة ${it.file.name} من القائمة`} onClick={() => setQueue((q) => q.filter((x) => x.key !== it.key))}>
                    <X size={18} />
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
          <div className="acc-actions">
            <button type="button" className="cms-primary" onClick={start} disabled={!waiting || !rights || busy || disabled}>
              <UploadSimple size={18} aria-hidden="true" /> {busy ? "جارٍ الرفع…" : waiting ? `رفع الملفات (${waiting})` : "رفع الملفات"}
            </button>
            <button type="button" onClick={() => setQueue((q) => q.filter((x) => ["uploading", "preparing"].includes(x.state)))} disabled={busy}>
              مسح القائمة
            </button>
          </div>
          {!rights && waiting > 0 && <p className="cms-help">أكّد حقوق الاستخدام أولًا لتفعيل الرفع.</p>}
        </>
      )}
    </section>
  );
}

function Preview({ media, large = false }) {
  const Icon = KIND_ICON[media.kind] || FilePdf;
  if (media.kind === "image")
    return <img className="ml-thumb" src={media.url} alt={media.alt || ""} loading="lazy" decoding="async" />;
  if (large && media.kind === "video")
    return <video className="ml-thumb" src={media.url} controls preload="metadata" />;
  if (large && media.kind === "audio")
    return <audio src={media.url} controls preload="none" className="ml-audio" />;
  return (
    <span className="ml-thumb ml-thumb-icon" aria-hidden="true">
      <Icon size={large ? 56 : 40} weight="duotone" />
    </span>
  );
}

function EditDialog({ media, places, onClose, onSaved }) {
  const [form, setForm] = useState({
    title: media.title,
    description: media.description,
    alt: media.alt,
    source: media.source,
    license: media.license,
    unitId: media.unitId,
    lessonId: media.lessonId,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  async function save(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const r = await api(`/api/admin/media/${media.id}`, { method: "PUT", body: form });
      onSaved(r.media);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal className="acc-modal ml-modal" title="بيانات الملف" onClose={onClose}>
      <form className="ml-edit" onSubmit={save} aria-busy={busy}>
        <div className="ml-edit-preview">
          <Preview media={media} large />
          <small dir="auto">{media.name} · {formatBytes(media.size)} · {KIND_LABEL[media.kind]}</small>
        </div>
        <label className="cms-field">
          <span>الاسم الظاهر</span>
          <input value={form.title} maxLength={160} onChange={set("title")} required />
        </label>
        {media.kind === "image" && (
          <label className="cms-field">
            <span>النص البديل (Alt) — وصف الصورة لمن لا يراها</span>
            <input value={form.alt} maxLength={300} onChange={set("alt")} placeholder="مثال: منجم السكري المكشوف في الصحراء الشرقية" />
          </label>
        )}
        <label className="cms-field">
          <span>الوصف</span>
          <textarea value={form.description} maxLength={1000} rows={3} onChange={set("description")} />
        </label>
        <div className="ml-two">
          <label className="cms-field">
            <span>المصدر</span>
            <input value={form.source} maxLength={500} onChange={set("source")} />
          </label>
          <label className="cms-field">
            <span>حقوق الاستخدام</span>
            <input value={form.license} maxLength={200} onChange={set("license")} />
          </label>
        </div>
        <PlaceSelects places={places} unitId={form.unitId} lessonId={form.lessonId} idPrefix={`ml-e-${media.id}`} onChange={(p) => setForm((f) => ({ ...f, ...p }))} />
        {media.usedIn.length > 0 && (
          <p className="cms-help">مستخدم في: {media.usedIn.map((n) => n.title).join("، ")}</p>
        )}
        {error && <p className="acc-error" role="alert">{error}</p>}
        <div className="acc-actions">
          <button type="submit" className="acc-primary" disabled={busy}>{busy ? "جارٍ الحفظ…" : "حفظ البيانات"}</button>
          <button type="button" className="acc-secondary" onClick={onClose}>إلغاء</button>
        </div>
      </form>
    </Modal>
  );
}

function DeleteDialog({ media, onClose, onDeleted }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const used = media.usedIn.length > 0;
  async function remove() {
    setBusy(true);
    setError("");
    try {
      await api(`/api/admin/media/${media.id}`, { method: "DELETE", body: { confirm: true } });
      onDeleted(media.id);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }
  return (
    <Modal className="acc-modal" title={used ? "لا يمكن حذف هذا الملف" : `حذف «${media.title || media.name}»؟`} onClose={onClose}>
      {used ? (
        <>
          <p>هذا الملف مستخدم في:</p>
          <ul>{media.usedIn.map((n) => <li key={n.id}>{n.title} ({n.status === "published" ? "منشور" : "مسودة"})</li>)}</ul>
          <p className="cms-help">أزل رابطه من محتوى هذه الدروس أولًا، أو استبدله بملف آخر، ثم احذفه.</p>
          <div className="acc-actions">
            <button type="button" className="acc-secondary" onClick={onClose} autoFocus>حسنًا</button>
          </div>
        </>
      ) : (
        <>
          <p>سيُحذف الملف من التخزين نهائيًا، ولا يمكن التراجع. لا يستخدمه أي درس الآن.</p>
          {error && <p className="acc-error" role="alert">{error}</p>}
          <div className="acc-actions">
            <button type="button" className="acc-primary is-danger" onClick={remove} disabled={busy}>
              <Trash size={18} aria-hidden="true" /> {busy ? "جارٍ الحذف…" : "حذف نهائيًا"}
            </button>
            <button type="button" className="acc-secondary" onClick={onClose} autoFocus>إلغاء</button>
          </div>
        </>
      )}
    </Modal>
  );
}

export default function MediaLibrary() {
  const [items, setItems] = useState([]);
  const [storage, setStorage] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [q, setQ] = useState("");
  const [kind, setKind] = useState("");
  const [lesson, setLesson] = useState("");
  const [usage, setUsage] = useState("");
  const [editing, setEditing] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const [copied, setCopied] = useState("");
  const places = usePlaces();
  const filterId = useId();

  const load = useCallback(async () => {
    try {
      const r = await api("/api/admin/media");
      setItems(r.media || []);
      setStorage(r.storage || null);
      setError("");
    } catch (e) {
      setError(e.message);
    } finally {
      setLoaded(true);
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return items.filter(
      (m) =>
        (!kind || m.kind === kind) &&
        (!lesson || m.lessonId === lesson) &&
        (!usage || (usage === "used" ? m.usedIn.length > 0 : m.usedIn.length === 0)) &&
        (!t || [m.title, m.name, m.description, m.alt, m.source].some((x) => (x || "").toLowerCase().includes(t))),
    );
  }, [items, q, kind, lesson, usage]);
  const lessonTitle = (id) => places.lessons.find((l) => l.id === id)?.title;

  async function copy(m) {
    try {
      await navigator.clipboard.writeText(m.url);
      setCopied(m.id);
      setTimeout(() => setCopied(""), 2000);
    } catch {
      setCopied("");
    }
  }

  return (
    <section className="ml" aria-labelledby="ml-title">
      <div className="ml-head">
        <div>
          <h2 id="ml-title">مكتبة الوسائط</h2>
          <p className="cms-help">
            صور وفيديوهات وأصوات ومستندات الدروس في مكان واحد. الملفات خاصة: يراها الطالب فقط عبر درس منشور في صفه. انسخ رابط الملف وضعه في أي درس لإعادة استخدامه.
          </p>
        </div>
        <button type="button" onClick={load}>
          <ArrowsClockwise size={18} aria-hidden="true" /> تحديث
        </button>
      </div>
      {error && <div role="alert" className="cms-alert">{error}</div>}
      <div className="ml-top">
        <StorageMeter storage={storage} />
        <Uploader storage={storage} places={places} onUploaded={load} />
      </div>

      <div className="ml-filters" role="search" aria-label="البحث في الوسائط">
        <label className="ml-search" htmlFor={`${filterId}-q`}>
          <span className="sr-only">بحث</span>
          <MagnifyingGlass size={18} aria-hidden="true" />
          <input id={`${filterId}-q`} type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="ابحث بالاسم أو الوصف أو المصدر" />
        </label>
        <label className="ml-select">
          <span>الدرس</span>
          <select value={lesson} onChange={(e) => setLesson(e.target.value)}>
            <option value="">كل الدروس</option>
            {places.lessons.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
          </select>
        </label>
        <label className="ml-select">
          <span>الاستخدام</span>
          <select value={usage} onChange={(e) => setUsage(e.target.value)}>
            <option value="">الكل</option>
            <option value="used">مستخدم في درس</option>
            <option value="unused">غير مستخدم</option>
          </select>
        </label>
      </div>
      <div className="ml-kinds" role="group" aria-label="نوع الملف">
        {[["", "الكل"], ...KINDS].map(([k, label]) => (
          <button key={k || "all"} type="button" aria-pressed={kind === k} onClick={() => setKind(k)}>
            {label} <span className="ml-count">{k ? items.filter((m) => m.kind === k).length : items.length}</span>
          </button>
        ))}
      </div>

      <p className="sr-only" role="status">{loaded ? `${shown.length} ملف` : "جارٍ التحميل"}</p>
      {!loaded ? (
        <p className="cms-help">جارٍ تحميل المكتبة…</p>
      ) : shown.length === 0 ? (
        <div className="ml-empty">
          <ImageIcon size={40} aria-hidden="true" />
          <p>{items.length ? "لا توجد ملفات تطابق البحث." : "لم تُرفع أي ملفات بعد."}</p>
          {items.length > 0 && (
            <button type="button" onClick={() => { setQ(""); setKind(""); setLesson(""); setUsage(""); }}>إظهار كل الملفات</button>
          )}
        </div>
      ) : (
        <ul className="ml-grid">
          {shown.map((m) => {
            const Icon = KIND_ICON[m.kind] || FilePdf;
            return (
              <li key={m.id} className="ml-card">
                <div className="ml-card-media">
                  <Preview media={m} />
                  <span className="ml-kind"><Icon size={14} aria-hidden="true" /> {KIND_LABEL[m.kind]}</span>
                </div>
                <div className="ml-card-body">
                  <h3 dir="auto">{m.title || m.name}</h3>
                  <p className="ml-meta">
                    {formatBytes(m.size)} · {fmtDate(m.createdAt)}
                    {m.lessonId && lessonTitle(m.lessonId) ? ` · ${lessonTitle(m.lessonId)}` : ""}
                  </p>
                  <p className="ml-tags">
                    {m.usedIn.length ? (
                      <span className="ml-tag is-used"><LinkSimple size={14} aria-hidden="true" /> مستخدم في {m.usedIn.length}</span>
                    ) : (
                      <span className="ml-tag">غير مستخدم</span>
                    )}
                    {m.kind === "image" && !m.alt && <span className="ml-tag is-warn">بلا نص بديل</span>}
                    {!m.license && <span className="ml-tag is-warn">الحقوق غير مسجّلة</span>}
                  </p>
                </div>
                <div className="ml-card-actions">
                  <button type="button" onClick={() => setEditing(m)} aria-label={`تعديل بيانات ${m.title || m.name}`}>
                    <PencilSimple size={18} aria-hidden="true" /> تعديل
                  </button>
                  <button type="button" onClick={() => copy(m)} aria-label={`نسخ رابط ${m.title || m.name}`}>
                    {copied === m.id ? <CheckCircle size={18} aria-hidden="true" /> : <Copy size={18} aria-hidden="true" />}
                    {copied === m.id ? "نُسخ" : "الرابط"}
                  </button>
                  <button type="button" className="ml-danger" onClick={() => setDeleting(m)} aria-label={`حذف ${m.title || m.name}`}>
                    <Trash size={18} aria-hidden="true" />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {editing && (
        <EditDialog
          media={editing}
          places={places}
          onClose={() => setEditing(null)}
          onSaved={(saved) => {
            setItems((list) => list.map((x) => (x.id === saved.id ? saved : x)));
            setEditing(null);
          }}
        />
      )}
      {deleting && (
        <DeleteDialog
          media={deleting}
          onClose={() => setDeleting(null)}
          onDeleted={() => {
            setDeleting(null);
            load();
          }}
        />
      )}
    </section>
  );
}

// Choose an existing file for a lesson field (reuse across lessons).
export function MediaPicker({ kind, onPick, onClose }) {
  const [items, setItems] = useState(null);
  const [q, setQ] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    api("/api/admin/media?kind=" + encodeURIComponent(kind))
      .then((r) => setItems(r.media || []))
      .catch((e) => setError(e.message));
  }, [kind]);
  const t = q.trim().toLowerCase();
  const shown = (items || []).filter((m) => !t || [m.title, m.name, m.description].some((x) => (x || "").toLowerCase().includes(t)));
  return (
    <Modal className="acc-modal ml-modal" title={kind === "image" ? "اختيار صورة من المكتبة" : "اختيار فيديو من المكتبة"} onClose={onClose}>
      {error && <p className="acc-error" role="alert">{error}</p>}
      <label className="ml-search">
        <span className="sr-only">بحث</span>
        <MagnifyingGlass size={18} aria-hidden="true" />
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="ابحث في المكتبة" autoFocus />
      </label>
      {items === null ? (
        <p className="cms-help">جارٍ التحميل…</p>
      ) : shown.length === 0 ? (
        <p className="cms-help">لا توجد ملفات من هذا النوع بعد. ارفعها من «مكتبة الوسائط».</p>
      ) : (
        <ul className="ml-pick">
          {shown.map((m) => (
            <li key={m.id}>
              <button type="button" onClick={() => onPick(m)}>
                <Preview media={m} />
                <span dir="auto">{m.title || m.name}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}

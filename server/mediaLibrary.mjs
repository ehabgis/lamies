// The media library (V5.1.5): upload, describe, list, serve and delete the
// photos, videos, sounds and PDFs of the lessons. Records live in the media
// table, bytes in mediaStorage.mjs (local disk or a private R2 bucket). The
// bucket is never public: every file goes through GET /api/media/:id, which
// checks who is asking. Only content administrators upload or delete.
import { randomBytes } from "node:crypto";
import { audit } from "./accounts.mjs";
import { MEDIA_TYPES, checkUpload, cleanName, clampRange, createStorage, parseRange } from "./mediaStorage.mjs";

const TEXT_LIMITS = { title: 160, description: 1000, alt: 300, source: 500, license: 200 };
const month = () => new Date().toISOString().slice(0, 7);
const kindOf = (mime) => MEDIA_TYPES[mime]?.kind || "file";
// Small files read from R2 are kept in memory for a while: fewer paid reads.
const CACHE_ITEM = 1.5 * 1024 * 1024;
const CACHE_TOTAL = 48 * 1024 * 1024;

export function createMediaLibrary({ db, config, uploadDir, fetchImpl = fetch, limits, log = console.log, timeoutMs = 30000 }) {
  const writer = createStorage(config, { uploadDir, fetchImpl, timeoutMs });
  // Old uploads stay on the local disk; they remain readable whatever the
  // upload target is.
  const stores = { local: createStorage({ driver: "local" }, { uploadDir }) };
  // Remote stores (R2 or Supabase) count their monthly operations and bytes.
  const remote = (where) => where === "r2" || where === "supabase";
  if (remote(config.driver)) stores[config.driver] = writer;

  // Operation counts per month: kept in memory and added to the database
  // every minute (and on close), so a read does not cost a database write.
  const pending = new Map();
  const count = (metric, n = 1) => pending.set(metric, (pending.get(metric) || 0) + n);
  async function flush() {
    if (!pending.size) return;
    const m = month();
    const items = [...pending];
    pending.clear();
    try {
      for (const [metric, value] of items)
        await db.run("INSERT INTO storage_usage(month,metric,value) VALUES(?,?,?) ON CONFLICT(month,metric) DO UPDATE SET value=value+excluded.value", m, metric, value);
    } catch (e) {
      for (const [metric, value] of items) count(metric, value);
      log(`[media] usage counters not saved: ${e.message}`);
    }
  }
  const timer = setInterval(() => flush().catch(() => {}), 60000);
  timer.unref?.();
  async function usage() {
    const rows = await db.all("SELECT metric,value FROM storage_usage WHERE month=?", month());
    const out = Object.fromEntries(rows.map((r) => [r.metric, Number(r.value)]));
    for (const [k, v] of pending) out[k] = (out[k] || 0) + v;
    return out;
  }

  const cache = new Map();
  let cached = 0;
  const remember = (id, buf) => {
    if (buf.length > CACHE_ITEM) return;
    cache.delete(id);
    cache.set(id, buf);
    cached += buf.length;
    while (cached > CACHE_TOTAL) {
      const [k, v] = cache.entries().next().value;
      cache.delete(k);
      cached -= v.length;
    }
  };
  const forget = (id) => {
    const v = cache.get(id);
    if (v) cached -= v.length;
    cache.delete(id);
  };

  /** What the library page shows above the files. */
  async function summary() {
    const totals = await db.get("SELECT COUNT(*) AS files, COALESCE(SUM(size),0) AS bytes FROM media");
    const ops = await usage();
    const bytes = Number(totals.bytes);
    const level = bytes >= limits.stopBytes ? "stopped" : bytes >= limits.warn2Bytes ? "warn2" : bytes >= limits.warnBytes ? "warn" : "ok";
    return {
      driver: config.driver,
      ...(config.driver === "off" ? { reason: config.reason } : {}),
      uploads: !!writer,
      files: Number(totals.files),
      bytes,
      level,
      limits: { maxBytes: limits.maxBytes, warnBytes: limits.warnBytes, warn2Bytes: limits.warn2Bytes, stopBytes: limits.stopBytes, classAStop: limits.classAStop, classBWarn: limits.classBWarn, classBStop: limits.classBStop, ...(limits.egressStop ? { egressWarn: limits.egressWarn, egressStop: limits.egressStop } : {}) },
      ...(limits.egressStop ? { egressLevel: (ops.bytes_out || 0) >= limits.egressStop ? "stopped" : (ops.bytes_out || 0) >= limits.egressWarn ? "warn" : "ok" } : {}),
      month: { name: month(), classA: ops.class_a || 0, classB: ops.class_b || 0, bytesIn: ops.bytes_in || 0, bytesOut: ops.bytes_out || 0 },
    };
  }

  async function usedIn(ids) {
    const nodes = await db.all("SELECT id,kind,title,status,content FROM nodes WHERE content LIKE '%/api/media/%'");
    const map = new Map(ids.map((id) => [id, []]));
    for (const n of nodes)
      for (const id of ids)
        if (n.content.includes(`/api/media/${id}`)) map.get(id).push({ id: n.id, kind: n.kind, title: n.title, status: n.status });
    return map;
  }

  const view = (m, used = []) => ({
    id: m.id,
    url: `/api/media/${m.id}`,
    mime: m.mime,
    kind: m.kind || kindOf(m.mime),
    size: Number(m.size),
    name: m.original_name || m.filename,
    title: m.title || "",
    description: m.description || "",
    alt: m.alt || "",
    source: m.source || "",
    license: m.license || "",
    unitId: m.unit_id || null,
    lessonId: m.lesson_id || null,
    storage: m.storage || "local",
    createdAt: m.created_at,
    updatedAt: m.updated_at || null,
    usedIn: used,
  });

  async function readBody(req, cap) {
    const declared = Number(req.headers["content-length"]);
    if (Number.isFinite(declared) && declared > cap) throw Object.assign(new Error("الملف أكبر من الحد المسموح لهذا النوع."), { status: 413, reason: "size" });
    const chunks = [];
    let size = 0;
    for await (const c of req) {
      size += c.length;
      if (size > cap) throw Object.assign(new Error("الملف أكبر من الحد المسموح لهذا النوع."), { status: 413, reason: "size" });
      chunks.push(c);
    }
    return Buffer.concat(chunks);
  }

  async function checkPlace(q, unitId, lessonId) {
    for (const [id, kind] of [[unitId, "unit"], [lessonId, "lesson"]]) {
      if (id == null || id === "") continue;
      if (typeof id !== "string" || !(await q.get("SELECT 1 AS ok FROM nodes WHERE id=? AND kind=?", id, kind)))
        throw Object.assign(new Error(kind === "unit" ? "الوحدة غير موجودة" : "الدرس غير موجود"), { status: 400 });
    }
  }

  function cleanText(input) {
    const out = {};
    for (const [k, max] of Object.entries(TEXT_LIMITS)) {
      if (input[k] === undefined) continue;
      if (typeof input[k] !== "string" || input[k].length > max)
        throw Object.assign(new Error(`النص في الحقل ${k} غير صالح أو أطول من ${max} حرفًا`), { status: 400 });
      out[k] = input[k].replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim();
    }
    return out;
  }

  async function upload({ req, user }) {
    if (!writer)
      throw Object.assign(new Error(config.reason === "r2_config"
        ? "التخزين الدائم (R2) غير مكتمل الإعداد على الخادم، فالرفع متوقف. لم يُحفظ شيء."
        : config.reason === "supabase_config"
        ? "التخزين الدائم (Supabase) غير مكتمل الإعداد على الخادم، فالرفع متوقف. لم يُحفظ شيء."
        : "رفع الملفات متوقف مؤقتًا حتى يتوفر تخزين دائم للوسائط، حتى لا يضيع الملف بعد إعادة تشغيل الخادم. وسائط الدروس المضمّنة تعمل كما هي."), { status: 409, reason: "uploads" });
    const mime = String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
    const type = MEDIA_TYPES[mime];
    if (!type) throw Object.assign(new Error("نوع الملف غير مسموح. المسموح: صور JPG وPNG وWebP، وفيديو MP4 وWebM، وصوت MP3 وOGG، ومستندات PDF."), { status: 415, reason: "file" });
    const s = await summary();
    const incoming = Number(req.headers["content-length"]) || 0;
    if (s.bytes + incoming >= limits.stopBytes)
      throw Object.assign(new Error("بلغت مساحة الوسائط الحد الاحترازي، فتوقف الرفع الجديد. احذف ملفات غير مستخدمة أو راجع الإعدادات."), { status: 507, reason: "quota" });
    if (config.driver === "r2" && s.month.classA >= limits.classAStop)
      throw Object.assign(new Error("بلغت عمليات الكتابة هذا الشهر الحد الاحترازي للخطة المجانية، فتوقف الرفع حتى الشهر القادم."), { status: 507, reason: "quota" });
    const bytes = await readBody(req, limits.maxBytes[type.kind]);
    const name = cleanName(req.headers["x-filename"] || "");
    const { kind, ext } = checkUpload({ mime, name, bytes, limits });
    if (s.bytes + bytes.length >= limits.stopBytes)
      throw Object.assign(new Error("بلغت مساحة الوسائط الحد الاحترازي، فتوقف الرفع الجديد."), { status: 507, reason: "quota" });
    const id = randomBytes(12).toString("hex");
    const d = new Date();
    const key = remote(config.driver) ? `media/${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, "0")}/${id}.${ext}` : `${id}.${ext}`;
    try {
      await writer.put(key, bytes, mime);
    } catch (e) {
      log(`[media] upload not stored: ${e.message}`);
      throw Object.assign(new Error("تعذّر حفظ الملف في التخزين الآن. لم يُسجَّل شيء؛ حاول مرة أخرى بعد قليل."), { status: 502, reason: "storage" });
    }
    if (remote(config.driver)) {
      count("class_a");
      count("bytes_in", bytes.length);
    }
    const title = name.replace(/\.[a-z0-9]{2,5}$/i, "").slice(0, TEXT_LIMITS.title);
    try {
      await db.transaction(async (tx) => {
        await tx.run(
          "INSERT INTO media(id,filename,mime,size,owner_id,original_name,title,kind,storage,storage_key,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
          id, `${id}.${ext}`, mime, bytes.length, user.id, name || null, title || null, kind, writer.name, key, Date.now(),
        );
        await audit(tx, { actorId: user.id, action: "media_upload", targetId: id, details: { kind, size: bytes.length, storage: writer.name } });
      });
    } catch (e) {
      // No record: take the stored file back so nothing is left orphaned.
      await writer.delete(key).catch(() => {});
      throw e;
    }
    const row = await db.get("SELECT * FROM media WHERE id=?", id);
    return view(row);
  }

  async function update({ id, input, user }) {
    const row = await db.get("SELECT * FROM media WHERE id=?", id);
    if (!row) throw Object.assign(new Error("الملف غير موجود"), { status: 404 });
    const text = cleanText(input);
    const place = {};
    if (input.unitId !== undefined) place.unit_id = input.unitId || null;
    if (input.lessonId !== undefined) place.lesson_id = input.lessonId || null;
    await checkPlace(db, place.unit_id, place.lesson_id);
    const fields = { ...text, ...place };
    const cols = Object.keys(fields);
    if (!cols.length) return view(row);
    await db.transaction(async (tx) => {
      await tx.run(`UPDATE media SET ${cols.map((c) => `${c}=?`).join(",")},updated_at=? WHERE id=?`, ...cols.map((c) => fields[c]), Date.now(), id);
      await audit(tx, { actorId: user.id, action: "media_update", targetId: id, details: { fields: Object.keys(fields) } });
    });
    const used = await usedIn([id]);
    return view(await db.get("SELECT * FROM media WHERE id=?", id), used.get(id));
  }

  async function remove({ id, input, user }) {
    if (input.confirm !== true) throw Object.assign(new Error("أكّد الحذف أولًا"), { status: 400 });
    const row = await db.get("SELECT * FROM media WHERE id=?", id);
    if (!row) throw Object.assign(new Error("الملف غير موجود"), { status: 404 });
    const used = (await usedIn([id])).get(id);
    if (used.length)
      throw Object.assign(new Error(`لا يمكن حذف ملف مستخدم في ${used.map((n) => `«${n.title}»`).join("، ")}. أزل الرابط من المحتوى أولًا.`), { status: 409, reason: "in_use", usedIn: used });
    const store = stores[row.storage || "local"];
    if (!store) throw Object.assign(new Error("مكان تخزين هذا الملف غير متاح الآن، فلم يُحذف شيء."), { status: 503, reason: "storage" });
    try {
      await store.delete(row.storage_key || row.filename);
    } catch (e) {
      log(`[media] delete not done: ${e.message}`);
      throw Object.assign(new Error("تعذّر حذف الملف من التخزين الآن. لم يُحذف شيء؛ حاول لاحقًا."), { status: 502, reason: "storage" });
    }
    if (remote(row.storage || "local")) count("class_a");
    forget(id);
    await db.transaction(async (tx) => {
      await tx.run("DELETE FROM media WHERE id=?", id);
      await audit(tx, { actorId: user.id, action: "media_delete", targetId: id, details: { kind: row.kind || kindOf(row.mime), size: Number(row.size), storage: row.storage || "local" } });
    });
  }

  async function list(query) {
    const rows = await db.all("SELECT * FROM media ORDER BY created_at DESC, rowid DESC LIMIT 1000");
    const used = await usedIn(rows.map((r) => r.id));
    const q = String(query.get("q") || "").trim().toLowerCase();
    const kind = query.get("kind");
    const lesson = query.get("lessonId");
    const unit = query.get("unitId");
    const state = query.get("used");
    return rows
      .map((r) => view(r, used.get(r.id)))
      .filter((m) => (!kind || m.kind === kind) && (!lesson || m.lessonId === lesson) && (!unit || m.unitId === unit) &&
        (!state || (state === "used" ? m.usedIn.length > 0 : m.usedIn.length === 0)) &&
        (!q || [m.title, m.name, m.description, m.alt, m.source].some((t) => t.toLowerCase().includes(q))));
  }

  // Sends the file (all of it or one range) with safe headers.
  async function serve({ req, res, id, row }) {
    const etag = `"${id}"`;
    const headers = {
      "Content-Type": row.mime,
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Content-Disposition": `${row.mime === "application/pdf" ? "attachment" : "inline"}; filename="${row.filename}"`,
      "Accept-Ranges": "bytes",
      ETag: etag,
      // Private: the browser keeps it (fewer reads); no shared cache does.
      "Cache-Control": "private, max-age=3600",
      "Referrer-Policy": "same-origin",
    };
    if (String(req.headers["if-none-match"] || "").split(/\s*,\s*/).includes(etag)) {
      res.writeHead(304, headers);
      res.end();
      return;
    }
    const where = row.storage || "local";
    const store = stores[where];
    if (!store) throw Object.assign(new Error("هذا الملف في تخزين غير متاح الآن."), { status: 503, reason: "storage" });
    const range = parseRange(req.headers.range);
    const size = Number(row.size);
    const hit = cache.get(id);
    if (hit) {
      const [start, end] = range ? clampRange(range, hit.length) : [0, hit.length - 1];
      if (start === null) {
        res.writeHead(416, { ...headers, "Content-Range": `bytes */${hit.length}` });
        return res.end();
      }
      res.writeHead(range ? 206 : 200, { ...headers, "Content-Length": end - start + 1, ...(range ? { "Content-Range": `bytes ${start}-${end}/${hit.length}` } : {}) });
      return res.end(hit.subarray(start, end + 1));
    }
    if (remote(where)) {
      const u = await usage();
      if ((u.class_b || 0) >= limits.classBStop)
        throw Object.assign(new Error("توقف عرض الوسائط مؤقتًا لأن القراءات هذا الشهر بلغت الحد الاحترازي للخطة المجانية."), { status: 503, reason: "quota" });
      if (where === "supabase" && limits.egressStop && (u.bytes_out || 0) >= limits.egressStop)
        throw Object.assign(new Error("توقف عرض الوسائط المرفوعة مؤقتًا حتى الشهر القادم، لأن نقل البيانات هذا الشهر بلغ 80% من حد الخطة المجانية. وسائط الدروس المضمّنة تعمل كما هي."), { status: 503, reason: "quota" });
    }
    let file;
    try {
      file = await store.get(row.storage_key || row.filename, range);
    } catch (e) {
      log(`[media] read failed: ${e.message}`);
      throw Object.assign(new Error("تعذّر الوصول إلى الملف الآن. حاول بعد قليل."), { status: 502, reason: "storage" });
    }
    if (remote(where)) count("class_b");
    if (!file) throw Object.assign(new Error("الملف غير موجود في التخزين"), { status: 404 });
    if (file.unsatisfiable) {
      res.writeHead(416, { ...headers, "Content-Range": `bytes */${file.size || size}` });
      return res.end();
    }
    const length = file.end - file.start + 1;
    if (remote(where)) count("bytes_out", file.fetched || length);
    if (remote(where) && !file.partial && file.size <= CACHE_ITEM) {
      const chunks = [];
      for await (const c of file.stream) chunks.push(c);
      const buf = Buffer.concat(chunks);
      remember(id, buf);
      res.writeHead(200, { ...headers, "Content-Length": buf.length });
      return res.end(buf);
    }
    res.writeHead(file.partial ? 206 : 200, {
      ...headers,
      "Content-Length": length,
      ...(file.partial ? { "Content-Range": `bytes ${file.start}-${file.end}/${file.size}` } : {}),
    });
    file.stream.on("error", () => res.destroy()).pipe(res);
  }

  return {
    status: summary,
    upload,
    update,
    remove,
    list,
    serve,
    usedIn,
    flush,
    close: async () => {
      clearInterval(timer);
      await flush();
    },
  };
}

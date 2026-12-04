// Where uploaded media files live (V5.1.5): the local disk (development, or a
// lasting disk) or a private Cloudflare R2 bucket through its S3-compatible
// API. The database keeps the record (media table); this module keeps the
// bytes. Nothing here falls back from one place to the other.
//
// UPLOAD_STORAGE:
//   r2          → R2; needs R2_ACCOUNT_ID, R2_BUCKET_NAME, R2_ACCESS_KEY_ID,
//                 R2_SECRET_ACCESS_KEY (R2_ENDPOINT optional, e.g. the EU
//                 jurisdiction). A missing value turns uploads off; it never
//                 writes to the local disk instead.
//   supabase    → a private Supabase Storage bucket on the Free plan (V5.1.6);
//                 needs SUPABASE_URL (https://<project>.supabase.co) and
//                 SUPABASE_SECRET_KEY (a secret key sb_secret_…; the legacy
//                 service_role JWT in SUPABASE_SERVICE_ROLE_KEY also works);
//                 SUPABASE_BUCKET defaults to
//                 lamies-media. Uploads stop at 80% of the free 1 GB and
//                 serving stops at 80% of the free 5 GB monthly egress.
//   persistent  → the local UPLOAD_DIR, declared lasting.
//   ephemeral   → uploads off.
//   (unset)     → local with a local SQLite database, off with Turso.
// The keys are read from the server's environment only; they are never sent
// to the browser, logged or written to the database.
import { createHash, createHmac } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";

const MB = 1024 * 1024;
const GB = 1024 * MB;
const num = (v, d) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d);

// The files a teacher may upload, by real type. Each is checked by its first
// bytes, its extension, its size and (PDF) its contents.
export const MEDIA_TYPES = {
  "image/jpeg": { kind: "image", ext: ["jpg", "jpeg"] },
  "image/png": { kind: "image", ext: ["png"] },
  "image/webp": { kind: "image", ext: ["webp"] },
  "video/mp4": { kind: "video", ext: ["mp4", "m4v"] },
  "video/webm": { kind: "video", ext: ["webm"] },
  "audio/mpeg": { kind: "audio", ext: ["mp3"] },
  "audio/ogg": { kind: "audio", ext: ["ogg", "oga"] },
  "application/pdf": { kind: "pdf", ext: ["pdf"] },
};

// Supabase Free plan (checked 2026-12-04): 1 GB storage, 5 GB uncached
// egress a month, 50 MB per file. The app stops at 80% and can only be set
// lower, never higher.
// Counted in decimal units (1 GB = 10^9 bytes), the smaller reading.
const SUPABASE_FREE = { storage: 1e9, egress: 5e9, file: 50e6 };
const below = (v, cap) => Math.min(num(v, cap), cap);

/** Size and storage limits; MEDIA_* environment variables override them. */
export function mediaLimits(env = process.env, driver) {
  if (driver === "supabase") {
    const base = mediaLimits(env);
    const stopBytes = below(env.SUPABASE_STOP_MB && Number(env.SUPABASE_STOP_MB) * 1e6, SUPABASE_FREE.storage * 0.8);
    const egressStop = below(env.SUPABASE_EGRESS_STOP_MB && Number(env.SUPABASE_EGRESS_STOP_MB) * 1e6, SUPABASE_FREE.egress * 0.8);
    return {
      ...base,
      maxBytes: Object.fromEntries(Object.entries(base.maxBytes).map(([k, v]) => [k, Math.min(v, SUPABASE_FREE.file)])),
      warnBytes: stopBytes * 0.75,
      warn2Bytes: stopBytes * 0.875,
      stopBytes,
      egressWarn: egressStop * 0.75,
      egressStop,
    };
  }
  return {
    maxBytes: {
      image: num(env.MEDIA_MAX_IMAGE_MB, 10) * MB,
      video: num(env.MEDIA_MAX_VIDEO_MB, 50) * MB,
      audio: num(env.MEDIA_MAX_AUDIO_MB, 15) * MB,
      pdf: num(env.MEDIA_MAX_PDF_MB, 20) * MB,
    },
    // R2's free tier is 10 GB-month; the app warns and stops well before.
    warnBytes: num(env.MEDIA_WARN_GB, 6) * GB,
    warn2Bytes: num(env.MEDIA_WARN2_GB, 7) * GB,
    stopBytes: num(env.MEDIA_STOP_GB, 8) * GB,
    // Operations per calendar month (UTC). Free: 1 000 000 class A (writes,
    // deletes) and 10 000 000 class B (reads).
    classAStop: num(env.R2_MONTHLY_CLASS_A_STOP, 900000),
    classBWarn: num(env.R2_MONTHLY_CLASS_B_WARN, 8000000),
    classBStop: num(env.R2_MONTHLY_CLASS_B_STOP, 9500000),
  };
}

/** {driver: "local"|"r2"|"off", reason?, r2?} from the environment. */
export function storageConfig(env = process.env, { provider = "sqlite", uploadStorage = env.UPLOAD_STORAGE } = {}) {
  const mode = String(uploadStorage || "").trim().toLowerCase();
  if (mode === "r2") {
    const r2 = {
      accountId: (env.R2_ACCOUNT_ID || "").trim(),
      bucket: (env.R2_BUCKET_NAME || "").trim(),
      accessKeyId: (env.R2_ACCESS_KEY_ID || "").trim(),
      secretAccessKey: (env.R2_SECRET_ACCESS_KEY || "").trim(),
      endpoint: (env.R2_ENDPOINT || "").trim().replace(/\/+$/, ""),
    };
    const missing = ["accountId", "bucket", "accessKeyId", "secretAccessKey"].filter((k) => !r2[k]);
    if (missing.length) return { driver: "off", reason: "r2_config", missing };
    if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(r2.bucket)) return { driver: "off", reason: "r2_config", missing: ["bucket"] };
    if (!r2.endpoint) r2.endpoint = `https://${r2.accountId}.r2.cloudflarestorage.com`;
    return { driver: "r2", r2 };
  }
  if (mode === "supabase") {
    const sb = {
      url: (env.SUPABASE_URL || "").trim().replace(/\/+$/, ""),
      key: (env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY || "").trim(),
      bucket: (env.SUPABASE_BUCKET || "lamies-media").trim(),
    };
    const missing = ["url", "key"].filter((k) => !sb[k]);
    if (!/^https:\/\/[a-z0-9]{10,40}\.supabase\.co$/.test(sb.url) && !(env.SUPABASE_ALLOW_LOCAL === "1" && /^http:\/\/127\.0\.0\.1:\d+$/.test(sb.url)))
      if (!missing.includes("url")) missing.push("url");
    if (!/^[a-z0-9][a-z0-9_-]{1,62}$/.test(sb.bucket)) missing.push("bucket");
    if (missing.length) return { driver: "off", reason: "supabase_config", missing };
    return { driver: "supabase", supabase: sb };
  }
  if (mode === "persistent") return { driver: "local" };
  if (mode === "ephemeral") return { driver: "off", reason: "ephemeral" };
  return provider === "sqlite" ? { driver: "local" } : { driver: "off", reason: "no_lasting_storage" };
}

// ------------------------------------------------------------ file checks

const ascii = (b, from, to) => b.toString("latin1", from, to);
const SIGNATURES = {
  "image/png": (b) => b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
  "image/jpeg": (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  "image/webp": (b) => ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 12) === "WEBP",
  // ISO base media: a "ftyp" box whose brand is printable text.
  "video/mp4": (b) => ascii(b, 4, 8) === "ftyp" && /^[\x20-\x7e]{4}$/.test(ascii(b, 8, 12)),
  "video/webm": (b) => b.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])) && ascii(b, 0, 64).includes("webm"),
  "audio/mpeg": (b) => ascii(b, 0, 3) === "ID3" || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0),
  "audio/ogg": (b) => ascii(b, 0, 4) === "OggS",
  "application/pdf": (b) => ascii(b, 0, 5) === "%PDF-",
};
// Active content a lesson PDF has no reason to carry. (Compressed object
// streams can hide such names; this is a filter, not an antivirus.)
const PDF_ACTIVE = /\/(JavaScript|JS|Launch|EmbeddedFiles?|RichMedia|XFA|SubmitForm|ImportData)\b/;

/** The original name as a plain, short, safe label (never used as a path). */
export function cleanName(raw) {
  let n = String(raw || "");
  try { n = decodeURIComponent(n); } catch {}
  n = n.split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f<>:"|?*]/g, "").replace(/\s+/g, " ").trim();
  return n.slice(0, 160);
}

/**
 * Checks an upload. Returns {kind, ext} or throws {status, message, reason}.
 * `name` is the original file name (its extension must match the type).
 */
export function checkUpload({ mime, name, bytes, limits }) {
  const bad = (status, message, reason = "file") => {
    throw Object.assign(new Error(message), { status, reason });
  };
  const type = MEDIA_TYPES[mime];
  if (!type) bad(415, "نوع الملف غير مسموح. المسموح: صور JPG وPNG وWebP، وفيديو MP4 وWebM، وصوت MP3 وOGG، ومستندات PDF.");
  if (!bytes?.length) bad(400, "الملف فارغ.");
  if (bytes.length > limits.maxBytes[type.kind])
    bad(413, `الملف أكبر من الحد المسموح لهذا النوع (${Math.round(limits.maxBytes[type.kind] / MB)} ميجابايت).`, "size");
  const ext = (cleanName(name).match(/\.([a-z0-9]{2,5})$/i)?.[1] || "").toLowerCase();
  if (name && !type.ext.includes(ext)) bad(415, "امتداد الملف لا يطابق نوعه الحقيقي.");
  if (!SIGNATURES[mime](bytes)) bad(415, "محتوى الملف لا يطابق نوعه المعلن، أو الملف تالف.");
  if (mime === "application/pdf" && PDF_ACTIVE.test(bytes.toString("latin1")))
    bad(415, "ملف PDF يحتوي على محتوى نشط (برامج أو ملفات مضمّنة) غير مسموح.");
  return { kind: type.kind, ext: type.ext[0] };
}

// ------------------------------------------------------------ AWS SigV4

const sha256 = (data) => createHash("sha256").update(data).digest("hex");
const hmac = (key, data) => createHmac("sha256", key).update(data).digest();
// RFC 3986 encoding, as S3 wants it (each path segment; "/" kept).
const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());

/**
 * Signs an S3 request (Signature Version 4). Returns the headers to send:
 * the given ones plus host, x-amz-date, x-amz-content-sha256, authorization.
 */
export function signS3({ method, url, headers = {}, payloadHash, accessKeyId, secretAccessKey, region = "auto", now = new Date() }) {
  const u = new URL(url);
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const day = amzDate.slice(0, 8);
  const all = { ...Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v).trim()])), host: u.host, "x-amz-date": amzDate, "x-amz-content-sha256": payloadHash };
  const names = Object.keys(all).sort();
  const canonicalQuery = [...u.searchParams.entries()]
    .map(([k, v]) => [enc(k), enc(v)])
    .sort(([a, x], [b, y]) => (a < b ? -1 : a > b ? 1 : x < y ? -1 : x > y ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join("&");
  const canonicalPath = u.pathname.split("/").map((s) => enc(decodeURIComponent(s))).join("/");
  const request = [method, canonicalPath, canonicalQuery, ...names.map((n) => `${n}:${all[n]}`), "", names.join(";"), payloadHash].join("\n");
  const scope = `${day}/${region}/s3/aws4_request`;
  const toSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256(request)].join("\n");
  const key = hmac(hmac(hmac(hmac(`AWS4${secretAccessKey}`, day), region), "s3"), "aws4_request");
  const signature = createHmac("sha256", key).update(toSign).digest("hex");
  const { host: _host, ...sent } = all;
  return { ...sent, authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${names.join(";")}, Signature=${signature}` };
}

// ------------------------------------------------------------ drivers

class StorageError extends Error {
  constructor(message, cause) {
    super(message);
    this.name = "StorageError";
    this.cause = cause;
  }
}

function localDriver(dir) {
  mkdirSync(dir, { recursive: true });
  const path = (key) => join(dir, key.replace(/[^a-zA-Z0-9._-]/g, "_"));
  return {
    name: "local",
    async put(key, bytes) {
      writeFileSync(path(key), bytes, { flag: "wx", mode: 0o600 });
    },
    // {stream, size, start, end} or null when the file is gone.
    async get(key, range) {
      const p = path(key);
      if (!existsSync(p)) return null;
      const size = statSync(p).size;
      const [start, end] = range ? clampRange(range, size) : [0, size - 1];
      if (start === null) return { size, unsatisfiable: true };
      return { stream: createReadStream(p, { start, end }), size, start, end, partial: !!range };
    },
    async delete(key) {
      try { unlinkSync(path(key)); } catch (e) { if (e.code !== "ENOENT") throw e; }
    },
  };
}

// [start, end] within size, or [null] when the range cannot be served.
function clampRange({ start, end, suffix }, size) {
  if (suffix !== undefined) return suffix > 0 ? [Math.max(0, size - suffix), size - 1] : [null];
  const e = end === undefined ? size - 1 : Math.min(end, size - 1);
  return start >= size || start > e ? [null] : [start, e];
}

function r2Driver({ endpoint, bucket, accessKeyId, secretAccessKey }, fetchImpl, timeoutMs) {
  const url = (key) => `${endpoint}/${bucket}/${key.split("/").map(enc).join("/")}`;
  async function call(method, key, { body, headers = {}, payloadHash = "UNSIGNED-PAYLOAD" } = {}) {
    const signed = signS3({ method, url: url(key), headers, payloadHash, accessKeyId, secretAccessKey });
    try {
      return await fetchImpl(url(key), { method, headers: signed, body, signal: AbortSignal.timeout(timeoutMs) });
    } catch (e) {
      throw new StorageError("storage unreachable", e);
    }
  }
  return {
    name: "r2",
    async put(key, bytes, mime) {
      const res = await call("PUT", key, {
        body: bytes,
        payloadHash: sha256(bytes),
        headers: { "content-type": mime, "content-length": String(bytes.length) },
      });
      if (!res.ok) throw new StorageError(`storage refused the file (${res.status})`);
    },
    async get(key, range) {
      const headers = {};
      if (range) headers.range = range.suffix !== undefined ? `bytes=-${range.suffix}` : `bytes=${range.start}-${range.end ?? ""}`;
      const res = await call("GET", key, { headers });
      if (res.status === 404) return null;
      if (res.status === 416) {
        const size = Number((res.headers.get("content-range") || "").split("/")[1]);
        return { size: Number.isFinite(size) ? size : 0, unsatisfiable: true };
      }
      if (!res.ok) throw new StorageError(`storage read failed (${res.status})`);
      const cr = /bytes (\d+)-(\d+)\/(\d+)/.exec(res.headers.get("content-range") || "");
      const length = Number(res.headers.get("content-length"));
      const stream = res.body ? Readable.fromWeb(res.body) : Readable.from([]);
      if (res.status === 206 && cr) return { stream, size: +cr[3], start: +cr[1], end: +cr[2], partial: true };
      return { stream, size: length, start: 0, end: length - 1, partial: false };
    },
    async delete(key) {
      const res = await call("DELETE", key);
      if (!res.ok && res.status !== 404) throw new StorageError(`storage delete failed (${res.status})`);
    },
  };
}

// Supabase Storage REST API with the service key, from the server only. The
// bucket is private; the browser never gets a Supabase URL or key.
function supabaseDriver({ url, key, bucket }, fetchImpl, timeoutMs) {
  const path = (k) => `${bucket}/${k.split("/").map(enc).join("/")}`;
  const legacyJwt = /^eyJ[\w-]+\.[\w-]+\.[\w-]+$/.test(key);
  async function call(method, p, { body, headers = {} } = {}) {
    try {
      return await fetchImpl(`${url}/storage/v1/object/${p}`, {
        method,
        // A secret key (sb_secret_…) goes on `apikey` only; a legacy
        // service_role key is a JWT and also goes on Authorization.
        headers: { apikey: key, ...(legacyJwt ? { authorization: `Bearer ${key}` } : {}), ...headers },
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      throw new StorageError("storage unreachable", e);
    }
  }
  // Supabase answers a missing object with 404, or 400 {"error":"not_found"}.
  const missing = async (res) => res.status === 404 || (res.status === 400 && /not.?found/i.test(await res.text().catch(() => "")));
  return {
    name: "supabase",
    async put(k, bytes, mime) {
      const res = await call("POST", path(k), { body: bytes, headers: { "content-type": mime, "x-upsert": "false", "cache-control": "max-age=3600" } });
      if (!res.ok) throw new StorageError(`storage refused the file (${res.status})`);
    },
    async get(k, range) {
      const headers = {};
      if (range) headers.range = range.suffix !== undefined ? `bytes=-${range.suffix}` : `bytes=${range.start}-${range.end ?? ""}`;
      const res = await call("GET", `authenticated/${path(k)}`, { headers });
      if (await missing(res)) return null;
      if (res.status === 416) {
        const size = Number((res.headers.get("content-range") || "").split("/")[1]);
        return { size: Number.isFinite(size) ? size : 0, unsatisfiable: true };
      }
      if (!res.ok) throw new StorageError(`storage read failed (${res.status})`);
      const cr = /bytes (\d+)-(\d+)\/(\d+)/.exec(res.headers.get("content-range") || "");
      if (res.status === 206 && cr) return { stream: Readable.fromWeb(res.body), size: +cr[3], start: +cr[1], end: +cr[2], partial: true };
      // Range support is not documented: when the whole file comes back,
      // the requested part is cut here.
      const buf = Buffer.from(await res.arrayBuffer());
      if (range) {
        const [start, end] = clampRange(range, buf.length);
        if (start === null) return { size: buf.length, unsatisfiable: true };
        return { stream: Readable.from([buf.subarray(start, end + 1)]), size: buf.length, start, end, partial: true, fetched: buf.length };
      }
      return { stream: Readable.from([buf]), size: buf.length, start: 0, end: buf.length - 1, partial: false };
    },
    async delete(k) {
      const res = await call("DELETE", path(k));
      if (!res.ok && !(await missing(res))) throw new StorageError(`storage delete failed (${res.status})`);
    },
  };
}

/** The storage for a config ({driver}): put/get/delete, or null when off. */
export function createStorage(config, { uploadDir, fetchImpl = fetch, timeoutMs = 30000 } = {}) {
  if (config.driver === "r2") return r2Driver(config.r2, fetchImpl, timeoutMs);
  if (config.driver === "supabase") return supabaseDriver(config.supabase, fetchImpl, timeoutMs);
  if (config.driver === "local") return localDriver(uploadDir);
  return null;
}

/** Parses a Range header for one range: {start,end?} or {suffix}, or null. */
export function parseRange(header) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header || "").trim());
  if (!m || (!m[1] && !m[2])) return null;
  if (!m[1]) return { suffix: Number(m[2]) };
  return { start: Number(m[1]), ...(m[2] ? { end: Number(m[2]) } : {}) };
}

export { StorageError, clampRange };

import { expeditionPublic, checkExpedition } from "./expedition.mjs";
import { waterQuestPublic, checkWaterQuest } from "./waterQuest.mjs";
import { projectQuestPublic, checkProjectQuest } from "./projectQuest.mjs";
import { traceMapPublic, checkTraceMap } from "./traceMap.mjs";
import { buildMapPublic, checkBuildMap } from "./buildMap.mjs";
import { DEMO_IDS, demoLesson, demoAnswer, demoCatalog, gradedHint, fullContent } from "./demo.mjs";
import { createLearningSupport } from "./learningSupport.mjs";
import { createAiProvider } from "./aiProvider.mjs";
import { createLessonChat } from "./lessonChat.mjs";
import { createMapReading, missionPublic } from "./mapReading.mjs";
import { isCorrect } from "./answerCheck.mjs";
import { forStudents } from "./studentText.mjs";
import http from "node:http";
import {
  randomBytes,
  scryptSync,
  timingSafeEqual,
  createHash,
} from "node:crypto";
import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import { unpack, roles, kinds } from "./db.mjs";
import { storeConfig, openStore, openSqliteStore, isUniqueViolation } from "./store.mjs";
import { migrate, migrateSync } from "./schema.mjs";
import { lessonBook } from "./lessonBook.mjs";
import { RECOVERY_PATH, recoveryConfig, createAdminRecovery } from "./adminRecovery.mjs";
import { logEvent, childReport, newLinkCode, useLinkCode, previewLinkCode } from "./progressLog.mjs";
import { serveClient } from "./staticFiles.mjs";
import { createTutorProvider } from "./tutorProvider.mjs";
import { createAiGuard, limitsFromEnv } from "./aiGuard.mjs";
import { passwordProblem, audit } from "./accounts.mjs";
export function hashPassword(password) {
  const salt = randomBytes(16).toString("hex");
  return salt + ":" + scryptSync(password, salt, 64).toString("hex");
}
function verify(password, stored) {
  const [salt, hash] = stored.split(":");
  const derived = scryptSync(password, salt, 64);
  return timingSafeEqual(derived, Buffer.from(hash, "hex"));
}
// `reason` (optional) tells the browser why without details: "csrf" (this tab's
// token is not the session's: another account signed in) or "session" (the
// session cookie is no longer valid).
const fail = (status, message, reason) => {
  throw Object.assign(new Error(message), { status, reason });
};
const token = () => randomBytes(32).toString("hex");
const digest = (x) => createHash("sha256").update(x).digest("hex");
const canonical = (v) =>
  JSON.stringify(
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, JSON.parse(canonical(v[k]))]),
        )
      : Array.isArray(v)
        ? v.map((x) => JSON.parse(canonical(x)))
        : v,
  );
const safeUser = (u) =>
  u
    ? {
        id: u.id,
        name: u.name,
        email: u.email,
        username: u.email,
        role: u.role,
        teacherId: u.teacher_id,
        enabled: !u.disabled,
        enrollment: u.enrollment ? JSON.parse(u.enrollment) : null,
        mustChangePassword: !!u.must_change_password,
      }
    : null;
// What the account list shows the platform administrator (never a hash).
const listedUser = (u, sessions, primaryId) => ({
  ...safeUser(u),
  createdAt: u.created_at || null,
  lastLoginAt: u.last_login_at || null,
  activeSessions: sessions.get(u.id) || 0,
  primary: u.id === primaryId,
});
export function createApp({
  dbPath = process.env.LAMIS_DB || resolve("server/data/lamis.sqlite"),
  uploadDir = process.env.UPLOAD_DIR || resolve("server/data/uploads"),
  allowedOrigin = process.env.APP_ORIGIN || process.env.RENDER_EXTERNAL_URL,
  aiKey = process.env.OPENAI_API_KEY,
  aiModel = process.env.OPENAI_MODEL || "gpt-4.1-mini",
  cloudflareAccountId = process.env.CLOUDFLARE_ACCOUNT_ID,
  // Either name works: CLOUDFLARE_AI_TOKEN (codex branch) or CLOUDFLARE_API_TOKEN.
  cloudflareToken = process.env.CLOUDFLARE_AI_TOKEN || process.env.CLOUDFLARE_API_TOKEN,
  // Cloudflare when asked for, or when its account and token are set.
  aiProvider = process.env.AI_PROVIDER || (cloudflareAccountId && cloudflareToken ? "cloudflare" : "openai"),
  cloudflareModel = process.env.CLOUDFLARE_AI_MODEL,
  aiStudentEnabled = process.env.AI_STUDENT_ENABLED === "true",
  // Visitors follow AI_STUDENT_ENABLED unless AI_VISITOR_ENABLED=false (M6).
  aiVisitorEnabled = process.env.AI_VISITOR_ENABLED !== "false",
  // Usage limits (aiGuard.mjs); environment variables by default.
  aiLimits = limitsFromEnv(),
  aiLog = console.log,
  fetchImpl = fetch,
  clientDir = resolve("dist"),
  // One-time administrator recovery (adminRecovery.mjs): off unless the
  // ADMIN_RECOVERY_* variables are set.
  adminRecovery = recoveryConfig(),
  recoveryLog = console.log,
  // The database: DB_PROVIDER, LAMIS_DB, TURSO_DATABASE_URL, TURSO_AUTH_TOKEN
  // (store.mjs). `store` (an opened store) and `storeDeps` are for tests.
  env = process.env,
  store = null,
  storeDeps = {},
  // Uploaded media files are written to uploadDir, which on Render Free is a
  // temporary disk. UPLOAD_STORAGE=persistent allows uploads; ephemeral
  // refuses them. Unset: allowed with a local SQLite file (development), refused
  // with Turso (V5.1.3: the database lasts, a file on Render's disk would not).
  uploadStorage = env.UPLOAD_STORAGE,
} = {}) {
  const tutor = createTutorProvider({
    provider: aiProvider, aiKey, aiModel, cloudflareAccountId, cloudflareToken,
    cloudflareModel, aiStudentEnabled, fetchImpl,
  });
  // The database (store.mjs). sqlite opens and migrates at once, so the app is
  // ready immediately (tests, local work). turso is remote: the app answers
  // 503 until `ready` has proved the connection and checked the schema, and
  // startServer() waits for it. Nothing falls back from one to the other.
  const storeSettings = store
    ? { provider: store.provider }
    : storeConfig(env, { defaultPath: dbPath });
  let db = store || null;
  let ready;
  if (!db && storeSettings.provider === "sqlite") {
    // dbPath already defaults to LAMIS_DB; an explicit dbPath wins.
    db = openSqliteStore(dbPath);
    migrateSync(db.raw);
    ready = Promise.resolve();
  } else {
    ready = (async () => {
      if (!db) db = await openStore(storeSettings, storeDeps);
      // The server never creates a schema on Turso: `npm run db:init` does.
      await migrate(db, { initialize: db.provider === "sqlite" });
    })();
  }
  const uploadsAllowed = () =>
    uploadStorage === "persistent" || (uploadStorage !== "ephemeral" && storeSettings.provider === "sqlite");
  // A failed start is reported by startServer(); requests get 503 meanwhile.
  let readyError = null;
  ready.catch((e) => {
    readyError = e;
  });
  const recovery = createAdminRecovery({
    db: { get: (...a) => db.get(...a), run: (...a) => db.run(...a), transaction: (fn) => db.transaction(fn) },
    config: adminRecovery,
    hashPassword,
    newId: () => randomBytes(12).toString("hex"),
    log: recoveryLog,
  });
  ready = ready.then(() => recovery.announce());
  ready.catch(() => {});
  // One set of settings for every smart-teacher feature: the /api/ai tutor
  // above, and the help cards and lesson chat (aiProvider.mjs).
  const useCloudflare = String(aiProvider).trim().toLowerCase() === "cloudflare";
  const ai = createAiProvider({
    fetchImpl,
    cfAccount: useCloudflare ? cloudflareAccountId?.trim() : "",
    cfToken: useCloudflare ? cloudflareToken?.trim() : "",
    ...(cloudflareModel?.trim() ? { cfModel: cloudflareModel.trim() } : {}),
    openaiKey: useCloudflare ? "" : aiKey,
    openaiModel: aiModel,
  });
  // With Cloudflare, students and visitors use the model only when
  // AI_STUDENT_ENABLED=true; staff accounts always may (as in /api/ai).
  const aiAllowed = (u) => ai.available && (u || aiVisitorEnabled) && (!useCloudflare || aiStudentEnabled || ["super_admin", "content_admin", "teacher"].includes(u?.role));
  const learning = createLearningSupport({ db, ai });
  const lessonChat = createLessonChat({ ai });
  const mapReading = createMapReading({ ai });
  // Every model call goes through this gate (aiGuard.mjs, M6).
  const guard = createAiGuard({ db, limits: aiLimits, log: aiLog });
  mkdirSync(uploadDir, { recursive: true });
  const limits = new Map();
  // Consent to send questions to the model, held by the server for the
  // session that gave it (2026-11-13). A browser's `consent:true` alone never
  // reaches the model: another account in the same tab, or a stale tab, has
  // no consent here. Keys are a hash of the stored session digest (never the
  // cookie), or the visitor's tab id. Memory only: a restart, or another
  // server instance, asks again.
  const consents = new Map();
  const CONSENT_MAX = 20000;
  const VISITOR_CONSENT_MS = 12 * 3600000;
  const consentGet = (key) => {
    const c = key && consents.get(key);
    if (c && c.until > Date.now()) return true;
    if (c) consents.delete(key);
    return false;
  };
  const consentSet = (key, until) => {
    consents.delete(key);
    if (consents.size >= CONSENT_MAX) {
      const now = Date.now();
      for (const [k, v] of consents) if (v.until <= now) consents.delete(k);
      // Still full: the oldest consent goes first (Map keeps insertion order).
      while (consents.size >= CONSENT_MAX) consents.delete(consents.keys().next().value);
    }
    consents.set(key, { until });
  };
  // Every helper below reads through `q`: the store, or the transaction
  // handle when it runs inside db.transaction().
  // A remote database pays a round trip per query, so the parent chain comes
  // back in one recursive query (UNION stops on a loop) and is walked in
  // memory, with the same rules as before: every ancestor must exist, be
  // published and not disabled, and a loop is never visible.
  async function ancestors(n, q = db) {
    const byId = new Map();
    if (!n?.parent_id) return byId;
    const rows = await q.all(
      `WITH RECURSIVE up(id) AS (SELECT ? UNION SELECT nodes.parent_id FROM up JOIN nodes ON nodes.id=up.id WHERE nodes.parent_id IS NOT NULL)
       SELECT nodes.* FROM nodes WHERE id IN (SELECT id FROM up)`,
      n.parent_id,
    );
    for (const r of rows) byId.set(r.id, r);
    return byId;
  }
  function visibleIn(node, byId) {
    if (!node || node.status !== "published" || node.disabled) return false;
    let current = node;
    const seen = new Set();
    while (current.parent_id) {
      if (seen.has(current.id)) return false;
      seen.add(current.id);
      current = byId.get(current.parent_id);
      if (!current || current.status !== "published" || current.disabled)
        return false;
    }
    return true;
  }
  async function visible(node, q = db) {
    if (!node || node.status !== "published" || node.disabled) return false;
    return visibleIn(node, await ancestors(node, q));
  }
  async function node(id, q = db) {
    return q.get("SELECT * FROM nodes WHERE id=?", id);
  }
  function enrollmentAllowsIn(user, n, byId) {
    if (user.role !== "student") return true;
    if (!user.enrollment) return false;
    const chosen = JSON.parse(user.enrollment);
    let p = n;
    const seen = new Set();
    while (p && p.kind !== "year") {
      if (seen.has(p.id)) return false;
      seen.add(p.id);
      p = p.parent_id ? byId.get(p.parent_id) : null;
    }
    return p?.id === chosen.yearId;
  }
  // The three lessons of «كنوز مصر» are bundled with the app (server/demo.mjs:
  // the textbook layer, places, activities and media), the same content the
  // visitor's sample shows. Their catalog node keeps what the CMS decides:
  // title, publication, review and approved sources.
  // Opt-in (content.bundled): a lesson an admin rewrote in the CMS keeps
  // its own content.
  const bundled = (n) =>
    n?.kind === "lesson" && DEMO_IDS.includes(n.id) && JSON.parse(n.content || "{}").bundled === true;
  function lessonContent(n) {
    const own = JSON.parse(n.content || "{}");
    if (!bundled(n)) return own;
    const full = fullContent(n.id);
    return {
      ...full,
      reviewRequired: own.reviewRequired !== false,
      sources: own.sources?.length ? own.sources : full.sources.map((s) => ({ ...s, approved: false })),
      completionXp: own.completionXp ?? 30,
      ...(own.notice ? { notice: own.notice } : {}),
    };
  }
  async function lessonFor(id, user) {
    // The lesson and its whole parent chain in one query.
    const byId = await ancestors({ parent_id: id });
    const n = byId.get(id);
    if (!n || n.kind !== "lesson") fail(404, "الدرس غير موجود");
    if (["super_admin", "content_admin"].includes(user.role)) return n;
    if (!visibleIn(n, byId) || !enrollmentAllowsIn(user, n, byId))
      fail(403, "الدرس غير متاح لتسجيلك الدراسي");
    return n;
  }
  async function validateNode(input, old, q = db) {
    const n = { ...old, ...input };
    if (typeof n.id !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(n.id))
      fail(400, "معرّف المحتوى غير صالح");
    if (
      !kinds.includes(n.kind) ||
      typeof n.title !== "string" ||
      !n.title.trim() ||
      n.title.length > 250
    )
      fail(400, "نوع أو عنوان المحتوى غير صالح");
    n.parentId = n.parentId || null;
    if (n.kind === "stage" && n.parentId) fail(400, "المرحلة جذر المنهج");
    if (n.kind !== "stage") {
      const parent = await node(n.parentId, q);
      if (!parent || kinds.indexOf(parent.kind) !== kinds.indexOf(n.kind) - 1)
        fail(400, "تسلسل المنهج غير صحيح");
      let p = parent;
      while (p) {
        if (p.id === n.id) fail(400, "دورة غير صالحة في المنهج");
        p = p.parent_id ? await node(p.parent_id, q) : null;
      }
    }
    n.status = n.status || "draft";
    if (!["draft", "published"].includes(n.status))
      fail(400, "حالة النشر غير صالحة");
    n.disabled = input.enabled !== undefined ? !input.enabled : !!n.disabled;
    n.order = Number(n.order || 0);
    if (!Number.isFinite(n.order)) fail(400, "ترتيب غير صالح");
    n.content = n.content || {};
    if (
      typeof n.content !== "object" ||
      Array.isArray(n.content) ||
      JSON.stringify(n.content).length > 1000000
    )
      fail(400, "محتوى غير صالح");
    if (
      !Array.isArray(n.content.sources || []) ||
      (n.content.sources || []).some(
        (s) =>
          !s ||
          typeof s.id !== "string" ||
          s.id.length > 100 ||
          typeof s.text !== "string" ||
          s.text.length > 30000,
      )
    )
      fail(400, "بيانات المصادر غير صالحة");
    const qs = n.content.questions || [];
    if (
      !Array.isArray(qs) ||
      qs.length > 100 ||
      new Set(qs.map((q) => q?.id)).size !== qs.length ||
      qs.some((q) => !q || !q.id || !q.prompt || q.answer === undefined)
    )
      fail(400, "بنك الأسئلة غير صالح");
    if (
      qs.some(
        (q) =>
          typeof q.id !== "string" ||
          q.id.length > 100 ||
          typeof q.prompt !== "string" ||
          q.prompt.length > 2000 ||
          ![
            "choice",
            "boolean",
            "order",
            "match",
            "drag",
            "map",
            "blank",
            "image-match",
          ].includes(q.type),
      )
    )
      fail(400, "نوع أو نص السؤال غير صالح");
    const resources = n.content.resources || [];
    if (
      !Array.isArray(resources) ||
      resources.length > 100 ||
      resources.some(
        (r) =>
          !r ||
          typeof r.id !== "string" ||
          r.id.length > 100 ||
          !Array.isArray(r.locations || []) ||
          (r.locations || []).some(
            (l) =>
              !l ||
              !Number.isFinite(l.lat) ||
              !Number.isFinite(l.lng) ||
              l.lat < -90 ||
              l.lat > 90 ||
              l.lng < -180 ||
              l.lng > 180,
          ),
      )
    )
      fail(400, "بيانات مواقع الموارد غير صالحة");
    if (n.kind === "lesson" && n.status === "published") {
      if (
        n.content.reviewRequired === true ||
        !n.content.sources?.some((s) => s.approved === true && s.id && s.text)
      )
        fail(400, "راجع الدرس وأضف مصدرًا معتمدًا قبل النشر");
      // A bundled lesson's questions and answers come with the app.
      if (!qs.length && !(DEMO_IDS.includes(n.id) && n.content.bundled === true))
        fail(400, "أضف أسئلة مع إجابات معتمدة قبل النشر");
    }
    return n;
  }
  // Its reads and writes go through `q`; callers that save more than one
  // statement's worth run it inside a transaction (saveNodeAtomically).
  async function saveNode(input, user, q) {
    const prior = await node(input.id, q);
    const n = await validateNode(input, unpack(prior), q);
    if (prior)
      await q.run("INSERT INTO history(node_id,snapshot,actor_id) VALUES(?,?,?)", n.id, JSON.stringify(unpack(prior)), user.id);
    await q.run(`INSERT INTO nodes(id,parent_id,kind,title,status,disabled,sort_order,content) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET parent_id=excluded.parent_id,kind=excluded.kind,title=excluded.title,status=excluded.status,disabled=excluded.disabled,sort_order=excluded.sort_order,content=excluded.content,version=nodes.version+1,updated_at=CURRENT_TIMESTAMP`, n.id,
      n.parentId,
      n.kind,
      n.title,
      n.status,
      +n.disabled,
      n.order,
      JSON.stringify(n.content));
    return unpack(await node(n.id, q));
  }
  // The history snapshot and the node change commit together.
  const saveNodeAtomically = (input, user) => db.transaction((tx) => saveNode(input, user, tx));
  async function body(req, binary = false) {
    const cap = binary ? 25 * 1024 * 1024 : 1024 * 1024;
    let chunks = [],
      size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > cap) fail(413, "الملف أو الطلب أكبر من الحد المسموح");
      chunks.push(chunk);
    }
    const b = Buffer.concat(chunks);
    if (binary) return b;
    try {
      const parsed = b.length ? JSON.parse(b.toString()) : {};
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
        fail(400, "JSON غير صالح");
      return parsed;
    } catch {
      fail(400, "JSON غير صالح");
    }
  }
  function rate(key, max = 20) {
    const now = Date.now(),
      entry = limits.get(key);
    if (!entry || entry.until < now) {
      if (limits.size > 10000) {
        for (const [k, v] of limits) if (v.until < now) limits.delete(k);
        // Still full (e.g. many made-up tab ids): drop the oldest windows
        // instead of refusing everyone, so sign-in and lessons keep working.
        while (limits.size > 10000) limits.delete(limits.keys().next().value);
      }
      limits.set(key, { count: 1, until: now + 60000 });
      return;
    }
    if (++entry.count > max) fail(429, "محاولات كثيرة؛ انتظر قليلًا");
  }
  async function report(user) {
    let users =
      user.role === "teacher"
        ? await db.all("SELECT * FROM users WHERE role='student' AND teacher_id=?", user.id)
        : await db.all("SELECT * FROM users WHERE role='student'");
    // Two queries for the whole class instead of three per student.
    const [rewardRows, answerRows] = await Promise.all([
      db.all("SELECT user_id,lesson_id AS lessonId,xp,created_at AS completedAt FROM rewards ORDER BY rowid"),
      db.all("SELECT user_id,lesson_id AS lessonId,question_id AS questionId,correct,attempts FROM answers ORDER BY rowid"),
    ]);
    const byUser = (rows) => {
      const m = new Map();
      for (const { user_id, ...r } of rows) {
        if (!m.has(user_id)) m.set(user_id, []);
        m.get(user_id).push(r);
      }
      return m;
    };
    const rewardsOf = byUser(rewardRows), answersOf = byUser(answerRows);
    return users.map((u) => {
      const completed = rewardsOf.get(u.id) || [];
      return {
        ...safeUser(u),
        xp: completed.reduce((sum, r) => sum + r.xp, 0),
        completed,
        answers: answersOf.get(u.id) || [],
      };
    });
  }
  const questionCount = async (lessonId) => {
    const n = await node(lessonId);
    return n ? (lessonContent(n).questions || []).filter((q) => !q.duplicateOf).length : 0;
  };
  async function progressFor(id) {
    const rewards = await db.all("SELECT lesson_id AS lessonId,xp,created_at AS completedAt FROM rewards WHERE user_id=?", id);
    const answers = await db.all("SELECT lesson_id AS lessonId,question_id AS questionId,correct,attempts FROM answers WHERE user_id=?", id);
    const states = await db.all("SELECT lesson_id AS lessonId,state,updated_at AS updatedAt FROM learning_state WHERE user_id=? ORDER BY updated_at DESC", id);
    const ids = new Set([
      ...rewards.map((r) => r.lessonId),
      ...answers.map((a) => a.lessonId),
      ...states.map((s) => s.lessonId),
    ]);
    const lessons = [];
    for (const lessonId of ids) {
      const reward = rewards.find((r) => r.lessonId === lessonId);
      const total = await questionCount(lessonId);
      lessons.push({
        lessonId,
        title: (await node(lessonId))?.title || lessonId,
        completed: !!reward,
        correctCount: answers.filter(
          (a) => a.lessonId === lessonId && a.correct,
        ).length,
        totalQuestions: total,
        percent: Math.round(
          (100 *
            answers.filter((a) => a.lessonId === lessonId && a.correct)
              .length) /
            Math.max(1, total),
        ),
        state: JSON.parse(
          states.find((s) => s.lessonId === lessonId)?.state || "{}",
        ),
        xp: reward?.xp || 0,
        completedAt: reward?.completedAt || null,
      });
    }
    return {
      lastLessonId: states[0]?.lessonId || null,
      xp: rewards.reduce((s, r) => s + r.xp, 0),
      stars: answers.filter((a) => a.correct).length,
      lessons,
      answers,
    };
  }
  async function handler(req, res) {
    let status = 200;
    // Stops a model call when the browser goes away (aiGuard ticket signal).
    const clientGone = new AbortController();
    res.on("close", () => {
      if (!res.writableEnded) clientGone.abort();
    });
    const headers = {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "same-origin",
    };
    // Students and the open demo do not see the teacher's review notes
    // (see studentText.mjs); staff accounts still do.
    let viewer = null;
    const send = (data, code = 200) => {
      const forStudent = req.method === "GET" && (!viewer || viewer.role === "student");
      res.writeHead(code, headers);
      res.end(JSON.stringify(forStudent ? forStudents(data) : data));
    };
    try {
      const url = new URL(req.url, "http://localhost");
      const path = url.pathname;
      const method = req.method;
      // Public built assets need no session or API Origin check. Module scripts
      // send Origin even on same-site GETs; API protections stay below.
      if (serveClient(req, res, path, clientDir)) return;
      const writable = !["GET", "HEAD", "OPTIONS"].includes(method);
      const origin = req.headers.origin;
      const expected = allowedOrigin
        ? new URL(allowedOrigin.trim()).origin
        : `${req.socket.encrypted ? "https" : "http"}://${req.headers.host}`;
      if (origin && origin !== expected) fail(403, "مصدر الطلب غير مسموح");
      // Until the database is ready (Turso: connected, schema checked) every
      // other request gets 503; nothing is served from a stand-in database.
      if (path === "/api/health" && method === "GET") {
        if (readyError) fail(503, "الخدمة غير جاهزة", "database");
        await ready;
        await db.ping();
        return send({ ok: true });
      }
      if (readyError) fail(503, "قاعدة البيانات غير متاحة الآن. حاول بعد قليل.", "database");
      await ready;
      const cookie = /lamis_session=([^;]+)/.exec(
        req.headers.cookie || "",
      )?.[1];
      // Session and account in one query (one round trip to a remote
      // database). A session of a disabled account counts as no session.
      const signedIn = cookie
        ? await db.get(
            "SELECT users.*, sessions.token AS s_token, sessions.csrf AS s_csrf, sessions.expires AS s_expires FROM sessions JOIN users ON users.id=sessions.user_id WHERE sessions.token=? AND sessions.expires>? AND users.disabled=0",
            digest(cookie), Date.now())
        : null;
      let session = null, user = null;
      if (signedIn) {
        const { s_token, s_csrf, s_expires, ...account } = signedIn;
        session = { token: s_token, user_id: account.id, csrf: s_csrf, expires: s_expires };
        user = account;
      }
      viewer = user;
      // Signing out with a session that already ended is not an error: the
      // browser clears its side either way.
      if (path === "/api/auth/logout" && method === "POST" && !user) {
        headers["Set-Cookie"] =
          "lamis_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0";
        return send({ ok: true });
      }
      // Writes need a signed-in session and its CSRF token, except:
      // - signing in or up;
      // - the open demo routes and giving consent, for real visitors only
      //   (2026-11-13). Who is a visitor is decided here from the session
      //   cookie, never from a header the browser sends:
      //     no session cookie            → visitor, no token needed;
      //     a valid session              → signed in: its CSRF token is required
      //                                    (a stale tab of another account is
      //                                    refused, reason "csrf");
      //     a cookie that is not a valid → refused (401, reason "session") and
      //       session (expired, signed     the cookie is cleared; the request is
      //       out, disabled account)       never handled as a visitor's.
      const visitorRoutes = [
        "/api/ai/consent",
        ...DEMO_IDS.flatMap((id) =>
          ["answers", "help", "apply", "ask", "map-read", "expedition/check", "build-map/check", "trace/check"].map(
            (r) => `/api/demo/lessons/${id}/${r}`,
          ),
        ),
      ];
      const clearSessionCookie = () => {
        headers["Set-Cookie"] =
          "lamis_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0";
      };
      // Signing in, signing up and the one-time administrator recovery need no
      // session (the recovery proves itself with its secret instead).
      if (writable && !["/api/auth/login", "/api/auth/register", RECOVERY_PATH].includes(path)) {
        const visitorRoute = visitorRoutes.includes(path);
        if (!user) {
          if (!visitorRoute) fail(401, "سجّل الدخول أولًا");
          if (cookie) {
            clearSessionCookie();
            fail(401, "انتهت جلستك. سجّل الدخول من جديد، أو تابع التجربة كزائر.", "session");
          }
        } else if (req.headers["x-csrf-token"] !== session.csrf)
          fail(403, "رمز حماية الطلب غير صالح", "csrf");
      }
      const auth = () => {
        if (!user) fail(401, "سجّل الدخول أولًا");
        return user;
      };
      const admin = () => {
        auth();
        if (!["super_admin", "content_admin"].includes(user.role))
          fail(403, "ليس لديك صلاحية إدارة المحتوى");
      };
      // A temporary password set by an administrator must be replaced before
      // anything else: only who-am-I, changing it and signing out answer.
      if (user?.must_change_password && !["/api/auth/me", "/api/auth/password", "/api/auth/logout", "/api/auth/login"].includes(path))
        fail(403, "غيّر كلمة المرور المؤقتة أولًا", "password_change");
      // Sensitive account actions ask the administrator's own password again.
      // Only failures count toward the limit (5 a minute).
      const confirmActor = async (b, targetId) => {
        const given = String(b.confirmPassword || "");
        if (given && given.length <= 200 && verify(given, user.password)) return;
        await audit(db, { actorId: user.id, action: "reauth_failed", targetId });
        rate(`reauth:${user.id}`, 5);
        fail(403, "كلمة مرورك غير صحيحة؛ لم يُنفَّذ الإجراء", "reauth");
      };
      // The first platform administrator: never disabled, demoted, reset or
      // signed out by another account.
      const primaryAdminId = async () =>
        (await db.get("SELECT id FROM users WHERE role='super_admin' ORDER BY created_at, rowid LIMIT 1"))?.id || null;
      const startSession = async (u) => {
        const raw = token(),
          csrf = token();
        await db.run("INSERT INTO sessions(token,user_id,csrf,expires) VALUES(?,?,?,?)", digest(raw), u.id, csrf, Date.now() + 7 * 86400000);
        headers["Set-Cookie"] =
          `lamis_session=${raw}; HttpOnly; SameSite=Lax; Path=/; Max-Age=604800${process.env.COOKIE_SECURE === "true" ? "; Secure" : ""}`;
        return { user: safeUser(u), csrfToken: csrf };
      };
      if (path === "/api/demo/catalog" && method === "GET")
        return send({ nodes: demoCatalog(), demo: true });
      // The bundled lessons' activities (book, journey, trace, build-map) answer
      // in two places, with the same content and grading:
      // - /api/demo/lessons/… for the visitor's sample: nothing is recorded;
      // - /api/lessons/… for a signed-in account that may open the lesson
      //   (published, and in a student's enrolment): a student's results go
      //   to their learning record.
      const actMatch = path.match(
        /^\/api\/(demo\/)?lessons\/([^/]+)\/(book|expedition|trace|build-map)(?:\/(check))?$/,
      );
      let record = async () => {};
      if (actMatch) {
        if (!DEMO_IDS.includes(actMatch[2])) fail(404, "لا يوجد هذا النشاط لهذا الدرس");
        if (!actMatch[1]) {
          auth();
          if (!bundled(await lessonFor(actMatch[2], user))) fail(404, "لا يوجد هذا النشاط لهذا الدرس");
          record = async (kind, itemId) => logEvent(db, user, actMatch[2], kind, itemId, true);
        }
      }
      const actPath = actMatch
        ? `/api/demo/lessons/${actMatch[2]}/${actMatch[3]}${actMatch[4] ? "/check" : ""}`
        : "";
      // «كتابي التفاعلي»: the lesson's explanation screens (no questions).
      const bookMatch = actPath.match(/^\/api\/demo\/lessons\/([^/]+)\/book$/);
      if (bookMatch && method === "GET") {
        const book = lessonBook(bookMatch[1]);
        if (!book) fail(404, "لا يوجد شرح لهذا الدرس بعد");
        return send({ book });
      }
      // Exploration activity (رحلة الاستكشاف): public content without answers,
      // graded here. Stateless, like the rest of the demo.
      const expMatch = actPath.match(
        /^\/api\/demo\/lessons\/([^/]+)\/expedition(?:\/(check))?$/,
      );
      if (expMatch) {
        if (method === "GET" && !expMatch[2]) {
          const expedition =
            expeditionPublic(expMatch[1]) || waterQuestPublic(expMatch[1]) || projectQuestPublic(expMatch[1]);
          if (!expedition) fail(404, "لا توجد رحلة استكشاف لهذا الدرس");
          return send({ expedition });
        }
        if (method === "POST" && expMatch[2]) {
          rate(`exp:${req.socket.remoteAddress}`, 120);
          const b = await body(req);
          const result =
            expMatch[1] === "lesson-2"
              ? checkWaterQuest(expMatch[1], b)
              : expMatch[1] === "lesson-3"
                ? checkProjectQuest(expMatch[1], b)
                : checkExpedition(expMatch[1], b);
          if (!result) fail(400, "الخطوة غير موجودة");
          // A student's journey steps in their classroom go to their learning record.
          if (result.correct && (b.step === "final" || (b.step === "use" && expMatch[1] !== "lesson-1")))
            await record("journey", b.step === "final" ? "final" : b.missionId);
          return send(result);
        }
        fail(405, "العملية غير متاحة");
      }
      // «تتبّع وارسم خريطتك»: drawings compared with the Nile here.
      const traceMatch = actPath.match(/^\/api\/demo\/lessons\/([^/]+)\/trace(?:\/(check))?$/);
      if (traceMatch) {
        if (method === "GET" && !traceMatch[2]) {
          const activity = traceMapPublic(traceMatch[1]);
          if (!activity) fail(404, "لا يوجد نشاط «تتبّع وارسم خريطتك» لهذا الدرس");
          return send({ activity });
        }
        if (method === "POST" && traceMatch[2]) {
          rate(`trace:${req.socket.remoteAddress}`, 120);
          const tb = await body(req);
          const result = checkTraceMap(traceMatch[1], tb);
          if (!result) fail(400, "المحاولة غير صالحة");
          if (tb.step === "draw" && tb.stage === "alone" && result.passed) await record("trace", "alone");
          return send(result);
        }
        fail(405, "العملية غير متاحة");
      }
      // «ابنِ خريطتك»: symbols placed on an empty map, graded by distance here.
      const buildMatch = actPath.match(
        /^\/api\/demo\/lessons\/([^/]+)\/build-map(?:\/(check))?$/,
      );
      if (buildMatch) {
        if (method === "GET" && !buildMatch[2]) {
          const activity = buildMapPublic(buildMatch[1]);
          if (!activity) fail(404, "لا يوجد نشاط «ابنِ خريطتك» لهذا الدرس");
          return send({ activity });
        }
        if (method === "POST" && buildMatch[2]) {
          rate(`build:${req.socket.remoteAddress}`, 120);
          const bb = await body(req);
          const result = checkBuildMap(buildMatch[1], bb);
          if (!result) fail(400, "المحاولة غير صالحة");
          if (result.correct && bb.itemId) await record("build-map", bb.itemId);
          return send(result);
        }
        fail(405, "العملية غير متاحة");
      }
      const demoMatch = path.match(
        /^\/api\/demo\/lessons\/([^/]+)(?:\/(answers|help|apply|ask|map-read))?$/,
      );
      // Who the help counters belong to: the account, or this browser tab.
      const helpActor = () => {
        const tab = String(req.headers["x-help-session"] || "");
        return user ? `u:${user.id}` : /^[a-z0-9-]{8,64}$/i.test(tab) ? `v:${tab}` : `ip:${req.socket.remoteAddress}`;
      };
      // Whose consent counts for this request: this session, or this visitor
      // tab. A visitor without a tab id cannot hold consent (an address may be
      // a whole school).
      const consentKey = () => {
        if (session && user) return `s:${digest(session.token)}`;
        const tab = String(req.headers["x-help-session"] || "");
        return /^[a-z0-9-]{8,64}$/i.test(tab) ? `v:${tab}` : null;
      };
      const hasConsent = () => consentGet(consentKey());
      // The M6 gate for this request: who asks is the signed-in account, or
      // the visitor (whose tab id only splits the shared visitor pool).
      const admitFor = (route) => async (messages, maxTokens) => {
        const tab = String(req.headers["x-help-session"] || "");
        return guard.admit({ route, user, visitorTab: /^[a-z0-9-]{8,64}$/i.test(tab) ? tab : null, model: ai.model, inputChars: JSON.stringify(messages).length, maxTokens, clientSignal: clientGone.signal });
      };
      // «المعلم الذكي» for the whole lesson: a typed question, with or without a resource.
      const askRoute = async (lessonTitle, content) => {
        rate(`ask:${helpActor()}`, 30);
        const b = await body(req);
        if (typeof b.message !== "string" || !b.message.trim() || b.message.length > 500) fail(400, "اكتب سؤالك عن الدرس (حتى 500 حرف).");
        if (b.history !== undefined && (!Array.isArray(b.history) || JSON.stringify(b.history).length > 8000)) fail(400, "المحادثة طويلة");
        const consent = hasConsent();
        const r = await lessonChat.ask({ content, lessonTitle, message: b.message.trim(), history: b.history, resourceId: b.resourceId, consent: b.consent === true && consent, aiAllowed: aiAllowed(user), admit: admitFor("ask") });
        return send({ ...r, consent });
      };
      // «اقرأ الخريطة معي»: GET the mission (no answers), POST one answer or «ساعدني».
      const mapReadRoute = async (lessonId) => {
        if (method === "GET") {
          const mission = missionPublic(lessonId);
          if (!mission) fail(404, "لا توجد مهمة قراءة خريطة لهذا الدرس");
          return send({ mission });
        }
        if (method !== "POST") fail(405, "العملية غير متاحة");
        rate(`ask:${helpActor()}`, 30);
        const b = await body(req);
        const stage = Number(b.stage);
        if (!Number.isInteger(stage) || stage < 0 || stage > 3) fail(400, "المرحلة غير صالحة");
        if (b.help !== true && (typeof b.answer !== "string" || !b.answer.trim() || b.answer.length > 300)) fail(400, "اكتب إجابتك (حتى 300 حرف).");
        if (b.previous !== undefined && (!Array.isArray(b.previous) || JSON.stringify(b.previous).length > 2000)) fail(400, "المحاولات طويلة");
        const consent = hasConsent();
        const r = await mapReading.reply({ lessonId, stage, answer: b.answer, previous: b.previous || [], help: b.help === true, consent: b.consent === true && consent, aiAllowed: aiAllowed(user), admit: admitFor("ask") });
        if (r.error) fail(r.error, r.message);
        return send({ ...r, consent });
      };
      const supportRoute = async (kind, lessonId, content) => {
        const b = await body(req);
        const q = (content.questions || []).find((x) => x.id === b.questionId);
        if (!q) fail(400, "السؤال غير موجود");
        if (kind === "help") {
          rate(`help:${helpActor()}`, 30);
          if (b.message !== undefined && (typeof b.message !== "string" || b.message.length > 500)) fail(400, "الاستفسار طويل");
          const consent = hasConsent();
          const r = await learning.help({ actor: helpActor(), user, lessonId, content, q, level: b.level, trigger: b.trigger === "asked" ? "asked" : "auto", answer: b.answer, message: b.message, consent: b.consent === true && consent, aiAllowed: aiAllowed(user), shown: b.shown, admit: admitFor("help") });
          if (r.error) fail(r.error, r.message);
          return send({ ...r, consent });
        }
        const r = await learning.checkApply({ actor: helpActor(), user, lessonId, q, answer: b.answer });
        if (r.error) fail(r.error, r.message);
        return send(r);
      };
      if (demoMatch) {
        if (!DEMO_IDS.includes(demoMatch[1])) fail(404, "التجربة غير موجودة");
        if (method === "GET" && !demoMatch[2])
          return send({
            demo: true,
            lesson: demoLesson(demoMatch[1]),
            progress: { answers: [], completed: false, state: {} },
          });
        if (method === "POST" && demoMatch[2] === "answers") {
          rate(`demo:${req.socket.remoteAddress}`, 90);
          const b = await body(req);
          if (b.answer === undefined || JSON.stringify(b.answer).length > 20000)
            fail(400, "الإجابة غير صالحة");
          const q = fullContent(demoMatch[1])?.questions.find((x) => x.id === b.questionId);
          if (!q) fail(400, "السؤال غير موجود");
          const check = await learning.check({ actor: helpActor(), user, lessonId: demoMatch[1], q, answer: b.answer });
          if (check.empty) return send({ demo: true, empty: true, correct: false, questionId: q.id, ...check });
          const result = demoAnswer(b.questionId, b.answer, demoMatch[1], Math.max(1, check.wrong));
          // The sample keeps nothing in an account: a signed-in student's
          // answers are recorded only in their classroom (/api/lessons/…).
          return send({ ...result, ...check, explanation: check.correct ? result.explanation : "" });
        }
        if (demoMatch[2] === "map-read") return await mapReadRoute(demoMatch[1]);
        if (method === "POST" && demoMatch[2] === "ask") {
          const lesson = demoLesson(demoMatch[1]);
          return await askRoute(lesson.title, fullContent(demoMatch[1]));
        }
        if (method === "POST" && ["help", "apply"].includes(demoMatch[2])) {
          rate(`demo:${req.socket.remoteAddress}`, 90);
          return await supportRoute(demoMatch[2], demoMatch[1], fullContent(demoMatch[1]));
        }
        fail(405, "العملية غير متاحة في التجربة");
      }
      // Whether «المعلم الذكي» may use the model for this viewer, so the map
      // teacher can ask for consent before the first question. /api/health
      // stays the plain Render health check above.
      if (path === "/api/ai/chat-status" && method === "GET")
        return send({ canAsk: aiAllowed(user), consent: hasConsent() });
      // Give or withdraw consent for this session (or visitor tab). Signed-in
      // accounts need their CSRF token (checked above with the other
      // visitor routes); visitors have no session to forge.
      if (path === "/api/ai/consent" && method === "POST") {
        const key = consentKey();
        if (!key) fail(400, "افتح الصفحة من المتصفح مرة أخرى ثم وافق");
        rate(`consent:${key}`, 30);
        const b = await body(req);
        if (typeof b.consent !== "boolean") fail(400, "اختر الموافقة أو إلغاءها");
        if (b.consent) consentSet(key, user ? session.expires : Date.now() + VISITOR_CONSENT_MS);
        else consents.delete(key);
        return send({ consent: hasConsent() });
      }
      // Today's AI usage and limits for administrators (counts only).
      if (path === "/api/admin/ai-usage" && method === "GET") {
        admin();
        return send(await guard.today());
      }
      if (path === "/api/ai/status" && method === "GET")
        return send({
          configured: tutor.configured,
          available: tutor.configured && tutor.canUse(user),
          provider: tutor.name,
        });
      if (path === "/api/auth/register" && method === "POST") {
        rate(`auth:${req.socket.remoteAddress}`);
        const b = await body(req);
        const name = String(b.name || "").trim(),
          email = String(b.username || b.email || "")
            .trim()
            .toLowerCase(),
          password = String(b.password || "");
        if (
          name.length < 2 ||
          name.length > 100 ||
          !(
            /^[a-zA-Z0-9_-]{3,40}$/.test(email) || /^\S+@\S+\.\S+$/.test(email)
          ) ||
          email.length > 254 ||
          password.length < 10 ||
          password.length > 200
        )
          fail(
            400,
            "أدخل اسمًا وبريدًا صالحين وكلمة مرور من 10 أحرف على الأقل",
          );
        // Students and parents may sign up; staff accounts come from the admin.
        if (b.role && !["student", "parent"].includes(b.role))
          fail(403, "التسجيل العام للطلاب وأولياء الأمور فقط");
        if (await db.get("SELECT id FROM users WHERE email=?", email))
          fail(409, "البريد مسجل بالفعل");
        const id = token().slice(0, 24);
        // Two sign-ups with one email at the same moment: the second insert
        // hits the UNIQUE email and gets the same answer as the check above.
        await db
          .run("INSERT INTO users(id,name,email,password,role) VALUES(?,?,?,?,?)", id, name, email, hashPassword(password), b.role === "parent" ? "parent" : "student")
          .catch((e) => (isUniqueViolation(e) ? fail(409, "البريد مسجل بالفعل") : Promise.reject(e)));
        return send(
          await startSession(await db.get("SELECT * FROM users WHERE id=?", id)),
          201,
        );
      }
      // One-time administrator recovery: answers like an unknown route unless
      // it is configured, open, unused and not closed by wrong secrets.
      if (path === RECOVERY_PATH) {
        if (method !== "POST" || !(await recovery.active())) fail(404, "المسار غير موجود");
        rate(`recover:${req.socket.remoteAddress}`, 5);
        // The secret and password travel in the body only, never in a URL.
        if (url.search) fail(400, "أرسل البيانات في جسم الطلب فقط");
        const r = await recovery.attempt(await body(req));
        if (r.status === 404) fail(404, "المسار غير موجود");
        if (r.status !== 200) fail(r.status, r.error);
        return send(r.body);
      }
      if (path === "/api/auth/login" && method === "POST") {
        rate(`auth:${req.socket.remoteAddress}`);
        const b = await body(req),
          u = await db.get("SELECT * FROM users WHERE email=?", String(b.username || b.email || "")
              .trim()
              .toLowerCase());
        const pass = String(b.password || "");
        if (pass.length > 200 || !u || u.disabled || !verify(pass, u.password))
          fail(401, "البريد أو كلمة المرور غير صحيحة");
        await db.run("UPDATE users SET last_login_at=? WHERE id=?", Date.now(), u.id);
        return send(await startSession(u));
      }
      // A person changes their own password: the current one first. Their
      // other sessions end; this one stays.
      if (path === "/api/auth/password" && method === "POST") {
        auth();
        rate(`pwchange:${user.id}`, 5);
        const b = await body(req);
        const current = String(b.currentPassword || ""), next = String(b.newPassword || "");
        if (current.length > 200 || !verify(current, user.password)) {
          await audit(db, { actorId: user.id, action: "password_change_failed", targetId: user.id });
          fail(403, "كلمة المرور الحالية غير صحيحة", "current_password");
        }
        const problem = passwordProblem(next, { email: user.email });
        if (problem) fail(400, problem);
        if (verify(next, user.password)) fail(400, "اختر كلمة مرور مختلفة عن الحالية.");
        await db.transaction(async (tx) => {
          await tx.run("UPDATE users SET password=?,must_change_password=0,password_changed_at=? WHERE id=?", hashPassword(next), Date.now(), user.id);
          const ended = await tx.run("DELETE FROM sessions WHERE user_id=? AND token<>?", user.id, session.token);
          await audit(tx, { actorId: user.id, action: "password_change", targetId: user.id, details: { sessions: ended?.changes ?? 0 } });
        });
        return send({ ok: true, user: safeUser(await db.get("SELECT * FROM users WHERE id=?", user.id)) });
      }
      if (path === "/api/auth/me" && method === "GET") {
        // A cookie that is no longer a valid session is cleared here, so the
        // open demo keeps working for this browser as a visitor.
        if (cookie && !user) clearSessionCookie();
        return send({ user: safeUser(user), csrfToken: user ? session.csrf : null });
      }
      if (path === "/api/auth/logout" && method === "POST") {
        consents.delete(consentKey());
        await db.run("DELETE FROM sessions WHERE token=?", session.token);
        headers["Set-Cookie"] =
          "lamis_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0";
        return send({ ok: true });
      }
      if (path === "/api/catalog" && method === "GET") {
        auth();
        const all = await db.all("SELECT * FROM nodes ORDER BY sort_order,title");
        const byId = new Map(all.map((n) => [n.id, n]));
        const ns = all.filter((n) => visibleIn(n, byId));
        return send({
          nodes: ns.map((n) => {
            const out = unpack(n);
            if (n.kind === "lesson") {
              const c = bundled(n) ? lessonContent(n) : out.content;
              out.content = {
                objectives: c.objectives || [],
                intro: c.intro || "",
              };
              // Its map, activities and book open in the student's classroom.
              if (bundled(n)) out.bundled = true;
            }
            return out;
          }),
        });
      }
      if (path === "/api/enrollment" && method === "PUT") {
        auth();
        const b = await body(req);
        const fields = ["stageId", "gradeId", "termId", "yearId"];
        let prior = null;
        for (let i = 0; i < 4; i++) {
          const n = await node(b[fields[i]]);
          if (
            !n ||
            n.kind !== kinds[i] ||
            !(await visible(n)) ||
            (prior && n.parent_id !== prior.id)
          )
            fail(400, "اختيارات التسجيل الدراسي غير مترابطة");
          prior = n;
        }
        const enrollment = Object.fromEntries(fields.map((f) => [f, b[f]]));
        await db.run("UPDATE users SET enrollment=? WHERE id=?", JSON.stringify(enrollment),
          user.id);
        return send({
          enrollment,
          user: safeUser(
            await db.get("SELECT * FROM users WHERE id=?", user.id),
          ),
        });
      }
      if (path === "/api/admin/nodes" && method === "GET") {
        admin();
        return send({
          nodes: (await db.all("SELECT * FROM nodes ORDER BY sort_order,title"))
            .map(unpack),
        });
      }
      if (path === "/api/admin/nodes" && method === "POST") {
        admin();
        const b = await body(req);
        if (await node(b.id)) fail(409, "المعرّف موجود بالفعل");
        return send({ node: await saveNodeAtomically(b, user) }, 201);
      }
      const historyMatch = path.match(
        /^\/api\/admin\/nodes\/([^/]+)\/(history|restore)$/,
      );
      if (historyMatch) {
        admin();
        if (historyMatch[2] === "history" && method === "GET")
          return send({
            history: (await db.all("SELECT * FROM history WHERE node_id=? ORDER BY id DESC", historyMatch[1]))
              .map((h) => ({
                id: h.id,
                snapshot: JSON.parse(h.snapshot),
                createdAt: h.created_at,
              })),
          });
        if (historyMatch[2] === "restore" && method === "POST") {
          const b = await body(req),
            h = await db.get("SELECT * FROM history WHERE id=? AND node_id=?", b.historyId, historyMatch[1]);
          if (!h) fail(404, "الإصدار غير موجود");
          return send({ node: await saveNodeAtomically(JSON.parse(h.snapshot), user) });
        }
      }
      const nodeMatch = path.match(/^\/api\/admin\/nodes\/([^/]+)$/);
      if (nodeMatch && method === "PUT") {
        admin();
        if (!(await node(nodeMatch[1]))) fail(404, "المحتوى غير موجود");
        return send({
          node: await saveNodeAtomically({ ...(await body(req)), id: nodeMatch[1] }, user),
        });
      }
      if (path === "/api/admin/export" && method === "GET") {
        admin();
        return send({
          schemaVersion: 1,
          nodes: (await db.all("SELECT * FROM nodes ORDER BY rowid"))
            .map(unpack),
        });
      }
      if (path === "/api/admin/import" && method === "POST") {
        admin();
        const b = await body(req);
        if (!Array.isArray(b.nodes) || b.nodes.length > 1000)
          fail(400, "قائمة الاستيراد غير صالحة");
        // All or nothing: one invalid node rolls back the whole import.
        await db.transaction(async (tx) => {
          const ids = new Set();
          for (const n of b.nodes) {
            if (ids.has(n.id)) fail(400, "معرّفات مكررة");
            ids.add(n.id);
            await saveNode(n, user, tx);
          }
        });
        return send({ ok: true, count: b.nodes.length });
      }
      if (path === "/api/admin/users" && method === "GET") {
        auth();
        if (user.role !== "super_admin") fail(403, "للمشرف الرئيسي فقط");
        const [rows, counts, primary] = await Promise.all([
          db.all("SELECT * FROM users ORDER BY created_at DESC"),
          db.all("SELECT user_id, COUNT(*) AS n FROM sessions WHERE expires>? GROUP BY user_id", Date.now()),
          primaryAdminId(),
        ]);
        const sessions = new Map(counts.map((c) => [c.user_id, Number(c.n)]));
        return send({ users: rows.map((u) => listedUser(u, sessions, primary)) });
      }
      if (path === "/api/admin/audit" && method === "GET") {
        auth();
        if (user.role !== "super_admin") fail(403, "للمشرف الرئيسي فقط");
        const rows = await db.all(
          "SELECT a.id,a.action,a.details,a.created_at AS at,a.actor_id AS actorId,a.target_id AS targetId,actor.name AS actorName,target.name AS targetName FROM audit_log a LEFT JOIN users actor ON actor.id=a.actor_id LEFT JOIN users target ON target.id=a.target_id ORDER BY a.id DESC LIMIT 100");
        return send({ entries: rows.map((r) => ({ ...r, details: JSON.parse(r.details || "{}") })) });
      }
      if (path === "/api/admin/users" && method === "POST") {
        auth();
        if (user.role !== "super_admin") fail(403, "للمشرف الرئيسي فقط");
        const b = await body(req),
          name = String(b.name || b.displayName || "").trim(),
          email = String(b.username || b.email || "")
            .trim()
            .toLowerCase(),
          password = String(b.password || "");
        if (
          name.length < 2 ||
          name.length > 100 ||
          !(
            /^[a-zA-Z0-9_-]{3,40}$/.test(email) || /^\S+@\S+\.\S+$/.test(email)
          ) ||
          password.length < 12 ||
          password.length > 200 ||
          !roles.includes(b.role)
        )
          fail(400, "بيانات الحساب غير صالحة");
        if (await db.get("SELECT id FROM users WHERE email=?", email))
          fail(409, "البريد مسجل");
        if (
          b.teacherId &&
          (await db.get("SELECT role FROM users WHERE id=?", b.teacherId))
            ?.role !== "teacher"
        )
          fail(400, "المعلم غير صالح");
        const id = token().slice(0, 24);
        await db
          .run("INSERT INTO users(id,name,email,password,role,teacher_id,disabled,must_change_password) VALUES(?,?,?,?,?,?,?,?)", id,
            name,
            email,
            hashPassword(password),
            b.role,
            b.teacherId || null,
            b.enabled === false ? 1 : 0,
            b.mustChange === true ? 1 : 0)
          .catch((e) => (isUniqueViolation(e) ? fail(409, "البريد مسجل") : Promise.reject(e)));
        await audit(db, { actorId: user.id, action: "user_create", targetId: id, details: { role: b.role, mustChange: b.mustChange === true } });
        return send(
          {
            user: safeUser(
              await db.get("SELECT * FROM users WHERE id=?", id),
            ),
          },
          201,
        );
      }
      const um = path.match(/^\/api\/admin\/users\/([^/]+)$/);
      if (um && method === "PUT") {
        auth();
        if (user.role !== "super_admin") fail(403, "للمشرف الرئيسي فقط");
        const b = await body(req),
          u = await db.get("SELECT * FROM users WHERE id=?", um[1]);
        if (!u) fail(404, "المستخدم غير موجود");
        if (b.role && !roles.includes(b.role)) fail(400, "دور غير صالح");
        const name = b.name === undefined ? u.name : String(b.name).trim();
        const email = b.email === undefined ? u.email : String(b.email).trim().toLowerCase();
        if (name.length < 2 || name.length > 100) fail(400, "الاسم من 2 إلى 100 حرف");
        if (email.length > 254 || !(/^[a-zA-Z0-9_-]{3,40}$/.test(email) || /^\S+@\S+\.\S+$/.test(email)))
          fail(400, "البريد أو اسم الدخول غير صالح");
        const role = b.role || u.role;
        const disabled = b.enabled === undefined ? u.disabled : b.enabled ? 0 : 1;
        const changed = [
          name !== u.name && "name",
          email !== u.email && "email",
          role !== u.role && "role",
          !!disabled !== !!u.disabled && "enabled",
          b.teacherId !== undefined && (b.teacherId || null) !== u.teacher_id && "teacher",
        ].filter(Boolean);
        const sensitive = changed.some((f) => ["email", "role", "enabled"].includes(f));
        if (
          u.id === user.id &&
          (disabled || role !== "super_admin")
        )
          fail(400, "لا يمكنك إزالة صلاحيتك الرئيسية");
        const primary = await primaryAdminId();
        if (u.id === primary && u.id !== user.id && changed.length)
          fail(403, "حساب المشرف الرئيسي الأول محمي؛ يعدّله صاحبه فقط");
        if (u.role === "super_admin" && (disabled || role !== "super_admin")) {
          const others = (await db.get("SELECT COUNT(*) AS n FROM users WHERE role='super_admin' AND disabled=0 AND id<>?", u.id)).n;
          if (!Number(others)) fail(400, "يجب أن يبقى مشرف رئيسي مفعّل واحد على الأقل");
        }
        if (b.teacherId) {
          const t = await db.get("SELECT * FROM users WHERE id=?", b.teacherId);
          if (t?.role !== "teacher") fail(400, "المعلم غير صالح");
        }
        if (sensitive) await confirmActor(b, u.id);
        if (email !== u.email && (await db.get("SELECT id FROM users WHERE email=? AND id<>?", email, u.id)))
          fail(409, "البريد مسجل لحساب آخر");
        await db.transaction(async (tx) => {
          await tx.run("UPDATE users SET name=?,email=?,role=?,teacher_id=?,disabled=? WHERE id=?", name, email, role,
            b.teacherId === undefined ? u.teacher_id : b.teacherId || null,
            disabled,
            u.id);
          // A new role, sign-in name or state takes effect at the next sign-in.
          if (sensitive) await tx.run("DELETE FROM sessions WHERE user_id=?", u.id);
          if (changed.length)
            await audit(tx, { actorId: user.id, action: "user_update", targetId: u.id, details: { fields: changed, ...(role !== u.role ? { from: u.role, to: role } : {}) } });
        }).catch((e) => (isUniqueViolation(e) ? fail(409, "البريد مسجل لحساب آخر") : Promise.reject(e)));
        return send({
          user: safeUser(
            await db.get("SELECT * FROM users WHERE id=?", u.id),
          ),
        });
      }
      // The administrator sets a temporary password. The account's progress,
      // points, achievements and parent links are not touched; its sessions end.
      const up = path.match(/^\/api\/admin\/users\/([^/]+)\/(password|revoke-sessions)$/);
      if (up && method === "POST") {
        auth();
        if (user.role !== "super_admin") fail(403, "للمشرف الرئيسي فقط");
        const b = await body(req),
          u = await db.get("SELECT * FROM users WHERE id=?", up[1]);
        if (!u) fail(404, "المستخدم غير موجود");
        if (u.id !== user.id && u.id === (await primaryAdminId()))
          fail(403, "حساب المشرف الرئيسي الأول محمي؛ يعدّله صاحبه فقط");
        if (up[2] === "password") {
          if (u.id === user.id) fail(400, "غيّر كلمة مرورك من «تغيير كلمة المرور» في حسابك");
          const next = String(b.password || "");
          const problem = passwordProblem(next, { min: 12, email: u.email });
          if (problem) fail(400, problem);
          await confirmActor(b, u.id);
          const mustChange = b.mustChange !== false;
          await db.transaction(async (tx) => {
            await tx.run("UPDATE users SET password=?,must_change_password=?,password_changed_at=? WHERE id=?", hashPassword(next), mustChange ? 1 : 0, Date.now(), u.id);
            const ended = await tx.run("DELETE FROM sessions WHERE user_id=?", u.id);
            await audit(tx, { actorId: user.id, action: "password_reset", targetId: u.id, details: { mustChange, sessions: ended?.changes ?? 0 } });
          });
          return send({ ok: true, user: safeUser(await db.get("SELECT * FROM users WHERE id=?", u.id)) });
        }
        await confirmActor(b, u.id);
        // Ending your own sessions keeps the one you are using.
        const ended = u.id === user.id
          ? await db.run("DELETE FROM sessions WHERE user_id=? AND token<>?", u.id, session.token)
          : await db.run("DELETE FROM sessions WHERE user_id=?", u.id);
        await audit(db, { actorId: user.id, action: "sessions_revoke", targetId: u.id, details: { sessions: ended?.changes ?? 0 } });
        return send({ ok: true, ended: ended?.changes ?? 0 });
      }
      // ---- parent follow-up: a student makes a one-time code, the parent
      // enters it, and then sees only the students linked to them.
      if (path === "/api/parent/link-code" && method === "POST") {
        auth();
        if (user.role !== "student") fail(403, "كود الربط من حساب الطالب فقط");
        rate(`code:${user.id}`, 10);
        return send(await newLinkCode(db, user.id, randomBytes));
      }
      // Check a code first: the parent sees whose account it is before linking.
      if (path === "/api/parent/link/preview" && method === "POST") {
        auth();
        if (user.role !== "parent") fail(403, "لحساب ولي الأمر فقط");
        rate(`link:${user.id}`, 20);
        const child = await previewLinkCode(db, (await body(req)).code);
        if (!child) fail(400, "الرمز غير صحيح أو انتهت صلاحيته. اطلب رمزًا جديدًا من حساب طفلك.");
        return send({ child });
      }
      if (path === "/api/parent/link" && method === "POST") {
        auth();
        if (user.role !== "parent") fail(403, "لحساب ولي الأمر فقط");
        rate(`link:${user.id}`, 10);
        const studentId = await useLinkCode(db, user.id, (await body(req)).code);
        if (!studentId) fail(400, "الرمز غير صحيح أو انتهت صلاحيته. اطلب رمزًا جديدًا من حساب طفلك.");
        return send({ linked: true });
      }
      const parentMatch = path.match(/^\/api\/parent\/children(?:\/([^/]+))?$/);
      if (parentMatch) {
        auth();
        if (user.role !== "parent") fail(403, "لحساب ولي الأمر فقط");
        if (method === "GET" && !parentMatch[1]) {
          const children = await db.all("SELECT u.* FROM parent_links p JOIN users u ON u.id=p.student_id WHERE p.parent_id=? AND u.disabled=0 ORDER BY p.created_at", user.id);
          const period = new URL(req.url, "http://x").searchParams.get("period") || "all";
          return send({ parent: { name: user.name }, children: await Promise.all(children.map((c) => childReport(db, c, period))) });
        }
        if (method === "DELETE" && parentMatch[1]) {
          await db.run("DELETE FROM parent_links WHERE parent_id=? AND student_id=?", user.id, parentMatch[1]);
          return send({ unlinked: true });
        }
        fail(405, "العملية غير متاحة");
      }
      if (path === "/api/reports" && method === "GET") {
        auth();
        if (!["super_admin", "content_admin", "teacher"].includes(user.role))
          fail(403, "لا تملك صلاحية التقارير");
        return send({ students: await report(user) });
      }
      if (path === "/api/admin/media" && method === "POST") {
        admin();
        if (!uploadsAllowed())
          fail(409, "رفع الملفات متوقف مؤقتًا حتى يتوفر تخزين دائم للوسائط، حتى لا يضيع الملف بعد إعادة تشغيل الخادم. وسائط الدروس المضمّنة تعمل كما هي.", "uploads");
        const mime = (req.headers["content-type"] || "").split(";")[0];
        const bytes = await body(req, true);
        const checks = {
          "image/png": () =>
            bytes
              .subarray(0, 8)
              .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
          "image/jpeg": () =>
            bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255,
          "image/webp": () =>
            bytes.toString("ascii", 0, 4) === "RIFF" &&
            bytes.toString("ascii", 8, 12) === "WEBP",
          "video/mp4": () => bytes.toString("ascii", 4, 8) === "ftyp",
          "video/webm": () =>
            bytes.subarray(0, 4).equals(Buffer.from([26, 69, 223, 163])),
          "application/pdf": () => bytes.toString("ascii", 0, 5) === "%PDF-",
        };
        if (!checks[mime]?.()) fail(400, "نوع الملف أو توقيعه غير مسموح");
        const id = token().slice(0, 24),
          ext = {
            "image/png": "png",
            "image/jpeg": "jpg",
            "image/webp": "webp",
            "video/mp4": "mp4",
            "video/webm": "webm",
            "application/pdf": "pdf",
          }[mime];
        const filename = `${id}.${ext}`;
        writeFileSync(join(uploadDir, filename), bytes, {
          flag: "wx",
          mode: 0o600,
        });
        await db.run("INSERT INTO media(id,filename,mime,size,owner_id) VALUES(?,?,?,?,?)", id, filename, mime, bytes.length, user.id);
        return send(
          { media: { id, url: `/api/media/${id}`, mime, size: bytes.length } },
          201,
        );
      }
      const mm = path.match(/^\/api\/media\/([a-z0-9]+)$/);
      if (mm && method === "GET") {
        auth();
        const media = await db.get("SELECT * FROM media WHERE id=?", mm[1]);
        if (!media) fail(404, "الوسائط غير موجودة");
        if (!["super_admin", "content_admin"].includes(user.role)) {
          const all = await db.all("SELECT * FROM nodes");
          const byId = new Map(all.map((n) => [n.id, n]));
          const permitted = all.some((n) => n.kind === "lesson" && visibleIn(n, byId) &&
            enrollmentAllowsIn(user, n, byId) && n.content.includes(`/api/media/${media.id}`));
          if (!permitted) fail(403, "هذه الوسائط غير متاحة في دروسك");
        }
        res.writeHead(200, {
          "Content-Type": media.mime,
          "Content-Length": media.size,
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": "default-src 'none'; sandbox",
          "Content-Disposition": `${media.mime === "application/pdf" ? "attachment" : "inline"}; filename="${media.filename}"`,
        });
        res.end(readFileSync(join(uploadDir, media.filename)));
        return;
      }
      if (path === "/api/progress" && method === "GET") {
        auth();
        return send(await progressFor(user.id));
      }
      const lm = path.match(
        /^\/api\/lessons\/([^/]+)(?:\/(answers|complete|state|help|apply|ask|map-read))?$/,
      );
      if (lm) {
        auth();
        const n = await lessonFor(lm[1], user),
          lesson = unpack(n);
        // A bundled lesson opens here with its full content and activities.
        if (bundled(n)) {
          lesson.content = lessonContent(n);
          lesson.bundled = true;
        }
        const qs = lesson.content.questions || [];
        if (method === "GET" && !lm[2]) {
          await db.run("INSERT INTO learning_state(user_id,lesson_id,state,updated_at) VALUES(?,?,'{}',?) ON CONFLICT(user_id,lesson_id) DO UPDATE SET updated_at=excluded.updated_at", user.id, n.id, Date.now());
          if (!["super_admin", "content_admin"].includes(user.role))
            lesson.content.questions = qs
              .filter((q) => !q.duplicateOf)
              .map(({ answer, explanation, hints, ...rest }) => rest);
          // Three independent reads, sent together.
          const [saved, reward, answers] = await Promise.all([
            db.get("SELECT state FROM learning_state WHERE user_id=? AND lesson_id=?", user.id, n.id),
            db.get("SELECT 1 FROM rewards WHERE user_id=? AND lesson_id=?", user.id, n.id),
            db.all("SELECT question_id AS questionId,correct,attempts FROM answers WHERE user_id=? AND lesson_id=?", user.id, n.id),
          ]);
          return send({
            lesson,
            progress: {
              state: JSON.parse(saved?.state || "{}"),
              completed: !!reward,
              answers,
            },
          });
        }
        if (method === "PUT" && lm[2] === "state") {
          const b = await body(req);
          const allowed = ["resourceId", "locationId", "mode", "questionId"];
          if (Object.keys(b).some((k) => !allowed.includes(k)))
            fail(400, "حقول حالة التعلم غير صالحة");
          const state = {};
          for (const k of allowed)
            if (b[k] !== undefined && b[k] !== null) {
              if (typeof b[k] !== "string" || b[k].length > 100)
                fail(400, "قيمة حالة التعلم غير صالحة");
              state[k] = b[k];
            }
          if (
            state.mode &&
            ![
              "discover",
              "guided",
              "explore",
              "quiz",
              "practice",
              "assessment",
              "resources",
              "map",
              "symbols",
              "interactive",
              "summary",
              "objectives",
              "concepts",
            ].includes(state.mode)
          )
            fail(400, "وضع التعلم غير صالح");
          const resources = lesson.content.resources || [];
          const resource = resources.find((r) => r.id === state.resourceId);
          if (state.resourceId && !resource) fail(400, "المورد غير موجود");
          if (
            state.locationId &&
            (!resource ||
              !resource.locations?.some((l) => l.id === state.locationId))
          )
            fail(400, "الموقع غير موجود");
          if (state.questionId && !qs.some((q) => q.id === state.questionId))
            fail(400, "السؤال غير موجود");
          await db.run("INSERT INTO learning_state(user_id,lesson_id,state,updated_at) VALUES(?,?,?,?) ON CONFLICT(user_id,lesson_id) DO UPDATE SET state=excluded.state,updated_at=excluded.updated_at", user.id, n.id, JSON.stringify(state), Date.now());
          return send({ state });
        }
        if (method === "POST" && lm[2] === "answers") {
          rate(`answer:${user.id}`, 90);
          const b = await body(req),
            q = qs.find((q) => q.id === b.questionId);
          if (!q) fail(400, "السؤال غير موجود");
          if (b.answer === undefined || JSON.stringify(b.answer).length > 20000)
            fail(400, "الإجابة غير صالحة");
          const check = await learning.check({ actor: helpActor(), user, lessonId: n.id, q, answer: b.answer });
          if (check.empty) return send({ empty: true, correct: false, questionId: q.id, ...check });
          // A repeated answer is not another attempt; a shown answer earns no credit.
          if (!check.counted) return send({ ...check, questionId: q.id, hint: check.correct ? null : gradedHint(q, Math.max(1, check.wrong), b.answer), explanation: check.correct ? q.explanation || "" : "" });
          const correct = check.credit;
          await db.run("INSERT INTO answers(user_id,lesson_id,question_id,correct) VALUES(?,?,?,?) ON CONFLICT(user_id,lesson_id,question_id) DO UPDATE SET correct=MAX(answers.correct,excluded.correct),attempts=answers.attempts+1", user.id, n.id, q.id, +correct);
          // The classroom lesson with the same id feeds the parent report too.
          await logEvent(db, user, n.id, ["choice", "boolean"].includes(q.type) && !q.kind ? "question" : "activity", q.id, correct);
          return send({
            ...check,
            hint: check.correct ? null : gradedHint(q, Math.max(1, check.wrong), b.answer),
            explanation: check.correct ? q.explanation || "" : "",
            questionId: q.id,
          });
        }
        if (method === "POST" && ["help", "apply"].includes(lm[2])) return await supportRoute(lm[2], n.id, lesson.content);
        if (method === "POST" && lm[2] === "ask") return await askRoute(lesson.title, lesson.content);
        if (lm[2] === "map-read") return await mapReadRoute(n.id);
        if (method === "POST" && lm[2] === "complete") {
          if (!qs.length) fail(400, "الدرس لا يحتوي على تقييم معتمد");
          // A bundled lesson is complete as in the learning record: its
          // journey, its main activity and five short questions.
          if (bundled(n) && user.role === "student") {
            if ((await childReport(db, user)).lessons.find((l) => l.id === n.id)?.status !== "done")
              fail(409, "أكمل رحلة الدرس ونشاطه الرئيسي وخمسة أسئلة قصيرة أولًا");
          } else if (bundled(n)) {
            // Staff preview: nothing to award.
            fail(409, "إكمال الدرس للطلاب فقط");
          }
          const solved = bundled(n) ? qs.map((q) => q.id) : (await db.all("SELECT question_id FROM answers WHERE user_id=? AND lesson_id=? AND correct=1", user.id, n.id))
            .map((a) => a.question_id);
          if (qs.some((q) => !solved.includes(q.id)))
            fail(409, "أكمل أسئلة الدرس أولًا");
          const xp = Math.min(
            100,
            Math.max(0, Number(lesson.content.completionXp) || 30),
          );
          const result = await db.run("INSERT OR IGNORE INTO rewards(user_id,lesson_id,xp) VALUES(?,?,?)", user.id, n.id, xp);
          return send({
            completed: true,
            awarded: result.changes ? xp : 0,
            xp: (await db.get("SELECT SUM(xp) AS xp FROM rewards WHERE user_id=?", user.id)).xp,
          });
        }
      }
      if (path === "/api/ai" && method === "POST") {
        auth();
        if (!tutor.canUse(user))
          fail(403, "المعلم المتصل متاح لفريق التعليم فقط حاليًا");
        rate(`ai:${user.id}`, 10);
        const b = await body(req);
        if (b.consent !== true)
          fail(400, "الموافقة على إرسال السؤال لخدمة الذكاء الاصطناعي مطلوبة");
        if (
          typeof b.message !== "string" ||
          !b.message.trim() ||
          b.message.length > 1000
        )
          fail(400, "السؤال يجب أن يكون بين 1 و1000 حرف");
        if (
          b.previousResponse !== undefined &&
          (typeof b.previousResponse !== "string" ||
            b.previousResponse.length > 1000)
        )
          fail(400, "سياق المتابعة غير صالح");
        if (
          b.attempt !== undefined &&
          (typeof b.attempt !== "string" || b.attempt.length > 1000)
        )
          fail(400, "المحاولة التعليمية غير صالحة");
        const lessonNode = await lessonFor(b.lessonId, user);
        const lesson = unpack(lessonNode);
        if (tutor.name === "cloudflare" &&
            (!(await visible(lessonNode)) || lesson.content.reviewRequired !== false))
          fail(409, "راجع الدرس وانشره قبل استخدام المعلم المتصل");
        const assessmentQuestion = b.questionId
          ? (lesson.content.questions || []).find((q) => q.id === b.questionId)
          : null;
        if (b.questionId && !assessmentQuestion) fail(400, "السؤال غير موجود");
        const assessment = assessmentQuestion
          ? {
              questionId: assessmentQuestion.id,
              prompt: assessmentQuestion.prompt,
              approvedAnswer: assessmentQuestion.answer,
              explanation: assessmentQuestion.explanation || "",
              hint: assessmentQuestion.hint || "",
              studentAttempt: b.attempt || "",
            }
          : null;
        let sources = (lesson.content.sources || []).filter(
          (s) => s.approved === true && s.id && s.text,
        );
        if (!sources.length)
          fail(409, "أضف مصادر مراجعة للدرس قبل تشغيل المساعد");
        const resource = (lesson.content.resources || []).find(
          (r) => r.id === b.resourceId,
        );
        if (b.resourceId && !resource) fail(400, "المورد غير موجود");
        if (
          b.locationId &&
          !resource?.locations?.some((l) => l.id === b.locationId)
        )
          fail(400, "الموقع غير موجود");
        const normalize = (t) =>
          String(t)
            .replace(/[أإآ]/g, "ا")
            .replace(/[\u064B-\u065F]/g, "")
            .toLowerCase();
        const terms =
          normalize(
            [
              b.message,
              b.previousResponse,
              assessmentQuestion?.prompt,
              resource?.label,
              resource?.locations?.find((l) => l.id === b.locationId)?.name,
            ]
              .filter(Boolean)
              .join(" "),
          ).match(/[\p{L}\p{N}]{3,}/gu) || [];
        const stop = new Set([
          "ماذا",
          "كيف",
          "لماذا",
          "التي",
          "الذي",
          "هذا",
          "هذه",
          "على",
          "الى",
          "اين",
          "اشرح",
          "اريد",
          "معنى",
          "تعني",
        ]);
        const keywords = [...new Set(terms.filter((t) => !stop.has(t)))];
        sources = sources
          .map((s) => ({
            ...s,
            rank: keywords.reduce(
              (score, t) =>
                score + (normalize(s.text + " " + s.title).includes(t) ? 1 : 0),
              0,
            ),
          }))
          .filter((s) => s.rank > 0)
          .sort((a, b) => b.rank - a.rank)
          .slice(0, 3);
        if (!sources.length)
          fail(
            409,
            "لا توجد فقرة مصدرية مرتبطة بهذا السؤال؛ اختر موردًا أو أعد صياغة السؤال",
          );
        if (!tutor.configured)
          fail(503, "خدمة الذكاء الاصطناعي غير مهيأة؛ أضف مفتاح الخادم");
        const approvedQuestions = (lesson.content.questions || [])
          .filter(
            (q) => !resource || !q.resourceId || q.resourceId === resource.id,
          )
          .map(({ answer, explanation, hints, ...q }) => q);
        const context = {
          title: lesson.title,
          assessment,
          previousResponse: b.previousResponse || null,
          resource,
          locationId: b.locationId,
          sources: sources.map((s) => ({
            id: s.id,
            text: String(s.text).slice(0, 6000),
          })),
          questionBank: approvedQuestions,
          mode: ["hint", "feedback", "question", "explain"].includes(b.mode)
            ? b.mode
            : "explain",
        };
        // The per-message tick is not enough: this session must hold consent.
        if (!hasConsent())
          fail(400, "الموافقة على إرسال السؤال لخدمة الذكاء الاصطناعي مطلوبة");
        const gate = await guard.admit({ route: "tutor", user, model: tutor.model, inputChars: JSON.stringify(context).length + b.message.length + 1500, maxTokens: 500, clientSignal: clientGone.signal });
        if (!gate.ok) fail(429, gate.message, "limit");
        const output = await tutor.ask(context, b.message, gate.ticket);
        if (
          !output ||
          typeof output.message !== "string" ||
          !output.message.trim() ||
          output.message.length > 1000 ||
          !Array.isArray(output.sourceIds) ||
          !output.sourceIds.length ||
          output.sourceIds.some((id) => !sources.some((s) => s.id === id)) ||
          /[<>]/.test(output.message)
        )
          fail(502, "إجابة المساعد لم تجتز التحقق");
        if (
          output.questionId !== null &&
          (typeof output.questionId !== "string" ||
            !approvedQuestions.some((q) => q.id === output.questionId))
        )
          fail(502, "سؤال غير معتمد");
        return send({
          message: output.message,
          sourceIds: output.sourceIds,
          question: output.questionId
            ? approvedQuestions.find((q) => q.id === output.questionId)
            : null,
        });
      }
      fail(404, "المسار غير موجود");
    } catch (e) {
      send(
        {
          error: e.status ? e.message : "تعذر إتمام الطلب",
          ...(e.status && e.reason ? { reason: e.reason } : {}),
        },
        e.status || 500,
      );
    }
  }
  // app.db: the node:sqlite connection itself for sqlite (tests read and
  // seed with it directly), null for turso. app.store: the async store.
  return {
    handler,
    get db() {
      return db?.raw ?? null;
    },
    get store() {
      return db;
    },
    ready,
    close: async () => {
      await ready.catch(() => {});
      await db?.close();
    },
  };
}
// Starts listening only once the database is ready. A missing or wrong
// configuration, an unreachable Turso or an uninitialised schema stops the
// process with a message that names no URL or token.
export async function startServer(options = {}) {
  let app;
  try {
    app = createApp(options);
    await app.ready;
  } catch (e) {
    console.error(`Lamis API did not start: ${e?.message || e}`);
    process.exitCode = 1;
    await app?.close().catch(() => {});
    throw e;
  }
  console.log(`Database: ${app.store.provider}.`);
  const server = http.createServer(app.handler);
  server.listen(
    Number(process.env.PORT || 3100),
    process.env.HOST || "127.0.0.1",
    () =>
      console.log(
        `Lamis API listening on http://${process.env.HOST || "127.0.0.1"}:${process.env.PORT || 3100}`,
      ),
  );
  return { ...app, server };
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
)
  startServer().catch(() => process.exit(1));


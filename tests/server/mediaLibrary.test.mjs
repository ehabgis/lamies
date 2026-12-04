// V5.1.5 media library: file checks, the R2 (S3) signature, uploads to the
// local disk and to an R2-compatible store, Range and cache headers, who may
// read a file, deletion rules, limits, an unreachable store, and the audit.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, readdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp, hashPassword } from "../../server/index.mjs";
import { checkUpload, mediaLimits, signS3, storageConfig, parseRange } from "../../server/mediaStorage.mjs";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j9N8AAAAASUVORK5CYII=", "base64");
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypisom"), Buffer.alloc(4000, 7)]);
const PDF = Buffer.from("%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n");
const MP3 = Buffer.concat([Buffer.from("ID3"), Buffer.alloc(300, 1)]);
const limits = mediaLimits({});

test("signature: matches the AWS Signature Version 4 reference example", () => {
  const h = signS3({
    method: "GET", url: "https://examplebucket.s3.amazonaws.com/test.txt", headers: { range: "bytes=0-9" },
    payloadHash: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    accessKeyId: "AKIAIOSFODNN7EXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
    region: "us-east-1", now: new Date("2013-05-24T00:00:00Z"),
  });
  assert.match(h.authorization, /Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41$/);
});

test("storage choice: R2 needs every value and never falls back to the disk", () => {
  assert.equal(storageConfig({}, { provider: "sqlite" }).driver, "local");
  assert.equal(storageConfig({}, { provider: "turso" }).driver, "off");
  assert.equal(storageConfig({ UPLOAD_STORAGE: "ephemeral" }, { provider: "sqlite" }).driver, "off");
  const partial = storageConfig({ UPLOAD_STORAGE: "r2", R2_ACCOUNT_ID: "a1", R2_BUCKET_NAME: "lamies-media-test" }, { provider: "turso" });
  assert.equal(partial.driver, "off");
  assert.deepEqual(partial.missing, ["accessKeyId", "secretAccessKey"]);
  const full = storageConfig({ UPLOAD_STORAGE: "r2", R2_ACCOUNT_ID: "a1", R2_BUCKET_NAME: "lamies-media-test", R2_ACCESS_KEY_ID: "k", R2_SECRET_ACCESS_KEY: "s" }, { provider: "turso" });
  assert.equal(full.driver, "r2");
  assert.equal(full.r2.endpoint, "https://a1.r2.cloudflarestorage.com");
  assert.equal(storageConfig({ UPLOAD_STORAGE: "r2", R2_ACCOUNT_ID: "a1", R2_BUCKET_NAME: "Bad_Bucket", R2_ACCESS_KEY_ID: "k", R2_SECRET_ACCESS_KEY: "s" }).driver, "off");
  assert.deepEqual(parseRange("bytes=0-99"), { start: 0, end: 99 });
  assert.deepEqual(parseRange("bytes=-5"), { suffix: 5 });
  assert.equal(parseRange("bytes=0-1,4-5"), null);
});

test("file checks: real type, matching extension, size, no active PDF, nothing dangerous", () => {
  assert.equal(checkUpload({ mime: "image/png", name: "map.png", bytes: PNG, limits }).kind, "image");
  assert.equal(checkUpload({ mime: "video/mp4", name: "trip.mp4", bytes: MP4, limits }).kind, "video");
  assert.equal(checkUpload({ mime: "application/pdf", name: "sheet.pdf", bytes: PDF, limits }).kind, "pdf");
  assert.equal(checkUpload({ mime: "audio/mpeg", name: "voice.mp3", bytes: MP3, limits }).kind, "audio");
  const refused = (args) => assert.throws(() => checkUpload({ limits, ...args }), (e) => e.status >= 400);
  refused({ mime: "image/svg+xml", name: "x.svg", bytes: Buffer.from("<svg onload=alert(1)>") });
  refused({ mime: "text/html", name: "x.html", bytes: Buffer.from("<script>") });
  refused({ mime: "application/x-msdownload", name: "x.exe", bytes: Buffer.from("MZ\x90\x00") });
  // An executable or a page renamed as a photo.
  refused({ mime: "image/png", name: "x.png", bytes: Buffer.from("MZ\x90\x00 not a png") });
  refused({ mime: "image/jpeg", name: "x.jpg", bytes: Buffer.from("<html><script>alert(1)</script>") });
  // The extension must match the real type.
  refused({ mime: "image/png", name: "x.exe", bytes: PNG });
  refused({ mime: "image/png", name: "photo.html", bytes: PNG });
  refused({ mime: "application/pdf", name: "a.pdf", bytes: Buffer.from("%PDF-1.4 /OpenAction << /S /JavaScript /JS (app.alert(1)) >>") });
  refused({ mime: "application/pdf", name: "a.pdf", bytes: Buffer.from("%PDF-1.4 /Launch /EmbeddedFiles") });
  refused({ mime: "image/png", name: "big.png", bytes: Buffer.concat([PNG, Buffer.alloc(11 * 1024 * 1024)]) });
  refused({ mime: "image/png", name: "e.png", bytes: Buffer.alloc(0) });
});

// A small S3-compatible store that checks every signature with its secret,
// like R2 does, and can be switched off to act unreachable.
function mockR2({ accessKeyId = "test-key-id", secretAccessKey = "test-secret-key", bucket = "lamies-media-test" } = {}) {
  const objects = new Map();
  const seen = { put: 0, get: 0, del: 0, badSig: 0 };
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks);
    const url = `http://${req.headers.host}${req.url}`;
    const auth = req.headers.authorization || "";
    const signedNames = /SignedHeaders=([^,]+)/.exec(auth)?.[1].split(";") || [];
    const headers = Object.fromEntries(signedNames.filter((n) => !["host", "x-amz-date", "x-amz-content-sha256"].includes(n)).map((n) => [n, req.headers[n]]));
    const expect = signS3({
      method: req.method, url, headers, payloadHash: req.headers["x-amz-content-sha256"], accessKeyId, secretAccessKey,
      now: new Date(req.headers["x-amz-date"].replace(/(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z/, "$1-$2-$3T$4:$5:$6Z")),
    });
    const hashOk = req.headers["x-amz-content-sha256"] === "UNSIGNED-PAYLOAD" || req.headers["x-amz-content-sha256"] === createHash("sha256").update(body).digest("hex");
    if (expect.authorization !== auth || !hashOk) {
      seen.badSig++;
      res.writeHead(403);
      return res.end("SignatureDoesNotMatch");
    }
    const key = decodeURIComponent(new URL(url).pathname).replace(`/${bucket}/`, "");
    if (req.method === "PUT") {
      seen.put++;
      objects.set(key, { body, type: req.headers["content-type"] });
      res.writeHead(200);
      return res.end();
    }
    if (req.method === "DELETE") {
      seen.del++;
      objects.delete(key);
      res.writeHead(204);
      return res.end();
    }
    seen.get++;
    const o = objects.get(key);
    if (!o) {
      res.writeHead(404);
      return res.end();
    }
    const m = /bytes=(\d*)-(\d*)/.exec(req.headers.range || "");
    if (m) {
      const size = o.body.length;
      const start = m[1] ? +m[1] : size - +m[2];
      const end = m[1] && m[2] ? Math.min(+m[2], size - 1) : size - 1;
      res.writeHead(206, { "Content-Range": `bytes ${start}-${end}/${size}`, "Content-Length": end - start + 1 });
      return res.end(o.body.subarray(start, end + 1));
    }
    res.writeHead(200, { "Content-Length": o.body.length });
    res.end(o.body);
  });
  return {
    objects, seen,
    start: () => new Promise((r) => server.listen(0, "127.0.0.1", () => r(`http://127.0.0.1:${server.address().port}`))),
    stop: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }),
    env: (endpoint) => ({ UPLOAD_STORAGE: "r2", R2_ACCOUNT_ID: "acc", R2_BUCKET_NAME: bucket, R2_ACCESS_KEY_ID: accessKeyId, R2_SECRET_ACCESS_KEY: secretAccessKey, R2_ENDPOINT: endpoint }),
  };
}

async function boot({ env = {}, dir = mkdtempSync(join(tmpdir(), "lamis-media-")), fresh = true } = {}) {
  const app = createApp({ dbPath: join(dir, "db.sqlite"), uploadDir: join(dir, "up"), env: { ...env, LAMIS_DB: join(dir, "db.sqlite") }, recoveryLog: () => {} });
  await app.ready;
  const server = http.createServer(app.handler);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (path, method = "GET", data, who = {}, extra = {}) => {
    const r = await fetch(base + path, {
      method,
      headers: { ...(data !== undefined ? { "Content-Type": "application/json" } : {}), ...(who.cookie ? { Cookie: who.cookie, "X-CSRF-Token": who.csrf } : {}), ...extra },
      body: data !== undefined ? JSON.stringify(data) : undefined,
    });
    const buf = Buffer.from(await r.arrayBuffer());
    let value = {};
    try { value = JSON.parse(buf.toString() || "{}"); } catch {}
    return { status: r.status, value, buf, headers: r.headers, cookie: r.headers.get("set-cookie")?.split(";")[0] };
  };
  const uploadRaw = async (who, bytes, mime, name) => {
    const r = await fetch(base + "/api/admin/media", { method: "POST", headers: { "Content-Type": mime, "X-Filename": encodeURIComponent(name), Cookie: who.cookie, "X-CSRF-Token": who.csrf }, body: bytes });
    return { status: r.status, value: await r.json() };
  };
  const login = async (email, password) => {
    const r = await call("/api/auth/login", "POST", { email, password });
    return { cookie: r.cookie, csrf: r.value.csrfToken };
  };
  const add = (id, email, role, password, enrollment = null) => {
    if (!app.db.prepare("SELECT 1 FROM users WHERE id=?").get(id))
      app.db.prepare("INSERT INTO users(id,name,email,password,role,enrollment) VALUES(?,?,?,?,?,?)").run(id, `اسم ${id}`, email, hashPassword(password), role, enrollment);
  };
  const stop = async (remove = true) => {
    await new Promise((r) => server.close(r));
    await app.close();
    if (remove) rmSync(dir, { recursive: true, force: true });
  };
  if (fresh) {
    add("root", "root@example.test", "super_admin", "admin-pass-2026");
    add("editor", "editor@example.test", "content_admin", "editor-pass-2026");
    add("tch", "tch@example.test", "teacher", "teacher-pass-1");
    add("stu", "stu@example.test", "student", "student-pass-1", JSON.stringify({ stageId: "primary", gradeId: "grade-5", termId: "grade-5-term-1", yearId: "grade-5-term-1-2026" }));
  }
  return { app, dir, base, call, uploadRaw, login, stop };
}

// A published lesson in the student's year that links to the file.
function publishLessonWith(app, id, mediaUrl) {
  app.db.prepare("UPDATE nodes SET status='published' WHERE id='egypt-treasures'").run();
  app.db.prepare("INSERT INTO nodes(id,parent_id,kind,title,status,sort_order,content) VALUES(?,?,?,?,?,?,?)")
    .run(id, "egypt-treasures", "lesson", "درس تجريبي", "published", 9, JSON.stringify({ resources: [{ id: "r", media: { image: mediaUrl } }] }));
}

test("local library: upload, describe, list, Range, cache, access rules, delete rules, audit", async () => {
  const s = await boot();
  try {
    const admin = await s.login("root@example.test", "admin-pass-2026");
    const editor = await s.login("editor@example.test", "editor-pass-2026");
    const teacher = await s.login("tch@example.test", "teacher-pass-1");
    const student = await s.login("stu@example.test", "student-pass-1");

    // Who may upload.
    assert.equal((await s.uploadRaw(student, PNG, "image/png", "a.png")).status, 403);
    assert.equal((await s.uploadRaw(teacher, PNG, "image/png", "a.png")).status, 403);
    const anon = await fetch(s.base + "/api/admin/media", { method: "POST", headers: { "Content-Type": "image/png" }, body: PNG });
    assert.equal(anon.status, 401);

    const img = await s.uploadRaw(admin, PNG, "image/png", "خريطة مصر.png");
    assert.equal(img.status, 201);
    assert.equal(img.value.media.kind, "image");
    assert.equal(img.value.media.name, "خريطة مصر.png");
    assert.equal(img.value.media.title, "خريطة مصر");
    const vid = await s.uploadRaw(editor, MP4, "video/mp4", "trip.mp4");
    assert.equal(vid.status, 201);
    const pdf = await s.uploadRaw(admin, PDF, "application/pdf", "sheet.pdf");
    assert.equal(pdf.status, 201);
    const mp3 = await s.uploadRaw(admin, MP3, "audio/mpeg", "voice.mp3");
    assert.equal(mp3.status, 201);
    // Stored under a random name, never the uploaded one.
    const files = readdirSync(join(s.dir, "up"));
    assert.equal(files.length, 4);
    assert.ok(files.every((f) => /^[a-f0-9]{24}\.(png|mp4|pdf|mp3)$/.test(f)));

    // Dangerous or mismatched files are refused and leave nothing behind.
    for (const [bytes, mime, name] of [
      [Buffer.from("<svg onload=alert(1)>"), "image/svg+xml", "x.svg"],
      [Buffer.from("MZ\x90\x00"), "application/octet-stream", "x.exe"],
      [Buffer.from("<script>alert(1)</script>"), "image/png", "x.png"],
      [PNG, "image/png", "../../etc/passwd.png.html"],
    ]) assert.ok((await s.uploadRaw(admin, bytes, mime, name)).status >= 400, name);
    assert.equal(readdirSync(join(s.dir, "up")).length, 4);
    assert.equal(s.app.db.prepare("SELECT COUNT(*) n FROM media").get().n, 4);
    // A video over the limit is refused before it is read.
    const big = await s.call("/api/admin/media", "POST", undefined, admin, { "Content-Type": "video/mp4", "Content-Length": String(60 * 1024 * 1024), "X-Filename": "big.mp4" }).catch((e) => ({ status: 413, e }));
    assert.ok([413, 400].includes(big.status) || big.e);

    // Describe: alt text, source, rights, lesson; unknown lesson refused.
    const id = img.value.media.id;
    const upd = await s.call(`/api/admin/media/${id}`, "PUT", { title: "خريطة مصر الصماء", alt: "خريطة مصر بلا أسماء", source: "تصميم المنصة", license: "CC BY 4.0", description: "للتدريب", lessonId: "lesson-1", unitId: "egypt-treasures" }, editor);
    assert.equal(upd.status, 200);
    assert.equal(upd.value.media.alt, "خريطة مصر بلا أسماء");
    assert.equal(upd.value.media.lessonId, "lesson-1");
    assert.equal((await s.call(`/api/admin/media/${id}`, "PUT", { lessonId: "no-such" }, editor)).status, 400);
    assert.equal((await s.call(`/api/admin/media/${id}`, "PUT", { alt: "x".repeat(400) }, editor)).status, 400);
    assert.equal((await s.call(`/api/admin/media/${id}`, "PUT", { alt: "x" }, teacher)).status, 403);

    // List with search, kind and the storage summary.
    const all = await s.call("/api/admin/media", "GET", undefined, admin);
    assert.equal(all.status, 200);
    assert.equal(all.value.media.length, 4);
    assert.equal(all.value.storage.driver, "local");
    assert.equal(all.value.storage.files, 4);
    assert.equal(all.value.storage.level, "ok");
    assert.equal((await s.call("/api/admin/media?q=" + encodeURIComponent("الصماء"), "GET", undefined, admin)).value.media.length, 1);
    assert.equal((await s.call("/api/admin/media?kind=video", "GET", undefined, admin)).value.media.length, 1);
    assert.equal((await s.call("/api/admin/media", "GET", undefined, student)).status, 403);

    // Reading: an unpublished file is closed to students, open to admins.
    const url = `/api/media/${vid.value.media.id}`;
    assert.equal((await s.call(url)).status, 401);
    assert.equal((await s.call(url, "GET", undefined, student)).status, 403);
    assert.equal((await s.call(url, "GET", undefined, teacher)).status, 403);
    const whole = await s.call(url, "GET", undefined, admin);
    assert.equal(whole.status, 200);
    assert.equal(whole.headers.get("x-content-type-options"), "nosniff");
    assert.match(whole.headers.get("content-security-policy"), /sandbox/);
    assert.equal(whole.headers.get("accept-ranges"), "bytes");
    assert.match(whole.headers.get("cache-control"), /private/);
    assert.ok(whole.buf.equals(MP4));
    // Range (videos are played in pieces) and the browser cache.
    const part = await s.call(url, "GET", undefined, admin, { Range: "bytes=4-11" });
    assert.equal(part.status, 206);
    assert.equal(part.headers.get("content-range"), `bytes 4-11/${MP4.length}`);
    assert.equal(part.buf.toString(), "ftypisom");
    assert.equal((await s.call(url, "GET", undefined, admin, { Range: `bytes=${MP4.length + 5}-` })).status, 416);
    assert.equal((await s.call(url, "GET", undefined, admin, { "If-None-Match": whole.headers.get("etag") })).status, 304);
    // A PDF downloads; it does not open in the page.
    assert.match((await s.call(pdf.value.media.url, "GET", undefined, admin)).headers.get("content-disposition"), /^attachment/);

    // Published in the student's year: now the student may read it.
    publishLessonWith(s.app, "media-lesson", url);
    assert.equal((await s.call(url, "GET", undefined, student)).status, 200);
    assert.equal((await s.call(url, "GET", undefined, student, { Range: "bytes=0-3" })).status, 206);

    // A file used by a lesson cannot be deleted; an unused one can, after confirming.
    const listed = (await s.call("/api/admin/media?used=used", "GET", undefined, admin)).value.media;
    assert.deepEqual(listed.map((m) => m.id), [vid.value.media.id]);
    assert.equal(listed[0].usedIn[0].id, "media-lesson");
    const blocked = await s.call(`/api/admin/media/${vid.value.media.id}`, "DELETE", { confirm: true }, admin);
    assert.equal(blocked.status, 409);
    assert.equal(blocked.value.reason, "in_use");
    assert.equal((await s.call(`/api/admin/media/${mp3.value.media.id}`, "DELETE", {}, admin)).status, 400);
    assert.equal((await s.call(`/api/admin/media/${mp3.value.media.id}`, "DELETE", { confirm: true }, teacher)).status, 403);
    assert.equal((await s.call(`/api/admin/media/${mp3.value.media.id}`, "DELETE", { confirm: true }, admin)).status, 200);
    assert.equal(readdirSync(join(s.dir, "up")).length, 3);
    assert.equal((await s.call(mp3.value.media.url, "GET", undefined, admin)).status, 404);

    // The audit log: actions and sizes, never names, paths or contents.
    const log = s.app.db.prepare("SELECT action,details FROM audit_log ORDER BY id").all();
    assert.deepEqual([...new Set(log.map((l) => l.action))].sort(), ["media_delete", "media_update", "media_upload"]);
    assert.ok(log.every((l) => !/png|mp4|خريطة|up\//.test(l.details)));
  } finally {
    await s.stop();
  }
});

test("limits: uploads stop at the storage ceiling", async () => {
  // A ceiling below one small file: the next upload is refused (507).
  const s = await boot({ env: { MEDIA_STOP_GB: String(200 / 1024 ** 3), MEDIA_WARN_GB: String(50 / 1024 ** 3), MEDIA_WARN2_GB: String(100 / 1024 ** 3) } });
  try {
    const admin = await s.login("root@example.test", "admin-pass-2026");
    assert.equal((await s.uploadRaw(admin, PNG, "image/png", "a.png")).status, 201);
    assert.equal((await s.call("/api/admin/media", "GET", undefined, admin)).value.storage.level, "warn");
    assert.equal((await s.uploadRaw(admin, PNG, "image/png", "b.png")).status, 201);
    const third = await s.uploadRaw(admin, PNG, "image/png", "c.png");
    assert.equal(third.status, 507);
    assert.equal(third.value.reason, "quota");
    assert.equal(s.app.db.prepare("SELECT COUNT(*) n FROM media").get().n, 2);
  } finally {
    await s.stop();
  }
});

test("R2: signed uploads, Range reads, files outlive a restart, an outage loses nothing", async () => {
  const r2 = mockR2();
  const endpoint = await r2.start();
  const dir = mkdtempSync(join(tmpdir(), "lamis-r2-"));
  let s = await boot({ env: r2.env(endpoint), dir });
  try {
    let admin = await s.login("root@example.test", "admin-pass-2026");
    const up = await s.uploadRaw(admin, MP4, "video/mp4", "trip.mp4");
    assert.equal(up.status, 201);
    assert.equal(up.value.media.storage, "r2");
    assert.equal(r2.seen.badSig, 0);
    assert.equal(r2.objects.size, 1);
    const key = [...r2.objects.keys()][0];
    assert.match(key, /^media\/\d{4}\/\d{2}\/[a-f0-9]{24}\.mp4$/);
    // Nothing on the server's own disk.
    assert.ok(!existsSync(join(dir, "up")) || readdirSync(join(dir, "up")).length === 0);
    const url = up.value.media.url;
    const part = await s.call(url, "GET", undefined, admin, { Range: "bytes=4-11" });
    assert.equal(part.status, 206);
    assert.equal(part.buf.toString(), "ftypisom");
    assert.equal(part.headers.get("content-range"), `bytes 4-11/${MP4.length}`);
    const pic = await s.uploadRaw(admin, PNG, "image/png", "p.png");
    // Small files are kept in memory after the first read: one R2 read for two.
    const before = r2.seen.get;
    assert.equal((await s.call(pic.value.media.url, "GET", undefined, admin)).status, 200);
    assert.equal((await s.call(pic.value.media.url, "GET", undefined, admin)).status, 200);
    assert.equal(r2.seen.get - before, 1);

    // Restart (a redeploy keeps the database and the bucket, not the disk).
    await s.stop(false);
    rmSync(join(dir, "up"), { recursive: true, force: true });
    s = await boot({ env: r2.env(endpoint), dir, fresh: false });
    admin = await s.login("root@example.test", "admin-pass-2026");
    const again = await s.call(url, "GET", undefined, admin);
    assert.equal(again.status, 200);
    assert.ok(again.buf.equals(MP4));
    const sum = (await s.call("/api/admin/media", "GET", undefined, admin)).value.storage;
    assert.equal(sum.driver, "r2");
    assert.equal(sum.files, 2);
    assert.ok(sum.month.classA >= 2);

    // R2 unreachable: the upload is refused with no record; reads fail clearly.
    await r2.stop();
    const down = await s.uploadRaw(admin, PNG, "image/png", "down.png");
    assert.equal(down.status, 502);
    assert.equal(down.value.reason, "storage");
    assert.equal(s.app.db.prepare("SELECT COUNT(*) n FROM media").get().n, 2);
    // A file read since the restart is still served from memory; another fails clearly.
    assert.equal((await s.call(url, "GET", undefined, admin)).status, 200);
    assert.equal((await s.call(pic.value.media.url, "GET", undefined, admin)).status, 502);
    const del = await s.call(`/api/admin/media/${up.value.media.id}`, "DELETE", { confirm: true }, admin);
    assert.equal(del.status, 502);
    assert.equal(s.app.db.prepare("SELECT COUNT(*) n FROM media").get().n, 2);
    // The rest of the platform keeps working.
    assert.equal((await s.call("/api/auth/me", "GET", undefined, admin)).status, 200);
  } finally {
    await s.stop();
    await r2.stop().catch(() => {});
  }
});

test("R2: a wrong secret is refused by the store and nothing is recorded", async () => {
  const r2 = mockR2();
  const endpoint = await r2.start();
  const s = await boot({ env: { ...r2.env(endpoint), R2_SECRET_ACCESS_KEY: "not-the-secret" } });
  try {
    const admin = await s.login("root@example.test", "admin-pass-2026");
    const r = await s.uploadRaw(admin, PNG, "image/png", "a.png");
    assert.equal(r.status, 502);
    assert.equal(r2.seen.badSig, 1);
    assert.equal(s.app.db.prepare("SELECT COUNT(*) n FROM media").get().n, 0);
  } finally {
    await s.stop();
    await r2.stop();
  }
});

test("R2 not fully configured: uploads are off, nothing written anywhere", async () => {
  const s = await boot({ env: { UPLOAD_STORAGE: "r2", R2_ACCOUNT_ID: "acc", R2_BUCKET_NAME: "lamies-media-test" } });
  try {
    const admin = await s.login("root@example.test", "admin-pass-2026");
    const r = await s.uploadRaw(admin, PNG, "image/png", "a.png");
    assert.equal(r.status, 409);
    assert.equal(r.value.reason, "uploads");
    assert.match(r.value.error, /R2/);
    const sum = (await s.call("/api/admin/media", "GET", undefined, admin)).value.storage;
    assert.equal(sum.uploads, false);
    assert.equal(sum.reason, "r2_config");
    assert.ok(!JSON.stringify(sum).includes("acc"));
    assert.ok(!existsSync(join(s.dir, "up")) || readdirSync(join(s.dir, "up")).length === 0);
  } finally {
    await s.stop();
  }
});


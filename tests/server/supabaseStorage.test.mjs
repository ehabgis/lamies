// V5.1.6 Supabase Free Storage driver: configuration, the 80% limits that can
// only be lowered, a private bucket reached with the service key from the
// server only, Range when Supabase sends the whole file, the monthly egress
// stop, and R2 still separate and off. A local fake stands in for Supabase.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp, hashPassword } from "../../server/index.mjs";
import { mediaLimits, storageConfig } from "../../server/mediaStorage.mjs";

const MB = 1024 * 1024, GB = 1024 * MB;
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j9N8AAAAASUVORK5CYII=", "base64");
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypisom"), Buffer.alloc(4000, 7)]);
const KEY = "sb_secret_test-key-not-real";
const LEGACY = "eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.c2lnbmF0dXJl";

test("Supabase config: needs a project URL and the key, never falls back, R2 stays separate", () => {
  const off = storageConfig({ UPLOAD_STORAGE: "supabase" }, { provider: "turso" });
  assert.equal(off.driver, "off");
  assert.equal(off.reason, "supabase_config");
  assert.deepEqual(off.missing, ["url", "key"]);
  assert.equal(storageConfig({ UPLOAD_STORAGE: "supabase", SUPABASE_URL: "https://evil.example.com", SUPABASE_SERVICE_ROLE_KEY: "k" }).driver, "off");
  assert.equal(storageConfig({ UPLOAD_STORAGE: "supabase", SUPABASE_URL: "http://127.0.0.1:9000", SUPABASE_SERVICE_ROLE_KEY: "k" }).driver, "off");
  assert.equal(storageConfig({ UPLOAD_STORAGE: "supabase", SUPABASE_URL: "https://abcdefghijklmnop.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "k", SUPABASE_BUCKET: "Bad Bucket" }).driver, "off");
  const ok = storageConfig({ UPLOAD_STORAGE: "supabase", SUPABASE_URL: "https://abcdefghijklmnop.supabase.co/", SUPABASE_SECRET_KEY: "k", SUPABASE_SERVICE_ROLE_KEY: "old" }, { provider: "turso" });
  assert.equal(ok.driver, "supabase");
  assert.deepEqual(ok.supabase, { url: "https://abcdefghijklmnop.supabase.co", key: "k", bucket: "lamies-media" });
  // R2 values alone do nothing while the choice is Supabase, and the reverse.
  assert.equal(storageConfig({ UPLOAD_STORAGE: "supabase", R2_ACCOUNT_ID: "a", R2_BUCKET_NAME: "b-b", R2_ACCESS_KEY_ID: "k", R2_SECRET_ACCESS_KEY: "s" }).driver, "off");
  assert.equal(storageConfig({ SUPABASE_URL: "https://abcdefghijklmnop.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "k" }, { provider: "turso" }).driver, "off");
});

test("Supabase limits: 80% of the free 1 GB and 5 GB egress, 50 MB files, only lowered by settings", () => {
  const l = mediaLimits({}, "supabase");
  assert.equal(l.stopBytes, 800e6);
  assert.equal(l.egressStop, 4e9);
  assert.ok(l.warnBytes < l.warn2Bytes && l.warn2Bytes < l.stopBytes);
  assert.ok(l.egressWarn < l.egressStop);
  for (const v of Object.values(l.maxBytes)) assert.ok(v <= 50e6);
  const raised = mediaLimits({ SUPABASE_STOP_MB: "5000", SUPABASE_EGRESS_STOP_MB: "99999", MEDIA_STOP_GB: "8", MEDIA_MAX_VIDEO_MB: "500" }, "supabase");
  assert.equal(raised.stopBytes, 800e6);
  assert.equal(raised.egressStop, 4e9);
  assert.equal(raised.maxBytes.video, 50e6);
  const lowered = mediaLimits({ SUPABASE_STOP_MB: "100", SUPABASE_EGRESS_STOP_MB: "1000" }, "supabase");
  assert.equal(lowered.stopBytes, 100e6);
  assert.equal(lowered.egressStop, 1000e6);
  // The R2 limits are untouched.
  assert.equal(mediaLimits({}).stopBytes, 8 * GB);
});

// A fake Supabase Storage: private objects, needs the key, ignores Range
// (its support is not documented), answers a missing object with 400.
function mockSupabase() {
  const objects = new Map();
  const seen = { get: 0, badKey: 0, ranges: 0, paths: [] };
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    // As documented: a secret key on `apikey` only; a legacy JWT on both.
    const okKey = (req.headers.apikey === KEY && !req.headers.authorization) || (req.headers.apikey === LEGACY && req.headers.authorization === `Bearer ${LEGACY}`);
    if (!okKey) {
      seen.badKey++;
      res.writeHead(403, { "content-type": "application/json" });
      return res.end('{"statusCode":"403","error":"Unauthorized"}');
    }
    const url = new URL(req.url, "http://x");
    seen.paths.push(`${req.method} ${url.pathname}`);
    const m = /^\/storage\/v1\/object\/(?:authenticated\/)?lamies-media\/(.+)$/.exec(url.pathname);
    if (!m) { res.writeHead(400); return res.end(); }
    const key = decodeURIComponent(m[1]);
    if (req.method === "POST") {
      if (objects.has(key) && req.headers["x-upsert"] !== "true") { res.writeHead(409); return res.end('{"error":"Duplicate"}'); }
      objects.set(key, { body: Buffer.concat(chunks), type: req.headers["content-type"] });
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ Key: `lamies-media/${key}` }));
    }
    const o = objects.get(key);
    if (!o) { res.writeHead(400, { "content-type": "application/json" }); return res.end('{"statusCode":"404","error":"not_found","message":"Object not found"}'); }
    if (req.method === "DELETE") { objects.delete(key); res.writeHead(200); return res.end("{}"); }
    seen.get++;
    if (req.headers.range) seen.ranges++;
    res.writeHead(200, { "content-type": o.type, "content-length": o.body.length });
    res.end(o.body);
  });
  return {
    objects, seen,
    start: () => new Promise((r) => server.listen(0, "127.0.0.1", () => r(`http://127.0.0.1:${server.address().port}`))),
    stop: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }),
  };
}

async function boot(env) {
  const dir = mkdtempSync(join(tmpdir(), "lamis-sb-"));
  const app = createApp({ dbPath: join(dir, "db.sqlite"), uploadDir: join(dir, "up"), env: { ...env, LAMIS_DB: join(dir, "db.sqlite") }, recoveryLog: () => {} });
  await app.ready;
  const server = http.createServer(app.handler);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (path, method = "GET", data, who = {}, extra = {}) => {
    const r = await fetch(base + path, { method, headers: { ...(data !== undefined ? { "Content-Type": "application/json" } : {}), ...(who.cookie ? { Cookie: who.cookie, "X-CSRF-Token": who.csrf } : {}), ...extra }, body: data !== undefined ? JSON.stringify(data) : undefined });
    const buf = Buffer.from(await r.arrayBuffer());
    let value = {};
    try { value = JSON.parse(buf.toString() || "{}"); } catch {}
    return { status: r.status, value, buf, headers: r.headers, cookie: r.headers.get("set-cookie")?.split(";")[0] };
  };
  const upload = async (who, bytes, mime, name) => {
    const r = await fetch(base + "/api/admin/media", { method: "POST", headers: { "Content-Type": mime, "X-Filename": encodeURIComponent(name), Cookie: who.cookie, "X-CSRF-Token": who.csrf }, body: bytes });
    return { status: r.status, value: await r.json() };
  };
  app.db.prepare("INSERT INTO users(id,name,email,password,role) VALUES(?,?,?,?,?)").run("root", "مدير", "root@example.test", hashPassword("admin-pass-2026"), "super_admin");
  const admin = await call("/api/auth/login", "POST", { email: "root@example.test", password: "admin-pass-2026" });
  const who = { cookie: admin.cookie, csrf: admin.value.csrfToken };
  const stop = async () => { await new Promise((r) => server.close(r)); await app.close(); rmSync(dir, { recursive: true, force: true }); };
  return { app, call, upload, who, stop };
}

test("Supabase: private uploads with the server's key, Range, delete, and the key never reaches the browser", async () => {
  const sb = mockSupabase();
  const url = await sb.start();
  const s = await boot({ UPLOAD_STORAGE: "supabase", SUPABASE_URL: url, SUPABASE_SECRET_KEY: KEY, SUPABASE_ALLOW_LOCAL: "1" });
  try {
    const up = await s.upload(s.who, MP4, "video/mp4", "trip.mp4");
    assert.equal(up.status, 201, JSON.stringify(up.value));
    assert.equal(up.value.media.storage, "supabase");
    assert.equal(sb.seen.badKey, 0);
    const key = [...sb.objects.keys()][0];
    assert.match(key, /^media\/\d{4}\/\d{2}\/[a-f0-9]{24}\.mp4$/);
    // Served by the platform, with its access checks; a visitor gets nothing.
    assert.equal((await s.call(up.value.media.url)).status, 401);
    const part = await s.call(up.value.media.url, "GET", undefined, s.who, { Range: "bytes=4-11" });
    assert.equal(part.status, 206);
    assert.equal(part.buf.toString(), "ftypisom");
    assert.equal(part.headers.get("content-range"), `bytes 4-11/${MP4.length}`);
    const whole = await s.call(up.value.media.url, "GET", undefined, s.who);
    assert.ok(whole.buf.equals(MP4));
    const lib = await s.call("/api/admin/media", "GET", undefined, s.who);
    assert.equal(lib.value.storage.driver, "supabase");
    assert.equal(lib.value.storage.limits.stopBytes, 800e6);
    assert.equal(lib.value.storage.limits.egressStop, 4e9);
    assert.equal(lib.value.storage.egressLevel, "ok");
    for (const r of [up, lib, part]) {
      const text = JSON.stringify(r.value);
      assert.ok(!text.includes(KEY) && !text.includes(url), "no key or Supabase address in a response");
    }
    // Egress counts the whole file Supabase sent, not only the part asked for.
    assert.ok(lib.value.storage.month.bytesOut >= 2 * MP4.length, JSON.stringify(lib.value.storage.month));
    // Delete removes the object and the record.
    assert.equal((await s.call(`/api/admin/media/${up.value.media.id}`, "DELETE", { confirm: true }, s.who)).status, 200);
    assert.equal(sb.objects.size, 0);
    assert.equal(s.app.db.prepare("SELECT COUNT(*) n FROM media").get().n, 0);
  } finally {
    await s.stop();
    await sb.stop();
  }
});

test("Supabase: uploads stop at 80% of 1 GB, and serving stops at 80% of the monthly egress", async () => {
  const sb = mockSupabase();
  const url = await sb.start();
  const s = await boot({ UPLOAD_STORAGE: "supabase", SUPABASE_URL: url, SUPABASE_SECRET_KEY: KEY, SUPABASE_ALLOW_LOCAL: "1" });
  try {
    const pic = await s.upload(s.who, PNG, "image/png", "a.png");
    assert.equal(pic.status, 201);
    // The library already holds 800 MB minus a few bytes.
    s.app.db.prepare("INSERT INTO media(id,filename,mime,size,owner_id,storage,storage_key) VALUES(?,?,?,?,?,?,?)").run("big", "big.mp4", "video/mp4", 800e6 - 10, "root", "supabase", "media/x/big.mp4");
    const refused = await s.upload(s.who, PNG, "image/png", "b.png");
    assert.equal(refused.status, 507);
    assert.equal(refused.value.reason, "quota");
    assert.equal(sb.objects.size, 1);
    // This month's egress has reached 4 GB: an uploaded file is not served,
    // and Supabase is not asked.
    const month = new Date().toISOString().slice(0, 7);
    s.app.db.prepare("INSERT INTO storage_usage(month,metric,value) VALUES(?,?,?)").run(month, "bytes_out", 4e9);
    const before = sb.seen.get;
    const stopped = await s.call(pic.value.media.url, "GET", undefined, s.who);
    assert.equal(stopped.status, 503);
    assert.equal(stopped.value.reason, "quota");
    assert.equal(sb.seen.get, before);
    assert.equal((await s.call("/api/admin/media", "GET", undefined, s.who)).value.storage.egressLevel, "stopped");
    // The rest of the platform keeps working.
    assert.equal((await s.call("/api/auth/me", "GET", undefined, s.who)).status, 200);
  } finally {
    await s.stop();
    await sb.stop();
  }
});

test("Supabase: a wrong key or an unreachable service records nothing", async () => {
  const sb = mockSupabase();
  const url = await sb.start();
  const s = await boot({ UPLOAD_STORAGE: "supabase", SUPABASE_URL: url, SUPABASE_SECRET_KEY: "wrong-key", SUPABASE_ALLOW_LOCAL: "1" });
  try {
    const r = await s.upload(s.who, PNG, "image/png", "a.png");
    assert.equal(r.status, 502);
    assert.equal(r.value.reason, "storage");
    assert.equal(s.app.db.prepare("SELECT COUNT(*) n FROM media").get().n, 0);
    await sb.stop();
    assert.equal((await s.upload(s.who, PNG, "image/png", "b.png")).status, 502);
    assert.equal(s.app.db.prepare("SELECT COUNT(*) n FROM media").get().n, 0);
  } finally {
    await s.stop();
    await sb.stop().catch(() => {});
  }
});

test("Supabase not configured: uploads off with a clear reason, nothing written anywhere", async () => {
  const s = await boot({ UPLOAD_STORAGE: "supabase", SUPABASE_URL: "https://abcdefghijklmnop.supabase.co" });
  try {
    const lib = await s.call("/api/admin/media", "GET", undefined, s.who);
    assert.equal(lib.value.storage.driver, "off");
    assert.equal(lib.value.storage.reason, "supabase_config");
    const r = await s.upload(s.who, PNG, "image/png", "a.png");
    assert.equal(r.status, 409);
    assert.match(r.value.error, /Supabase/);
  } finally {
    await s.stop();
  }
});

test("Supabase: a legacy service_role key (JWT) is also sent on Authorization", async () => {
  const sb = mockSupabase();
  const url = await sb.start();
  const s = await boot({ UPLOAD_STORAGE: "supabase", SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: LEGACY, SUPABASE_ALLOW_LOCAL: "1" });
  try {
    const r = await s.upload(s.who, PNG, "image/png", "a.png");
    assert.equal(r.status, 201, JSON.stringify(r.value));
    assert.equal(sb.seen.badKey, 0);
  } finally {
    await s.stop();
    await sb.stop();
  }
});

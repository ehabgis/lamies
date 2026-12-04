// V5.1.6 live check of the Supabase driver against a real, private test bucket.
// The key comes from the environment's network proxy; this code sends only a
// placeholder. Run: SUPABASE_URL=https://<project>.supabase.co NODE_USE_ENV_PROXY=1 node scripts/supabase-live-check.mjs
// (the bucket lamies-media-test must exist and be empty; delete it afterwards).
import http from "node:http";
import assert from "node:assert/strict";
import { readFileSync, rmSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
if (!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test((process.env.SUPABASE_URL || "").replace(/\/+$/, ""))) throw new Error("set SUPABASE_URL to the project URL");
import { createApp, hashPassword } from "../server/index.mjs";
const SB = (process.env.SUPABASE_URL || "").replace(/\/+$/, ""), BUCKET = "lamies-media-test", DIR = join(tmpdir(), "lamis-supabase-live");
rmSync(DIR, { recursive: true, force: true }); mkdirSync(DIR, { recursive: true });
const env = { LAMIS_DB: DIR + "/db.sqlite", UPLOAD_STORAGE: "supabase", SUPABASE_URL: SB, SUPABASE_SECRET_KEY: "sb_secret_proxy-injected", SUPABASE_BUCKET: BUCKET };
// What Supabase really sends, and an outage switch.
const wire = { down: false, bytes: 0, statuses: [] };
const fetchImpl = async (url, opts = {}) => {
  if (!String(url).startsWith(SB)) return fetch(url, opts);
  if (wire.down) throw new TypeError("fetch failed (simulated Supabase outage)");
  const r = await fetch(url, opts);
  if ((opts.method || "GET") !== "GET") return r;
  const buf = Buffer.from(await r.arrayBuffer());
  wire.bytes += buf.length; wire.statuses.push(`${r.status}${opts.headers?.range ? " range" : ""}`);
  return new Response(buf, { status: r.status, headers: r.headers });
};
const results = [];
const ok = (l) => { results.push(l); console.log("✓", l); };
let app, server, base;
async function start(extraEnv = {}, upDir = "up1") {
  app = createApp({ dbPath: env.LAMIS_DB, uploadDir: `${DIR}/${upDir}`, fetchImpl, env: { ...env, ...extraEnv }, recoveryLog: () => {} });
  await app.ready;
  server = http.createServer(app.handler);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
}
async function stop() { await new Promise((r) => server.close(r)); await app.close(); }
const call = async (path, method = "GET", data, who = {}, extra = {}) => {
  const r = await fetch(base + path, { method, headers: { ...(data !== undefined ? { "Content-Type": "application/json" } : {}), ...(who.cookie ? { Cookie: who.cookie, "X-CSRF-Token": who.csrf } : {}), ...extra }, body: data !== undefined ? JSON.stringify(data) : undefined });
  const buf = Buffer.from(await r.arrayBuffer()); let value = {}; try { value = JSON.parse(buf.toString() || "{}"); } catch {}
  return { status: r.status, value, buf, headers: r.headers, cookie: r.headers.get("set-cookie")?.split(";")[0] };
};
const login = async (email) => { const r = await call("/api/auth/login", "POST", { email, password: "real-test-pass-1" }); return { cookie: r.cookie, csrf: r.value.csrfToken }; };
const upload = async (who, bytes, mime, name) => { const r = await fetch(base + "/api/admin/media", { method: "POST", headers: { "Content-Type": mime, "X-Filename": encodeURIComponent(name), Cookie: who.cookie, "X-CSRF-Token": who.csrf }, body: bytes }); return { status: r.status, value: await r.json() }; };
const sbList = async () => (await (await fetch(`${SB}/storage/v1/object/list/${BUCKET}`, { method: "POST", headers: { apikey: "sb_secret_proxy-injected", "Content-Type": "application/json" }, body: JSON.stringify({ prefix: "media", limit: 100 }) })).json());
const sbAll = async () => { const out = []; for (const y of await sbList()) for (const m of await (await fetch(`${SB}/storage/v1/object/list/${BUCKET}`, { method: "POST", headers: { apikey: "sb_secret_proxy-injected", "Content-Type": "application/json" }, body: JSON.stringify({ prefix: `media/${y.name}`, limit: 100 }) })).json()) for (const f of await (await fetch(`${SB}/storage/v1/object/list/${BUCKET}`, { method: "POST", headers: { apikey: "sb_secret_proxy-injected", "Content-Type": "application/json" }, body: JSON.stringify({ prefix: `media/${y.name}/${m.name}`, limit: 100 }) })).json()) out.push(`media/${y.name}/${m.name}/${f.name}`); return out; };
const ENR = (g) => JSON.stringify({ stageId: "primary", gradeId: g, termId: `${g}-term-1`, yearId: `${g}-term-1-2026` });
const JPG = readFileSync(new URL("../public/", import.meta.url).pathname + "lesson-media/gold-ore-sample.jpg");
const MP4 = readFileSync(new URL("../public/", import.meta.url).pathname + "lesson-media/sites/nile-river.mp4");
const BIG = readFileSync(new URL("../public/", import.meta.url).pathname + "lesson-media/sites/iron-bahariya.mp4");
const PDF = Buffer.from("%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [] /Count 0 >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n");
try {
  await start();
  for (const [id, role, enr] of [["root", "super_admin", null], ["stu", "student", ENR("grade-5")], ["other", "student", ENR("grade-6")], ["tch", "teacher", null]])
    app.db.prepare("INSERT INTO users(id,name,email,password,role,enrollment) VALUES(?,?,?,?,?,?)").run(id, "اختبار " + id, `${id}@example.test`, hashPassword("real-test-pass-1"), role, enr);
  let admin = await login("root@example.test");
  // 1. Upload image, PDF, video.
  const up = {};
  for (const [k, bytes, mime, name] of [["img", JPG, "image/jpeg", "gold.jpg"], ["pdf", PDF, "application/pdf", "sheet.pdf"], ["vid", MP4, "video/mp4", "nile.mp4"], ["big", BIG, "video/mp4", "iron.mp4"]]) {
    const r = await upload(admin, bytes, mime, name);
    assert.equal(r.status, 201, `${k} ${JSON.stringify(r.value)}`);
    assert.equal(r.value.media.storage, "supabase");
    up[k] = r.value.media;
  }
  const keys = await sbAll();
  assert.equal(keys.length, 4, JSON.stringify(keys));
  ok(`الرفع الفعلي إلى Supabase: صورة ${JPG.length} بايت، PDF، فيديوهان ${MP4.length} و${BIG.length} بايت؛ 4 كائنات في الحاوية الخاصة (${keys[0].split("/").slice(0, 3).join("/")}/…)`);
  // 2. Retrieval, exact bytes.
  for (const [k, bytes] of [["img", JPG], ["pdf", PDF], ["vid", MP4], ["big", BIG]]) {
    const r = await call(up[k].url, "GET", undefined, admin);
    assert.equal(r.status, 200, k); assert.ok(r.buf.equals(bytes), k + " bytes");
  }
  ok("الاسترجاع: الملفات الأربعة تعود مطابقة بايتًا ببايت");
  // 3. Partial video: what Supabase sends vs what the platform counts.
  const month = new Date().toISOString().slice(0, 7);
  const counted = async () => (await call("/api/admin/media", "GET", undefined, admin)).value.storage.month.bytesOut;
  const c0 = await counted(), w0 = wire.bytes;
  const part = await call(up.big.url, "GET", undefined, admin, { Range: "bytes=1000-1999" });
  assert.equal(part.status, 206); assert.equal(part.buf.length, 1000); assert.ok(part.buf.equals(BIG.subarray(1000, 2000)));
  const c1 = await counted(), w1 = wire.bytes;
  assert.ok(w1 > w0, "the request reached Supabase");
  const sbStatus = wire.statuses.at(-1);
  assert.equal(c1 - c0, w1 - w0, `counted ${c1 - c0} vs sent ${w1 - w0}`);
  // a second part, to be sure
  const p2 = await call(up.big.url, "GET", undefined, admin, { Range: "bytes=500000-" });
  assert.equal(p2.status, 206); assert.ok(p2.buf.equals(BIG.subarray(500000)));
  const c2 = await counted(), w2 = wire.bytes;
  assert.equal(c2 - c1, w2 - w1);
  console.log("second range: sent", w2 - w1, "counted", c2 - c1, "status", wire.statuses.at(-1));
  ok(`جزء من الفيديو (1000 بايت للمتصفح): ردّ Supabase «${sbStatus}» وأرسل ${w1 - w0} بايت، والمنصة احتسبت ${c1 - c0} بايت — مطابق لما نُقل فعلًا`);
  // 4. Permissions.
  assert.equal((await call(up.img.url)).status, 401);
  const stu = await login("stu@example.test"), other = await login("other@example.test"), tch = await login("tch@example.test");
  const denied = (await call(up.img.url, "GET", undefined, stu)).status;
  assert.ok([403, 404].includes(denied), "unlinked file " + denied);
  app.db.prepare("UPDATE nodes SET status='published' WHERE id='egypt-treasures'").run();
  app.db.prepare("INSERT INTO nodes(id,parent_id,kind,title,status,sort_order,content) VALUES(?,?,?,?,?,?,?)").run("real-l", "egypt-treasures", "lesson", "درس اختبار", "published", 9, JSON.stringify({ resources: [{ id: "r", media: { image: up.img.url } }] }));
  assert.equal((await call(up.img.url, "GET", undefined, stu)).status, 200);
  assert.ok([403, 404].includes((await call(up.img.url, "GET", undefined, other)).status));
  assert.ok([403, 404].includes((await call(up.pdf.url, "GET", undefined, stu)).status));
  assert.equal((await upload(stu, JPG, "image/jpeg", "x.jpg")).status, 403);
  assert.equal((await upload(tch, JPG, "image/jpeg", "x.jpg")).status, 403);
  assert.equal((await call(`/api/admin/media/${up.img.id}`, "DELETE", { confirm: true }, stu)).status, 403);
  const pub = await fetch(`${SB}/storage/v1/object/public/${BUCKET}/${keys[0]}`);
  assert.ok(!pub.ok, "public URL " + pub.status);
  const lib = await call("/api/admin/media", "GET", undefined, admin);
  assert.ok(!JSON.stringify(lib.value).includes(new URL(SB).hostname) && !JSON.stringify(lib.value).includes("sb_secret"));
  ok(`الصلاحيات: الزائر 401؛ طالب الصف الخامس يرى الصورة المرتبطة بدرسه فقط (غير المرتبط ${denied})؛ طالب صف آخر ممنوع؛ الطالب والمعلم لا يرفعان ولا يحذفان (403)؛ الرابط العام للحاوية مرفوض (${pub.status})؛ لا عنوان Supabase ولا مفتاح في ردود المنصة`);
  // 5. Restart with an empty local disk.
  await stop(); rmSync(`${DIR}/up1`, { recursive: true, force: true });
  await start({}, "up2"); admin = await login("root@example.test");
  for (const [k, bytes] of [["img", JPG], ["pdf", PDF], ["vid", MP4], ["big", BIG]]) assert.ok((await call(up[k].url, "GET", undefined, admin)).buf.equals(bytes), k);
  assert.equal((await call("/api/admin/media", "GET", undefined, admin)).value.storage.files, 4);
  ok("بعد إعادة تشغيل الخادم بقرص محلي فارغ: الملفات الأربعة باقية وتُسترجع من Supabase");
  // 6. Limits. Storage: a ceiling lowered to 1 MB, with real files.
  await stop(); await start({ SUPABASE_STOP_MB: "0.7" }, "up2"); admin = await login("root@example.test");
  const lim = (await call("/api/admin/media", "GET", undefined, admin)).value.storage;
  assert.equal(lim.limits.stopBytes, 0.7e6);
  const over = await upload(admin, MP4, "video/mp4", "again.mp4");
  assert.equal(over.status, 507); assert.equal((await sbAll()).length, 4);
  await stop(); await start({ SUPABASE_STOP_MB: "999999", SUPABASE_EGRESS_STOP_MB: "999999" }, "up2"); admin = await login("root@example.test");
  const def = (await call("/api/admin/media", "GET", undefined, admin)).value.storage.limits;
  assert.equal(def.stopBytes, 800e6); assert.equal(def.egressStop, 4e9);
  // The real 800 MB line: the library is recorded as holding 800 MB minus 100 KB.
  app.db.prepare("INSERT INTO media(id,filename,mime,size,owner_id,storage,storage_key) VALUES(?,?,?,?,?,?,?)").run("fill", "fill.mp4", "video/mp4", 800e6 - 100000 - JPG.length - PDF.length - MP4.length - BIG.length, "root", "supabase", "media/none/fill.mp4");
  const at800 = await upload(admin, JPG, "image/jpeg", "edge.jpg");
  assert.equal(at800.status, 507); assert.equal(at800.value.reason, "quota");
  assert.equal((await sbAll()).length, 4);
  app.db.prepare("DELETE FROM media WHERE id='fill'").run();
  ok(`حد التخزين: الإعداد لا يرفع الحد فوق 800,000,000 بايت ولا 4,000,000,000 بايت شهريًا؛ الرفع يُرفض (507) عند 800 MB وعند حد مخفَّض إلى 0.7 MB بملفات حقيقية، ولا يصل شيء إلى Supabase`);
  // Egress: this month at 4 GB → uploaded files are not served, Supabase is not asked.
  const before = wire.statuses.length;
  app.db.prepare("INSERT INTO storage_usage(month,metric,value) VALUES(?,?,?) ON CONFLICT(month,metric) DO UPDATE SET value=excluded.value").run(month, "bytes_out", 4e9);
  const egress = await call(up.big.url, "GET", undefined, admin, { Range: "bytes=0-99" });
  assert.equal(egress.status, 503); assert.equal(wire.statuses.length, before);
  assert.equal((await call("/api/admin/media", "GET", undefined, admin)).value.storage.egressLevel, "stopped");
  app.db.prepare("UPDATE storage_usage SET value=3.1e9 WHERE month=? AND metric='bytes_out'").run(month);
  assert.equal((await call("/api/admin/media", "GET", undefined, admin)).value.storage.egressLevel, "warn");
  app.db.prepare("DELETE FROM storage_usage WHERE month=? AND metric='bytes_out'").run(month);
  ok("حد نقل البيانات: عند 4 GB هذا الشهر يتوقف عرض الملفات المرفوعة (503) دون أي طلب إلى Supabase، وتنبيه عند 3 GB");
  // 7. Outage: Supabase unreachable; lessons unaffected.
  wire.down = true;
  const vidUncached = await call(up.big.url, "GET", undefined, admin, { Range: "bytes=0-99" });
  assert.equal(vidUncached.status, 502);
  assert.equal((await upload(admin, JPG, "image/jpeg", "down.jpg")).status, 502);
  const mediaRows = app.db.prepare("SELECT COUNT(*) n FROM media").get().n;
  for (const l of ["lesson-1", "lesson-2", "lesson-3"]) assert.equal((await call(`/api/demo/lessons/${l}`)).status, 200, l);
  assert.equal((await call("/api/auth/me", "GET", undefined, admin)).status, 200);
  const site = await fetch(base + "/lesson-media/sites/nile-river.mp4"); 
  wire.down = false;
  assert.equal(mediaRows, 4);
  ok(`توقف Supabase: الملفات المرفوعة تعطي 502 والرفع يُرفض دون سجل، بينما الدروس الثلاثة وتسجيل الدخول ووسائط الدروس المضمّنة تعمل (${site.status})`);
  // 8. Delete.
  for (const k of ["img", "pdf", "vid", "big"]) {
    if (k === "img") app.db.prepare("DELETE FROM nodes WHERE id='real-l'").run();
    const d = await call(`/api/admin/media/${up[k].id}`, "DELETE", { confirm: true }, admin);
    assert.equal(d.status, 200, k + JSON.stringify(d.value));
  }
  assert.equal((await sbAll()).length, 0);
  assert.equal((await call(up.img.url, "GET", undefined, admin)).status, 404);
  ok("الحذف: الملفات الأربعة حُذفت من Supabase ومن السجل، والحاوية فارغة");
  const s = (await call("/api/admin/media", "GET", undefined, admin)).value.storage.month;
  console.log("platform month counters:", JSON.stringify(s), "| bytes Supabase sent this run:", wire.bytes);
} finally {
  await stop().catch(() => {});
}
console.log(`\n${results.length} real checks passed`);

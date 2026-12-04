// Local server for the media library browser journey: SQLite in <dir>, files
// in an in-memory R2-compatible store that checks every request signature
// (port 9555), test accounts with test passwords. Never for production.
// Usage: node tests/browser/serve-with-mock-r2.mjs <dir> [r2|local] [fresh]
import http from "node:http";
import { createHash } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import { createApp, hashPassword } from "../../server/index.mjs";
import { signS3 } from "../../server/mediaStorage.mjs";
const dir = process.argv[2]; const mode = process.argv[3] || "r2";
if (process.argv[4] === "fresh") rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });
const objects = new Map(); const KEY = "local-key", SECRET = "local-secret";
const s3 = http.createServer(async (req, res) => {
  const chunks = []; for await (const c of req) chunks.push(c); const body = Buffer.concat(chunks);
  const url = `http://${req.headers.host}${req.url}`;
  const names = /SignedHeaders=([^,]+)/.exec(req.headers.authorization || "")?.[1].split(";") || [];
  const h = Object.fromEntries(names.filter((n) => !["host","x-amz-date","x-amz-content-sha256"].includes(n)).map((n) => [n, req.headers[n]]));
  const exp = signS3({ method: req.method, url, headers: h, payloadHash: req.headers["x-amz-content-sha256"], accessKeyId: KEY, secretAccessKey: SECRET, now: new Date(req.headers["x-amz-date"].replace(/(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z/, "$1-$2-$3T$4:$5:$6Z")) });
  if (exp.authorization !== req.headers.authorization) { res.writeHead(403); return res.end(); }
  const key = decodeURIComponent(new URL(url).pathname);
  if (req.method === "PUT") { objects.set(key, body); res.writeHead(200); return res.end(); }
  if (req.method === "DELETE") { objects.delete(key); res.writeHead(204); return res.end(); }
  const o = objects.get(key); if (!o) { res.writeHead(404); return res.end(); }
  const m = /bytes=(\d*)-(\d*)/.exec(req.headers.range || "");
  if (m) { const st = m[1] ? +m[1] : o.length - +m[2]; const en = m[1] && m[2] ? Math.min(+m[2], o.length - 1) : o.length - 1;
    res.writeHead(206, { "Content-Range": `bytes ${st}-${en}/${o.length}`, "Content-Length": en - st + 1 }); return res.end(o.subarray(st, en + 1)); }
  res.writeHead(200, { "Content-Length": o.length }); res.end(o);
});
await new Promise((r) => s3.listen(9555, "127.0.0.1", r));
const env = mode === "r2" ? { UPLOAD_STORAGE: "r2", R2_ACCOUNT_ID: "acc", R2_BUCKET_NAME: "lamies-media-test", R2_ACCESS_KEY_ID: KEY, R2_SECRET_ACCESS_KEY: SECRET, R2_ENDPOINT: "http://127.0.0.1:9555" } : {};
const app = createApp({ dbPath: dir + "/db.sqlite", uploadDir: dir + "/up", clientDir: new URL("../../dist", import.meta.url).pathname, allowedOrigin: "http://127.0.0.1:3105", env: { ...env, LAMIS_DB: dir + "/db.sqlite" } });
await app.ready;
const add = (id, email, role, pw, enr = null) => { if (!app.db.prepare("SELECT 1 FROM users WHERE id=?").get(id)) app.db.prepare("INSERT INTO users(id,name,email,password,role,enrollment,created_at) VALUES(?,?,?,?,?,?,?)").run(id, {root:"مدير المنصة",editor:"مديرة المحتوى",stu:"مريم أحمد",tch:"أ. سامي",par:"والد مريم"}[id], email, hashPassword(pw), role, enr, id==="root"?"2025-01-01 00:00:00":"2026-02-01 00:00:00"); };
add("root", "admin@lamis.test", "super_admin", "Admin-pass-2026");
add("editor", "editor@lamis.test", "content_admin", "Editor-pass-2026");
add("tch", "teacher@lamis.test", "teacher", "Teacher-pass-2026");
add("stu", "student@lamis.test", "student", "Student-pass-2026", JSON.stringify({ stageId: "primary", gradeId: "grade-5", termId: "grade-5-term-1", yearId: "grade-5-term-1-2026" }));
add("par", "parent@lamis.test", "parent", "Parent-pass-2026");
app.db.prepare("UPDATE users SET teacher_id='tch' WHERE id='stu'").run();
app.db.prepare("INSERT OR IGNORE INTO parent_links(parent_id,student_id,created_at) VALUES('par','stu',?)").run(Date.now());
http.createServer(app.handler).listen(3105, "127.0.0.1", () => console.log("ready 3105", mode));

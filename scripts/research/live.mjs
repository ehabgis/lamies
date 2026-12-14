// V5.1.8 live sample: a SMALL, paced set of real calls to the deployed site,
// so the real Cloudflare model is measured apart from the local benchmark.
// One visitor tab, one request at a time, a pause between calls; the
// server's own limits (aiGuard) apply and a refusal is recorded as such. It
// never opens more tabs or sessions to get round a limit.
//
//   node scripts/research/live.mjs [base] [outFile]
// Invented inputs only; no account, no name.
import { writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";

const [base = "https://lamies.onrender.com", outFile = "docs/research/live-sample.json"] = process.argv.slice(2);
const PACE = Number(process.env.PACE_MS || 22000);
const tab = `bench-${randomBytes(6).toString("hex")}`;
const H = { "Content-Type": "application/json", "x-help-session": tab };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Map reading: answers the rules hand to the model (and two part answers on
// open stages, to see partially_correct on the live site).
const MAP = [
  ["lesson-1", 1, "قريب من السودان", "incorrect"],
  ["lesson-2", 3, "الاتنين زي بعض", "incorrect"],
  ["lesson-3", 1, "في نص الصحرا", "incorrect"],
  ["lesson-3", 2, "لأن البحر جميل", "incorrect"],
  ["lesson-3", 2, "عشان المية", "partially_correct"],
  ["lesson-3", 2, "لأن مياه البحر مالحه", "partially_correct"],
  ["lesson-3", 3, "تخلي البحر مالح", "incorrect"],
  ["lesson-3", 3, "لا توفر مياه للشرب", "incorrect"],
  ["lesson-3", 3, "مياه", "partially_correct"],
];
const CHAT = [
  ["lesson-1", "ما فائدة الذهب؟", "new_question"],
  ["lesson-1", "ما الفرق بين الطاقة الشمسية وطاقة الرياح؟", "compare"],
  ["lesson-1", "كم سعر جرام الذهب النهارده؟", "unavailable"],
  ["lesson-2", "ما هي المياه الجوفية؟", "new_question"],
  ["lesson-3", "ما هي مدينة الجلالة؟", "new_question"],
];
const PRACTICE = ["اسألني سؤالًا عن الطاقة الشمسية", "مش متأكد، يمكن في الصحراء", "ساعدني", "سؤال تاني"];

const rows = [];
async function call(kind, lesson, path, body, extra) {
  const t0 = Date.now();
  let status = 0, j = {};
  try {
    const r = await fetch(`${base}${path}`, { method: "POST", headers: H, body: JSON.stringify(body) });
    status = r.status;
    j = await r.json().catch(() => ({}));
  } catch (e) {
    j = { error: String(e?.message || e) };
  }
  const row = { kind, lesson, ...extra, status, ms: Date.now() - t0, source: j.source || null, verdict: j.verdict ?? null, intent: j.intent || null, fallbackReason: j.fallbackReason || null, limited: Boolean(j.limited) || /حده|حدّه|لحده/.test(j.note || ""), aiError: Boolean(j.aiError), note: j.note || "", reply: j.message || j.answer || j.error || "" };
  rows.push(row);
  console.log(JSON.stringify(row).slice(0, 300));
  await sleep(PACE);
  return j;
}

const c = await fetch(`${base}/api/ai/consent`, { method: "POST", headers: H, body: JSON.stringify({ consent: true }) });
if (c.status !== 200) throw new Error(`consent ${c.status}`);
const startedAt = new Date().toISOString();
for (const [lesson, stage, answer, expected] of MAP) await call("map_read", lesson, `/api/demo/lessons/${lesson}/map-read`, { stage, answer, previous: [], consent: true }, { stage, request: answer, expected });
for (const [lesson, message, expected] of CHAT) await call("chat", lesson, `/api/demo/lessons/${lesson}/ask`, { message, history: [], consent: true }, { request: message, expected });
const history = [];
for (const message of PRACTICE) {
  const j = await call("practice", "lesson-1", "/api/demo/lessons/lesson-1/ask", { message, history: history.slice(-8), consent: true }, { request: message });
  history.push({ role: "user", text: message }, { role: "assistant", text: j.answer || "" });
}
writeFileSync(outFile, JSON.stringify({ meta: { base, startedAt, finishedAt: new Date().toISOString(), paceMs: PACE, tabs: 1, note: "real Cloudflare Workers AI through the deployed site; the server's limits applied; inputs invented", model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast" }, rows }, null, 2));

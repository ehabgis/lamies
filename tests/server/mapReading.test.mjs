import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../../server/index.mjs";
import { checkReading, createMapReading, missionPublic, missionsData, sideOfNile, nileFlow, kmToSea } from "../../server/mapReading.mjs";

const ticketGate = () => ({ ok: true, ticket: { signal: undefined, finish() {} } });
const fakeAi = (reply) => {
  const calls = [];
  return { calls, ai: { available: true, model: "test", chat: async (messages) => (calls.push(messages), typeof reply === "function" ? reply(messages) : reply) } };
};

test("the directions come from the map layers, not from a guess", () => {
  assert.equal(sideOfNile({ lat: 28.35, lng: 28.86 }), "غرب"); // the Bahariya iron
  assert.equal(sideOfNile({ lat: 25.414, lng: 34.738 }), "شرق"); // Sukari gold
  assert.deepEqual(nileFlow(), { from: "جنوب", to: "شمال" });
  assert.ok(kmToSea({ lat: 29.6, lng: 32.32 }) < 15, "Ain Sokhna is on the coast");
  const refs = Object.fromEntries(Object.entries(missionsData()).map(([id, m]) => [id, m.stages.map((s) => s.reference)]));
  assert.deepEqual(refs["lesson-1"].slice(1), ["غرب نهر النيل", "الصحراء الغربية", "شرق نهر النيل"]);
  assert.equal(refs["lesson-2"][3], "دمياط");
});

test("the mission the browser gets has four stages and no answers or hints", () => {
  for (const id of ["lesson-1", "lesson-2", "lesson-3"]) {
    const m = missionPublic(id);
    assert.deepEqual(m.stages.map((s) => s.label), ["لاحظ", "حلّل", "استنتج", "طبّق"]);
    const text = JSON.stringify(m);
    for (const s of missionsData()[id].stages) {
      for (const h of s.hints) assert.ok(!text.includes(h), "no hint before asking");
      assert.ok(!/reference|secret|hints|rule/.test(text));
    }
  }
  assert.equal(missionPublic("nope"), null);
});

test("answers are read for their meaning: right, part right, wrong", () => {
  assert.equal(checkReading("lesson-1", 1, "غربه"), "correct");
  assert.equal(checkReading("lesson-1", 1, "شرق نهر النيل"), "wrong");
  assert.equal(checkReading("lesson-1", 0, "الواحات"), "partial");
  assert.equal(checkReading("lesson-2", 0, "دمياط"), "partial");
  assert.equal(checkReading("lesson-2", 2, "من الشمال للجنوب"), "wrong");
  assert.equal(checkReading("lesson-2", 2, "بيجري ناحية الشمال"), "correct");
  assert.equal(checkReading("lesson-3", 1, "مش بعيدة"), "correct");
  assert.equal(checkReading("lesson-3", 2, "عشان تاخد مية البحر وتحليها"), "correct");
});

test("without the model or consent the prepared words are used; help gives hints in order", async () => {
  const { ai, calls } = fakeAi("{}");
  const mr = createMapReading({ ai });
  const r = await mr.reply({ lessonId: "lesson-1", stage: 1, answer: "شرق", consent: false, admit: ticketGate });
  assert.equal(r.verdict, "wrong");
  assert.equal(r.source, "prepared");
  assert.equal(calls.length, 0);
  const h1 = await mr.reply({ lessonId: "lesson-1", stage: 1, help: true, previous: ["شرق"], consent: false });
  assert.match(h1.message, /انظر إلى موقع رمز الحديد بالنسبة إلى نهر النيل/);
  const h2 = await mr.reply({ lessonId: "lesson-1", stage: 1, help: true, previous: ["شرق", "شمال"], consent: false });
  assert.notEqual(h2.message, h1.message);
  assert.ok(!/غرب النيل/.test(h1.message + h2.message));
});

test("the model words the reply with the stage's context, never the student's name", async () => {
  const { ai, calls } = fakeAi('{"message":"لاحظ خط النيل الأزرق وقارن موقع الرمز به."}');
  const mr = createMapReading({ ai });
  const r = await mr.reply({ lessonId: "lesson-1", stage: 1, answer: "شرق", previous: ["شرق"], consent: true, admit: ticketGate });
  assert.equal(r.verdict, "wrong");
  assert.equal(r.source, "ai");
  const sent = JSON.parse(calls[0][1].content);
  assert.equal(sent.stage, "حلّل");
  assert.equal(sent.referenceAnswer, "غرب نهر النيل");
  assert.equal(sent.studentAnswer, "شرق");
  assert.ok(sent.approvedFacts.includes("الصحراء الغربية"));
  assert.ok(!JSON.stringify(calls[0]).includes("تجربة"));
});

test("a model hint that gives the answer away is replaced by the prepared hint", async () => {
  const { ai } = fakeAi('{"message":"الإجابة: يقع غرب النيل."}');
  const r = await createMapReading({ ai }).reply({ lessonId: "lesson-1", stage: 1, help: true, previous: ["شرق"], consent: true, admit: ticketGate });
  assert.equal(r.source, "prepared");
  assert.ok(!r.message.includes("غرب النيل"));
});

test("an open answer the rules cannot read is judged by the model; a failed call says so", async () => {
  const { ai } = fakeAi('{"verdict":"correct","message":"أحسنت! فهمت فكرة المحطة."}');
  const ok = await createMapReading({ ai }).reply({ lessonId: "lesson-3", stage: 2, answer: "عشان قريبة من المكان اللي بتشتغل عليه", consent: true, admit: ticketGate });
  assert.equal(ok.verdict, "correct");
  assert.equal(ok.source, "ai");
  // A spatial stage stays with the map: the model cannot turn «شرق» into right.
  const { ai: liar } = fakeAi('{"verdict":"correct","message":"صح"}');
  const kept = await createMapReading({ ai: liar }).reply({ lessonId: "lesson-1", stage: 1, answer: "شرق", consent: true, admit: ticketGate });
  assert.equal(kept.verdict, "wrong");
  const broken = { available: true, chat: async () => { throw Error("down"); } };
  const fail = await createMapReading({ ai: broken }).reply({ lessonId: "lesson-1", stage: 1, answer: "شرق", consent: true, admit: ticketGate });
  assert.equal(fail.aiError, true);
  assert.match(fail.note, /تعذّر الاتصال/);
  assert.equal(fail.verdict, "wrong");
});

test("the map-read routes: the visitor's demo and a bad stage", async () => {
  const dir = mkdtempSync(join(tmpdir(), "lamis-read-"));
  const app = createApp({ dbPath: join(dir, "t.sqlite"), uploadDir: join(dir, "up"), aiKey: "", aiProvider: "openai", cloudflareAccountId: "", cloudflareToken: "" });
  const server = http.createServer(app.handler);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}/api/demo/lessons`;
  const headers = { "Content-Type": "application/json", "x-help-session": "tab-read0001" };
  try {
    const g = await fetch(`${base}/lesson-2/map-read`);
    assert.equal(g.status, 200);
    const { mission } = await g.json();
    assert.equal(mission.stages.length, 4);
    assert.ok(!JSON.stringify(mission).includes("referenceAnswer"));
    const p = await fetch(`${base}/lesson-2/map-read`, { method: "POST", headers, body: JSON.stringify({ stage: 3, answer: "دمياط" }) });
    assert.equal((await p.json()).verdict, "correct");
    const bad = await fetch(`${base}/lesson-2/map-read`, { method: "POST", headers, body: JSON.stringify({ stage: 9, answer: "x" }) });
    assert.equal(bad.status, 400);
    const empty = await fetch(`${base}/lesson-2/map-read`, { method: "POST", headers, body: JSON.stringify({ stage: 0, answer: " " }) });
    assert.equal(empty.status, 400);
  } finally {
    server.closeAllConnections();
    server.close();
    app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

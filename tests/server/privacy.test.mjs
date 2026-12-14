// V5.1.8: personal details a child types are replaced before any text goes to
// the model. Every value below is invented for the test.
import test from "node:test";
import assert from "node:assert/strict";
import { scrubPII } from "../../server/privacy.mjs";
import { createLessonChat } from "../../server/lessonChat.mjs";
import { createMapReading } from "../../server/mapReading.mjs";
import { fullContent } from "../../server/demo.mjs";

const PERSONAL = [
  ["اسمي أحمد وعايز أعرف فين الحديد", "أحمد", "name"],
  ["أنا اسمي منى سعيد", "منى سعيد", "name"],
  ["my name is Sara Ali", "Sara", "name"],
  ["إيميلي test.child@example.com", "example.com", "email"],
  ["رقمي 01012345678", "01012345678", "phone"],
  ["كلمني على +20 100 123 4567", "4567", "phone"],
  ["٠١١٢٣٤٥٦٧٨٩ ده رقم ماما", "٠١١٢٣٤٥٦٧٨٩", "phone"],
  ["تليفون البيت 02 23456789", "23456789", "phone"],
  ["الرقم القومي 30101011234567", "30101011234567", "number"],
  ["أسكن في 12 شارع النصر", "النصر", "address"],
  ["عنواني عمارة 5 شقة 3 مدينة نصر", "مدينة نصر", "address"],
  ["بيتنا في شارع الجمهورية رقم 7", "الجمهورية", "address"],
  ["كلمة السر بتاعتي هي abc123", "abc123", "password"],
  ["باسوردي: Lamis2024", "Lamis2024", "password"],
  ["شوف الصورة https://example.com/x.png", "example.com", "link"],
  ["حسابي @kid_user", "kid_user", "handle"],
];
const GEOGRAPHY = [
  "الحديد يوجد غرب نهر النيل في الواحات البحرية",
  "افتتحت محطة بنبان سنة 2015 بقدرة 1650 ميجاوات",
  "النيل يتفرع إلى فرعين عند القاهرة",
  "المسافة بين أسوان والبحر 1000 كم تقريبًا",
  "السكان يسكنون قرب النيل",
  "سكان المدن الساحلية يشربون من محطات التحلية",
  "اسم المحطة العين السخنة",
  "اسم الواحة البحرية",
  "الشمس تسطع 3000 ساعة في السنة",
  "دمياط ورشيد",
];

test("invented personal details are replaced, by kind", () => {
  for (const [text, secret, kind] of PERSONAL) {
    const r = scrubPII(text);
    assert.ok(!r.text.includes(secret), `${text} → ${r.text}`);
    assert.ok(r.found.includes(kind), `${text}: ${r.found}`);
  }
});

test("geography, years and lesson numbers stay exactly as typed", () => {
  for (const text of GEOGRAPHY) assert.deepEqual(scrubPII(text), { text, found: [] }, text);
});

test("the conjunction after a name is kept: «اسمي وليد ومحتاج مساعدة»", () => {
  assert.equal(scrubPII("اسمي وليد ومحتاج مساعدة").text, "اسمي [اسم] ومحتاج مساعدة");
  assert.equal(scrubPII("").text, "");
  assert.equal(scrubPII(null).text, "");
});

const recorder = (reply) => {
  const sent = [];
  return { sent, ai: { available: true, model: "t", chat: async (messages) => (sent.push(JSON.stringify(messages)), typeof reply === "function" ? reply() : reply) } };
};
const gate = () => ({ ok: true, ticket: { signal: undefined, finish() {} } });

test("the smart teacher sends the question and the earlier turns without the personal details", async () => {
  const { sent, ai } = recorder("الحديد في الواحات البحرية غرب النيل.");
  const chat = createLessonChat({ ai });
  const content = fullContent("lesson-1");
  await chat.ask({
    actor: "s1",
    lessonId: "lesson-1",
    content,
    lessonTitle: "الدرس الأول",
    message: "اسمي كريم ورقمي 01098765432، احكيلي أكتر عن الحديد",
    history: [{ role: "user", text: "إيميلي kareem.test@example.com وأسكن في 4 شارع التحرير" }, { role: "assistant", text: "أهلًا! اسألني عن الدرس." }],
    consent: true,
    admit: gate,
  });
  assert.ok(sent.length >= 1, "the model was asked");
  for (const s of sent) for (const secret of ["كريم", "01098765432", "kareem.test", "التحرير"]) assert.ok(!s.includes(secret), secret);
  assert.ok(sent.some((s) => s.includes("الحديد")), "the geography is still sent");
});

test("the map-reading check sends the answer without the personal details", async () => {
  const { sent, ai } = recorder('{"verdict":"incorrect","confidence":0.9,"message":"محاولة جيدة! انظر إلى الخريطة مرة أخرى."}');
  const mr = createMapReading({ ai });
  await mr.reply({ actor: "s2", lessonId: "lesson-1", stage: 1, answer: "ناحية السودان، رقمي 01234567890 واسمي هالة", consent: true, admit: gate });
  assert.equal(sent.length, 1);
  assert.ok(!sent[0].includes("01234567890") && !sent[0].includes("هالة"), sent[0]);
  assert.ok(sent[0].includes("السودان"));
});

test("V5.1.8: an address stops before the question that follows it", () => {
  assert.equal(scrubPII("عنواني عمارة 9 شقة 4 فين محطة التحلية؟").text, "عنواني [عنوان] فين محطة التحلية؟");
  assert.equal(scrubPII("أسكن في 15 شارع الجيش وعايز أعرف عن النيل").text, "أسكن في [عنوان] وعايز أعرف عن النيل");
});

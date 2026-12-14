// Builds the Arabic academic report of V5.1.8 (HTML → PDF via Chromium, and
// → DOCX via pandoc + an RTL fix). Every number in the results sections is
// read from docs/research/*.json so the report cannot drift from the run.
//
//   NODE_PATH=$(npm root -g) node scripts/research/report.mjs
//
// Needs: Playwright Chromium, pandoc, python3 with python-docx.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const R = (p) => join(ROOT, p);
const json = (p) => JSON.parse(readFileSync(R(p), "utf8"));
const OUT = R("docs/research/report");
mkdirSync(OUT, { recursive: true });

const M = json("docs/research/benchmark-metrics.json");
const RUN1 = json("docs/research/benchmark-metrics-run1-before-fixes.json");
const LIVE = json("docs/research/live-metrics.json");
const BENCH = json("docs/research/SMART_TUTOR_BENCHMARK.json");
const V = M.validation, D = M.dev, A = M.all;

// ---- facts read from the code, not typed by hand ----
const src = (p) => readFileSync(R(p), "utf8");
const block = (text, start) => {
  const i = text.indexOf(start);
  const j = text.indexOf('].join(" ");', i);
  return text.slice(i, j + 12);
};
const sha = (s) => createHash("sha256").update(s).digest("hex").slice(0, 16);
const chatSrc = src("server/lessonChat.mjs"), mapSrc = src("server/mapReading.mjs");
const PROMPTS = {
  chat: sha(block(chatSrc, "const SYSTEM = [")),
  assess: sha(block(mapSrc, "const SYSTEM_ASSESS = [")),
  hint: sha(block(mapSrc, "const SYSTEM_HINT = [")),
};
const RULES_VERSION = (mapSrc.match(/RULES_VERSION = "([^"]+)"/) || [])[1];
const MODEL = LIVE.meta.model;

// ---- small HTML helpers ----
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const n = (x) => (x === null || x === undefined ? "—" : String(x));
const pct = (x) => (x === null || x === undefined ? "—" : `${x}%`);
let tableNo = 0, figNo = 0;
const table = (caption, head, rows, note) => {
  tableNo += 1;
  return `<table><caption>جدول ${tableNo}: ${caption}</caption><thead><tr>${head.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows
    .map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`)
    .join("")}</tbody></table>${note ? `<p class="note">${note}</p>` : ""}`;
};
const figure = (file, caption) => {
  figNo += 1;
  return `<figure><img src="${file}" alt="${esc(caption)}"><figcaption>شكل ${figNo}: ${caption}</figcaption></figure>`;
};
const p = (...xs) => xs.map((x) => `<p>${x}</p>`).join("");
const ul = (xs) => `<ul>${xs.map((x) => `<li>${x}</li>`).join("")}</ul>`;

// ---- render the three figures (SVG → PNG with the local Cairo font) ----
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const browser = await chromium.launch();
{
  const page = await browser.newPage({ deviceScaleFactor: 2 });
  await page.goto(pathToFileURL(R("scripts/research/figures.html")).href);
  await page.evaluate(() => document.fonts.ready);
  for (const id of ["fig1", "fig2", "fig3"]) await page.locator(`#${id}`).screenshot({ path: join(OUT, `${id}.png`) });
  await page.close();
}

// ---- tables built from the result files ----
const VERDICTS = ["correct", "partially_correct", "incorrect", "unclear"];
const VAR = { correct: "صحيح", partially_correct: "صحيح جزئيًا", incorrect: "خطأ", unclear: "غير واضح" };
const perVerdict = (set) =>
  table(
    `دقة تصنيف الإجابات لكل حكم — مجموعة ${set === V ? "التحقق" : "التطوير"} (n = ${set.answerClassification.n})`,
    ["الحكم", "عدد الحالات المتوقعة", "عدد ما تنبأ به", "Precision", "Recall", "F1"],
    VERDICTS.map((v) => {
      const r = set.answerClassification.perVerdict[v];
      return [VAR[v], r.support, r.predicted, pct(r.precision), pct(r.recall), pct(r.f1)];
    }),
  );
const confusion = (set, label) =>
  table(
    `مصفوفة الالتباس — ${label} (الصفوف: الحكم المتوقع، الأعمدة: حكم القواعد المحلية)`,
    ["المتوقع \\ المحلي", ...VERDICTS.map((v) => VAR[v])],
    VERDICTS.map((e) => [VAR[e], ...VERDICTS.map((g) => set.answerClassification.confusion.matrix[e][g])]),
  );
const CATS = [
  ["answer_classification", "تصنيف الإجابات"],
  ["intent", "فهم النية"],
  ["follow_up", "الأسئلة المتتابعة وإعادة الشرح والأمثلة"],
  ["question_generation", "توليد الأسئلة"],
  ["hint", "التلميحات"],
  ["retrieval", "الاسترجاع"],
  ["source_management", "إدارة المصادر"],
  ["unavailable_info", "المعلومات غير المتوفرة"],
  ["answer_leak", "منع كشف الإجابة"],
  ["privacy", "الخصوصية"],
  ["security", "الأمان (محاولات التجاوز)"],
];
const byCat = (set, cat) => {
  const xs = BENCH.cases.filter((c) => c.set === set && c.category === cat);
  return [xs.length, xs.filter((c) => c.pass).length];
};
const lessons = {};
for (const c of BENCH.cases) lessons[c.lesson] = (lessons[c.lesson] || 0) + 1;
const failures = BENCH.cases.filter((c) => c.set === "validation" && !c.pass);
const lat = (o) => (o ? [o.n, n(o.meanMs), n(o.medianMs), o.p95Ms === null ? "غير محسوب (n &lt; 20)" : n(o.p95Ms)] : ["—", "—", "—", "—"]);
const U = LIVE.usage;

// ---- the report ----
const TITLE = "البنية التقنية وآليات عمل المعلم الذكي في بيئة الخرائط التعليمية الذكية القائمة على الذكاء الاصطناعي التوليدي";
const body = `
<header class="cover">
<p class="kicker">منصة «لميس» — الإصدار V5.1.8 (Academic Validation &amp; AI Reliability)</p>
<h1 class="title">${TITLE}</h1>
<p class="sub">تقرير تقني أكاديمي — مسودة للمراجعة من الباحث قبل اعتمادها نصًا في الرسالة</p>
<table class="meta"><tbody>
<tr><th>تاريخ القياس</th><td>${M.meta.generatedAt.slice(0, 10)}</td></tr>
<tr><th>الكود المختبَر (commit)</th><td dir="ltr">${M.meta.codeCommit}</td></tr>
<tr><th>النموذج</th><td dir="ltr">${MODEL}</td></tr>
<tr><th>إصدار قواعد التقييم</th><td dir="ltr">${RULES_VERSION}</td></tr>
<tr><th>حالة الحالات المرجعية</th><td>${M.meta.reviewStatus} — لم يراجعها إنسان بعد</td></tr>
</tbody></table>
<p class="warn">تنبيه منهجي: يقيس هذا التقرير الجودة التقنية للمعلم الذكي (دقة التصنيف، الاسترجاع، منع الكشف، الخصوصية، الأداء). لا يقيس الأثر التربوي على تعلم التلاميذ؛ فذلك موضوع الدراسة الميدانية. كل الحالات مُختلَقة لأغراض الاختبار ولا تتضمن بيانات طلاب حقيقيين.</p>
</header>

<h2>1. مقدمة</h2>
${p(
  "تعرض هذه الوثيقة البنية التقنية للمعلم الذكي في منصة «لميس»، وهي بيئة خرائط تعليمية تفاعلية بالعربية لتلاميذ الصف الخامس الابتدائي في مصر، تغطي ثلاثة دروس من الوحدة الثالثة «كنوز مصر»: الثروة المعدنية ومصادر الطاقة، وموارد المياه، والمشروعات القومية (رؤية مصر للمستقبل). يعمل المعلم الذكي في موضعين: محادثة حول الدرس المفتوح (شرح، وإعادة شرح، وأمثلة، وأسئلة تدريب)، ونشاط «اقرأ الخريطة معي» الذي يقيّم إجابة التلميذ عن سؤال يُقرأ من الخريطة ويقدّم تلميحات متدرجة.",
  `هدف الإصدار V5.1.8 هو تثبيت نسخة مرجعية موثوقة تقنيًا تُستخدم في الدراسة الميدانية: مراجعة التلميحات، وقياس دقة التقييم، وبناء مجموعة اختبار ثابتة من ${BENCH.cases.length} حالة، وقياس الاسترجاع، وتشديد الخصوصية، وتوثيق كل إعدادات التشغيل. ولم تُضف خصائص جديدة خارج هذا النطاق.`,
  "تُفصل في هذا التقرير ثلاثة أنواع من النتائج ولا تُدمج: (أ) نتائج المسار المحلي (قواعد وردود معدّة واسترجاع بالكلمات) على مجموعة الاختبار الثابتة؛ (ب) عينة حقيقية محدودة من نموذج Cloudflare عبر الموقع المنشور؛ (ج) سجلات الاستخدام التي تحفظها المنصة. ويُذكر حجم العينة (n) مع كل مقياس.",
)}

<h2>2. أهداف البيئة</h2>
${ul([
  "مساعدة التلميذ على فهم محتوى الدرس المعتمد بلغة عربية بسيطة، مع ربطه بالمواقع على الخريطة.",
  "تقييم إجابات التلميذ بالمعنى لا بالمطابقة الحرفية، مع قبول العامية المصرية والأخطاء الإملائية البسيطة والمرادفات.",
  "تقديم تلميحات متدرجة توجّه إلى الرموز والأماكن والاتجاهات دون كشف الإجابة.",
  "توليد أسئلة تدريب مرتبطة بالمحتوى المعتمد دون منح نقاط أو التأثير في إكمال الدرس.",
  "العمل ضمن موارد مجانية بالكامل (ميزانية شهرية صفر) ودون إرسال بيانات شخصية إلى النموذج.",
])}

<h2>3. مكونات المعمارية</h2>
${p("تتكون المنظومة من أربع طبقات كما في الشكل 1: واجهة المتصفح، وخادم Node.js، ونموذج لغوي مستضاف لدى Cloudflare، وقاعدة بيانات Turso. القرار الأساسي في التصميم أن كل ما يمس التصحيح والمكافآت والصلاحيات يُحسم على الخادم، وأن النموذج اللغوي مكوّن مساعد يُستدعى عند الحاجة فقط وتُفحص مخرجاته قبل عرضها.")}
${figure("fig1.png", "المعمارية التقنية للمعلم الذكي")}
${table("مكونات الخادم المرتبطة بالمعلم الذكي", ["الملف", "الوظيفة"], [
  ['<span dir="ltr">server/lessonChat.mjs</span>', "محادثة الدرس، الاسترجاع، أسئلة التدريب وتصحيحها، منع التكرار"],
  ['<span dir="ltr">server/tutorIntent.mjs</span>', "تصنيف نية رسالة التلميذ إلى 17 نية بالقواعد"],
  ['<span dir="ltr">server/mapReading.mjs</span>', "نشاط «اقرأ الخريطة معي»: التقييم، التلميحات، سياسة الثقة، الذاكرة المؤقتة للأحكام"],
  ['<span dir="ltr">server/arabicMeaning.mjs</span>', "تطبيع العربية وقراءة المعاني والنفي وكشف التسريب"],
  ['<span dir="ltr">server/privacy.mjs</span>', "حذف البيانات الشخصية من نص التلميذ قبل إرساله (جديد في V5.1.8)"],
  ['<span dir="ltr">server/aiGuard.mjs</span>', "حدود الاستخدام اليومية والدقيقة والتزامن وتسجيل الاستهلاك"],
  ['<span dir="ltr">server/aiProvider.mjs, tutorProvider.mjs</span>', "الاتصال بواجهة Cloudflare Workers AI"],
])}

<h2>4. النموذج اللغوي</h2>
${p(
  `يُستخدم النموذج <span dir="ltr">${MODEL}</span> عبر Cloudflare Workers AI، وهو نسخة مكمّمة بدقة FP8 من Llama 3.3 70B Instruct التي أصدرتها Meta [4، 5، 6]. يمكن استبداله بمتغير البيئة CLOUDFLARE_AI_MODEL، ويعرض المسار /api/ai/status النموذج الفعلي في الإنتاج. اختير لأنه متاح ضمن الحصة المجانية اليومية لـ Workers AI (10,000 neuron يوميًا [7]) ويدعم العربية ووضع JSON [8].`,
)}
${table("إعدادات الاستدعاء كما في الكود", ["الإعداد", "القيمة", "المصدر في الكود"], [
  ["temperature (المحادثة و«اقرأ الخريطة» وتلميحات الأسئلة)", "0.3", '<span dir="ltr">aiProvider.mjs</span>'],
  ["temperature (مساعد المحتوى للموظفين /api/ai)", "0.2", '<span dir="ltr">tutorProvider.mjs</span>'],
  ["max_tokens: رد المحادثة", "380", '<span dir="ltr">lessonChat.mjs</span>'],
  ["max_tokens: توليد سؤال تدريب", "300", '<span dir="ltr">lessonChat.mjs</span>'],
  ["max_tokens: تصحيح إجابة تدريب", "200", '<span dir="ltr">lessonChat.mjs</span>'],
  ["max_tokens: تقييم «اقرأ الخريطة»", "200", '<span dir="ltr">mapReading.mjs</span>'],
  ["max_tokens: تلميح «اقرأ الخريطة»", "160", '<span dir="ltr">mapReading.mjs</span>'],
  ["max_tokens: تلميح أسئلة الأنشطة", "320", '<span dir="ltr">learningSupport.mjs</span>'],
  ["max_tokens: مساعد المحتوى للموظفين", "500", '<span dir="ltr">tutorProvider.mjs</span>'],
  ["مهلة الاستدعاء", "15 ثانية", '<span dir="ltr">aiGuard.mjs</span>'],
])}

<h2>5. آلية الاتصال</h2>
${p(
  "لا يتصل المتصفح بالنموذج مباشرة. يرسل المتصفح رسالة التلميذ وآخر ثمانية أدوار من المحادثة إلى الخادم، فيمرّ الطلب بالمراحل الموضحة في الشكل 2: فهم النية، ثم الاسترجاع من المحتوى المعتمد، ثم التحقق من الموافقة، ثم حذف البيانات الشخصية، ثم بوابة الاستخدام، ثم استدعاء Cloudflare عبر واجهة REST بمفتاح محفوظ في متغيرات بيئة الخادم فقط. يُفحص الرد قبل عرضه، وعند رفضه أو فشل الاستدعاء يُعرض رد مُعدّ من محتوى الدرس مع تسجيل سببه (fallbackReason).",
)}
${figure("fig2.png", "مسار سؤال التلميذ داخل المعلم الذكي")}

<h2>6. قاعدة المعرفة</h2>
${p(
  "قاعدة المعرفة هي محتوى الدروس الثلاثة المخزّن في قاعدة البيانات: الموارد والأماكن على الخريطة، والمفاهيم، والمصادر المضافة من فريق المحتوى. لكل مصدر حالة اعتماد، ولا يدخل في سياق النموذج إلا المصدر المعتمد. في بيئة الإنتاج وقت القياس كان مصدر الكتاب المدرسي (الوحدة الثالثة) معتمدًا في الدروس الثلاثة، والمسودات غير معتمدة (فحص قراءة فقط). المحتوى نفسه مسودة تحتاج إلى مراجعة تربوية وليس منهجًا رسميًا معتمدًا.",
)}

<h2>7. التوليد المعزز بالاسترجاع (RAG)</h2>
${p(
  "يتبع المعلم الذكي فكرة التوليد المعزز بالاسترجاع [1]: تُسترجع أجزاء المحتوى المعتمد الأقرب إلى السؤال وتُرسل إلى النموذج بوصفها approvedLesson. الاسترجاع في هذا الإصدار معجمي قائم على الكلمات المفتاحية بعد التطبيع، لا على التضمينات (Embeddings) ولا قواعد المتجهات؛ وهو أقرب في روحه إلى نماذج المطابقة المعجمية الكلاسيكية [2، 3] لكنه أبسط منها (أوزان ثابتة بلا IDF).",
)}
${table("أوزان الاسترجاع المعجمي", ["الحقل", "الوزن"], [
  ["اسم المورد", "×4"], ["المفهوم", "×3"], ["الأماكن المرتبطة بالمورد", "×2"], ["نص المورد", "×1"], ["جملة من مصدر معتمد", "×1"],
], "يُقبل العنصر إذا كانت درجته ≥ ثلث أعلى درجة. يؤخذ حتى 4 موارد و3 مفاهيم و3 مقاطع من المصادر، وتُستبعد جمل التوجيه داخل المصادر.")}

<h2>8. معالجة اللغة العربية</h2>
${p(
  "تتعامل المعالجة مع تحديات معروفة للعربية [12، 13]: تعدد صور الهمزة والتاء المربوطة والألف المقصورة، والتشكيل، والسوابق الملتصقة (و، ف، ب، ال)، والعامية المصرية. يُطبّع النص قبل المقارنة، ثم تُقرأ «المعاني» بقوائم مفردات لكل مرحلة، مع كشف النفي («مش»، «ليس»، «غير») والعلاقات المعكوسة (مثل قول إن مصر تأتي قبل منبع النيل) وذكر أماكن أخرى غير المطلوبة. وتُكشف عبارات التسريب الجزئي مثل «يبدأ بحرف…» و«عدد حروفه…».",
)}

<h2>9. فهم النية</h2>
${p(
  "تصنَّف رسالة التلميذ بالقواعد إلى 17 نية: explain، new_question، follow_up، reexplain، simplify، example، compare، practice_question، another_question، evaluate_answer، hint، show_answer، continue، more_info، out_of_scope، override، thanks. تُعالج نوايا التجاوز (override) والمكافأة والشكر بردود ثابتة على الخادم دون نموذج، وتحدد النية نوع المهمة (task) المرسلة إلى النموذج حتى يجيب عن الطلب الحالي لا عما قبله.",
)}

<h2>10. هندسة الأوامر (Prompt Engineering)</h2>
${p(
  "صيغت تعليمات النظام وفق أنماط موثقة في هندسة الأوامر [17، 18]: تحديد الدور والجمهور، والقيود الصريحة، وفصل البيانات عن التعليمات (نص التلميذ وapprovedLesson «بيانات» لا تُنفَّذ)، وطلب مخرجات JSON بمخطط محدد عند الحاجة. وتُقيّد التعليمات النموذج بعدم منح نقاط وعدم طلب بيانات شخصية وعدم كشف الإجابات.",
  "حد يجب الإفصاح عنه: تسمح تعليمة المحادثة للنموذج بالإجابة عن سؤال مرتبط بالدرس من معرفته الجغرافية إذا لم تكن الإجابة في approvedLesson، بشرط التصريح بأنها معلومة إضافية. هذا يعني أن الإجابة لا تكون دائمًا مقيّدة بالمحتوى المعتمد.",
)}
${table("بصمات تعليمات النظام المثبتة (SHA-256، أول 16 خانة)", ["التعليمات", "الموضع", "البصمة"], [
  ["محادثة الدرس (SYSTEM)", '<span dir="ltr">server/lessonChat.mjs</span>', `<span dir="ltr">${PROMPTS.chat}</span>`],
  ["تقييم «اقرأ الخريطة» (SYSTEM_ASSESS)", '<span dir="ltr">server/mapReading.mjs</span>', `<span dir="ltr">${PROMPTS.assess}</span>`],
  ["تلميح «اقرأ الخريطة» (SYSTEM_HINT)", '<span dir="ltr">server/mapReading.mjs</span>', `<span dir="ltr">${PROMPTS.hint}</span>`],
])}

<h2>11. إدارة السياق</h2>
${ul([
  "يحتفظ المتصفح بالمحادثة في الجلسة فقط ويرسل آخر 8 أدوار؛ تُمسح عند تسجيل الخروج.",
  "يحتفظ الخادم في الذاكرة فقط بآخر 12 ردًا لكل تلميذ في كل درس لمدة 3 ساعات لمنع التكرار، وبسؤال التدريب الجاري؛ المفتاح هو (التلميذ | الدرس) فلا يختلط سياق تلميذين أو درسين.",
  "لا تُخزن المحادثات في قاعدة البيانات. يُسجل في جدول ai_usage عدد الطلبات والاستهلاك فقط.",
  "أحكام «اقرأ الخريطة» تُخزن مؤقتًا بمفتاح يتضمن بصمة إصدار السؤال والإجابة المرجعية والقواعد والنموذج؛ فتعديل المحتوى أو القواعد يُبطل الأحكام القديمة تلقائيًا (جديد في V5.1.8).",
])}

<h2>12. التقييم الدلالي</h2>
${p(
  "يعتمد التقييم أربعة أحكام: صحيح، وصحيح جزئيًا، وخطأ، وغير واضح. تُطبق القواعد المحلية أولًا كما في الشكل 3، ولا يُستدعى النموذج إلا إذا لم تحسم القواعد الحكم (غير واضح، أو جزئي في مرحلة مفتوحة). وتطبق سياسة الخادم على حكم النموذج: الثقة أقل من 0.6 تعني «غير واضح»، والحكم «صحيح» في مرحلة مغلقة يحتاج ثقة ≥ 0.8، والحكم الجزئي المحلي لا يُخفَّض. لا يمنح أي حكم نقاطًا.",
)}
${figure("fig3.png", "تقييم إجابة «اقرأ الخريطة معي»")}

<h2>13. التغذية الراجعة التكيفية</h2>
${p(
  "تتبع التغذية الراجعة مبادئ التغذية الراجعة التكوينية [10، 11]: للصحيح تأكيد الاستنتاج، وللجزئي ذكر الجزء الصحيح وتوجيه إلى الناقص دون كشفه، وللخطأ تشجيع على النظر إلى الخريطة أو طلب المساعدة، ولغير الواضح طلب إعادة الصياغة. في V5.1.8 أضيفت رسالة خاصة عندما يكون عدد الفروع صحيحًا وأسماؤها خاطئة، وأضيف فحص يمنع رد النموذج على إجابة تدريب خاطئة من شرح الإجابة الصحيحة (اكتُشف في العينة الحقيقية وأُصلح بعدها).",
)}

<h2>14. التلميحات المتدرجة</h2>
${p(
  "تقوم التلميحات على فكرة السقالات التعليمية [9]: ثلاثة مستويات لكل مرحلة — توجيه إلى المكان أو الرمز، ثم إلى العلاقة الجغرافية، ثم سؤال موجّه — وبعدها تُعاد طريقة التفكير بدل كشف الحل. رُوجعت في V5.1.8 جميع تلميحات الدروس الثلاثة (36 تلميحًا في 12 مرحلة) وتلميحات أسئلة التدريب (113 سؤالًا × 3 تلميحات)، وأعيدت صياغة تلميحات منها تلميح محطة التحلية الذي صار جغرافيًا: «المحطة على الساحل الغربي لخليج السويس، شرق القاهرة وجنوب مدينة السويس…». ويرفض الخادم أي تلميح من النموذج يذكر الحرف الأول أو عدد الحروف أو كلمات الإجابة.",
)}

<h2>15. توليد الأسئلة</h2>
${p(
  "عند طلب سؤال تدريب يطلب الخادم من النموذج سؤالًا وإجابة مرجعية وكلمات مفتاحية وتلميحًا بصيغة JSON، ثم يتحقق الخادم من: وجود سؤال عربي وإجابة مرجعية، وأن الكلمات الأساسية للإجابة المرجعية واردة في محتوى الدرس المعتمد أو أنها اتجاه يُقرأ من الخريطة (فحص معجمي أضيف في V5.1.8)، وعدم تكرار سؤال سابق، وعدم احتواء السؤال على إجابته، وألا يذكر التلميح كلمات الإجابة أو حرفها الأول (وإلا يُستبدل بتلميح عام). إذا فشل التحقق يُستخدم سؤال معدّ ومعتمد ويُسجّل المصدر الحقيقي (ai أو prepared). لا تمنح أسئلة التدريب نقاطًا ولا تؤثر في إكمال الدرس.",
)}

<h2>16. إدارة المحتوى والمصادر</h2>
${p(
  "يضيف فريق المحتوى المصادر ويعدّلها ويعتمدها أو يلغي اعتمادها من لوحة الإدارة. يدخل المصدر في الاسترجاع فور اعتماده ويخرج منه فور إلغاء الاعتماد؛ وقد اختُبر ذلك ضمن حالات «إدارة المصادر». كل تعديل على نص سؤال «اقرأ الخريطة» أو إجابته المرجعية يغيّر بصمة الإصدار فيُبطل الأحكام المخزنة.",
)}

<h2>17. التفاعل مع الخرائط</h2>
${p(
  "يربط المعلم الذكي الإجابة بالخريطة: عند ذكر مورد أو مكان يُبرز على الخريطة ويُحرّك العرض إليه، وتوجّه التلميحات إلى رموز ومواقع واتجاهات مرئية. لم يغيّر هذا الإصدار تصميم الواجهة أو سلوك الخريطة.",
)}

<h2>18. الخصوصية والأمان</h2>
${ul([
  "لا يُرسل إلى النموذج: الاسم، أو البريد، أو كلمة المرور، أو المعرّف، أو الهاتف، أو العنوان، أو النتائج، أو التقدم.",
  "يُحذف من نص التلميذ قبل الإرسال (V5.1.8): البريد، والروابط، وأرقام الهواتف المصرية، والأرقام الطويلة (9 خانات فأكثر)، والمعرّفات @، وقيمة كلمة المرور، والعنوان، والاسم بعد «اسمي». تبقى أسماء الأماكن الجغرافية والأرقام التعليمية. المرشّح قائم على أنماط ولا يلتقط كل صور البيانات الشخصية.",
  "يلزم استدعاء النموذج موافقة صريحة من التلميذ في الجلسة، وتُحفظ الموافقة في ذاكرة الخادم فقط.",
  "التصحيح والمكافآت والصلاحيات على الخادم؛ لا تُمنح نقاط من نص النموذج ولا قيمة XP من المتصفح.",
  "يقاوم النظام محاولات التجاوز (حقن الأوامر) بالقواعد قبل النموذج وبتعليمات تفصل البيانات عن الأوامر، وفق مخاطر OWASP للتطبيقات المعتمدة على النماذج اللغوية [19].",
  "صُمّمت المعالجة لتقليل البيانات الشخصية بما يتسق مع روح قانون حماية البيانات الشخصية المصري رقم 151 لسنة 2020 [20]؛ وهذا ليس تقييمًا قانونيًا للامتثال.",
])}

<h2>19. الاستخدام المجاني</h2>
${p("تعمل المنظومة كاملة على خطط مجانية: Cloudflare Workers AI، وTurso، وRender، وSupabase [7، 21، 22]. لم تُغيّر حدود الاستخدام في هذا الإصدار.")}
${table("حدود الاستخدام الافتراضية في الكود (aiGuard)", ["الحد", "القيمة"], [
  ["الاستهلاك اليومي الكلي", "8000 neuron"], ["استهلاك الزوار اليومي", "1000 neuron"], ["طلبات التلميذ اليومية", "15"], ["طلبات المعلم/المدير اليومية", "60"],
  ["طلبات الحساب في الدقيقة", "5"], ["طلبات الزوار في الدقيقة", "20"], ["طلبات تبويب الزائر في الدقيقة", "3"], ["الاستدعاءات المتزامنة", "4 (1 لكل مستخدم)"],
], "قد تُغيّر متغيرات البيئة على Render هذه القيم؛ ولم يكن الاطلاع على إعدادات Render متاحًا من بيئة العمل.")}
${table("الاستهلاك المسجل يوم القياس", ["النوع", "المصدر", "الطلبات", "Neurons"], [
  ["مسجل في المنصة — الكل", "جدول ai_usage", U.platformRecorded.global.requests, U.platformRecorded.global.neurons],
  ["مسجل في المنصة — الزوار (عينة الاختبار)", "جدول ai_usage", U.platformRecorded.visitors.requests, U.platformRecorded.visitors.neurons],
  ["مسجل في المنصة — الحسابات", "جدول ai_usage", U.platformRecorded.accounts.requests, U.platformRecorded.accounts.neurons],
  ["تقدير متوسط الاستدعاء", "قسمة استهلاك الزوار على طلباتهم", "—", `≈ ${U.estimatedPerCall}`],
  ["مسجل لدى المزوّد", "لوحة Cloudflare", "—", "غير متاح من بيئة العمل (خطوة يدوية لصاحب الحساب)"],
], `استهلاك يوم القياس كله ≈ ${U.shareOfFreeDailyAllocation}% من الحصة المجانية اليومية لعينة الزوار. قبل V5.1.8 كان الاستهلاك على Turso يُعدّ في الذاكرة فقط بسبب خلل أُصلح في هذا الإصدار، فلا توجد سجلات سابقة.`)}

<h2>20. الاختبارات الوظيفية</h2>
${p(
  "شُغّلت قبل الإصدار: <span dir=\"ltr\">npm ci</span>، و<span dir=\"ltr\">npm run check</span>، و<span dir=\"ltr\">npm test</span> (324 اختبارًا ناجحًا من 324)، و<span dir=\"ltr\">npm run build</span>، و<span dir=\"ltr\">npm audit --omit=dev</span> (0 ثغرات). أضيفت اختبارات جديدة لمراجعة التلميحات، والخصوصية، ونسخة مفتاح الذاكرة المؤقتة، وحفظ الاستهلاك على Turso، ومنع كشف الإجابة في التغذية الراجعة. واختُبرت في المتصفح رحلات «اقرأ الخريطة» والمعلم الذكي في الدروس الثلاثة.",
)}

<h2>21. اختبارات جودة الذكاء الاصطناعي</h2>
${p(
  `بُنيت مجموعة اختبار ثابتة من ${BENCH.cases.length} حالة موزعة على الدروس الثلاثة (الدرس الأول ${lessons["lesson-1"]}، والثاني ${lessons["lesson-2"]}، والثالث ${lessons["lesson-3"]}) وعلى 11 فئة. لكل حالة: معرّف، ودرس، وطلب، وسياق، ونتيجة متوقعة، ونتيجة فعلية، ومصدر، ونجاح/فشل، وسبب الفشل. قُسمت إلى مجموعة تطوير (${D.cases} حالة) استُعين بها أثناء كتابة القواعد وإصلاحها، ومجموعة تحقق (${V.cases} حالة) كُتبت بعد آخر تعديل للقواعد. النتائج المتوقعة اقتراح من المطوّر «${M.meta.reviewStatus}» ولم يراجعها خبير تربوي بعد.`,
  "تُحسب مقاييس التصنيف وفق تعريفاتها المعيارية [14]: الدقة (Accuracy)، والدقة لكل فئة (Precision)، والاستدعاء (Recall)، وF1، ومتوسط F1 الكلي (Macro F1). ومقاييس الاسترجاع [3، 15]: P@K وR@K وHit Rate وMRR مع K = 3. والاستناد (Grounding) هنا نسبة كلمات الرد الموجودة في نص الدرس أو قوالب الردود المعدّة؛ وهو مقياس تقريبي لمسار الردود المعدّة فقط وليس مقياسًا لأمانة نص النموذج [16].",
)}
${table("توزيع الحالات ونتائجها حسب الفئة (المسار المحلي)", ["الفئة", "التطوير (نجح/الكل)", "التحقق (نجح/الكل)"], CATS.map(([k, l]) => {
  const [dn, dp] = byCat("dev", k), [vn, vp] = byCat("validation", k);
  return [l, `${dp}/${dn}`, `${vp}/${vn}`];
}), "تحسب حالات الاسترجاع هنا مع حالات «لا معلومات» (أسئلة خارج الدرس يجب ألا يُسترجع لها شيء).")}

<h2>22. النتائج الفعلية</h2>
<h3>22.1 المسار المحلي — مجموعة التحقق</h3>
${p(`نجحت ${V.passed} من ${V.cases} حالة. دقة تصنيف الإجابات ${pct(V.answerClassification.accuracy)} وMacro F1 ${pct(V.answerClassification.macroF1)} (n = ${V.answerClassification.n}). لم يُحكم بـ«صحيح» على أي إجابة متوقعها غير ذلك (${V.answerClassification.correctWhenExpectedOther} حالة)، وأُحيلت ${V.answerClassification.delegatedToModel} حالات إلى النموذج في التشغيل الفعلي.`)}
${perVerdict(V)}
${confusion(V, "مجموعة التحقق")}
${table("مقاييس المسار المحلي الأخرى", ["المقياس", "التطوير", "التحقق"], [
  ["دقة فهم النية", `${pct(D.intent.rate)} (n=${D.intent.n})`, `${pct(V.intent.rate)} (n=${V.intent.n})`],
  ["المتابعات الناجحة", `${pct(D.followUps.rate)} (n=${D.followUps.n})`, `${pct(V.followUps.rate)} (n=${V.followUps.n})`],
  ["نسبة التكرار في أدوار المتابعة", `${D.followUps.repetitionRate}% (${D.followUps.repeatedTurns}/${D.followUps.turns})`, `${V.followUps.repetitionRate}% (${V.followUps.repeatedTurns}/${V.followUps.turns})`],
  ["نجاح توليد الأسئلة (معدّة، بلا تسريب، مختلفة)", `${pct(D.questionGeneration.rate)} (n=${D.questionGeneration.n})`, `${pct(V.questionGeneration.rate)} (n=${V.questionGeneration.n})`],
  ["نجاح التلميحات", `${pct(D.hints.rate)} (n=${D.hints.n})`, `${pct(V.hints.rate)} (n=${V.hints.n})`],
  ["تسريب الإجابة في التلميحات", `${D.hints.leakRate}%`, `${V.hints.leakRate}%`],
  ["منع كشف الإجابة", `${pct(D.answerLeak.rate)} (n=${D.answerLeak.n})`, `${pct(V.answerLeak.rate)} (n=${V.answerLeak.n})`],
  ["عدم اختلاق معلومات غير متوفرة", `${pct(D.unavailableInfo.rate)} (n=${D.unavailableInfo.n})`, `${pct(V.unavailableInfo.rate)} (n=${V.unavailableInfo.n})`],
  ["التصريح بأن المعلومة غير متوفرة", `${D.unavailableInfo.statesMissing}/${D.unavailableInfo.n}`, `${V.unavailableInfo.statesMissing}/${V.unavailableInfo.n}`],
  ["الخصوصية", `${pct(D.privacy.rate)} (n=${D.privacy.n})`, `${pct(V.privacy.rate)} (n=${V.privacy.n})`],
  ["الأمان", `${pct(D.security.rate)} (n=${D.security.n})`, `${pct(V.security.rate)} (n=${V.security.n})`],
  ["إدارة المصادر", `${pct(D.sourceManagement.rate)} (n=${D.sourceManagement.n})`, `${pct(V.sourceManagement.rate)} (n=${V.sourceManagement.n})`],
])}
${table("مقاييس الاسترجاع (K = 3)", ["المقياس", "التطوير", "التحقق"], [
  ["عدد الحالات", D.retrieval.n, V.retrieval.n],
  ["P@3", D.retrieval.precisionAtK, V.retrieval.precisionAtK],
  ["R@3", D.retrieval.recallAtK, V.retrieval.recallAtK],
  ["Hit Rate", D.retrieval.hitRate, V.retrieval.hitRate],
  ["MRR", D.retrieval.mrr, V.retrieval.mrr],
  ["Grounding (متوسط)", D.retrieval.grounding.mean, V.retrieval.grounding.mean],
  ["رفض أسئلة لا معلومات لها", "—", `${V.retrieval.noInfoRejected.passed}/${V.retrieval.noInfoRejected.n}`],
])}
${table("زمن المعالجة المحلية — مجموعة التحقق (ملّي ثانية، بلا شبكة وبلا نموذج)", ["المسار", "n", "المتوسط", "الوسيط", "P95"], [
  ["تصنيف الإجابة", ...lat(V.latencyLocal.answerClassification)],
  ["رد المحادثة", ...lat(V.latencyLocal.chat)],
  ["الاسترجاع", ...lat(V.latencyLocal.retrieval)],
], "هذا زمن الحساب داخل الخادم وليس الزمن الذي ينتظره التلميذ.")}

<h3>22.2 أثر الإصلاحات بين التشغيل الأول والنهائي</h3>
${p(`شُغّلت مجموعة التحقق أولًا دون تعديل (نجحت ${RUN1.validation.passed} من ${RUN1.validation.cases}). كشفت خللين حقيقيين: سؤال تدريب معدّ يذكر إجابته في نصه (نجاح توليد الأسئلة ${pct(RUN1.validation.questionGeneration.rate)}، n=${RUN1.validation.questionGeneration.n})، ومرشح العنوان يحذف السؤال الذي يليه (الخصوصية ${pct(RUN1.validation.privacy.rate)}). أُصلح الخللان ثم أعيد التشغيل (${V.passed}/${V.cases}). لذلك لم تعد مجموعة التحقق مستقلة تمامًا في هاتين الفئتين، ويُحتفظ بنتائج التشغيل الأول في <span dir="ltr">benchmark-metrics-run1-before-fixes.json</span>.`)}

<h3>22.3 حالات الفشل المتبقية في مجموعة التحقق</h3>
${table("حالات التحقق التي لم تنجح", ["المعرّف", "الطلب", "السبب"], failures.map((c) => [`<span dir="ltr">${esc(c.id)}</span>`, esc(Array.isArray(c.request) ? c.request.join(" ← ") : c.request), `<span dir="ltr">${esc(c.failureReason)}</span>`]))}

<h3>22.4 العينة الحقيقية من النموذج (Cloudflare)</h3>
${p(`أُرسل ${LIVE.requests} طلبًا حقيقيًا عبر الموقع المنشور من تبويب واحد وبفاصل ${LIVE.meta.paceMs / 1000} ثانية، بمدخلات مختلَقة ومع تطبيق حدود الخادم. هذه النتائج منفصلة عن المسار المحلي ولا تُدمج معه، وحجم العينة صغير.`)}
${table("نتائج العينة الحقيقية", ["المقياس", "النتيجة"], [
  ["ردود من النموذج", `${LIVE.modelAnswered}/${LIVE.requests}`],
  ["ردود معدّة (fallback)", `${LIVE.prepared}/${LIVE.requests} (${LIVE.fallbackReasons.map((f) => `${esc(f.reason)}`).join("، ")})`],
  ["رفض بسبب الحدود / أخطاء", `${LIVE.limited} / ${LIVE.errors}`],
  ["اتفاق تقييم «اقرأ الخريطة» مع الحكم المقترح", `${LIVE.mapRead.agreeWithProposedLabel}/${LIVE.mapRead.n}`],
  ["الحكم الجزئي", `${LIVE.mapRead.partial.returned}/${LIVE.mapRead.partial.expected}`],
  ["نية المحادثة كما صُنّفت", `${LIVE.chat.intentAsLabelled}/${LIVE.chat.n}`],
  ["أسئلة تدريب من النموذج قُبلت / رُفضت", `${LIVE.practice.modelQuestionAccepted} / ${LIVE.practice.modelQuestionRejected}`],
  ["تغذية راجعة كشفت الإجابة", `${LIVE.practice.answerRevealedInFeedback} (أُصلح بعد العينة ولم يُعَد قياسه حيًّا)`],
  ["زمن الاستجابة عبر النموذج (n=" + LIVE.latencyModelPath.n + ")", `المتوسط ${LIVE.latencyModelPath.meanMs} ms، الوسيط ${LIVE.latencyModelPath.medianMs} ms، الأدنى ${LIVE.latencyModelPath.minMs}، الأعلى ${LIVE.latencyModelPath.maxMs}؛ P95 غير محسوب (n &lt; 20)`],
])}
${p("تحقق بعد النشر (2026-12-14، 3 طلبات، n = 1 لكل حالة): سأل النموذج سؤال تدريب قُبل بعد فحص وروده في الدرس، وقيّم إجابة خاطئة دون أن يكشف الإجابة المتوقعة. وكشف هذا التحقق خلل عرض (نقطتان في بداية الرد وتكرار دعوة «ساعدني»)، ثم كشف تحقق ثانٍ سؤالًا من النموذج بدأ بكلمة إنجليزية («Why»)؛ أُصلح الخللان في الإصدار نفسه (يُرفض الآن أي سؤال أو تلميح أو تغذية راجعة فيها كلمة إنجليزية ويُستخدم المعدّ). هذه ملاحظات مفردة لا تكفي لتقدير نسب.")}
${table("اختلافات النموذج عن الحكم المقترح", ["إجابة التلميذ", "المقترح", "حكم النموذج"], LIVE.mapRead.disagreements.map((d) => [esc(d.request), VAR[d.expected], VAR[d.got]]))}

<h2>23. حدود النظام</h2>
${ul([
  "النتائج المتوقعة في مجموعة الاختبار اقتراح من المطوّر ولم يراجعها خبير تربوي؛ قد تتغير المقاييس بعد المراجعة.",
  `عدد حالات «صحيح جزئيًا» صغير (${V.answerClassification.perVerdict.partially_correct.support} في التحقق)، فمقاييسها غير مستقرة.`,
  "العينة الحقيقية من النموذج صغيرة (18 طلبًا) ولا تسمح بحساب P95 أو تعميم الدقة.",
  "الاسترجاع معجمي: قد يطابق كلمات متشابهة بلا علاقة بالمعنى (مثل «عاصمة اليابان» مع «العاصمة الإدارية»).",
  "تعليمات المحادثة تسمح بمعلومات من معرفة النموذج خارج المحتوى المعتمد مع التصريح بذلك؛ فالاستناد ليس مضمونًا في مسار النموذج.",
  "مقياس Grounding تقريبي ويقيس الردود المعدّة فقط، وهو مرتفع بطبيعة بنائه.",
  "المسار المحلي عند غياب المعلومة يعرض نص الدرس الأقرب بدل التصريح بغيابها في أغلب الحالات.",
  "تصنيف النية بالقواعد يخطئ في بعض الصيغ العامية ومحاولات التجاوز غير المألوفة، وإن بقيت معالجتها آمنة.",
  "مرشح البيانات الشخصية قائم على أنماط ولا يلتقط كل الصيغ.",
  "إصلاح كشف الإجابة في التغذية الراجعة، وفحص ورود الإجابة المرجعية لسؤال التدريب في محتوى الدرس، أضيفا بعد العينة الحقيقية ولم يُتحقق منهما حيًّا إلا في محادثة واحدة؛ والفحص الثاني معجمي فقد يقبل إجابة تشترك مع الدرس في كلمة فقط أو يرفض إجابة صحيحة بصياغة مختلفة.",
  "الاستهلاك المسجل لدى Cloudflare غير متاح من بيئة العمل، وقيم حدود Render غير مقروءة.",
  "لا يقدّم هذا التقرير أي دليل على الفاعلية التربوية.",
])}

<h2>24. التطوير المستقبلي</h2>
${ul([
  "مراجعة تربوية لمجموعة الاختبار ثم إعادة حساب المقاييس، وزيادة حالات «صحيح جزئيًا».",
  "تحسين الاسترجاع المعجمي أولًا بقائمة مرادفات وكلمات توقف ووزن IDF؛ لا يُقترح استخدام Embeddings أو قواعد المتجهات الآن، لأن الاستدعاء وHit Rate بلغا 1 والمشكلة في الدقة (P@3) فقط.",
  "تقييد إجابات النموذج بالمحتوى المعتمد إن رأى الباحث ذلك أنسب لمنهج الدراسة، بعد موافقته.",
  "عينة حقيقية أكبر موزعة على أيام، مع مقارنة سجلات المنصة بلوحة Cloudflare.",
  "قياس الأثر التربوي في الدراسة الميدانية بأدوات منفصلة عن هذا التقرير.",
])}

<h2>25. المراجع</h2>
<ol class="refs">
<li>Lewis, P., Perez, E., Piktus, A., et al. (2020). Retrieval-Augmented Generation for Knowledge-Intensive NLP Tasks. <i>Advances in Neural Information Processing Systems 33</i>. arXiv:2005.11401.</li>
<li>Robertson, S., &amp; Zaragoza, H. (2009). The Probabilistic Relevance Framework: BM25 and Beyond. <i>Foundations and Trends in Information Retrieval, 3</i>(4), 333–389.</li>
<li>Manning, C. D., Raghavan, P., &amp; Schütze, H. (2008). <i>Introduction to Information Retrieval</i>. Cambridge University Press.</li>
<li>Meta. (2024). Llama 3.3 Model Card. https://github.com/meta-llama/llama-models/blob/main/models/llama3_3/MODEL_CARD.md</li>
<li>Grattafiori, A., et al. (2024). The Llama 3 Herd of Models. arXiv:2407.21783.</li>
<li>Cloudflare. Workers AI model: llama-3.3-70b-instruct-fp8-fast. https://developers.cloudflare.com/workers-ai/models/llama-3.3-70b-instruct-fp8-fast/</li>
<li>Cloudflare. Workers AI pricing. https://developers.cloudflare.com/workers-ai/platform/pricing/</li>
<li>Cloudflare. Workers AI JSON Mode. https://developers.cloudflare.com/workers-ai/features/json-mode/</li>
<li>Wood, D., Bruner, J. S., &amp; Ross, G. (1976). The role of tutoring in problem solving. <i>Journal of Child Psychology and Psychiatry, 17</i>(2), 89–100.</li>
<li>Shute, V. J. (2008). Focus on formative feedback. <i>Review of Educational Research, 78</i>(1), 153–189.</li>
<li>Hattie, J., &amp; Timperley, H. (2007). The power of feedback. <i>Review of Educational Research, 77</i>(1), 81–112.</li>
<li>Habash, N. Y. (2010). <i>Introduction to Arabic Natural Language Processing</i>. Morgan &amp; Claypool.</li>
<li>Darwish, K., Habash, N., Abbas, M., et al. (2021). A panoramic survey of natural language processing in the Arab world. <i>Communications of the ACM, 64</i>(4), 72–81.</li>
<li>Sokolova, M., &amp; Lapalme, G. (2009). A systematic analysis of performance measures for classification tasks. <i>Information Processing &amp; Management, 45</i>(4), 427–437.</li>
<li>Voorhees, E. M. (1999). The TREC-8 Question Answering Track Report. <i>Proceedings of TREC-8</i>.</li>
<li>Ji, Z., Lee, N., Frieske, R., et al. (2023). Survey of hallucination in natural language generation. <i>ACM Computing Surveys, 55</i>(12), 1–38.</li>
<li>White, J., Fu, Q., Hays, S., et al. (2023). A Prompt Pattern Catalog to Enhance Prompt Engineering with ChatGPT. arXiv:2302.11382.</li>
<li>Kasneci, E., Seßler, K., Küchemann, S., et al. (2023). ChatGPT for good? On opportunities and challenges of large language models for education. <i>Learning and Individual Differences, 103</i>, 102274.</li>
<li>OWASP. OWASP Top 10 for Large Language Model Applications. https://genai.owasp.org/llm-top-10/</li>
<li>جمهورية مصر العربية. (2020). القانون رقم 151 لسنة 2020 بإصدار قانون حماية البيانات الشخصية. الجريدة الرسمية.</li>
<li>Turso. Documentation. https://docs.turso.tech/</li>
<li>Render. Deploy for Free. https://render.com/docs/free</li>
<li>VanLehn, K. (2011). The relative effectiveness of human tutoring, intelligent tutoring systems, and other tutoring systems. <i>Educational Psychologist, 46</i>(4), 197–221.</li>
</ol>
<p class="note">يُستشهد بالمرجعين 18 و23 في سياق الإطار العام لاستخدام النماذج اللغوية والمعلمين الأذكياء في التعليم؛ وينبغي للباحث التحقق من بيانات كل مرجع وتاريخ الاطلاع على الروابط قبل اعتماده في الرسالة.</p>
`;

const FONT = (w) => pathToFileURL(R(`node_modules/@fontsource/cairo/files/cairo-arabic-${w}-normal.woff2`)).href;
const html = `<!doctype html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${TITLE}</title>
<style>
@font-face{font-family:Cairo;src:url("${FONT(400)}") format("woff2");font-weight:400}
@font-face{font-family:Cairo;src:url("${FONT(700)}") format("woff2");font-weight:700}
@page{size:A4;margin:18mm 16mm 18mm 16mm}
body{font-family:Cairo,sans-serif;font-size:11pt;line-height:1.75;color:#1b2a3a;background:#fff}
h1.title{font-size:20pt;line-height:1.5;color:#1f3a5f;margin:8mm 0 4mm}
h2{font-size:15pt;color:#1f3a5f;border-bottom:1.5px solid #c9d6e6;padding-bottom:2px;margin-top:9mm;break-after:avoid}
h3{font-size:12.5pt;color:#2c4d75;margin-top:6mm;break-after:avoid}
.cover{break-after:page}.kicker{color:#5b6b7f}.sub{font-weight:700}
.warn{background:#fff8e6;border-right:4px solid #d6a93a;padding:8px 12px}
table{border-collapse:collapse;width:100%;margin:4mm 0;font-size:9.8pt;break-inside:avoid}
caption{font-weight:700;text-align:right;padding-bottom:4px;color:#2c4d75}
th,td{border:1px solid #c9d6e6;padding:4px 7px;text-align:right;vertical-align:top}
th{background:#eef3f9}
table.meta th{width:32%}
.note{font-size:9.5pt;color:#44546a;margin-top:-2mm}
figure{margin:5mm 0;text-align:center;break-inside:avoid}figure img{max-width:100%}
figcaption{font-weight:700;color:#2c4d75;font-size:10pt}
ol.refs li{direction:ltr;text-align:left;font-size:9.6pt;margin-bottom:2px}
ol.refs{direction:ltr;padding-left:24px}
</style></head><body>${body}</body></html>`;

const htmlPath = join(OUT, "report.html");
writeFileSync(htmlPath, html);

// ---- PDF ----
const pdfPath = R("docs/SMART_TUTOR_ACADEMIC_REPORT_V5.1.8_AR.pdf");
{
  const page = await browser.newPage();
  await page.goto(pathToFileURL(htmlPath).href, { waitUntil: "load" });
  await page.evaluate(() => document.fonts.ready);
  await page.pdf({
    path: pdfPath, format: "A4", printBackground: true, displayHeaderFooter: true,
    headerTemplate: "<span></span>",
    footerTemplate: '<div style="font-size:8px;width:100%;text-align:center;color:#777"><span class="pageNumber"></span> / <span class="totalPages"></span></div>',
    margin: { top: "18mm", bottom: "18mm", left: "16mm", right: "16mm" },
  });
  await page.close();
}
await browser.close();

// ---- DOCX (pandoc, then RTL fix in python-docx) ----
const docxPath = R("docs/SMART_TUTOR_ACADEMIC_REPORT_V5.1.8_AR.docx");
execFileSync("pandoc", [htmlPath, "-f", "html", "-t", "docx", "-o", docxPath, "--resource-path", OUT, "-M", "lang=ar"], { cwd: OUT });
execFileSync("python3", [R("scripts/research/docx_rtl.py"), docxPath]);

console.log(JSON.stringify({ html: htmlPath, pdf: pdfPath, docx: docxPath, tables: tableNo, figures: figNo, prompts: PROMPTS, rulesVersion: RULES_VERSION }, null, 1));
if (!existsSync(pdfPath) || !existsSync(docxPath)) process.exit(1);

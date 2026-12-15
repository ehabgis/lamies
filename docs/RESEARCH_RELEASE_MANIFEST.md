# بيان النسخة البحثية — V5.1.8 (Research Baseline)

> يثبّت هذا البيان ما تعمل به نسخة المعلم الذكي المرشحة للدراسة الميدانية، حتى يمكن الرجوع إليها وإعادة قياسها.
> الوسم `v5.1.8-research-baseline` **مرشح تقني**، لا دليل على الفاعلية التربوية.
> **لا يُغيَّر بعد هذا الوسم أي جزء من المعالجة التربوية** (التقييم، والتلميحات، والتعليمات، والاسترجاع، والحدود) دون موافقة مسبقة من الباحث، وكل تغيير لاحق يحتاج إلى إصدار جديد وإعادة قياس.

## 1. الكود

| البند | القيمة |
|---|---|
| الكود المختبَر (عليه شُغّلت الحالات الـ359) | `76289540b622fd215931fed1e612236c0851c0e9` |
| أساس الإصدار (V5.1.7) | `5b255217319f28d6e5480edef98c325819e04d80` |
| فرع التطوير | `codex/lamis-cloudflare-tutor` |
| فرع الإنتاج | `feature/lamis-platform` (ينشره Render تلقائيًا على https://lamies.onrender.com) |
| الوسم | `v5.1.8-research-baseline`، على commit الدمج في فرع الإنتاج الذي يحتوي الكود أعلاه والوثائق |
| ملفات المعالجة التربوية | `server/lessonChat.mjs`، `server/tutorIntent.mjs`، `server/mapReading.mjs`، `server/arabicMeaning.mjs`، `server/privacy.mjs`، `server/aiGuard.mjs`، `server/learningSupport.mjs` |

## 2. النموذج والاستدعاء

| البند | القيمة |
|---|---|
| المزوّد | Cloudflare Workers AI (REST من الخادم فقط) |
| النموذج | `@cf/meta/llama-3.3-70b-instruct-fp8-fast` (أكده `GET /api/ai/status` في الإنتاج يوم 2026-12-14) |
| temperature | 0.3 للمحادثة و«اقرأ الخريطة» وتلميحات الأسئلة (`aiProvider.mjs`)؛ 0.2 لمساعد المحتوى `/api/ai` (`tutorProvider.mjs`) |
| max_tokens | المحادثة 380؛ سؤال التدريب 300؛ تصحيح التدريب 200؛ تقييم الخريطة 200؛ تلميح الخريطة 160؛ تلميح الأسئلة 320؛ `/api/ai` 500 |
| صيغة الرد المنظم | `response_format: json_schema` للأحكام وأسئلة التدريب والتلميحات |
| المهلة | 15000 ms |

## 3. حدود الاستخدام (لم تتغير)

قيم الكود الافتراضية في `limitsFromEnv` (`server/aiGuard.mjs`). يمكن أن تستبدلها متغيرات البيئة على Render، وهي غير مقروءة من بيئة العمل.

| المتغير | القيمة |
|---|---|
| `AI_DAILY_NEURONS` | 8000 |
| `AI_VISITOR_DAILY_NEURONS` | 1000 |
| `AI_STUDENT_DAILY` | 15 |
| `AI_STAFF_DAILY` | 60 |
| `AI_PER_MINUTE` | 5 |
| `AI_VISITOR_PER_MINUTE` | 20 |
| `AI_VISITOR_TAB_PER_MINUTE` | 3 |
| `AI_MAX_CONCURRENT` / `AI_USER_CONCURRENT` | 4 / 1 |
| `AI_TIMEOUT_MS` | 15000 |

الحصة المجانية لـ Workers AI: 10,000 neuron يوميًا. الميزانية الشهرية: صفر دولار (Cloudflare وTurso وRender وSupabase على الخطط المجانية).

## 4. تعليمات النظام (System Prompts)

البصمة = أول 16 خانة من SHA-256 لنص مصفوفة التعليمات كما في الكود (من `const … = [` حتى `].join(" ");`). يحسبها `scripts/research/report.mjs`.

| التعليمات | الملف | البصمة |
|---|---|---|
| `SYSTEM` (محادثة الدرس وأسئلة التدريب) | `server/lessonChat.mjs` | `a1067eaa1320e1d5` |
| `SYSTEM_ASSESS` (تقييم «اقرأ الخريطة») | `server/mapReading.mjs` | `4c1157af4595ca27` |
| `SYSTEM_HINT` (تلميح «اقرأ الخريطة») | `server/mapReading.mjs` | `25ac94e15b1dd0f2` |

## 5. المحتوى

| البند | القيمة |
|---|---|
| الدروس | ثلاثة دروس من الوحدة الثالثة (الصف الخامس، الفصل الأول): `lesson-1` الثروة المعدنية ومصادر الطاقة، `lesson-2` موارد المياه، `lesson-3` المشروعات القومية (رؤية مصر للمستقبل) |
| الحالة في الإنتاج (فحص قراءة فقط، 2026-12-14) | 28 عقدة منشورة؛ مصدر `textbook-unit3` معتمد في الدروس الثلاثة، والمسودات غير معتمدة |
| مراجعة المحتوى | مسودة تحتاج إلى مراجعة تربوية (`docs/CONTENT_REVIEW_V5.1.5.md`، `docs/CURRICULUM_REVIEW_V5.1.6.md`) |
| أحكام «اقرأ الخريطة» المخزنة | مرتبطة ببصمة `verdictVersion`؛ تعديل المحتوى يُبطلها |

## 6. الاسترجاع

معجمي بالكلمات المفتاحية بعد التطبيع العربي (`lessonContext` في `server/lessonChat.mjs`): اسم المورد ×4، المفهوم ×3، الأماكن ×2، نص المورد ×1، جملة مصدر معتمد ×1؛ قبول العنصر إذا كانت درجته ≥ ثلث الأعلى؛ حتى 4 موارد و3 مفاهيم و3 مقاطع؛ المصادر المعتمدة فقط مع حذف جمل التوجيه. لا Embeddings ولا Vector DB.

## 7. قواعد التقييم

| البند | القيمة |
|---|---|
| `RULES_VERSION` | `map-read-5.1.8` |
| الأحكام | correct، partially_correct، incorrect، unclear |
| الترتيب | القواعد المحلية أولًا؛ النموذج فقط لغير الواضح أو الجزئي في مرحلة مفتوحة، مع الموافقة والحدود |
| سياسة الثقة | < 0.6 → unclear؛ correct في مرحلة مغلقة يحتاج ≥ 0.8؛ الجزئي المحلي لا يُخفَّض |
| التلميحات | 3 مستويات لكل مرحلة (36 تلميحًا)، ثم «طريقة التفكير»؛ رفض ما يذكر أول حرف أو عدد الحروف أو كلمات الإجابة |
| النقاط | لا يمنح أي حكم أو رد نقاطًا؛ التصحيح والمكافآت على الخادم |

## 8. نتائج الاختبار

| الاختبار | النتيجة |
|---|---|
| `npm ci` / `npm run check` / `npm run build` | نجحت |
| `npm test` | 326/326 |
| `npm audit --omit=dev` | 0 ثغرات |
| مجموعة الاختبار المحلية (359 حالة) | التحقق 180/190، التطوير 160/169 |
| تصنيف الإجابات (التحقق، n = 72) | Accuracy 93.1%، Macro F1 88.8% |
| الاسترجاع (التحقق، n = 27، K = 3) | P@3 0.827، R@3 1، Hit 1، MRR 1 |
| تحقق حي بعد النشر (3 طلبات) | سؤال من النموذج قُبل؛ التغذية الراجعة لم تكشف الإجابة؛ خلل عرض أُصلح في `c16e203`؛ تحقق ثانٍ كشف كلمة إنجليزية في سؤال، أُصلح في `82e6751`؛ نقطتان متتاليتان عند عرض الإجابة المتوقعة أُصلحتا في `a708587` |
| تصحيحات قبل التثبيت | بطاقات الموارد (الحديد و10 موارد أخرى في الدرس الأول و«تطوير العشوائيات») صار المكان تحت «أين يوجد؟» والاستخدام تحت «لماذا هو مهم؟» (`6a3017b`، دون تغيير في ردود المعلم الذكي أو نتائج الحالات)؛ ودخول الطالب يمر بالصف والفصل والوحدة والدرس (`7628954`) |
| العينة الحقيقية (Cloudflare، 18 طلبًا) | 16 من النموذج، 0 رفض حدود، 0 أخطاء؛ اتفاق التقييم 7/9؛ وسيط الزمن 4335 ms (n = 16) |

## 9. الملفات وبصماتها (SHA-256، أول 16 خانة)

| الملف | البصمة |
|---|---|
| `docs/research/SMART_TUTOR_BENCHMARK.json` | `b8ee6a2185f340af` |
| `docs/research/benchmark-metrics.json` | `9b41388197d83548` |
| `docs/research/live-metrics.json` | `cfe18fd09c742250` |
| `docs/research/live-sample.json` | `b4a15570e9952c01` |
| `scripts/research/cases.mjs` | `570e3a3a207e1d89` |

المخرجات الأخرى: `docs/SMART_TUTOR_ACADEMIC_REPORT_V5.1.8_AR.pdf` و`.docx`، `docs/research/SMART_TUTOR_VALIDATION_RESULTS.xlsx`، `docs/SMART_TUTOR_ARCHITECTURE_V5.1.8_AR.md`، `docs/SMART_TUTOR_LIMITATIONS_AR.md`.

## 10. إعادة الإنتاج

```bash
npm ci && npm run check && npm test && npm run build
node scripts/research/run.mjs                 # المجموعة المحلية → docs/research/*.json (لا يستدعي النموذج)
python3 scripts/research/workbook.py          # ملف Excel
NODE_PATH=$(npm root -g) node scripts/research/report.mjs   # التقرير PDF/DOCX
```

`scripts/research/live.mjs` يرسل طلبات حقيقية إلى الموقع المنشور (يستهلك من الحصة المجانية)؛ لا يُشغّل إلا بقرار الباحث.

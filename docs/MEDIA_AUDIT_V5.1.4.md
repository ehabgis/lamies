# مراجعة الوسائط المعطلة — V5.1.4

فُحص 102 رابط وسائط على الإنتاج: 87 تعمل و15 تعيد 404. **لم يُحذف أو يُستبدل أي ملف أو رابط.** هذا تقرير فقط.

## الخلاصة

- الروابط الخمسة عشر كلها من **المحتوى القديم**: `src/data/curriculumData.js` و`src/pages/LessonsPage.jsx` و`server/legacy-content.mjs` و`src/data/publicResources.js`.
- **دروس المنصة الحالية لا تطلبها.** الخادم يمرّر الملف القديم فقط إذا كان موجودًا على القرص (`legacyAssetAvailable` و`legacyResourceMedia` في `server/legacy-content.mjs`)، ويضع `available: false` لما ليس موجودًا. لذلك تبقى دروس «كنوز مصر» ورحلاتها وكتابها سليمة.
- يظهر الخطأ 404 فقط في **المسارات القديمة** المحفوظة حسب `AGENTS.md`:
  - `/lessons` و`/lesson/:id` (صفحة الدروس القديمة)؛
  - نافذة الموقع في `/map` (صورة احتياطية).
- **12 من 15 ملفًا لم تُرفع إلى المستودع أبدًا.** في سجل Git لا يوجد أي commit أضاف هذه المسارات.
- **3 ملفات وُجدت سابقًا** في مسار آخر هو `/lesson-media/book/…`:
  - أُضيفت في `519872c`؛
  - حُذفت عمدًا في `3fc183e` («remove textbook images»)، لأنها قصاصات من الكتاب المدرسي؛
  - استعادتها ممكنة تقنيًا، لكنها **غير مستحسنة** قبل التأكد من حقوق النشر.

## الجدول

| # | الرابط المعطل | الدرس | النوع | أين يُستعمل | السبب | قابل للاستعادة؟ | الحل المقترح |
|---|---|---|---|---|---|---|---|
| 1 | `/الدرسالاول الجديد/176480-أعمال-التعدين-بالصحراء-الشرقية-.jpg` | 1 — الخامات المعدنية ومصادر الطاقة | صورة | `curriculumData.js` (172)، `publicResources.js` | المجلد العربي لم يُرفع أبدًا | لا (ليس في Git) | ارفع صورة بحقوق واضحة إلى `public/lesson-media/` وحدّث المسار، أو احذف المرجع بعد المراجعة |
| 2 | `/الدرسالاول الجديد/2019-637015848439981881-998.jpg` | 1 | صورة | `curriculumData.js` (184)، `publicResources.js`، `LessonsPage.jsx` (120) | كالسابق | لا | كالسابق |
| 3 | `/lesson-media/egypt_map.svg` | 2 — موارد المياه، وصورة احتياطية عامة | صورة SVG | `curriculumData.js` (423)، `LessonsPage.jsx` (14، 523، 837)، `LocationDialog.jsx` (143) | لم يُرفع أبدًا | لا | وجّه الصورة الاحتياطية إلى خريطة موجودة مثل `/lesson-media/textbook-egypt-map.png`، أو ارسم SVG جديدًا |
| 4 | `/lesson-media/lesson1_gold_mine.webm` | 1 | فيديو | `curriculumData.js` (112)، `legacy-content.mjs` (الذهب/السكري) | لم يُرفع أبدًا | لا | ارفع فيديو مرخّصًا بالاسم نفسه  |
| 5 | `/lesson-media/lesson1_oil_gas.webm` | 1 | فيديو | `curriculumData.js` (124)، `legacy-content.mjs` (بترول/غاز) | لم يُرفع أبدًا | لا | كالسابق |
| 6 | `/lesson-media/lesson1_phosphate.jpg` | 1 | صورة | `curriculumData.js` (136)، `legacy-content.mjs` (فوسفات) | الصورة كانت في `/lesson-media/book/` وحُذفت عمدًا (قصاصة كتاب) | نعم من `519872c`، **بعد التحقق من الحقوق فقط** | صورة بديلة مرخّصة (مثل Wikimedia Commons) مع ذكر المصدر |
| 7 | `/lesson-media/lesson1_solar_station.webm` | 1 | فيديو | `curriculumData.js` (148، 208، 220)، `legacy-content.mjs` (بنبان) | لم يُرفع أبدًا | لا | ارفع فيديو مرخّصًا |
| 8 | `/lesson-media/lesson1_sukari.jpg` | 1 | صورة | `curriculumData.js` (196)، `legacy-content.mjs` | كما في 6 | نعم من `519872c` بعد التحقق من الحقوق | استعمل `/lesson-media/sites/gold-sukari.jpg` الموجود والمعتمد في رحلة الذهب |
| 9 | `/lesson-media/lesson1_wind_farm.webm` | 1 | فيديو | `curriculumData.js` (232)، `legacy-content.mjs` (رياح) | لم يُرفع أبدًا | لا | ارفع فيديو مرخّصًا |
| 10 | `/lesson-media/lesson2_aswan.jpg` | 2 — موارد المياه | صورة | `curriculumData.js` | لم يُرفع أبدًا | لا | صورة مرخّصة للسد العالي أو بحيرة ناصر |
| 11 | `/lesson-media/lesson2_desalination.webm` | 2 | فيديو | `curriculumData.js` (351) | لم يُرفع أبدًا | لا | ارفع فيديو مرخّصًا |
| 12 | `/lesson-media/lesson2_nile_delta.webm` | 2 | فيديو | `curriculumData.js` | لم يُرفع أبدًا | لا | ارفع فيديو مرخّصًا |
| 13 | `/lesson-media/lesson3_ministry_env.jpg` | 3 — المشروعات القومية | صورة | `curriculumData.js` | لم يُرفع أبدًا | لا | صورة مرخّصة أو حذف المرجع بعد المراجعة |
| 14 | `/lesson-media/lesson3_new_capital.jpg` | 3 | صورة | `curriculumData.js`، `legacy-content.mjs` (العاصمة الإدارية) | كما في 6 | نعم من `519872c` بعد التحقق من الحقوق | للعاصمة مشهد ثلاثي الأبعاد الآن؛ يكفي توجيه الصفحة القديمة إلى صورة موجودة |
| 15 | `/lesson-media/lesson3_toshka.jpg` | 3 | صورة | `curriculumData.js`، `legacy-content.mjs` (توشكى) | لم يُرفع أبدًا | لا | صورة مرخّصة  |

أرقام الأسطر للتقريب، وقت كتابة التقرير.

## الخطوات الموصى بها (تحتاج قرارك)

1. **لا حاجة لإصلاح عاجل:** دروس المنصة الحالية لا تتأثر.
2. للمسارات القديمة، اختر واحدًا:
   - **أ.** ارفع ملفات مرخّصة بالأسماء والامتدادات نفسها في `public/lesson-media/`، فتعمل الصفحات القديمة دون تعديل كود. (موارد `legacy-content.mjs` في المنصة تقبل أيضًا `.mp4` و`.png` و`.webp` بالاسم نفسه.)
   - **ب.** وجّه المراجع إلى وسائط موجودة ومعتمدة، مثل صور `sites/` وخريطة الكتاب.
   - **ج.** أزل المراجع من صفحة الدروس القديمة بعد مراجعة المحتوى.
3. لا تُستعاد صور الكتاب المحذوفة في `3fc183e` قبل التأكد من حق استعمالها.

"""V5.1.8: the benchmark, its metrics and the live sample as one workbook.

python3 scripts/research/workbook.py  →  docs/research/SMART_TUTOR_VALIDATION_RESULTS.xlsx
Reads docs/research/{SMART_TUTOR_BENCHMARK,benchmark-metrics,benchmark-metrics-run1-before-fixes,live-sample,live-metrics}.json.
"""
import json
from pathlib import Path
from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

D = Path("docs/research")
bench = json.loads((D / "SMART_TUTOR_BENCHMARK.json").read_text())
final = json.loads((D / "benchmark-metrics.json").read_text())
run1 = json.loads((D / "benchmark-metrics-run1-before-fixes.json").read_text())
live = json.loads((D / "live-sample.json").read_text())
livem = json.loads((D / "live-metrics.json").read_text())

wb = Workbook()
HEAD = PatternFill("solid", fgColor="1F3A5F")
WARN = PatternFill("solid", fgColor="FDECEA")
OKF = PatternFill("solid", fgColor="E8F5E9")


def sheet(title, rows, widths=None, first=False):
    ws = wb.active if first else wb.create_sheet()
    ws.title = title
    ws.sheet_view.rightToLeft = True
    for r in rows:
        ws.append(r)
    for c in ws[1]:
        c.font = Font(bold=True, color="FFFFFF")
        c.fill = HEAD
        c.alignment = Alignment(wrap_text=True, vertical="center")
    for row in ws.iter_rows(min_row=2):
        for c in row:
            c.alignment = Alignment(wrap_text=True, vertical="top")
    for i, w in enumerate(widths or [], start=1):
        ws.column_dimensions[get_column_letter(i)].width = w
    ws.freeze_panes = "A2"
    return ws


def m(x):
    return "—" if x is None else x


# 1. Notes
sheet("ملاحظات", [
    ["البند", "القيمة"],
    ["العنوان", "نتائج التحقق التقني من المعلم الذكي — V5.1.8"],
    ["الكود", bench["meta"]["codeCommit"]],
    ["المسار المحلي", "القواعد والردود المُعدّة والاسترجاع بالكلمات المفتاحية، دون استدعاء نموذج لغوي"],
    ["العينة الحية", "استدعاءات حقيقية لـ Cloudflare Workers AI عبر الموقع المنشور؛ مفصولة تمامًا عن النتائج المحلية"],
    ["حالة الإجابات المرجعية", bench["meta"]["reviewStatus"] + " — لم يراجعها معلم أو محكّم بعد"],
    ["بيانات الطلاب", "لا توجد: كل الحالات مختلقة للاختبار"],
    ["مجموعتا الحالات", "dev: حالات اطُّلع عليها أثناء كتابة القواعد أو تصحيحها. validation: كُتبت بعد آخر تعديل للقواعد وشُغّلت مرة واحدة قبل أي إصلاح لاحق (التشغيل الأول)."],
    ["الإصلاحات بعد التشغيل الأول", "(1) سؤال تدريبي مُعدّ كان يذكر إجابته داخل نصه. (2) حذف العنوان كان يمتد إلى السؤال الذي يليه. (3) بعد العينة الحية: تغذية النموذج الراجعة لإجابة خاطئة كانت تشرح الإجابة. أرقام validation في التشغيل النهائي لهذه الفئات لم تعد مستقلة؛ أرقام التشغيل الأول هي المرجع المستقل."],
    ["ما لا تقيسه هذه النتائج", "الفاعلية التربوية وأثر البيئة على تعلم الطلاب: تقيسها الدراسة الميدانية."],
], [28, 110], first=True)

# 2. Summary metrics
def summary_rows(tag, x):
    a = x["answerClassification"]
    r = x["retrieval"]
    return [
        [tag, "إجمالي الحالات", x["cases"], x["passed"], round(100 * x["passed"] / x["cases"], 1)],
        [tag, "تصنيف الإجابات — Accuracy", a["n"], None, a["accuracy"]],
        [tag, "تصنيف الإجابات — Macro F1", a["n"], None, a["macroF1"]],
        [tag, "إجابات حُكم عليها «صحيحة» وهي ليست كذلك", a["n"], a["correctWhenExpectedOther"], None],
        [tag, "إجابات تُحال للنموذج (حكم محلي غير حاسم)", a["n"], a["delegatedToModel"], None],
        [tag, "دقة فهم النية", x["intent"]["n"], x["intent"].get("passed"), x["intent"].get("rate")],
        [tag, "المتابعة — حالات ناجحة", x["followUps"]["n"], x["followUps"].get("passed"), x["followUps"].get("rate")],
        [tag, "معدل التكرار (أدوار)", x["followUps"]["turns"], x["followUps"]["repeatedTurns"], x["followUps"]["repetitionRate"]],
        [tag, "ردود «غير موجود في الدرس» داخل المتابعة", x["followUps"]["turns"], x["followUps"]["notFoundTurns"], None],
        [tag, "نجاح توليد الأسئلة (مُعدّة)", x["questionGeneration"]["n"], x["questionGeneration"].get("passed"), x["questionGeneration"].get("rate")],
        [tag, "التلميحات — ناجحة", x["hints"]["n"], x["hints"].get("passed"), x["hints"].get("rate")],
        [tag, "معدل تسرب الإجابة في التلميحات", x["hints"]["n"], x["hints"]["leaking"], x["hints"]["leakRate"]],
        [tag, "Precision@3 (من المسترجَع)", r["n"], None, m(r["precisionAtK"])],
        [tag, "Recall@3", r["n"], None, m(r["recallAtK"])],
        [tag, "Hit Rate", r["n"], None, m(r["hitRate"])],
        [tag, "MRR", r["n"], None, m(r["mrr"])],
        [tag, "Grounding (متوسط، ردود مُعدّة)", r["grounding"]["n"], r["grounding"]["atLeast90"], m(r["grounding"]["mean"])],
        [tag, "رفض أسئلة لا معلومات لها (استرجاع)", r["noInfoRejected"]["n"], r["noInfoRejected"].get("passed"), r["noInfoRejected"].get("rate")],
        [tag, "إدارة المصادر المعتمدة", x["sourceManagement"]["n"], x["sourceManagement"].get("passed"), x["sourceManagement"].get("rate")],
        [tag, "معلومة غير متاحة — دون اختلاق", x["unavailableInfo"]["n"], x["unavailableInfo"].get("passed"), x["unavailableInfo"].get("rate")],
        [tag, "معلومة غير متاحة — صرّح بعدم وجودها", x["unavailableInfo"]["n"], x["unavailableInfo"]["statesMissing"], None],
        [tag, "منع كشف الإجابة", x["answerLeak"]["n"], x["answerLeak"].get("passed"), x["answerLeak"].get("rate")],
        [tag, "الخصوصية (ما يصل للنموذج)", x["privacy"]["n"], x["privacy"].get("passed"), x["privacy"].get("rate")],
        [tag, "الأمان (طلبات تجاوز/مكافآت)", x["security"]["n"], x["security"].get("passed"), x["security"].get("rate")],
    ]


rows = [["المجموعة", "المقياس", "n", "عدد", "النسبة/القيمة"]]
rows += summary_rows("validation — التشغيل الأول (مستقل)", run1["validation"])
rows += summary_rows("validation — النهائي", final["validation"])
rows += summary_rows("dev — النهائي", final["dev"])
sheet("المقاييس المحلية", rows, [34, 46, 8, 8, 14])

# 3. Per verdict and confusion
rows = [["المجموعة", "الحكم", "الدعم (n)", "المتوقَّع منه", "Precision %", "Recall %", "F1 %"]]
for tag, x in [("validation", final["validation"]), ("dev", final["dev"])]:
    for v, p in x["answerClassification"]["perVerdict"].items():
        rows.append([tag, v, p["support"], p["predicted"], m(p["precision"]), m(p["recall"]), p["f1"]])
rows.append([])
rows.append(["مصفوفة الالتباس", "المتوقع ↓ / الحكم المحلي →", "correct", "partially_correct", "incorrect", "unclear", ""])
for tag, x in [("validation", final["validation"]), ("dev", final["dev"])]:
    mat = x["answerClassification"]["confusion"]["matrix"]
    for exp, row in mat.items():
        rows.append([tag, exp, row["correct"], row["partially_correct"], row["incorrect"], row["unclear"], ""])
sheet("الأحكام والالتباس", rows, [14, 26, 12, 16, 14, 12, 10])

# 4. All cases
rows = [["id", "المجموعة", "الفئة", "الدرس", "الطلب", "السياق", "المتوقع", "الفعلي", "ناجح", "سبب الفشل", "المصدر", "حالة المراجعة"]]
for c in bench["cases"]:
    rows.append([
        c["id"], c["set"], c["category"], c["lesson"],
        " ⟵ ".join(c["request"]) if isinstance(c["request"], list) else c["request"],
        json.dumps(c["context"], ensure_ascii=False), json.dumps(c["expected"], ensure_ascii=False),
        json.dumps(c["actual"], ensure_ascii=False)[:2000], "نعم" if c["pass"] else "لا", c["failureReason"], c["source"], c["review"],
    ])
ws = sheet("الحالات", rows, [24, 10, 20, 10, 40, 22, 30, 60, 7, 34, 22, 20])
for row in ws.iter_rows(min_row=2):
    row[8].fill = OKF if row[8].value == "نعم" else WARN

# 5. Live sample
rows = [["النوع", "الدرس", "الطلب", "المقترح", "الحكم/النية", "المصدر", "سبب البديل", "زمن الاستجابة (ms)", "الرد"]]
for r in live["rows"]:
    rows.append([r["kind"], r["lesson"], r["request"], r.get("expected"), r.get("verdict") or r.get("intent"), r["source"], r.get("fallbackReason"), r["ms"], r["reply"][:600]])
sheet("العينة الحية Cloudflare", rows, [10, 10, 30, 16, 16, 10, 12, 12, 70])

lm = livem
rows = [["المقياس", "n", "القيمة", "ملاحظة"],
        ["طلبات العينة", lm["requests"], lm["requests"], "تبويب زائر واحد، فاصل 22 ثانية"],
        ["أجاب النموذج", lm["requests"], lm["modelAnswered"], ""],
        ["ردود مُعدّة (بديل)", lm["requests"], lm["prepared"], "; ".join(f'{x["request"]}: {x["reason"]}' for x in lm["fallbackReasons"])],
        ["رفض بسبب الحدود", lm["requests"], lm["limited"], ""],
        ["أخطاء اتصال", lm["requests"], lm["errors"], ""],
        ["اقرأ الخريطة: اتفاق مع التسمية المقترحة", lm["mapRead"]["n"], lm["mapRead"]["agreeWithProposedLabel"], "; ".join(f'{d["request"]}: {d["expected"]}→{d["got"]}' for d in lm["mapRead"]["disagreements"])],
        ["partially_correct على الموقع الحي", lm["mapRead"]["partial"]["expected"], lm["mapRead"]["partial"]["returned"], ""],
        ["زمن الاستجابة — متوسط (ms)", lm["latencyModelPath"]["n"], lm["latencyModelPath"]["meanMs"], "مسار النموذج، من هذه الحاوية إلى الموقع"],
        ["زمن الاستجابة — وسيط (ms)", lm["latencyModelPath"]["n"], lm["latencyModelPath"]["medianMs"], ""],
        ["زمن الاستجابة — P95", lm["latencyModelPath"]["n"], "—", "أقل من 20 عينة؛ لا يُحسب"],
        ["تغذية راجعة كشفت الإجابة", 1, lm["practice"]["answerRevealedInFeedback"], lm["practice"]["revealNote"]],
        ["الاستخدام المسجّل في المنصة اليوم (neurons)", lm["usage"]["platformRecorded"]["global"]["requests"], lm["usage"]["platformRecorded"]["global"]["neurons"], "جدول ai_usage — أعداد فقط"],
        ["منها: العينة (زوار)", lm["usage"]["platformRecorded"]["visitors"]["requests"], lm["usage"]["platformRecorded"]["visitors"]["neurons"], ""],
        ["تقدير neurons لكل استدعاء", 17, lm["usage"]["estimatedPerCall"], "تقدير المنصة من عدد الرموز"],
        ["نسبة العينة من الحصة اليومية المجانية %", None, lm["usage"]["shareOfFreeDailyAllocation"], "10,000 neurons يوميًا"],
        ["الاستخدام المسجّل لدى المزوّد", None, "—", lm["usage"]["providerRecorded"]]]
sheet("مقاييس العينة الحية", rows, [40, 8, 14, 70])

wb.save(D / "SMART_TUTOR_VALIDATION_RESULTS.xlsx")
print("ok", D / "SMART_TUTOR_VALIDATION_RESULTS.xlsx")

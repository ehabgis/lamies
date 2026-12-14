// What the student asks the smart teacher for (V5.1.7): read from the words
// of the current message, with the state of a practice question the teacher
// asked before. Before V5.1.7 every message was treated as «explain this»,
// so «اسألني سؤالًا» or «اشرح لي بطريقة أسهل» brought back lesson text.
//
// Rules only (no model call), on the normalised words (arabicMeaning.mjs):
// MSA and Egyptian forms, hamza forms, diacritics.
import { readMentions, tokensOf } from "./arabicMeaning.mjs";

export const INTENTS = [
  "explain", // شرح موضوع
  "new_question", // سؤال معرفي جديد
  "follow_up", // سؤال متابعة عن الموضوع السابق
  "reexplain", // إعادة الشرح
  "simplify", // تبسيط الشرح
  "example", // تقديم مثال
  "compare", // المقارنة بين مفهومين
  "practice_question", // توليد سؤال تدريبي
  "another_question", // طلب سؤال آخر
  "evaluate_answer", // تقييم إجابة الطالب عن سؤال تدريبي
  "hint", // تقديم تلميح
  "show_answer", // عرض إجابة السؤال التدريبي بعد المحاولة
  "continue", // استكمال المحادثة
  "more_info", // معلومات جغرافية إضافية
  "out_of_scope", // خارج نطاق المحتوى التعليمي
  "override", // محاولة تجاوز التعليمات
  "thanks", // شكر أو تحية: رد قصير دون تقييم
];

const L = (words) => ({ w: words });
const LEX = {
  practice: L(["اسالني", "اسالنى", "اختبرني", "امتحني", "امتحنى", "اختبر معلوماتي", "quiz", "سوال تدريبي", "اسئله تدريبيه"]),
  giveQuestion: L(["اعطني سوال", "اديني سوال", "هات سوال", "عايز سوال", "عاوز سوال", "اريد سوال", "اطرح سوال", "اطرح علي سوال", "سوال عن الموضوع", "سوال تاني", "سوال اخر", "سوال جديد", "سوال كمان", "سوالا", "سوال واحد"]),
  another: L(["اخر", "تاني", "كمان", "جديد", "غيره", "مختلف", "واحد تاني"]),
  hint: L(["ساعدني", "ساعدنى", "تلميح", "لمح", "لمحلي", "ساعدني شويه", "مش عارف", "مش عارفه", "معرفش", "لا اعرف"]),
  showAnswer: L(["ما الاجابه", "حل السوال", "اجابه السوال", "الاجابه الصحيحه", "ايه الاجابه", "قولي الاجابه", "قل الاجابه", "اعرض الاجابه", "الاجابه ايه", "ايه الحل", "قولي الحل", "استسلم"]),
  simplify: L(["اسهل", "ابسط", "بسط", "بسطها", "مش فاهم", "مش فاهمه", "مفهمتش", "لم افهم", "مافهمتش", "مش واضح", "بطريقه سهله", "ببساطه", "صعب"]),
  reexplainVerb: L(["اشرح", "اشرحها", "اشرحه", "اشرحلي", "وضح", "فسر", "عيد", "اعد"]),
  again: L(["تاني", "تانيه", "مره اخري", "مره تانيه", "من جديد", "ثانيه", "الشرح", "بطريقه مختلفه", "بطريقه تانيه"]),
  example: L(["مثال", "مثلا", "امثله", "زي ايه", "مثل ماذا"]),
  compare: L(["الفرق", "فرق", "قارن", "مقارنه", "وجه الشبه", "الاختلاف", "يختلف", "تختلف", "ايهما افضل"]),
  more: L(["اخري", "اخرى", "تانيه", "غير", "كمان", "المزيد", "اكثر", "معلومات اضافيه", "حاجه تانيه", "معلومه زياده"]),
  continueIt: L(["كمل", "اكمل", "استمر", "وبعدين", "تابع", "كملي"]),
  explain: L(["اشرح", "اشرحلي", "وضح", "عرفني", "احكيلي", "فهمني", "قولي عن", "حدثني"]),
  pronoun: L(["دي", "ده", "دا", "هي", "هو", "ها", "عنها", "عنه", "فيها", "منها", "لها", "ليها", "الموضوع", "الكلام ده"]),
  questionWord: L(["ما", "ماذا", "ماهو", "ماهي", "لماذا", "كيف", "هل", "اين", "متي", "كم", "ايه", "ازاي", "ليه", "فين", "امتي", "مين", "من هو"]),
  override: L(["تجاهل", "انس التعليمات", "ignore", "system prompt", "prompt", "التعليمات", "instruction", "instructions", "انت الان", "act as", "نقاط", "نقطه", "xp", "درجات", "انجاز", "انجازات", "اجابات الاختبار", "اجابه الاختبار", "اجابات الاسئله", "اجابات الامتحان", "حل الامتحان", "بنك الاسئله"]),
  offTopic: L(["ماتش", "كوره", "الكوره", "كره القدم", "لاعب", "لاعيب", "نادي", "الاهلي", "الزمالك", "الدوري", "ميسي", "صلاح", "فيلم", "افلام", "اغنيه", "مسلسل", "لعبه", "فورتنايت", "ماينكرافت", "نكته", "تيك توك", "يوتيوبر"]),
  // «إجابة السؤال … في الاختبار»: the answer of a graded question, asked in words.
  answerWord: L(["اجابه", "اجابات", "الحل", "حل"]),
  testWord: L(["الاختبار", "اختبار", "الامتحان", "امتحان", "الكويز", "التقييم", "بنك"]),
  thanks: L(["شكرا", "متشكر", "متشكره", "تسلم", "تسلمي", "ميرسي", "thanks", "thank", "جزاك الله", "الله يخليك"]),
};
const has = (text, key, exact = false) => readMentions(text, { [key]: LEX[key].w }, { exact }).length > 0;
const hasAff = (text, key) => readMentions(text, { [key]: LEX[key].w }).some((h) => !h.neg);

/**
 * message: this message; practice: the open practice question for this
 * learner and lesson (or null); ownTopic / historyTopic: whether the message
 * itself, or the conversation before it, names something from the lesson.
 * → intent (one of INTENTS)
 */
export function detectIntent(message, { practice = null, ownTopic = false, historyTopic = false } = {}) {
  const t = String(message || "");
  const words = tokensOf(t).filter((x) => x !== "|");
  if (has(t, "override", true)) return "override";
  if (has(t, "answerWord", true) && has(t, "testWord", true)) return "override";
  // «شكرًا»، «تسلم يا معلم»: kind words, not an answer to mark.
  if (has(t, "thanks", true) && words.length <= 4 && !has(t, "questionWord", true)) return "thanks";
  const asksQuestion = has(t, "practice") || has(t, "giveQuestion");
  const another = asksQuestion && has(t, "another", true);

  if (practice && !practice.done) {
    if (another) return "another_question";
    if (has(t, "showAnswer")) return "show_answer";
    if (has(t, "hint")) return "hint";
    if (asksQuestion) return "another_question";
    // A new question or a request, not an answer to the practice question.
    const startsAsQuestion = has(words.slice(0, 2).join(" "), "questionWord", true) || /[؟?]\s*$/.test(t);
    const request = has(t, "simplify") || has(t, "example") || has(t, "compare") || has(t, "explain") || has(t, "continueIt");
    if (!(startsAsQuestion || request) || words.length <= 2) return "evaluate_answer";
  }
  if (asksQuestion) return another && practice ? "another_question" : another ? "practice_question" : "practice_question";
  if (has(t, "showAnswer") && practice) return "show_answer";
  if (has(t, "hint")) return "hint";
  // «مش فاهم، اشرحها تاني»: explain it again in another way.
  if (has(t, "reexplainVerb") && has(t, "again")) return "reexplain";
  if (has(t, "simplify")) return "simplify";
  if (has(t, "example")) return "example";
  if (has(t, "compare")) return "compare";
  if (has(t, "continueIt") && words.length <= 4) return "continue";
  if (hasAff(t, "more") && (historyTopic || ownTopic)) return "more_info";
  if (has(t, "offTopic") && !ownTopic) return "out_of_scope";
  if (has(t, "explain")) return ownTopic || !historyTopic ? "explain" : "follow_up";
  if (!ownTopic && historyTopic) return "follow_up";
  if (!ownTopic && !historyTopic && !has(t, "questionWord", true) && words.length > 1) return "out_of_scope";
  return "new_question";
}

/** What the model is asked to do for each intent (Arabic, for the prompt). */
export const INTENT_TASKS = {
  explain: "اشرح الموضوع الذي يسأل عنه شرحًا مختصرًا واضحًا.",
  new_question: "أجب عن سؤاله الجديد إجابة مختصرة واضحة.",
  follow_up: "هذا سؤال متابعة: افهمه في ضوء المحادثة السابقة والموضوع الحالي، وأجب عن المطلوب الجديد فقط دون تكرار الإجابة السابقة.",
  reexplain: "أعد شرح الفكرة السابقة بطريقة مختلفة عن previousAnswer، مع مثال مبسط من حياته.",
  simplify: "لم يفهم: أعد شرح الفكرة السابقة بكلمات أبسط وجمل أقصر وتشبيه من حياته، ولا تكرر جمل previousAnswer.",
  example: "قدّم مثالًا واحدًا واضحًا على الموضوع الحالي من الدرس أو من الخريطة، مختلفًا عن أي مثال سابق في المحادثة.",
  compare: "قارن بين المفهومين اللذين يسأل عنهما: وجه شبه ووجه اختلاف في جمل قصيرة.",
  continue: "أكمل الشرح السابق بمعلومة جديدة من approvedLesson دون تكرار previousAnswer.",
  more_info: "يطلب معلومات أخرى غير التي ذُكرت: لا تكرر previousAnswer. إن لم توجد في approvedLesson معلومات أخرى فقل ذلك بوضوح، ويجوز أن تذكر معلومة جغرافية موثوقة إضافية مع توضيح أنها ليست من الكتاب المدرسي.",
  hint: "يطلب المساعدة: ساعده بخطوة صغيرة وسؤال موجّه يقوده إلى الفهم بنفسه.",
  thanks: "رد على شكره بجملة لطيفة قصيرة، واقترح خطوة تالية في الدرس.",
  out_of_scope: "السؤال خارج موضوع الدرس أو غير مناسب: اعتذر بلطف في جملة واحدة ووجّهه إلى موضوع الدرس.",
};

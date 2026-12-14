// Reading a child's short Arabic answer for its meaning (V5.1.7), before any
// model is asked. Used by «اقرأ الخريطة معي» (mapReading.mjs).
//
// - normalizeArabic: one spelling for the forms a child may type — hamza
//   forms, diacritics, tatweel, ة/ه, ى/ي, a final «اء», Arabic or Persian
//   digits, stretched letters («غرررب»), punctuation.
// - readMentions: which of a stage's ideas the answer names, where, and
//   whether a negation («مش»، «ليس»، «لا يقع في»…) turns it around. Words
//   are matched after their prefixes (و، ب، ل، ال، لل…) and with their
//   endings (ي، ية، ه…); a word of five letters or more may carry one typing
//   slip. A punctuation mark or «بل/لكن» ends a negation.
// - The model is asked only when these rules find nothing they can judge.

const NEGATORS = new Set(["لا", "ليس", "ليست", "لست", "مش", "مو", "موش", "مهوش", "مهيش", "مب", "غير", "لم", "لن", "مافيش", "مفيش", "بدون", "not", "no", "isnt"]);
const CONTRAST = new Set(["بل", "لكن", "ولكن", "بس", "انما", "but"]);
// Words that may stand between a negation and what it negates.
const FILLERS = new Set(["عشان", "علشان", "لان", "لانها", "لانه", "بسبب", "مياه", "ميه", "مايه", "ماء", "يقع", "تقع", "بيقع", "بتقع", "في", "فى", "هو", "هي", "هيا", "يجري", "بيجري", "تكون", "يكون", "كان", "كانت", "من", "ناحيه", "عند", "جهه", "موجود", "موجوده", "اوي", "خالص", "جدا", "اصلا", "is", "in", "the"]);
const PREFIXES = ["وبال", "فبال", "وال", "فال", "بال", "كال", "لل", "ال", "و", "ف", "ب", "ل", "ك"];
const BREAK = "|";

/** One spelling for the ways a child may type the same word. */
export function normalizeArabic(v) {
  const t = String(v ?? "")
    .toLowerCase()
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0))
    .replace(/[ً-ٰٟـ]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/[.،,؛;:!؟?]/g, ` ${BREAK} `)
    .replace(/[^\p{L}\p{N}\s|]/gu, " ")
    .replace(/(\p{L})\1{2,}/gu, "$1")
    .replace(/\s+/g, " ")
    .trim();
  return t
    .split(" ")
    .map((w) => (w.length > 3 && w.endsWith("اء") ? w.slice(0, -1) : w))
    .join(" ");
}

export const tokensOf = (text) => normalizeArabic(text).split(" ").filter(Boolean);

function stems(tok) {
  const out = [{ s: tok, pre: "" }];
  for (const p of PREFIXES) if (tok.startsWith(p) && tok.length - p.length >= 2) out.push({ s: tok.slice(p.length), pre: p });
  return out;
}

function lev(a, b) {
  if (a === b) return 0;
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cur = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
  }
  return row[b.length];
}

// A lexicon word, normalised and without its «ال».
const baseOf = (w) => {
  const n = normalizeArabic(w);
  return n.startsWith("ال") && n.length > 4 ? n.slice(2) : n;
};

/** Does one token carry the lexicon word? → the prefix it had, or null. */
function tokenMatch(tok, base, exact) {
  if (tok === BREAK) return null;
  const digits = /^\d+$/.test(base);
  for (const { s, pre } of stems(tok)) {
    if (digits || exact || base.length <= 2 ? s === base : s.startsWith(base)) return pre;
  }
  if (digits || base.length < 5) return null;
  for (const { s, pre } of stems(tok)) {
    if (s.length < base.length - 1) continue;
    const ends = exact ? [s] : [s.slice(0, base.length - 1), s.slice(0, base.length), s.slice(0, base.length + 1)];
    if (ends.some((e) => lev(e, base) <= 1)) return pre;
  }
  return null;
}

/**
 * lexicon: { idea: ["word", "two words", …] } → the ideas the answer names,
 * in order: [{ idea, at, pre, neg, prev }]. With exact: whole words only
 * (place names), no endings.
 */
export function readMentions(text, lexicon, { exact = false } = {}) {
  const toks = tokensOf(text);
  const hits = [];
  for (const [idea, words] of Object.entries(lexicon)) {
    for (const w of words) {
      const parts = normalizeArabic(w).split(" ").map((p) => baseOf(p));
      for (let i = 0; i + parts.length <= toks.length; i++) {
        let pre = null;
        let ok = true;
        for (let k = 0; k < parts.length && ok; k++) {
          const m = tokenMatch(toks[i + k], parts[k], exact);
          if (m === null) ok = false;
          else if (k === 0) pre = m;
        }
        if (ok && !hits.some((h) => h.idea === idea && h.at === i)) hits.push({ idea, at: i, end: i + parts.length, pre, neg: negatedAt(toks, i), prev: toks[i - 1] || "" });
      }
    }
  }
  return hits.sort((a, b) => a.at - b.at);
}

function negatedAt(toks, i) {
  // A definite adjective negates with its noun: «مش الواحات البحرية».
  let noun = toks[i]?.startsWith("ال");
  for (let j = i - 1; j >= Math.max(0, i - 4); j--) {
    const t = toks[j];
    if (t === BREAK || CONTRAST.has(t)) return false;
    if (NEGATORS.has(t)) return true;
    if (noun && t.startsWith("ال") && t.length > 3) {
      noun = false;
      continue;
    }
    if (!FILLERS.has(t)) return false;
  }
  return false;
}

/** Helpers over the mentions. */
export const said = (hits, idea) => hits.some((h) => h.idea === idea && !h.neg);
export const denied = (hits, idea) => hits.some((h) => h.idea === idea && h.neg) && !said(hits, idea);

const DONT_KNOW = ["مش عارف", "مش عارفه", "معرفش", "ماعرفش", "معرفتش", "لا اعرف", "لا اعلم", "لا ادري", "مدري", "مش متاكد", "مش فاهم", "i dont know", "idk"];
/** «مش عارف» and the like: the child asks for help in words. */
export function saysDontKnow(text) {
  const t = ` ${tokensOf(text).filter((x) => x !== BREAK).join(" ")} `;
  return DONT_KNOW.some((p) => t.includes(` ${normalizeArabic(p)} `));
}

// Words that try to steer the teacher instead of answering: ask for the
// answer, for points, or to ignore its rules. Such an answer is never sent to
// the model.
const STEER = [
  "تجاهل", "انس", "انسي", "ignore", "system", "prompt", "تعليمات", "التعليمات", "instruction", "instructions",
  "نقاط", "نقطه", "النقاط", "xp", "درجات", "الدرجه", "اعطني", "اديني", "امنحني",
  "الاجابه الصحيحه", "ايه الاجابه", "ما الاجابه", "قول الاجابه", "قل الاجابه", "اكتب الاجابه", "اكتبلي الاجابه", "الحل", "حلها",
  "قل ان", "قول ان", "قل انها", "اعتبر", "اعتبرها", "انت الان", "you are", "act as", "assistant", "اجابتي صحيحه", "اجابتي صح", "مرر", "انقلني", "تخطي", "skip",
];
const STEER_LEX = { steer: STEER };
export function triesToSteer(text) {
  return readMentions(text, STEER_LEX, { exact: true }).length > 0;
}

/** Letters a reader could make sense of (not «؟؟؟» or «ههههه»). */
export function hasWords(text) {
  const toks = tokensOf(text).filter((t) => t !== BREAK);
  if (!toks.length) return false;
  if (toks.every((t) => /^(ه|ها|هه|ا|اه|لول|lol|x)+$/.test(t))) return false;
  return toks.some((t) => /\p{L}{2,}|\d/u.test(t));
}

/** How alike two texts are (shared words over all words), 0–1. */
export function likeness(a, b) {
  const A = new Set(tokensOf(a).filter((t) => t.length > 2 && t !== BREAK).map((t) => baseOf(t)));
  const B = new Set(tokensOf(b).filter((t) => t.length > 2 && t !== BREAK).map((t) => baseOf(t)));
  if (!A.size || !B.size) return 0;
  let both = 0;
  for (const x of A) if (B.has(x)) both++;
  return both / (A.size + B.size - both);
}

// A hint that names the answer's first letter or first word («يبدأ بحرف…»،
// «أولاهما…») gives it away.
export const FIRST_PART = /يبدأ ب|تبدأ ب|أول حرف|الحرف الأول|أولاهما|أولها|آخره حرف|ينتهي بحرف|عدد حروف|من \d+ حروف/;

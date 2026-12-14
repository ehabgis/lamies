// Personal details a child might type into a question or an answer are
// replaced before the text goes to the model: e-mail addresses, links,
// Egyptian phone numbers, long digit runs (a national ID is 14 digits),
// «اسمي …», a home address («عنواني …»، «أسكن في …»، «شارع …») and a
// password («كلمة السر …»). Geography and lesson numbers stay as they are
// («غرب النيل»، «2015»، «فرعين»، «1500 كم»).
//
// This is a pattern filter. It catches the common forms listed above; it
// cannot catch every way a person can be identified (a name typed alone, a
// school's name, a nickname), so the platform still sends no account data
// and the consent text still asks the child not to type personal details.

const AR = "؀-ۿ";
const NOT_WORD = `(?<![${AR}\\w])`;
const STOP = `[^\\s،,.!?؟:;؛"'()\\[\\]{}]`;

// Arabic-Indic and Persian digits → ASCII, one character for one, so match
// positions in the copy are positions in the original.
const asciiDigits = (s) =>
  s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0));

// Words that end a name: «اسمي أحمد وعايز أعرف…» keeps «وعايز أعرف».
const NOT_NAME = /^(?:[وف]?(?:عايز|عاوز|عايزه|عاوزه|اريد|أريد|ابغى|ابغي|انا|أنا|هو|هي|سؤالي|ممكن|لو|بسأل|حابب)|في|من|عن|على|الى|إلى|سؤال|و|and|i|want)$/i;

// A rule with a group replaces only the group: «اسمي [اسم]», «أسكن في [عنوان]».
const RULES = [
  { kind: "email", mark: "[بريد]", re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g },
  { kind: "link", mark: "[رابط]", re: /(?:https?:\/\/|www\.)[^\s]+/gi },
  { kind: "phone", mark: "[هاتف]", re: /(?:\+|00)\s?20[\s-]?1[0125](?:[\s-]?\d){8}(?!\d)|(?<!\d)01[0125](?:[\s-]?\d){8}(?!\d)|(?<!\d)0[2-9]\d?[\s-]\d{7,8}(?!\d)/g },
  { kind: "number", mark: "[رقم]", re: /(?<!\d)\d(?:-?\d){8,}(?!\d)/g },
  { kind: "handle", mark: "[حساب]", re: /(?<![\w.])@[A-Za-z0-9_.]{3,}/g },
  {
    kind: "password",
    mark: "[سري]",
    re: new RegExp(`${NOT_WORD}[وف]?(?:كلمة السر|كلمه السر|كلمة المرور|كلمه المرور|الباسورد|الباسوورد|باسوردي|الرقم السري|password|passcode)\\s*(?:بتاعي|بتاعتي|الخاصة بي)?\\s*(?:هي|هى|:|=)?\\s*(${STOP}+)`, "gid"),
  },
  {
    kind: "address",
    mark: "[عنوان]",
    re: new RegExp(`${NOT_WORD}[وف]?(?:عنواني|عنوانى|عنوان بيتي|عنوان بيتنا|أسكن في|اسكن في|ساكن في|ساكنة في|ساكنه في|بسكن في|بيتي في|بيتنا في|my address is|i live in|i live at)\\s+((?:(?!\\s(?:فين|وين|ما|ماذا|ايه|إيه|هل|كيف|ازاي|إزاي|عايز|وعايز|عاوز|وعاوز|ممكن|لو|و?ما|where|what)\\s)[^.!?؟\\n،,]){1,60})`, "gid"),
  },
  { kind: "address", mark: "[عنوان]", re: new RegExp(`${NOT_WORD}[وف]?(?:شارع|ش\\.|عمارة|عماره|شقة|شقه|street)\\s+${STOP}+(?:\\s+(?:رقم\\s+)?\\d+)?`, "gi") },
  { kind: "name", mark: "[اسم]", re: new RegExp(`${NOT_WORD}[وف]?(?:اسمي|إسمي|اسمى|اسم ماما|اسم بابا|اسم امي|اسم أمي|اسم ابويا|اسم أبي|my name is)\\s+(${STOP}+)(?:\\s+(${STOP}+))?`, "gid"), name: true },
];

/** → { text, found: ["phone", …] } — the text with personal details replaced. */
export function scrubPII(input) {
  const text = String(input ?? "");
  if (!text) return { text, found: [] };
  const copy = asciiDigits(text);
  const cuts = [];
  const free = (a, b) => cuts.every((c) => b <= c.a || a >= c.b);
  for (const r of RULES) {
    for (const m of copy.matchAll(r.re)) {
      let [a, b] = [m.index, m.index + m[0].length];
      if (r.name) {
        if (NOT_NAME.test(m[1])) continue;
        [a, b] = m.indices[1];
        // A second word is part of the name unless it starts a new clause («و…»).
        if (m[2] && !NOT_NAME.test(m[2]) && !/^و/.test(m[2])) b = m.indices[2][1];
      } else if (m.indices?.[1]) [a, b] = m.indices[1];
      if (b > a && free(a, b)) cuts.push({ a, b, mark: r.mark, kind: r.kind });
    }
  }
  if (!cuts.length) return { text, found: [] };
  cuts.sort((x, y) => x.a - y.a);
  let out = "";
  let at = 0;
  for (const c of cuts) {
    out += text.slice(at, c.a) + c.mark;
    at = c.b;
  }
  return { text: out + text.slice(at), found: [...new Set(cuts.map((c) => c.kind))] };
}

export const scrubText = (t) => scrubPII(t).text;

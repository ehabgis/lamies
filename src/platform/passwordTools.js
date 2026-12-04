// Password helpers for the account screens (V5.1.4). The server checks the
// same rule (server/accounts.mjs); these only explain it before sending.

/** Arabic reasons the password is not accepted yet; [] when it is. */
export function passwordIssues(password, { min = 10 } = {}) {
  const p = String(password ?? "");
  const issues = [];
  if (p.length < min) issues.push(`${min} أحرف على الأقل`);
  if (!/\p{L}/u.test(p) || !/\p{N}/u.test(p)) issues.push("حروف وأرقام معًا");
  if (p && p !== p.trim()) issues.push("بلا مسافة في البداية أو النهاية");
  return issues;
}

/** 0 (empty) … 4 (strong), with the Arabic word for it. */
export function strength(password) {
  const p = String(password ?? "");
  if (!p) return { score: 0, label: "" };
  let score = 0;
  if (p.length >= 10) score++;
  if (p.length >= 14) score++;
  if (/\p{L}/u.test(p) && /\p{N}/u.test(p)) score++;
  if (/[^\p{L}\p{N}]/u.test(p) || (/[a-z]/.test(p) && /[A-Z]/.test(p))) score++;
  if (/^(.)\1+$/u.test(p)) score = 1;
  score = Math.max(1, Math.min(4, score));
  return { score, label: ["", "ضعيفة", "مقبولة", "جيدة", "قوية"][score] };
}

// No look-alike letters (l, 1, I, O, 0), so a temporary password can be read
// out or copied by hand.
const LOWER = "abcdefghjkmnpqrstuvwxyz";
const UPPER = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const DIGITS = "23456789";
const MARKS = "-_.!@#";

/** A strong random password from the browser's secure random source. */
export function generatePassword(length = 14, random = (n) => crypto.getRandomValues(new Uint32Array(n))) {
  const all = LOWER + UPPER + DIGITS + MARKS;
  const pick = (set, r) => set[r % set.length];
  const r = random(length + 4);
  const chars = [pick(LOWER, r[0]), pick(UPPER, r[1]), pick(DIGITS, r[2]), pick(MARKS, r[3])];
  for (let i = 4; i < length; i++) chars.push(pick(all, r[i]));
  // Shuffle so the required kinds are not always first.
  for (let i = chars.length - 1; i > 0; i--) {
    const j = r[length + (i % 4)] % (i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join("");
}

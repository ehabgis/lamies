// Account management helpers (V5.1.4): the password rule shared by every
// place that sets a password through the account screens, and the audit log.
// Neither ever sees or stores a password beyond checking the one it is given.

/**
 * An Arabic reason the password is not accepted, or "" when it is.
 * `min`: 10 for a person's own password, 12 for a temporary one an
 * administrator sets (as for accounts the administrator creates).
 */
export function passwordProblem(password, { min = 10, email = "" } = {}) {
  const p = String(password ?? "");
  if (p.length < min) return `كلمة المرور قصيرة: ${min} أحرف على الأقل.`;
  if (p.length > 200) return "كلمة المرور أطول من 200 حرف.";
  if (p !== p.trim()) return "لا تبدأ كلمة المرور أو تنتهي بمسافة.";
  if (!/\p{L}/u.test(p) || !/\p{N}/u.test(p)) return "استعمل حروفًا وأرقامًا معًا.";
  if (/^(.)\1+$/u.test(p)) return "كلمة المرور سهلة التخمين.";
  if (email && p.toLowerCase().includes(String(email).toLowerCase().split("@")[0]) && String(email).split("@")[0].length >= 4)
    return "لا تجعل اسم الدخول جزءًا من كلمة المرور.";
  return "";
}

// What an audit entry may hold: names of fields and roles, never values a
// person typed as a secret.
const SAFE_DETAIL = new Set(["fields", "from", "to", "mustChange", "sessions", "reason", "role", "kind", "size", "storage"]);

/** Records one account action. `q`: the store or a transaction handle. */
export async function audit(q, { actorId = null, action, targetId = null, details = {} }) {
  const kept = Object.fromEntries(Object.entries(details).filter(([k]) => SAFE_DETAIL.has(k)));
  await q.run(
    "INSERT INTO audit_log(actor_id,action,target_id,details,created_at) VALUES(?,?,?,?,?)",
    actorId, action, targetId, JSON.stringify(kept), Date.now(),
  );
}

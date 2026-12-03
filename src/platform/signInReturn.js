// Who may open the admin dashboard, and where a guarded page sends someone it
// cannot serve (V5.1.2). The server still checks every admin request; this
// only decides which page the browser shows.
export const STAFF_ROLES = Object.freeze(["super_admin", "content_admin", "teacher"]);
export const isStaff = (user) => STAFF_ROLES.includes(user?.role);

const ADMIN_PATH = "/admin";

// null when the page may open. Someone signed out is sent to the start page;
// for the admin dashboard the sign-in field is focused there and the page
// they asked for is remembered. A signed-in non-staff account goes to its
// own page instead of the dashboard.
export function guardTarget(user, { admin = false } = {}) {
  if (!user) return admin ? { to: "/", state: { account: "login", from: ADMIN_PATH } } : { to: "/" };
  if (admin && !isStaff(user)) return { to: user.role === "parent" ? "/parent" : "/journey" };
  return null;
}

// After signing in: back to the admin dashboard when that is what was asked
// for and the account is staff; otherwise null (each role's usual page).
export function returnAfterSignIn(user, from) {
  return from === ADMIN_PATH && isStaff(user) ? ADMIN_PATH : null;
}

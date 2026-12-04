// What the account menu (AppBar) offers each kind of account. Only pages and
// actions that already exist; the server still checks every permission.
export const ROLE_NAME = {
  student: "طالب",
  parent: "ولي أمر",
  teacher: "معلم",
  content_admin: "مسؤول المحتوى",
  super_admin: "مسؤول المنصة",
  admin: "مسؤول",
};
const STAFF = ["teacher", "content_admin", "super_admin", "admin"];
const ACCOUNT_HOME = { student: "/my-progress", parent: "/parent" };

// [{ id, label, to }] — `to` is a route; items without it are actions the
// menu runs itself (the parent link code, signing in or up, signing out).
export function menuFor(user) {
  if (!user)
    return [
      { id: "login", label: "تسجيل الدخول" },
      { id: "register", label: "حساب جديد" },
      { id: "parent", label: "دخول ولي الأمر", to: "/parent" },
    ];
  const items = [{ id: "account", label: "حسابي", to: ACCOUNT_HOME[user.role] || "/admin" }];
  if (user.role === "student")
    items.push(
      { id: "journey", label: "رحلتي", to: "/journey" },
      { id: "progress", label: "إنجازاتي", to: "/my-progress" },
      { id: "link", label: "ربط ولي الأمر" },
    );
  if (STAFF.includes(user.role)) items.push({ id: "admin", label: "الإدارة", to: "/admin" });
  items.push({ id: "password", label: "تغيير كلمة المرور" });
  items.push({ id: "logout", label: "تسجيل الخروج" });
  return items;
}

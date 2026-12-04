import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useNavigate } from "react-router-dom";
import {
  User,
  House,
  SignIn,
  SignOut,
  UserPlus,
  Users,
  Compass,
  Trophy,
  LinkSimple,
  GearSix,
  SpeakerHigh,
  SpeakerSlash,
  Key,
} from "phosphor-react";
import BrandMark from "./BrandMark";
import { useSession } from "./Session";
import { avatarFor, loadGuest } from "./guestProfile";
import { isMuted, onMuteChange, play, setMuted } from "./sfx";
import { ParentLinkDialog } from "./ParentLinkButton";
import { menuFor, ROLE_NAME } from "./accountMenu";
import { ChangePasswordDialog } from "./PasswordChange";
import "./app-bar.css";

// The compact top bar (V5.1, 2026-12-03): the logo on the right, the
// programme's name in the middle and the account button on the left. On a
// phone it replaces the stacked header rows (name chip, «ربط ولي الأمر»,
// links); `mobileOnly` keeps the desktop header as it was. The menu only
// links to pages and actions that already exist; it changes no permission.
const ICON = { account: User, journey: Compass, progress: Trophy, link: LinkSimple, admin: GearSix, login: SignIn, register: UserPlus, parent: Users, password: Key, logout: SignOut };

export default function AppBar({ title = "الخرائط التعليمية الذكية", mobileOnly = false, home = false, sound = false, onLogin, onRegister, className = "" }) {
  return (
    <header className={`lm-appbar ${mobileOnly ? "is-mobile-only" : ""} ${className}`} dir="rtl">
      <Link to="/" className="lm-appbar-logo" aria-label="الخرائط التعليمية الذكية: الصفحة الرئيسية">
        <BrandMark size={40} />
      </Link>
      <span className="lm-appbar-title">{title}</span>
      <span className="lm-appbar-end">
        {home && (
          <Link to="/" className="lm-appbar-btn" aria-label="الصفحة الرئيسية" title="الصفحة الرئيسية">
            <House size={24} weight="bold" aria-hidden="true" />
          </Link>
        )}
        <AccountMenu sound={sound} onLogin={onLogin} onRegister={onRegister} />
      </span>
    </header>
  );
}

export function AccountMenu({ sound = false, onLogin, onRegister }) {
  const { user, logout } = useSession() || {};
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [linking, setLinking] = useState(false);
  const [changing, setChanging] = useState(false);
  const [muted, setLocalMuted] = useState(isMuted());
  const box = useRef(null);
  const button = useRef(null);
  const menuId = useId();
  useEffect(() => onMuteChange(setLocalMuted), []);

  const guestName = !user ? loadGuest().name : "";
  const name = user?.name || user?.username || guestName || "";
  const picture = avatarFor(name);

  useEffect(() => {
    if (!open) return undefined;
    const outside = (e) => box.current && !box.current.contains(e.target) && setOpen(false);
    const keys = (e) => {
      if (e.key === "Escape") {
        setOpen(false);
        button.current?.focus();
        return;
      }
      if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
      const items = [...(box.current?.querySelectorAll('[role^="menuitem"]') || [])];
      if (!items.length) return;
      e.preventDefault();
      const i = items.indexOf(document.activeElement);
      const next =
        e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : e.key === "ArrowDown" ? (i + 1) % items.length : (i - 1 + items.length) % items.length;
      items[next].focus();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", keys);
    // The first item takes focus so the keyboard can move through the menu.
    box.current?.querySelector('[role^="menuitem"]')?.focus();
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", keys);
    };
  }, [open]);

  const go = (to, state) => {
    setOpen(false);
    navigate(to, state ? { state } : undefined);
  };
  const signOut = async () => {
    await logout();
    navigate("/");
  };
  const run = (item) => {
    if (item.to) return go(item.to);
    setOpen(false);
    if (item.id === "logout") return signOut();
    if (item.id === "link") return setLinking(true);
    if (item.id === "password") return setChanging(true);
    if (item.id === "login") return onLogin ? onLogin() : go("/", { account: "login" });
    if (item.id === "register") return onRegister ? onRegister() : go("/", { account: "register" });
  };
  const items = menuFor(user);
  const logoutItem = items.find((i) => i.id === "logout");

  return (
    <div className="lm-account" ref={box}>
      <button
        ref={button}
        type="button"
        className="lm-appbar-btn lm-account-btn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={user ? `حسابي: ${name}` : "الدخول وإنشاء حساب"}
        title={user ? "حسابي" : "الدخول"}
        onClick={() => setOpen(!open)}
      >
        <Picture kind={picture} />
      </button>
      {open && (
        <div className="lm-account-menu" id={menuId} role="menu" aria-label={user ? "قائمة الحساب" : "الدخول"}>
          <div className="lm-account-head" role="presentation">
            <span className="lm-account-pic" aria-hidden="true">
              <Picture kind={picture} large />
            </span>
            <span>
              <b>{user ? name : name || "زائر"}</b>
              <small>{user ? ROLE_NAME[user.role] || "حساب" : "زائر: تقدمك يُحفظ على هذا الجهاز"}</small>
            </span>
          </div>
          {items
            .filter((i) => i !== logoutItem)
            .map((item) => {
              const Icon = ICON[item.id];
              return (
                <button key={item.id} type="button" role="menuitem" tabIndex={-1} onClick={() => run(item)}>
                  <Icon size={22} aria-hidden="true" /> {item.label}
                </button>
              );
            })}
          {sound && (
            <button
              type="button"
              role="menuitemcheckbox"
              aria-checked={!muted}
              tabIndex={-1}
              onClick={() => {
                setMuted(!muted);
                if (muted) setTimeout(() => play("select"), 0);
              }}
            >
              {muted ? <SpeakerSlash size={22} aria-hidden="true" /> : <SpeakerHigh size={22} aria-hidden="true" />}
              المؤثرات الصوتية: {muted ? "متوقفة" : "تعمل"}
            </button>
          )}
          {logoutItem && (
            <button type="button" role="menuitem" tabIndex={-1} className="is-out" onClick={() => run(logoutItem)}>
              <SignOut size={22} aria-hidden="true" /> {logoutItem.label}
            </button>
          )}
        </div>
      )}
      {/* The code window opens over the whole page, not inside the bar. */}
      {linking &&
        createPortal(
          <ParentLinkDialog
            onClose={() => {
              setLinking(false);
              button.current?.focus();
            }}
          />,
          document.body,
        )}
      {changing &&
        createPortal(
          <ChangePasswordDialog
            onClose={() => {
              setChanging(false);
              button.current?.focus();
            }}
          />,
          document.body,
        )}
    </div>
  );
}

// The child's chosen picture (boy or girl) when this device knows it,
// otherwise the plain user icon. No photo is uploaded or stored.
function Picture({ kind, large = false }) {
  const [broken, setBroken] = useState(false);
  const src = kind === "boy" ? "/welcome/kid-explorer.webp" : kind === "girl" ? "/welcome/kid-girl.webp" : null;
  if (src && !broken) return <img src={src} alt="" width={large ? 48 : 36} height={large ? 48 : 36} onError={() => setBroken(true)} />;
  return <User size={large ? 28 : 24} weight="bold" aria-hidden="true" />;
}

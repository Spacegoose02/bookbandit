import { useEffect, useState, type ReactNode } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { isDemo } from "../api/client";
import type { Me } from "../api/types";
import { webOfflineSupported } from "../offline/saved";

/**
 * Phones only (CSS shows it under 641px): the main places as a bottom tab bar, the rest in a
 * "More" sheet. Wider screens keep the top menu in Layout.
 */
export function PhoneTabBar({ me }: { me: Me }) {
  const [more, setMore] = useState(false);
  const { pathname } = useLocation();
  const offline = webOfflineSupported();

  useEffect(() => setMore(false), [pathname]);
  useEffect(() => {
    if (!more) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMore(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [more]);

  if (me.isKid) {
    return (
      <nav className="bb-tabbar is-kid" aria-label="Main">
        <Tab to="/" end icon="📚" label="Books" />
        <Tab to="/stickers" icon="📒" label="Stickers" />
        <Tab to="/settings" icon="🎨" label="Colors" />
        {offline && <Tab to="/saved" icon="💾" label="Saved" />}
        {!isDemo && (
          <a href="/who" className="bb-tab">
            <span className="bb-tab-icon" aria-hidden>
              👋
            </span>
            <span className="bb-tab-label">Switch</span>
          </a>
        )}
      </nav>
    );
  }

  const grownUp = me.role === "admin" || me.role === "parent";
  const moreActive = /^\/(series|categories|requests|settings|family|admin)(\/|$)/.test(pathname);
  return (
    <>
      {more && <div className="bb-more-scrim" onClick={() => setMore(false)} aria-hidden />}
      {more && (
        <div className="bb-more-sheet" id="bb-more-sheet" role="dialog" aria-label="More">
          <NavLink to="/my">My books</NavLink> {/* ws/personal */}
          <NavLink to="/series">Series</NavLink>
          <NavLink to="/categories">Categories</NavLink>
          <NavLink to="/requests">Requests</NavLink>
          {grownUp && <NavLink to="/family">Family</NavLink>}
          {me.role === "admin" && <NavLink to="/admin">Admin</NavLink>}
          <NavLink to="/settings" end>
            Settings
          </NavLink>
          <NavLink to="/settings/ereaders">E-readers</NavLink>
        </div>
      )}
      <nav className="bb-tabbar" aria-label="Main">
        <Tab to="/" end icon={<HomeIcon />} label="Home" />
        <Tab to="/discover" icon={<CompassIcon />} label="Discover" />
        <Tab to="/browse" icon={<BooksIcon />} label="Library" />
        {offline && <Tab to="/saved" icon={<SavedIcon />} label="Saved" />}
        <button
          type="button"
          className={`bb-tab${more || moreActive ? " active" : ""}`}
          aria-expanded={more}
          aria-controls="bb-more-sheet"
          onClick={() => setMore((m) => !m)}
        >
          <span className="bb-tab-icon" aria-hidden>
            <MoreIcon />
          </span>
          <span className="bb-tab-label">More</span>
        </button>
      </nav>
    </>
  );
}

function Tab({ to, end, icon, label }: { to: string; end?: boolean; icon: ReactNode; label: string }) {
  return (
    <NavLink to={to} end={end} className="bb-tab">
      <span className="bb-tab-icon" aria-hidden>
        {icon}
      </span>
      <span className="bb-tab-label">{label}</span>
    </NavLink>
  );
}

const svg = { width: 24, height: 24, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" } as const;

function HomeIcon() {
  return (
    <svg {...svg}>
      <path d="M3 10.5 12 3l9 7.5" />
      <path d="M5 9.5V21h5v-6h4v6h5V9.5" />
    </svg>
  );
}
function CompassIcon() {
  return (
    <svg {...svg}>
      <circle cx="12" cy="12" r="9" />
      <path d="m15.5 8.5-2 5-5 2 2-5z" />
    </svg>
  );
}
function BooksIcon() {
  return (
    <svg {...svg}>
      <path d="M4 4h4v16H4zM10 4h4v16h-4z" />
      <path d="m16.5 4.8 3.8-1 3.2 15.6-3.8 1z" transform="translate(-2 0)" />
    </svg>
  );
}
function SavedIcon() {
  return (
    <svg {...svg}>
      <path d="M12 3v12" />
      <path d="m7 10 5 5 5-5" />
      <path d="M5 21h14" />
    </svg>
  );
}
function MoreIcon() {
  return (
    <svg {...svg}>
      <path d="M4 6h16M4 12h16M4 18h16" />
    </svg>
  );
}

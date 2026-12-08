import { Suspense } from "react";
import { NavLink, Outlet } from "react-router";
import { isDemo } from "../api/client";
import { PhoneTabBar } from "./PhoneTabBar";
import { OfflineBanner } from "../offline/OfflineBanner";
import { webOfflineSupported } from "../offline/saved";
import { BarnabyEmpty, BarnabyLogo } from "../brand/Barnaby";
import { SignIn } from "../auth/SignIn";
import { AdminNavLinks } from "../admin/AdminLayout";
import { useSession } from "./session";
import { NotificationBell } from "../personal/Notifications"; // ws/personal

export function Layout() {
  const { me, error } = useSession();

  if (error === "signin") return <SignIn />;
  if (error)
    return (
      <BarnabyEmpty title="Barnaby can't reach the server">
        <p className="bb-muted">{error}</p>
      </BarnabyEmpty>
    );
  if (!me) return <div className="bb-boot" aria-busy="true" />;

  const kid = me.isKid;
  return (
    <div className={`bb-app${kid ? " is-kid" : ""}`}>
      <header className="bb-topbar">
        <NavLink to="/" className="bb-home-link" aria-label="BookBandit home">
          <BarnabyLogo size={kid ? 48 : 36} />
        </NavLink>
        <nav className="bb-nav" aria-label="Main">
          {kid ? (
            <>
              <NavLink to="/" end className="bb-nav-big">
                <span aria-hidden>📚</span> Books
              </NavLink>
              <NavLink to="/stickers" className="bb-nav-big">
                <span aria-hidden>📒</span> Stickers
              </NavLink>
              <NavLink to="/settings" className="bb-nav-big">
                <span aria-hidden>🎨</span> Colors
              </NavLink>
              {!isDemo && (
                <a href="/who" className="bb-nav-big">
                  <span aria-hidden>👋</span> Switch
                </a>
              )}
            </>
          ) : (
            <>
              <NavLink to="/" end>
                Home
              </NavLink>
              <NavLink to="/discover">Discover</NavLink>
              <NavLink to="/browse">Library</NavLink>
              <NavLink to="/my">My books</NavLink>
              <NavLink to="/series">Series</NavLink>
              <NavLink to="/categories">Categories</NavLink>
              <NavLink to="/requests">Requests</NavLink>
              <AdminNavLinks role={me.role} />
              <NavLink to="/settings" end>
                Settings
              </NavLink>
              <NavLink to="/settings/ereaders">E-readers</NavLink>
              {webOfflineSupported() && <NavLink to="/saved">Saved</NavLink>}
            </>
          )}
        </nav>
        <NotificationBell />
        <span className="bb-me" title={me.displayName}>
          {me.avatar ? <span aria-hidden>{me.avatar}</span> : null}
          <span>{me.displayName}</span>
        </span>
      </header>
      {isDemo && <div className="bb-demo-banner">Demo mode: sample books, nothing is saved to a server.</div>}
      <OfflineBanner />
      <main>
        <Suspense fallback={<div className="bb-page-loading" aria-busy="true" />}>
          <Outlet />
        </Suspense>
      </main>
      <PhoneTabBar me={me} />
    </div>
  );
}

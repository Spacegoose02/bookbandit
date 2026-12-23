/**
 * An assistant sends people to /connect?…. Someone who has to sign in first lands on the home page
 * afterwards (after single sign-on, by way of another site), so the request is kept in this tab and
 * picked up again there.
 */
import { useEffect } from "react";
import { useLocation, useNavigate } from "react-router";

const KEY = "bb-connect-request";
const KEEP_MS = 10 * 60_000;

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function rememberRequest(search: string, store: Store, now = Date.now()): void {
  store.setItem(KEY, JSON.stringify({ search, at: now }));
}

/** The request waiting in this tab, if it's recent. Taking it forgets it. */
export function takeRequest(store: Store, now = Date.now()): string | null {
  const raw = store.getItem(KEY);
  if (!raw) return null;
  store.removeItem(KEY);
  try {
    const { search, at } = JSON.parse(raw) as { search?: unknown; at?: unknown };
    return typeof search === "string" && search.startsWith("?") && typeof at === "number" && now - at < KEEP_MS ? search : null;
  } catch {
    return null;
  }
}

export function useConnectAfterSignIn(signedIn: boolean): void {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  useEffect(() => {
    try {
      if (!signedIn) {
        if (pathname === "/connect" && search) rememberRequest(search, sessionStorage);
        return;
      }
      const waiting = takeRequest(sessionStorage);
      if (waiting && pathname === "/") navigate(`/connect${waiting}`, { replace: true });
    } catch {
      /* no session storage: they start again from the assistant */
    }
  }, [signedIn, pathname, search, navigate]);
}

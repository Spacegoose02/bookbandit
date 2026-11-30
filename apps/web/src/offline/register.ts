/**
 * Registers the service worker (production builds in a normal browser only) and tracks whether
 * the device is online and whether the browser offers to install BookBandit as an app.
 */
import { useEffect, useState, useSyncExternalStore } from "react";
import { nativeApp } from "../native/native";

interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

let installPrompt: InstallPromptEvent | null = null;
const installListeners = new Set<() => void>();

/** Inside the Android or Windows app, the native side already handles offline. */
export function insideNativeShell(): boolean {
  const w = window as unknown as { Capacitor?: { isNativePlatform?: () => boolean }; __TAURI_INTERNALS__?: unknown };
  return !!nativeApp() || !!w.Capacitor?.isNativePlatform?.() || "__TAURI_INTERNALS__" in window;
}

export function registerServiceWorker(): void {
  if (typeof window === "undefined") return;
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    installPrompt = e as InstallPromptEvent;
    installListeners.forEach((l) => l());
  });
  window.addEventListener("appinstalled", () => {
    installPrompt = null;
    installListeners.forEach((l) => l());
  });
  if (!import.meta.env.PROD || import.meta.env.BASE_URL !== "/" || !("serviceWorker" in navigator) || !window.isSecureContext) return;
  if (insideNativeShell()) return;
  // The first time the worker takes over a page, ask the server who is signed in through it, so it
  // knows whose cache to use without waiting for the next page load.
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    void fetch("/api/users/me", { credentials: "same-origin", headers: { Accept: "application/json" } }).catch(() => undefined);
  });
  const go = () => navigator.serviceWorker.register("/sw.js").catch(() => undefined);
  if (document.readyState === "complete") void go();
  else window.addEventListener("load", () => void go(), { once: true });
}

/** True while the browser says it has a network connection. */
export function useOnline(): boolean {
  return useSyncExternalStore(
    (cb) => {
      window.addEventListener("online", cb);
      window.addEventListener("offline", cb);
      return () => {
        window.removeEventListener("online", cb);
        window.removeEventListener("offline", cb);
      };
    },
    () => navigator.onLine,
  );
}

export type InstallHow = "prompt" | "ios" | "installed" | null;

function isStandalone(): boolean {
  return window.matchMedia?.("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
}

function isIos(): boolean {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

/** How this device can add BookBandit to its home screen, and a function that does it when it can. */
export function useInstall(): { how: InstallHow; install: () => Promise<void> } {
  const [, force] = useState(0);
  useEffect(() => {
    const l = () => force((n) => n + 1);
    installListeners.add(l);
    return () => void installListeners.delete(l);
  }, []);
  const how: InstallHow = isStandalone() ? "installed" : installPrompt ? "prompt" : isIos() ? "ios" : null;
  return {
    how,
    install: async () => {
      if (!installPrompt) return;
      await installPrompt.prompt();
      await installPrompt.userChoice.catch(() => undefined);
      installPrompt = null;
      installListeners.forEach((l) => l());
    },
  };
}

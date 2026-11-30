import { useEffect, useState } from "react";
import type { BookDetail } from "../api/types";
import { useSession } from "../app/session";
import { pickReadableFile } from "../reader/formats";
import { useOnline } from "./register";
import { isSaved, removeSaved, saveBook, webOfflineSupported } from "./saved";

/** "Save for offline" on the book page in a phone or computer browser (the PWA). */
export function WebOfflineButton({ book }: { book: BookDetail }) {
  const { me } = useSession();
  const online = useOnline();
  const [state, setState] = useState<"unknown" | "none" | "saving" | "saved">("unknown");
  const [percent, setPercent] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const userId = me?.id ?? null;

  useEffect(() => {
    if (!userId || !webOfflineSupported()) return;
    let live = true;
    isSaved(userId, book.id).then(
      (s) => live && setState(s ? "saved" : "none"),
      () => live && setState("none"),
    );
    return () => {
      live = false;
    };
  }, [userId, book.id]);

  if (!userId || !webOfflineSupported() || !pickReadableFile(book.files) || book.kindleOnly || state === "unknown") return null;

  if (state === "saved") {
    return (
      <button
        type="button"
        className="bb-btn bb-btn-big bb-offline-saved"
        onClick={() => void removeSaved(userId, book.id).then(() => setState("none"))}
        title="Remove the copy saved on this device"
      >
        <span aria-hidden>✓</span> On this device · Remove
      </button>
    );
  }
  if (state === "saving") {
    return (
      <button type="button" className="bb-btn bb-btn-big" disabled aria-live="polite">
        Saving… {percent > 0 ? `${percent}%` : ""}
      </button>
    );
  }
  return (
    <>
      <button
        type="button"
        className="bb-btn bb-btn-big"
        disabled={!online}
        title={online ? "Keep a copy on this device to read without the internet" : "Connect to save books"}
        onClick={() => {
          setError(null);
          setPercent(0);
          setState("saving");
          saveBook(userId, book, (f) => setPercent(Math.round(f * 100))).then(
            () => setState("saved"),
            (e: unknown) => {
              setState("none");
              setError(e instanceof Error ? e.message : String(e));
            },
          );
        }}
      >
        <span aria-hidden>⤓</span> Save for offline
      </button>
      {error && <span className="bb-error bb-small">{error}</span>}
    </>
  );
}

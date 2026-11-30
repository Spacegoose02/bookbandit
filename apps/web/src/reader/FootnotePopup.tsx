import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Anchor } from "./HighlightMenu";

interface Props {
  anchor: Anchor;
  /** null while loading */
  text: string | null;
  onGoTo(): void;
  onClose(): void;
}

/** A footnote's text, shown next to its reference so the reader doesn't lose their place. */
export function FootnotePopup({ anchor, text, onGoTo, onClose }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: anchor.x, top: anchor.bottom + 8 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const left = Math.min(window.innerWidth - w - 8, Math.max(8, anchor.x - w / 2));
    let top = anchor.bottom + 8;
    if (top + h > window.innerHeight - 8) top = Math.max(8, anchor.top - h - 8);
    setPos({ left, top });
  }, [anchor.x, anchor.top, anchor.bottom, text]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div ref={ref} className="bb-footnote" role="dialog" aria-label="Footnote" style={{ left: pos.left, top: pos.top }}>
      <p>{text ?? "Loading…"}</p>
      <div className="bb-hl-row">
        <button className="bb-btn" onClick={onGoTo}>
          Go to note
        </button>
        <button className="bb-btn" onClick={onClose}>
          Close
        </button>
      </div>
    </div>
  );
}

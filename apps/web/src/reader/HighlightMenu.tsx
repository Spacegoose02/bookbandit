import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { HIGHLIGHT_COLORS, type HighlightColor } from "./annotations";

/** Where the menu points: the selected text's box, in page coordinates. */
export interface Anchor {
  x: number;
  top: number;
  bottom: number;
}

interface Props {
  anchor: Anchor;
  /** Set when the menu is for a highlight that already exists. */
  color?: string | null;
  note?: string | null;
  /** Open straight into the note editor. */
  startEditing?: boolean;
  onColor(color: HighlightColor): void;
  onSaveNote(note: string): void;
  onCopy(): void;
  onSearch?(): void;
  onDelete?(): void;
  onClose(): void;
  /** Extra buttons for the actions row (book club sharing). */
  extra?: ReactNode;
}

/**
 * The pop-up over selected text (or a tapped highlight): pick a color, add a note, copy, search,
 * or delete. Extra actions (book club sharing) can be appended to the actions row.
 */
export function HighlightMenu({ anchor, color, note, startEditing, onColor, onSaveNote, onCopy, onSearch, onDelete, onClose, extra }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState(!!startEditing);
  const [draft, setDraft] = useState(note ?? "");
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: anchor.x, top: anchor.bottom + 10 });

  useEffect(() => setDraft(note ?? ""), [note]);

  // Above the selection when there's room, otherwise below; always inside the window.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const left = Math.min(vw - w - 8, Math.max(8, anchor.x - w / 2));
    let top = anchor.top - h - 10;
    if (top < 8) top = Math.min(vh - h - 8, anchor.bottom + 10);
    setPos({ left, top: Math.max(8, top) });
  }, [anchor.x, anchor.top, anchor.bottom, editing]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div ref={ref} className="bb-hl-menu" role="dialog" aria-label={color ? "Highlight" : "Selected text"} style={{ left: pos.left, top: pos.top }}>
      {editing ? (
        <form
          className="bb-hl-note"
          onSubmit={(e) => {
            e.preventDefault();
            onSaveNote(draft.trim());
          }}
        >
          <textarea
            className="bb-input"
            autoFocus
            rows={4}
            maxLength={5000}
            placeholder="Write a note…"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                onSaveNote(draft.trim());
              }
            }}
          />
          <div className="bb-hl-row">
            <button type="button" className="bb-btn" onClick={() => (color || note ? setEditing(false) : onClose())}>
              Cancel
            </button>
            <button type="submit" className="bb-btn bb-btn-primary">
              Save note
            </button>
          </div>
        </form>
      ) : (
        <>
          <div className="bb-hl-row" role="group" aria-label="Highlight color">
            {HIGHLIGHT_COLORS.map((c) => (
              <button
                key={c.id}
                className="bb-hl-swatch"
                style={{ background: c.css }}
                aria-label={`Highlight ${c.label.toLowerCase()}`}
                aria-pressed={color === c.id}
                onClick={() => onColor(c.id)}
              />
            ))}
          </div>
          {note && <p className="bb-hl-note-text">{note}</p>}
          <div className="bb-hl-row bb-hl-actions">
            <button className="bb-btn" onClick={() => setEditing(true)}>
              {note ? "Edit note" : "Note"}
            </button>
            <button className="bb-btn" onClick={onCopy}>
              Copy
            </button>
            {onSearch && (
              <button className="bb-btn" onClick={onSearch}>
                Search
              </button>
            )}
            {onDelete && (
              <button className="bb-btn" onClick={onDelete} aria-label="Delete highlight">
                Delete
              </button>
            )}
            {extra}
          </div>
        </>
      )}
    </div>
  );
}

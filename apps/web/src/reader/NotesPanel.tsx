import { useState } from "react";
import type { Bookmark } from "../api/types";
import { highlightCss, isHighlight } from "./annotations";

interface Props {
  items: Bookmark[];
  onGo(b: Bookmark): void;
  onDelete(b: Bookmark): void;
  onSaveNote(b: Bookmark, note: string): void;
}

function where(b: Bookmark): string {
  if (b.locator.kind === "epub") return `${Math.round(b.locator.percent * 100)}%`;
  if (b.locator.kind === "page") return `p. ${b.locator.page + 1}`;
  return "";
}

/** Highlights and notes, then bookmarks, in book order. */
export function NotesPanel({ items, onGo, onDelete, onSaveNote }: Props) {
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const highlights = items.filter(isHighlight);
  const marks = items.filter((b) => b.kind === "bookmark");

  return (
    <div className="bb-panel-body bb-notes">
      <h2>Highlights and notes</h2>
      {highlights.length === 0 && <p className="bb-muted">Select some text to highlight it or add a note.</p>}
      <ul className="bb-list">
        {highlights.map((h) => (
          <li key={h.id} className="bb-note-item">
            <button className="bb-list-btn bb-note-quote" style={{ borderColor: highlightCss(h.color) }} onClick={() => onGo(h)}>
              <span className="bb-note-text">{h.text ?? "Highlight"}</span>
              <span className="bb-muted bb-small">{where(h)}</span>
            </button>
            {editing === h.id ? (
              <form
                className="bb-hl-note"
                onSubmit={(e) => {
                  e.preventDefault();
                  onSaveNote(h, draft.trim());
                  setEditing(null);
                }}
              >
                <textarea className="bb-input" autoFocus rows={3} maxLength={5000} value={draft} onChange={(e) => setDraft(e.target.value)} aria-label="Note" />
                <div className="bb-hl-row">
                  <button type="button" className="bb-btn" onClick={() => setEditing(null)}>
                    Cancel
                  </button>
                  <button type="submit" className="bb-btn bb-btn-primary">
                    Save note
                  </button>
                </div>
              </form>
            ) : (
              h.note && <p className="bb-note-note">{h.note}</p>
            )}
            {editing !== h.id && (
              <div className="bb-note-tools">
                <button
                  className="bb-link-btn"
                  onClick={() => {
                    setDraft(h.note ?? "");
                    setEditing(h.id);
                  }}
                >
                  {h.note ? "Edit note" : "Add note"}
                </button>
                <button className="bb-link-btn" onClick={() => onDelete(h)}>
                  Delete
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>

      <h2>Bookmarks</h2>
      {marks.length === 0 && <p className="bb-muted">No bookmarks yet. Tap 📑 to mark a page.</p>}
      <ul className="bb-list">
        {marks.map((b) => (
          <li key={b.id}>
            <button className="bb-list-btn" onClick={() => onGo(b)}>
              <strong>{b.text ?? "Bookmark"}</strong>
              <span className="bb-muted">{where(b)}</span>
            </button>
            <button className="bb-icon-btn" aria-label="Delete bookmark" onClick={() => onDelete(b)}>
              🗑
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

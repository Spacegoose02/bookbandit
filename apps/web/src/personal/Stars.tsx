import { useState } from "react";

/** Read-only stars, e.g. ★★★★½. */
export function StarsShown({ stars, size = "sm" }: { stars: number; size?: "sm" | "md" }) {
  return (
    <span className={`bb-stars bb-stars-${size}`} role="img" aria-label={`${stars} out of 5 stars`}>
      <span className="bb-stars-back" aria-hidden>
        ★★★★★
      </span>
      <span className="bb-stars-front" style={{ width: `${(stars / 5) * 100}%` }} aria-hidden>
        ★★★★★
      </span>
    </span>
  );
}

/**
 * Pick 0.5 to 5 stars. Each star has two halves; the left half gives the half star. Arrow keys
 * move by half a star.
 */
export function StarPicker({ value, onChange, label = "Your rating" }: { value: number | null; onChange: (stars: number) => void; label?: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const shown = hover ?? value ?? 0;
  return (
    <span
      className="bb-star-picker"
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={0.5}
      aria-valuemax={5}
      aria-valuenow={value ?? undefined}
      aria-valuetext={value ? `${value} stars` : "Not rated"}
      onMouseLeave={() => setHover(null)}
      onKeyDown={(e) => {
        const v = value ?? 0;
        if (e.key === "ArrowRight" || e.key === "ArrowUp") onChange(Math.min(5, v + 0.5));
        else if (e.key === "ArrowLeft" || e.key === "ArrowDown") onChange(Math.max(0.5, v - 0.5));
        else return;
        e.preventDefault();
      }}
    >
      {[1, 2, 3, 4, 5].map((n) => {
        const fill = shown >= n ? "full" : shown >= n - 0.5 ? "half" : "empty";
        return (
          <span key={n} className={`bb-star is-${fill}`}>
            <span aria-hidden>★</span>
            {[n - 0.5, n].map((v) => (
              <button
                key={v}
                type="button"
                tabIndex={-1}
                className={`bb-star-hit ${v % 1 ? "is-left" : "is-right"}`}
                aria-label={`${v} stars`}
                onMouseEnter={() => setHover(v)}
                onClick={() => onChange(v)}
              />
            ))}
          </span>
        );
      })}
    </span>
  );
}

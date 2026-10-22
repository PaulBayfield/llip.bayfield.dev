// Ratings out of 5: shown (with halves and quarters) and picked.

import { useState, type CSSProperties, type MouseEvent } from "react";
import { useSettings } from "../lib/settings";

const STAR = "M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01z";

function StarShape({ size, fill }: { size: number; fill: number }) {
  // fill: 0..1 of the star coloured in, from the left.
  return (
    <svg className="star" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path d={STAR} className="star-empty" />
      {fill > 0 && (
        <path d={STAR} className="star-full" style={{ clipPath: fill < 1 ? `inset(0 ${(1 - fill) * 100}% 0 0)` : undefined } as CSSProperties} />
      )}
    </svg>
  );
}

/** Read-only stars for an average such as 4.3. */
export function Stars({ value, size = 14 }: { value: number | null; size?: number }) {
  const { t, f } = useSettings();
  const v = value ?? 0;
  return (
    <span className="stars" role="img" aria-label={value === null ? t("notRated") : `${f.rating(v)} / 5`}>
      {[0, 1, 2, 3, 4].map((i) => (
        <StarShape key={i} size={size} fill={Math.max(0, Math.min(1, Math.round((v - i) * 4) / 4))} />
      ))}
    </span>
  );
}

/**
 * Pick 0.5 to 5 stars: the left half of a star gives a half star (4.5). Arrow keys move by half
 * a star. Clicking the current value again clears it, when allowed.
 */
export function StarInput({ value, onChange, size = 26, clearable }: { value: number; onChange: (n: number) => void; size?: number; clearable?: boolean }) {
  const { t, f } = useSettings();
  const [hover, setHover] = useState(0);
  const shown = hover || value;
  /** The rating under the pointer on star `n`. */
  const at = (e: MouseEvent<HTMLElement>, n: number) => {
    const box = e.currentTarget.getBoundingClientRect();
    return e.clientX - box.left < box.width / 2 ? n - 0.5 : n;
  };
  const label = (v: number) => (v === 1 ? t("oneStar") : t("stars", { n: f.rating(v) }));
  return (
    <span className="star-input-row">
      <span
        className="star-input"
        role="slider"
        tabIndex={0}
        aria-label={t("rateIt")}
        aria-valuemin={0.5}
        aria-valuemax={5}
        aria-valuenow={value || undefined}
        aria-valuetext={value ? label(value) : t("notRated")}
        onPointerLeave={() => setHover(0)}
        onKeyDown={(e) => {
          if (e.key === "ArrowRight" || e.key === "ArrowUp") onChange(Math.min(5, (value || 0) + 0.5));
          else if (e.key === "ArrowLeft" || e.key === "ArrowDown") onChange(Math.max(clearable ? 0 : 0.5, value - 0.5));
          else if (e.key >= "1" && e.key <= "5") onChange(Number(e.key));
          else return;
          e.preventDefault();
        }}
      >
        {[1, 2, 3, 4, 5].map((n) => (
          <span
            key={n}
            className={`star-button${hover && n - 0.5 <= hover ? " preview" : ""}`}
            title={label(n)}
            onPointerMove={(e) => setHover(at(e, n))}
            onClick={(e) => {
              const v = at(e, n);
              onChange(clearable && v === value ? 0 : v);
            }}
          >
            <StarShape size={size} fill={Math.max(0, Math.min(1, shown - (n - 1)))} />
          </span>
        ))}
      </span>
      {shown > 0 && <span className="star-value">{f.rating(shown)}</span>}
    </span>
  );
}

// Ratings out of 5: shown (with halves and quarters) and picked.

import { useState, type CSSProperties } from "react";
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

/** Pick 1 to 5 stars (click the current one again to clear, when allowed). */
export function StarInput({ value, onChange, size = 26, clearable }: { value: number; onChange: (n: number) => void; size?: number; clearable?: boolean }) {
  const { t } = useSettings();
  const [hover, setHover] = useState(0);
  const shown = hover || value;
  return (
    <span
      className="star-input"
      role="radiogroup"
      aria-label={t("rateIt")}
      onPointerLeave={() => setHover(0)}
      onKeyDown={(e) => {
        if (e.key === "ArrowRight" || e.key === "ArrowUp") onChange(Math.min(5, value + 1));
        else if (e.key === "ArrowLeft" || e.key === "ArrowDown") onChange(Math.max(clearable ? 0 : 1, value - 1));
        else return;
        e.preventDefault();
      }}
    >
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          role="radio"
          aria-checked={value === n}
          aria-label={n === 1 ? t("oneStar") : t("stars", { n })}
          title={n === 1 ? t("oneStar") : t("stars", { n })}
          tabIndex={value === n || (value === 0 && n === 1) ? 0 : -1}
          className={`star-button${n <= shown ? " on" : ""}${hover && n <= hover ? " preview" : ""}`}
          onPointerEnter={() => setHover(n)}
          onClick={() => onChange(clearable && value === n ? 0 : n)}
        >
          <StarShape size={size} fill={n <= shown ? 1 : 0} />
        </button>
      ))}
    </span>
  );
}

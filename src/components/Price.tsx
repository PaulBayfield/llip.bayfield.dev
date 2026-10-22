// Price level, as on Google Maps: € (inexpensive) to €€€€ (very expensive).

import type { Category } from "../lib/api";
import type { StringKey } from "../lib/i18n";
import { useSettings } from "../lib/settings";

export const PRICES = [1, 2, 3, 4] as const;

/** Categories where a price makes sense; the form only asks for these. */
export const PRICED: ReadonlySet<Category> = new Set<Category>(["restaurant", "cafe", "bar", "hotel"]);

export const priceSymbol = (level: number) => "€".repeat(level);
export const priceLabel = (level: number): StringKey => `price${level}` as StringKey;

/** "€€" with the full level as a tooltip; the unused symbols are dimmed, as on Google Maps. */
export function PriceTag({ level }: { level: number }) {
  const { t } = useSettings();
  return (
    <span className="price-tag" title={t(priceLabel(level))} aria-label={t(priceLabel(level))}>
      {priceSymbol(level)}
    </span>
  );
}

/** € to €€€€; clicking the current level clears it. */
export function PricePicker({ value, onChange }: { value: number | null; onChange: (level: number | null) => void }) {
  const { t } = useSettings();
  return (
    <span className="price-picker" role="radiogroup" aria-label={t("price")}>
      {PRICES.map((level) => (
        <button
          key={level}
          type="button"
          role="radio"
          aria-checked={value === level}
          title={t(priceLabel(level))}
          className={`price-option${value === level ? " active" : ""}`}
          onClick={() => onChange(value === level ? null : level)}
        >
          {priceSymbol(level)}
        </button>
      ))}
    </span>
  );
}

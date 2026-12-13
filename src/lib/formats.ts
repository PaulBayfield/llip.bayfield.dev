// Llip's formats, added to the shared ones (@paulbayfield/ui): lists, ratings and distances.

import type { Formats, Lang } from "@paulbayfield/ui";

export function llipFormats(lang: Lang, shared: Formats) {
  const { locale } = shared;
  void lang;
  const rating = new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const distance = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const list = new Intl.ListFormat(locale, { type: "conjunction" });

  return {
    /** "Camille, Hugo and Léa" / "Camille, Hugo et Léa". */
    list: (items: string[]) => list.format(items),
    /** "4.5" / "4,5". */
    rating: (n: number) => rating.format(n),
    /** "350 m", "12 km". */
    distance: (meters: number) => (meters < 1000 ? `${Math.round(meters / 10) * 10} m` : `${distance.format(meters / 1000)} km`),
  };
}

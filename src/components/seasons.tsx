// Seasons: places only worth going to at one time of year (Christmas markets, ice rinks, beaches…).
// A colour and an icon each (paths from Lucide, ISC license).

import type { CSSProperties } from "react";
import { SEASONS, type Season } from "../lib/api";
import type { StringKey } from "../lib/i18n";

export { SEASONS };

export const SEASON_COLORS: Record<Season, string> = {
  christmas: "#c92a2a",
  winter: "#1971c2",
  spring: "#66a80f",
  summer: "#f08c00",
  autumn: "#d9480f",
};

const PATHS: Record<Season, string> = {
  // gift
  christmas:
    '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13"/><path d="M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7"/><path d="M7.5 8a2.5 2.5 0 0 1 0-5A4.8 8 0 0 1 12 8a4.8 8 0 0 1 4.5-5 2.5 2.5 0 0 1 0 5"/>',
  // snowflake
  winter: '<path d="M2 12h20"/><path d="M12 2v20"/><path d="m20 16-4-4 4-4"/><path d="m4 8 4 4-4 4"/><path d="m16 4-4 4-4-4"/><path d="m8 20 4-4 4 4"/>',
  // flower
  spring:
    '<circle cx="12" cy="12" r="3"/><path d="M12 16.5A4.5 4.5 0 1 1 7.5 12 4.5 4.5 0 1 1 12 7.5a4.5 4.5 0 1 1 4.5 4.5 4.5 4.5 0 1 1-4.5 4.5"/><path d="M12 7.5V9"/><path d="M7.5 12H9"/><path d="M16.5 12H15"/><path d="M12 16.5V15"/><path d="m8 8 1.88 1.88"/><path d="M14.12 9.88 16 8"/><path d="m8 16 1.88-1.88"/><path d="M14.12 14.12 16 16"/>',
  // sun
  summer:
    '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',
  // leaf
  autumn: '<path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10Z"/><path d="M2 21c0-3 1.85-5.36 5.08-6C9.5 14.52 12 13 13 12"/>',
};

export const seasonLabel = (s: Season): StringKey => `season_${s}` as StringKey;

export const isSeason = (s: unknown): s is Season => SEASONS.includes(s as Season);

export function SeasonIcon({ season, size = 16 }: { season: Season; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: PATHS[season] }}
    />
  );
}

/** "Christmas", "Summer"… with its icon in the season's colour: a seasonal place's tag. */
export function SeasonTag({ season, label }: { season: Season; label: string }) {
  return (
    <span className="season-tag" style={{ "--c": SEASON_COLORS[season] } as CSSProperties}>
      <SeasonIcon season={season} size={12} />
      {label}
    </span>
  );
}

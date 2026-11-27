// The public page's sidebar, place list and search: the app's (Sidebar, PlacePanel, SearchDialog)
// without anything that needs an account. No personal lists, no "recently added", and search only
// looks through the places already on the page (address search calls Google, for members only).

import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { Category, PublicPlace, Season } from "../lib/api";
import { distance, type MapApi } from "../lib/app";
import type { StringKey } from "../lib/i18n";
import { useSettings } from "../lib/settings";
import { CATEGORIES, CATEGORY_COLORS, CategoryBadge, CategoryIcon, categoryLabel, categoryName } from "./categories";
import { SEASONS, SEASON_COLORS, SeasonIcon, seasonLabel } from "./seasons";
import { MapIcon, MapPin, PanelLeft, Search, Star, Lock, X } from "./icons";
import { inBounds } from "./PlacePanel";
import { PRICES, PriceTag, priceLabel, priceSymbol } from "./Price";
import { ResizeHandle } from "./Sidebar";
import { Stars } from "./Stars";

/** The public lists: everything, 4 stars and up, private places. */
export type PublicList = "all" | "top" | "private";

export function publicMatches(p: PublicPlace, category: Category | null, list: PublicList, season: Season | null = null): boolean {
  if (category && p.category !== category) return false;
  if (season && p.season !== season) return false;
  if (list === "top") return (p.rating ?? 0) >= 4;
  if (list === "private") return p.restricted;
  return true;
}

export const publicListLabel = (list: PublicList): StringKey => (list === "top" ? "topRated" : list === "private" ? "privatePlaces" : "allPlaces");

interface Filters {
  places: PublicPlace[];
  list: PublicList;
  category: Category | null;
  season: Season | null;
  onList: (list: PublicList) => void;
  onCategory: (category: Category | null) => void;
  onSeason: (season: Season | null) => void;
}

/** The app's sidebar, public: the lists, the categories and the seasons, with their counts. */
export function PublicSidebar({ places, list, category, season, onList, onCategory, onSeason, onToggle, onSearch }: Filters & { onToggle: () => void; onSearch: () => void }) {
  const { t, f, settings } = useSettings();
  const lists: { id: PublicList; icon: ReactNode }[] = [
    { id: "all", icon: <MapIcon /> },
    { id: "top", icon: <Star /> },
    { id: "private", icon: <Lock /> },
  ];
  return (
    <aside className="sidebar" style={{ "--sidebar-w": `${settings.sidebarWidth}px` } as CSSProperties}>
      <ResizeHandle />
      <div className="sidebar-top">
        <button className="icon-button" title={`${t("toggleSidebar")} (Ctrl+B)`} aria-label={t("toggleSidebar")} onClick={onToggle}>
          <PanelLeft />
        </button>
        <div className="toolbar-spacer" />
        <button className="icon-button" title={`${t("search")} (Ctrl+K)`} aria-label={t("search")} onClick={onSearch}>
          <Search />
        </button>
      </div>

      <nav className="sidebar-nav">
        {lists.map((l) => (
          <button
            key={l.id}
            className={`sidebar-row${list === l.id && !category && !season ? " active" : ""}`}
            onClick={() => {
              onList(l.id);
              onCategory(null);
              onSeason(null);
            }}
          >
            {l.icon}
            <span className="row-label">{t(publicListLabel(l.id))}</span>
            <span className="row-meta">{f.number(places.filter((p) => publicMatches(p, null, l.id)).length)}</span>
          </button>
        ))}
      </nav>

      <div className="sidebar-scroll">
        <div className="sidebar-group">
          <div className="sidebar-group-title">{t("categories")}</div>
          {CATEGORIES.map((c) => {
            const n = places.filter((p) => publicMatches(p, c, list, season)).length;
            return (
              <button
                key={c}
                className={`sidebar-row${category === c ? " active" : ""}${n === 0 ? " empty" : ""}`}
                onClick={() => onCategory(category === c ? null : c)}
                style={{ "--c": CATEGORY_COLORS[c] } as CSSProperties}
              >
                <span className="category-icon-tinted">
                  <CategoryIcon category={c} />
                </span>
                <span className="row-label">{t(categoryLabel(c))}</span>
                <span className="row-meta">{n ? f.number(n) : ""}</span>
              </button>
            );
          })}
        </div>
        <div className="sidebar-group">
          <div className="sidebar-group-title">{t("seasons")}</div>
          {SEASONS.map((s) => {
            const n = places.filter((p) => publicMatches(p, category, list, s)).length;
            return (
              <button
                key={s}
                className={`sidebar-row${season === s ? " active" : ""}${n === 0 ? " empty" : ""}`}
                onClick={() => onSeason(season === s ? null : s)}
                style={{ "--c": SEASON_COLORS[s] } as CSSProperties}
              >
                <span className="category-icon-tinted">
                  <SeasonIcon season={s} />
                </span>
                <span className="row-label">{t(seasonLabel(s))}</span>
                <span className="row-meta">{n ? f.number(n) : ""}</span>
              </button>
            );
          })}
        </div>
      </div>
    </aside>
  );
}

type Sort = "rating" | "name" | "distance";

/** The app's place list, public: in view or everywhere, sorted, filtered by price. */
export function PublicPlaceList({ places, loading, title, map, onOpen, onClose }: { places: PublicPlace[]; loading: boolean; title: string; map: MapApi | null; onOpen: (p: PublicPlace) => void; onClose: () => void }) {
  const { t, f } = useSettings();
  const [search, setSearch] = useState("");
  const [inView, setInView] = useState(true);
  const [sort, setSort] = useState<Sort>("rating");
  const [prices, setPrices] = useState<number[]>([]);
  const [, setTick] = useState(0);

  // Refilter when the map moves (in view, distance to the centre).
  useEffect(() => map?.onMove(() => setTick((n) => n + 1)), [map]);

  const q = search.trim().toLowerCase();
  const bounds = inView ? map?.bounds() : null;
  const center = map?.center();
  const shown = places
    .filter((p) => !q || p.name.toLowerCase().includes(q) || p.address.toLowerCase().includes(q))
    .filter((p) => !bounds || inBounds(p, bounds))
    .filter((p) => prices.length === 0 || (p.price !== null && prices.includes(p.price)));
  const anyPriced = places.some((p) => p.price !== null);
  const sorted = [...shown].sort((a, b) => {
    if (sort === "name") return a.name.localeCompare(b.name, f.locale);
    if (sort === "distance" && center) return distance(a, center) - distance(b, center);
    return (b.rating ?? -1) - (a.rating ?? -1) || b.ratings.length - a.ratings.length;
  });

  return (
    <aside className="panel place-panel">
      <div className="panel-header">
        <span className="panel-label">{title}</span>
        <span className="panel-count">{f.number(shown.length)}</span>
        <div className="toolbar-spacer" />
        <button className="icon-button" aria-label={t("close")} title={`${t("close")} (.)`} onClick={onClose}>
          <X />
        </button>
      </div>
      <div className="panel-tools">
        <div className="search-field small">
          <Search size={13} />
          <input className="text-field" placeholder={t("search")} value={search} onChange={(e) => setSearch(e.target.value)} aria-label={t("search")} />
        </div>
        <div className="panel-tools-row">
          <div className="segmented">
            <button className={inView ? "active" : ""} onClick={() => setInView(true)}>
              {t("inView")}
            </button>
            <button className={!inView ? "active" : ""} onClick={() => setInView(false)}>
              {t("everywhere")}
            </button>
          </div>
          <select className="small-select" value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="Sort">
            <option value="rating">{t("sortRating")}</option>
            <option value="name">{t("sortName")}</option>
            <option value="distance">{t("sortDistance")}</option>
          </select>
        </div>
        {(anyPriced || prices.length > 0) && (
          <div className="price-filter" role="group" aria-label={t("price")}>
            {PRICES.map((level) => {
              const on = prices.includes(level);
              return (
                <button
                  key={level}
                  className={`price-option${on ? " active" : ""}`}
                  aria-pressed={on}
                  title={t(priceLabel(level))}
                  onClick={() => setPrices(on ? prices.filter((x) => x !== level) : [...prices, level].sort())}
                >
                  {priceSymbol(level)}
                </button>
              );
            })}
          </div>
        )}
      </div>
      <div className="panel-body place-list">
        {loading ? (
          <div className="skeleton" style={{ height: 240, marginTop: 12 }} />
        ) : sorted.length === 0 ? (
          <div className="panel-empty">
            <MapPin size={28} />
            <span className="muted small">{t("noPlacesHere")}</span>
            {inView && (
              <button className="link-button" onClick={() => setInView(false)}>
                {t("everywhere")}
              </button>
            )}
          </div>
        ) : (
          sorted.map((p) => (
            <button key={p.id} className="place-row" onClick={() => onOpen(p)}>
              <CategoryBadge category={p.category} size={30} />
              <span className="place-row-text">
                <span className="place-row-name">
                  {p.name}
                  {p.restricted && <Lock size={11} />}
                </span>
                <span className="place-row-meta">
                  {p.rating !== null ? (
                    <>
                      <Stars value={p.rating} size={11} />
                      <span>{f.rating(p.rating)}</span>
                    </>
                  ) : (
                    <span>{t(categoryName(p.category))}</span>
                  )}
                  {p.price !== null && (
                    <span>
                      · <PriceTag level={p.price} />
                    </span>
                  )}
                  {p.season && (
                    <span className="place-row-season" title={t(seasonLabel(p.season))} style={{ "--c": SEASON_COLORS[p.season] } as CSSProperties}>
                      · <SeasonIcon season={p.season} size={11} />
                    </span>
                  )}
                  {p.address && <span className="place-row-address">· {p.address}</span>}
                </span>
              </span>
              {sort === "distance" && center && <span className="place-row-distance">{f.distance(distance(p, center))}</span>}
            </button>
          ))
        )}
      </div>
    </aside>
  );
}

interface Result {
  key: string;
  section: StringKey;
  title: string;
  extra?: string;
  icon: ReactNode;
  run: () => void;
}

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Ctrl+K / "/": the app's palette, public. Places, lists, categories and seasons only: nothing leaves the page. */
export function PublicSearch({ places, onOpen, onList, onCategory, onSeason, onClose }: Omit<Filters, "list" | "category" | "season"> & { onOpen: (p: PublicPlace) => void; onClose: () => void }) {
  const { t, f } = useSettings();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const q = norm(query.trim());

  const results = useMemo(() => {
    const keep = (title: string) => !q || norm(title).includes(q);
    const done = (fn: () => void) => () => {
      onClose();
      fn();
    };
    const out: Result[] = [];
    const matching = places.filter((p) => keep(p.name) || (q && (norm(p.address).includes(q) || keep(t(categoryLabel(p.category))))));
    for (const p of matching.slice(0, q ? 20 : 8)) {
      out.push({
        key: `place:${p.id}`,
        section: "places",
        title: p.name,
        extra: p.rating !== null ? `★ ${f.rating(p.rating)}` : p.address,
        icon: <CategoryBadge category={p.category} size={22} />,
        run: done(() => onOpen(p)),
      });
    }
    if (q) {
      const lists: [PublicList, ReactNode][] = [
        ["all", <MapIcon size={16} />],
        ["top", <Star size={16} />],
        ["private", <Lock size={16} />],
      ];
      for (const [list, icon] of lists) {
        if (keep(t(publicListLabel(list)))) {
          out.push({ key: `list:${list}`, section: "pages", title: t(publicListLabel(list)), icon, run: done(() => (onList(list), onCategory(null), onSeason(null))) });
        }
      }
      for (const c of CATEGORIES.filter((c) => keep(t(categoryLabel(c))))) {
        out.push({ key: `cat:${c}`, section: "categories", title: t(categoryLabel(c)), icon: <CategoryIcon category={c} />, run: done(() => onCategory(c)) });
      }
      for (const s of SEASONS.filter((s) => keep(t(seasonLabel(s))))) {
        out.push({ key: `season:${s}`, section: "seasons", title: t(seasonLabel(s)), icon: <SeasonIcon season={s} />, run: done(() => onSeason(s)) });
      }
    }
    return out;
  }, [q, places, t, f, onOpen, onList, onCategory, onSeason, onClose]);

  useEffect(() => setActive(0), [q]);
  useEffect(() => {
    listRef.current?.querySelector(".search-result.active")?.scrollIntoView({ block: "nearest" });
  }, [active]);

  let lastSection: StringKey | null = null;
  return (
    <div className="dialog-backdrop search-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="search-dialog" role="dialog" aria-label={t("search")}>
        <div className="search-input-row">
          <Search size={18} />
          <input
            autoFocus
            value={query}
            placeholder={t("publicSearchPlaceholder")}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") onClose();
              else if (e.key === "ArrowDown") setActive((i) => Math.min(results.length - 1, i + 1));
              else if (e.key === "ArrowUp") setActive((i) => Math.max(0, i - 1));
              else if (e.key === "Enter" && results[active]) results[active].run();
              else return;
              e.preventDefault();
              e.stopPropagation();
            }}
          />
        </div>
        <div className="search-results" ref={listRef}>
          {results.length === 0 && <p className="search-empty">{t("noResults")}</p>}
          {results.map((r, i) => {
            const header = r.section !== lastSection ? <div className="search-section">{t(r.section)}</div> : null;
            lastSection = r.section;
            return (
              <div key={r.key}>
                {header}
                <button className={`search-result${i === active ? " active" : ""}`} onMouseEnter={() => setActive(i)} onClick={r.run}>
                  <span className="search-result-icon">{r.icon}</span>
                  <span className="search-result-text">
                    <span className="search-result-title">{r.title}</span>
                  </span>
                  {r.extra && <span className="search-result-when">{r.extra}</span>}
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

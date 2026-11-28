import { useRef, type CSSProperties, type ReactNode } from "react";
import { useApp, matches, type ListFilter } from "../lib/app";
import { useSettings } from "../lib/settings";
import { CATEGORIES, CATEGORY_COLORS, CategoryIcon, categoryLabel } from "./categories";
import { SEASONS, SEASON_COLORS, SeasonIcon, seasonLabel } from "./seasons";
import { Bookmark, MapIcon, PanelLeft, Search, Shield, Smile, Star, UserIcon } from "./icons";

const MIN_W = 200;
const MAX_W = 480;
const DEFAULT_W = 248;

/** Same layout as Calendar's and Notes' sidebars: toggle and search on top, then the lists. */
export function Sidebar() {
  const { t, f, settings } = useSettings();
  const { me, places, category, season, list, query, navigate, toggleSidebar, openSearch, openPlace, route, map } = useApp();
  const onMap = route.name === "map";
  /** Filters apply to the map: they bring you back to it from the to-do page. */
  const filter = (patch: Record<string, string | undefined>) => {
    const next = Object.entries({ ...query, ...patch }).filter((e): e is [string, string] => e[1] !== undefined);
    navigate({ name: "map" }, Object.fromEntries(next));
  };
  const todo = (places ?? []).filter((p) => p.savedAt && p.myRating === null).length;
  const all = places ?? [];
  const count = (l: ListFilter) => all.filter((p) => matches(p, me, null, l)).length;
  const lists: { id: ListFilter; label: string; icon: ReactNode }[] = [
    { id: "all", label: t("allPlaces"), icon: <MapIcon /> },
    { id: "mine", label: t("myPlaces"), icon: <UserIcon /> },
    { id: "unrated", label: t("toTry"), icon: <Smile /> },
    { id: "top", label: t("topRated"), icon: <Star /> },
  ];
  const recent = all.slice(0, 8);

  return (
    <aside className="sidebar" style={{ "--sidebar-w": `${settings.sidebarWidth}px` } as CSSProperties}>
      <ResizeHandle />
      <div className="sidebar-top">
        <button className="icon-button" title={`${t("toggleSidebar")} (Ctrl+B)`} aria-label={t("toggleSidebar")} onClick={toggleSidebar}>
          <PanelLeft />
        </button>
        <div className="toolbar-spacer" />
        <button className="icon-button" title={`${t("search")} (Ctrl+K)`} aria-label={t("search")} onClick={openSearch}>
          <Search />
        </button>
      </div>

      <nav className="sidebar-nav">
        <button className={`sidebar-row${route.name === "saved" ? " active" : ""}`} onClick={() => navigate({ name: "saved" }, {})}>
          <Bookmark />
          <span className="row-label">{t("toDo")}</span>
          <span className="row-meta">{todo ? f.number(todo) : ""}</span>
        </button>
        {me.role === "admin" && (
          <button className={`sidebar-row${route.name === "admin" ? " active" : ""}`} onClick={() => navigate({ name: "admin" }, {})}>
            <Shield />
            <span className="row-label">{t("moderation")}</span>
          </button>
        )}
        <div className="sidebar-separator" />
        {lists.map((l) => (
          <button
            key={l.id}
            className={`sidebar-row${onMap && list === l.id && !category && !season ? " active" : ""}`}
            onClick={() => filter({ filter: l.id === "all" ? undefined : l.id, category: undefined, season: undefined })}
          >
            {l.icon}
            <span className="row-label">{l.label}</span>
            <span className="row-meta">{places ? f.number(count(l.id)) : ""}</span>
          </button>
        ))}
      </nav>

      {/* Only the lists scroll; the header and pages stay put. */}
      <div className="sidebar-scroll">
        <div className="sidebar-group">
          <div className="sidebar-group-title">{t("categories")}</div>
          {CATEGORIES.map((c) => {
            const n = all.filter((p) => matches(p, me, c, list, season)).length;
            return (
              <button
                key={c}
                className={`sidebar-row${onMap && category === c ? " active" : ""}${n === 0 ? " empty" : ""}`}
                onClick={() => filter({ category: onMap && category === c ? undefined : c })}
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
        {/* Places only worth going to at one time of year: Christmas markets, ice rinks, beaches… */}
        <div className="sidebar-group">
          <div className="sidebar-group-title">{t("seasons")}</div>
          {SEASONS.map((s) => {
            const n = all.filter((p) => matches(p, me, category, list, s)).length;
            return (
              <button
                key={s}
                className={`sidebar-row${onMap && season === s ? " active" : ""}${n === 0 ? " empty" : ""}`}
                onClick={() => filter({ season: onMap && season === s ? undefined : s })}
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
        {recent.length > 0 && (
          <div className="sidebar-group">
            <div className="sidebar-group-title">{t("recentPlaces")}</div>
            {recent.map((p) => (
              <button
                key={p.id}
                className={`sidebar-row${route.place === p.id ? " active" : ""}`}
                title={p.name}
                onClick={() => {
                  openPlace(p.id);
                  map?.flyTo(p.lng, p.lat);
                }}
              >
                <span className="project-dot" style={{ "--c": CATEGORY_COLORS[p.category] } as CSSProperties} />
                <span className="row-label">{p.name}</span>
                <span className="row-meta">{p.rating !== null ? `★ ${f.rating(p.rating)}` : ""}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </aside>
  );
}

/** Drag the right edge to resize; double-click to reset. */
export function ResizeHandle() {
  const { update } = useSettings();
  const drag = useRef<{ x: number; w: number; aside: HTMLElement } | null>(null);
  const clamp = (w: number) => Math.round(Math.min(MAX_W, Math.max(MIN_W, w)));
  return (
    <div
      className="sidebar-resize"
      role="separator"
      aria-orientation="vertical"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        const aside = e.currentTarget.parentElement!;
        drag.current = { x: e.clientX, w: aside.getBoundingClientRect().width, aside };
        e.currentTarget.setPointerCapture(e.pointerId);
        document.documentElement.classList.add("resizing-sidebar");
        e.preventDefault();
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (d) d.aside.style.setProperty("--sidebar-w", `${clamp(d.w + e.clientX - d.x)}px`);
      }}
      onPointerUp={(e) => {
        const d = drag.current;
        if (!d) return;
        drag.current = null;
        document.documentElement.classList.remove("resizing-sidebar");
        update({ sidebarWidth: clamp(d.w + e.clientX - d.x) });
      }}
      onDoubleClick={() => update({ sidebarWidth: DEFAULT_W })}
    />
  );
}

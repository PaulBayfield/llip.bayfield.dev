// Ctrl+K / "/": the same command palette as Calendar's and Notes'. Jumps to a place, an address
// (with the option to add it), a category, or a settings page.

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, canContribute, newGeoSession, query as qs, resolveGeo, type GeoResult } from "../lib/api";
import { useToast } from "./common";
import { useApp, type SettingsPage } from "../lib/app";
import { useSettings } from "../lib/settings";
import type { StringKey } from "../lib/i18n";
import { CATEGORIES, CategoryBadge, CategoryIcon, categoryLabel } from "./categories";
import { SEASONS, SeasonIcon, seasonLabel } from "./seasons";
import { Bookmark, Clock, Gear, MapIcon, MapPin, Plus, Search, Shield, Users } from "./icons";

interface Result {
  key: string;
  section: StringKey;
  title: string;
  extra?: string;
  icon: ReactNode;
  run: () => void;
}

const SETTINGS: { id: SettingsPage; label: StringKey }[] = [
  { id: "profile", label: "profile" },
  { id: "preferences", label: "preferences" },
  { id: "security", label: "security" },
  { id: "assistant", label: "assistant" },
  { id: "data", label: "data" },
  { id: "shortcuts", label: "shortcuts" },
  { id: "about", label: "about" },
];

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export function SearchDialog({ onClose }: { onClose: () => void }) {
  const { t, f, lang } = useSettings();
  const { me, places, openPlace, openSettings, setQuery: setFilters, map, startDraft, server, navigate } = useApp();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [addresses, setAddresses] = useState<GeoResult[]>([]);
  const session = useRef(newGeoSession());
  const toast = useToast();
  /** A picked address with its position (Google suggestions are looked up first). */
  const located = (a: GeoResult, then: (l: Awaited<ReturnType<typeof resolveGeo>>) => void) => () =>
    void resolveGeo(a, lang, session.current).then(then, (e: Error) => toast(e.message, "error"));
  const listRef = useRef<HTMLDivElement>(null);
  const q = norm(query.trim());

  // Addresses from the geocoder, after a short pause in typing.
  useEffect(() => {
    const text = query.trim();
    if (text.length < 3 || (server && server.geocoder === null)) return setAddresses([]);
    let live = true;
    const timer = window.setTimeout(() => {
      const c = map?.center();
      api<GeoResult[]>(`/app/geocode${qs({ q: text, lat: c?.lat.toFixed(4), lng: c?.lng.toFixed(4), lang, session: session.current })}`).then(
        (r) => live && setAddresses(r.slice(0, 5)),
        () => live && setAddresses([]),
      );
    }, 300);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [query, map, lang, server?.geocoder]);

  const results = useMemo(() => {
    const keep = (title: string) => !q || norm(title).includes(q);
    const done = (fn: () => void) => () => {
      onClose();
      fn();
    };
    const out: Result[] = [];
    const matching = (places ?? []).filter((p) => keep(p.name) || (q && (norm(p.address).includes(q) || keep(t(categoryLabel(p.category))))));
    const pages: [StringKey, ReactNode, () => void][] = [
      ["map", <MapIcon size={16} />, () => navigate({ name: "map" })],
      ["toDo", <Bookmark size={16} />, () => navigate({ name: "saved" }, {})],
      ...(me.role === "admin"
        ? ([
            ["moderation", <Shield size={16} />, () => navigate({ name: "admin" }, {})],
            ["users", <Users size={16} />, () => navigate({ name: "admin" }, { tab: "users" })],
            ["activityLog", <Clock size={16} />, () => navigate({ name: "admin" }, { tab: "log" })],
          ] as [StringKey, ReactNode, () => void][])
        : []),
    ];
    if (q) for (const [label, icon, run] of pages) if (keep(t(label))) out.push({ key: `page:${label}`, section: "pages", title: t(label), icon, run: done(run) });
    for (const p of matching.slice(0, q ? 20 : 8)) {
      out.push({
        key: `place:${p.id}`,
        section: "places",
        title: p.name,
        extra: p.rating !== null ? `★ ${f.rating(p.rating)}` : p.address,
        icon: <CategoryBadge category={p.category} size={22} />,
        run: done(() => {
          openPlace(p.id);
          map?.flyTo(p.lng, p.lat);
        }),
      });
    }
    if (q) {
      for (const c of CATEGORIES.filter((c) => keep(t(categoryLabel(c))))) {
        out.push({ key: `cat:${c}`, section: "categories", title: t(categoryLabel(c)), icon: <CategoryIcon category={c} />, run: done(() => setFilters({ category: c })) });
      }
      for (const s of SEASONS.filter((s) => keep(t(seasonLabel(s))))) {
        out.push({ key: `season:${s}`, section: "seasons", title: t(seasonLabel(s)), icon: <SeasonIcon season={s} />, run: done(() => setFilters({ season: s })) });
      }
      for (const [i, a] of addresses.entries()) {
        out.push({
          key: `addr:${i}:${a.placeId ?? `${a.lat},${a.lng}`}`,
          section: "addresses",
          title: a.name,
          extra: a.address,
          icon: <MapPin size={16} />,
          run: done(located(a, (l) => map?.flyTo(l.lng, l.lat, l.poi ? 17 : 13))),
        });
      }
      if (addresses[0] && canContribute(me)) {
        const a = addresses[0];
        out.push({
          key: "add",
          section: "addresses",
          title: `${t("addPlace")}: ${a.name}`,
          icon: <Plus size={16} />,
          run: done(
            located(a, (l) => {
              startDraft({ name: l.poi ? l.name : "", address: l.address, lat: l.lat, lng: l.lng, category: l.category ?? "other", url: l.url ?? "", price: l.price ?? null });
              map?.flyTo(l.lng, l.lat, 16);
            }),
          ),
        });
      }
      for (const s of SETTINGS.filter((s) => keep(t(s.label)))) {
        out.push({ key: `settings:${s.id}`, section: "settings", title: t(s.label), icon: <Gear size={16} />, run: done(() => openSettings(s.id)) });
      }
    }
    return out;
  }, [q, me, places, addresses, t, f, openPlace, openSettings, setFilters, map, startDraft, onClose, navigate, lang, toast]);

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
            placeholder={t("searchPlaceholder")}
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

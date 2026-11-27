// The public page (/public): the map, read-only, for anyone without signing in, laid out like the app
// (sidebar, map, side panel). Anonymous: each place shows its ratings, but no comments and no names
// (see server/src/public.ts).

import { useCallback, useEffect, useMemo, useState } from "react";
import type { AuthConfig, Category, PublicPlace, Season } from "../lib/api";
import { densest, type MapApi } from "../lib/app";
import { MOBILE_QUERY, useApi, useMediaQuery } from "../lib/hooks";
import type { Route } from "../lib/router";
import { useSettings } from "../lib/settings";
import { MapView } from "./MapView";
import { PlacePopover } from "./PlacePopover";
import { RatingSummary, RestrictedNotice, prettyUrl } from "./PlacePanel";
import { PriceTag } from "./Price";
import { Stars } from "./Stars";
import { CategoryBadge, categoryLabel, categoryName } from "./categories";
import { SeasonTag, seasonLabel } from "./seasons";
import { CopyButton } from "./common";
import { ExternalLink, Info, LinkIcon, Lock, MapPin, Navigation, PanelLeft, PanelRight, Shield, Sparkles, X } from "./icons";
import { PublicPlaceList, PublicSearch, PublicSidebar, publicListLabel, publicMatches, type PublicList } from "./PublicNav";

/** Set once a visitor closed the welcome panel: it then stays closed on their next visits. */
const ABOUT_SEEN_KEY = "llip.publicAboutSeen";

function aboutSeen() {
  try {
    return localStorage.getItem(ABOUT_SEEN_KEY) === "1";
  } catch {
    return false;
  }
}

export function PublicPage({ place: selected, navigate }: { place?: string; navigate: (route: Route) => void }) {
  const { t, settings, update } = useSettings();
  const req = useApi<PublicPlace[]>("/public/places");
  const config = useApi<AuthConfig>("/auth/config").data;
  const mobile = useMediaQuery(MOBILE_QUERY);
  const [map, setMap] = useState<MapApi | null>(null);
  // The welcome panel: open on a first visit, unless a shared link points at a place.
  const [about, setAbout] = useState(() => !selected && !aboutSeen());
  const [list, setList] = useState<PublicList>("all");
  const [category, setCategory] = useState<Category | null>(null);
  const [season, setSeason] = useState<Season | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  // On phones the sidebar is a drawer and the list a sheet, both closed at first (as in the app).
  const [drawer, setDrawer] = useState(false);
  const [mobilePanel, setMobilePanel] = useState(false);
  const all = useMemo(() => req.data ?? [], [req.data]);
  const visible = useMemo(() => all.filter((p) => publicMatches(p, category, list, season)), [all, category, list, season]);
  const closeAbout = () => {
    setAbout(false);
    try {
      localStorage.setItem(ABOUT_SEEN_KEY, "1");
    } catch {
      // Not critical: it opens again next time.
    }
  };
  const open = useCallback((id: string | null) => navigate(id ? { name: "public", place: id } : { name: "public" }), [navigate]);
  const openPlace = useCallback(
    (p: PublicPlace) => {
      closeAbout();
      setDrawer(false);
      open(p.id);
      map?.flyTo(p.lng, p.lat);
    },
    [map, open],
  );
  const pickList = useCallback((l: PublicList) => (setList(l), setDrawer(false)), []);
  const pickCategory = useCallback((c: Category | null) => (setCategory(c), setDrawer(false)), []);
  const pickSeason = useCallback((s: Season | null) => (setSeason(s), setDrawer(false)), []);

  const sidebarVisible = mobile ? drawer : settings.sidebar;
  const panelVisible = mobile ? mobilePanel : settings.panel;
  const toggleSidebar = () => (mobile ? setDrawer((d) => !d) : update({ sidebar: !settings.sidebar }));
  const togglePanel = () => (mobile ? setMobilePanel((p) => !p) : update({ panel: !settings.panel }));

  // On opening: the busiest area, or the place a shared link points at.
  const [centered, setCentered] = useState(false);
  useEffect(() => {
    if (centered || !map || !req.data) return;
    setCentered(true);
    const target = selected ? req.data.find((p) => p.id === selected) : undefined;
    if (target) map.flyTo(target.lng, target.lat);
    else map.fitPlaces(densest(req.data), false);
  }, [centered, map, req.data, selected]);

  useEffect(() => {
    document.title = `${t("appName")} · ${t("map")}`;
  }, [t]);

  // The app's keys: search, sidebar, side panel, Escape.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const inField = !!(e.target as HTMLElement).closest?.("input, textarea, select, [contenteditable]");
      const ctrl = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (ctrl && !e.altKey && k === "k") {
        e.preventDefault();
        setSearchOpen(true);
        return;
      }
      if (ctrl && !e.altKey && !e.shiftKey && (k === "b" || k === "\\")) {
        e.preventDefault();
        toggleSidebar();
        return;
      }
      if (ctrl && !e.altKey && k === ".") {
        e.preventDefault();
        togglePanel();
        return;
      }
      if (k === "escape" && !searchOpen) {
        if (mobile && (drawer || mobilePanel)) {
          setDrawer(false);
          setMobilePanel(false);
        } else if (selected) open(null);
        else if (about) closeAbout();
        return;
      }
      if (ctrl || e.altKey || inField || searchOpen) return;
      if (k === "/") setSearchOpen(true);
      else if (k === "\\") toggleSidebar();
      else if (k === ".") togglePanel();
      else if (k === "f") map?.fitPlaces(visible);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (req.error) {
    return (
      <div className="signin">
        <div className="signin-card">
          <img className="signin-logo" src="/favicon.svg" alt="" />
          <h1>{t("appName")}</h1>
          <p className="muted">{t("publicClosed")}</p>
          <a className="primary-button large" href="/">
            {t("signIn")}
          </a>
        </div>
      </div>
    );
  }

  const current = selected ? all.find((p) => p.id === selected) : undefined;
  const title = category ? t(categoryLabel(category)) : season ? t(seasonLabel(season)) : list === "all" ? t("appName") : t(publicListLabel(list));

  return (
    <div className="app">
      {sidebarVisible && (
        <>
          {mobile && <div className="sidebar-backdrop" onClick={() => setDrawer(false)} />}
          <PublicSidebar places={all} list={list} category={category} season={season} onList={pickList} onCategory={pickCategory} onSeason={pickSeason} onToggle={toggleSidebar} onSearch={() => setSearchOpen(true)} />
        </>
      )}
      <main className="main">
        <header className="toolbar">
          {!sidebarVisible && (
            <button className="icon-button" title={`${t("toggleSidebar")} (Ctrl+B)`} aria-label={t("toggleSidebar")} onClick={toggleSidebar}>
              <PanelLeft />
            </button>
          )}
          <img className="public-logo" src="/favicon.svg" alt="" />
          <h1 className="toolbar-title">{title}</h1>
          {!req.data && <span className="spinner" aria-label={t("loading")} />}
          <div className="toolbar-spacer" />
          <button
            className={`icon-button${about ? " active" : ""}`}
            title={t("publicAbout")}
            aria-label={t("publicAbout")}
            aria-pressed={about}
            onClick={() => (about ? closeAbout() : setAbout(true))}
          >
            <Info />
          </button>
          <a className="text-button" href="/">
            {t("signIn")}
          </a>
          <button
            className={`icon-button panel-toggle${panelVisible ? " active" : ""}`}
            title={`${t("togglePanel")} (.)`}
            aria-label={t("togglePanel")}
            aria-pressed={panelVisible}
            onClick={togglePanel}
          >
            <PanelRight />
          </button>
        </header>
        <div className="content map-content">
          <MapView
            places={visible}
            selected={selected ?? null}
            onSelect={(id) => {
              if (id) closeAbout();
              open(id);
            }}
            draft={null}
            onDraftMove={() => {}}
            onContextMenu={() => {}}
            onReady={setMap}
            closeOnEmptyClick
          />
          {about && <AboutPanel places={all} onClose={closeAbout} mcpUrl={config?.publicMcp ? `${location.origin}/api/public/mcp` : null} />}
        </div>
      </main>
      {panelVisible && (
        <PublicPlaceList
          places={visible}
          loading={!req.data}
          title={category ? t(categoryLabel(category)) : season ? t(seasonLabel(season)) : t(publicListLabel(list))}
          map={map}
          onOpen={(p) => {
            if (mobile) setMobilePanel(false);
            openPlace(p);
          }}
          onClose={togglePanel}
        />
      )}
      {current && (
        <PlacePopover lng={current.lng} lat={current.lat} onClose={() => open(null)} map={map}>
          <PublicPlaceDetails key={current.id} place={current} map={map} onClose={() => open(null)} />
        </PlacePopover>
      )}
      {searchOpen && <PublicSearch places={all} onOpen={openPlace} onList={pickList} onCategory={pickCategory} onSeason={pickSeason} onClose={() => setSearchOpen(false)} />}
    </div>
  );
}

/** The welcome panel: what Llip is, why only members rate, private places and the assistant. Short enough to read without scrolling. */
function AboutPanel({ places, onClose, mcpUrl }: { places: PublicPlace[]; onClose: () => void; mcpUrl: string | null }) {
  const { t, f } = useSettings();
  const ratings = places.flatMap((p) => p.ratings);
  const average = ratings.length ? ratings.reduce((a, b) => a + b, 0) / ratings.length : null;
  const restricted = places.filter((p) => p.restricted).length;
  return (
    <aside className="public-about" aria-label={t("publicAbout")}>
      <div className="popover-header">
        <span className="panel-label">{t("publicAbout")}</span>
        <div className="toolbar-spacer" />
        <button className="icon-button" aria-label={t("close")} title={t("close")} onClick={onClose}>
          <X />
        </button>
      </div>
      <div className="public-about-body">
        <div>
          <h2 className="public-about-title">{t("publicWelcome")}</h2>
          <p>{t("publicIntro")}</p>
          {places.length > 0 && (
            <div className="public-stats">
              <span>
                <strong>{places.length}</strong> {t("publicStatPlaces")}
              </span>
              <span>
                <strong>{ratings.length}</strong> {t("publicStatRatings")}
              </span>
              {average !== null && (
                <span>
                  <strong>{f.rating(average)}</strong> {t("publicStatAverage")}
                </span>
              )}
            </div>
          )}
        </div>
        <ul className="public-points">
          <li>
            <Shield size={15} />
            <span>{t("publicGenuine")}</span>
          </li>
          <li>
            <Lock size={15} />
            <span>
              {t("publicRestricted")}
              {restricted > 0 && <span className="muted"> · {t("publicRestrictedOnMap", { n: restricted })}</span>}
            </span>
          </li>
          {mcpUrl && (
            <li>
              <Sparkles size={15} />
              <span>
                {t("publicAssistant")} <code className="public-mcp-url">{mcpUrl}</code>
              </span>
              <CopyButton text={mcpUrl} />
            </li>
          )}
        </ul>
        <div className="form-actions">
          <a className="text-button" href="/">
            {t("publicMember")}
          </a>
          <button className="primary-button" onClick={onClose}>
            {t("publicExplore")}
          </button>
        </div>
      </div>
    </aside>
  );
}

function PublicPlaceDetails({ place, map, onClose }: { place: PublicPlace; map: MapApi | null; onClose: () => void }) {
  const { t, f } = useSettings();
  return (
    <>
      <div className="popover-header">
        <span className="panel-label">{t(categoryName(place.category))}</span>
        <div className="toolbar-spacer" />
        <button className="icon-button" aria-label={t("close")} title={`${t("close")} (Esc)`} onClick={onClose}>
          <X />
        </button>
      </div>
      <div className="panel-body place-details">
        <section className="panel-section place-head">
          <div className="place-title">
            <button className="place-title-badge" onClick={() => map?.flyTo(place.lng, place.lat)} title={t("showOnMap")} aria-label={t("showOnMap")}>
              <CategoryBadge category={place.category} size={36} />
            </button>
            {place.url ? (
              <a className="place-title-name" href={place.url} target="_blank" rel="noreferrer noopener" title={t("openLink")}>
                <h2>{place.name}</h2>
              </a>
            ) : (
              <span className="place-title-name">
                <h2>{place.name}</h2>
              </span>
            )}
          </div>
          <div className="place-meta">
            <RatingSummary place={{ rating: place.rating, reviewCount: place.ratings.length }} />
            {place.price !== null && <PriceTag level={place.price} />}
            {place.season && <SeasonTag season={place.season} label={t(seasonLabel(place.season))} />}
          </div>
          {place.address && (
            <div className="place-line">
              <MapPin size={14} />
              <span>{place.address}</span>
            </div>
          )}
          {place.url && (
            <div className="place-line">
              <LinkIcon size={14} />
              <a href={place.url} target="_blank" rel="noreferrer noopener">
                {prettyUrl(place.url)}
              </a>
            </div>
          )}
          {place.restricted && <RestrictedNotice />}
          <div className="place-actions">
            <a className="text-button" href={`https://www.google.com/maps/dir/?api=1&destination=${place.lat},${place.lng}`} target="_blank" rel="noreferrer noopener">
              <Navigation size={14} />
              {t("directions")}
            </a>
            <a
              className="text-button"
              href={`https://www.openstreetmap.org/?mlat=${place.lat}&mlon=${place.lng}#map=18/${place.lat}/${place.lng}`}
              target="_blank"
              rel="noreferrer noopener"
            >
              <ExternalLink size={14} />
              {t("openInOsm")}
            </a>
          </div>
        </section>
        {place.ratings.length > 0 && (
          <section className="panel-section">
            <div className="panel-subtitle">{t("publicRatings")}</div>
            <div className="public-ratings">
              {place.ratings.map((r, i) => (
                <span key={i} className="public-rating">
                  <Stars value={r} size={12} />
                  <span className="rating-number">{f.rating(r)}</span>
                </span>
              ))}
            </div>
            <p className="small muted">{t("publicAnonymous")}</p>
          </section>
        )}
      </div>
    </>
  );
}

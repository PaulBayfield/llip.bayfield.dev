// The public page (/public): the map, read-only, for anyone without signing in. Anonymous: each
// place shows its ratings, but no comments and no names (see server/src/public.ts).

import { useEffect, useMemo, useState } from "react";
import type { Category, PublicPlace } from "../lib/api";
import { densest, type MapApi } from "../lib/app";
import { useApi } from "../lib/hooks";
import type { Route } from "../lib/router";
import { useSettings } from "../lib/settings";
import { MapView } from "./MapView";
import { PlacePopover } from "./PlacePopover";
import { RatingSummary, RestrictedNotice, prettyUrl } from "./PlacePanel";
import { PriceTag } from "./Price";
import { Stars } from "./Stars";
import { CATEGORIES, CategoryBadge, categoryLabel, categoryName } from "./categories";
import { ExternalLink, Info, LinkIcon, Lock, MapPin, Navigation, X } from "./icons";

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
  const { t } = useSettings();
  const req = useApi<PublicPlace[]>("/public/places");
  const [map, setMap] = useState<MapApi | null>(null);
  // The welcome panel: open on a first visit, unless a shared link points at a place.
  const [about, setAbout] = useState(() => !selected && !aboutSeen());
  const [category, setCategory] = useState<Category | null>(null);
  const all = useMemo(() => req.data ?? [], [req.data]);
  const places = useMemo(() => (category ? all.filter((p) => p.category === category) : all), [all, category]);
  const closeAbout = () => {
    setAbout(false);
    try {
      localStorage.setItem(ABOUT_SEEN_KEY, "1");
    } catch {
      // Not critical: it opens again next time.
    }
  };
  const open = (id: string | null) => navigate(id ? { name: "public", place: id } : { name: "public" });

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

  const current = selected ? places.find((p) => p.id === selected) : undefined;

  return (
    <div className="public-app">
      <header className="toolbar">
        <img className="public-logo" src="/favicon.svg" alt="" />
        <h1 className="toolbar-title">{t("appName")}</h1>
        {req.data ? <span className="muted small hide-mobile">{t("publicPlaces", { n: all.length })}</span> : <span className="spinner" aria-label={t("loading")} />}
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
      </header>
      <div className="content map-content">
        <MapView
          places={places}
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
        {about && <AboutPanel places={all} category={category} onCategory={setCategory} onClose={closeAbout} />}
        {!about && category && (
          <button className="public-filter" onClick={() => setCategory(null)}>
            <CategoryBadge category={category} size={20} />
            <span>{t(categoryLabel(category))}</span>
            <X size={14} />
          </button>
        )}
      </div>
      {current && (
        <PlacePopover lng={current.lng} lat={current.lat} onClose={() => open(null)} map={map}>
          <PublicPlaceDetails key={current.id} place={current} map={map} onClose={() => open(null)} />
        </PlacePopover>
      )}
    </div>
  );
}

/** The welcome panel: what Llip is, how to use the map, what stays private, and the categories. */
function AboutPanel({ places, category, onCategory, onClose }: { places: PublicPlace[]; category: Category | null; onCategory: (c: Category | null) => void; onClose: () => void }) {
  const { t, f } = useSettings();
  const ratings = places.flatMap((p) => p.ratings);
  const average = ratings.length ? ratings.reduce((a, b) => a + b, 0) / ratings.length : null;
  const restricted = places.filter((p) => p.restricted).length;
  const counts = CATEGORIES.map((c) => ({ category: c, count: places.filter((p) => p.category === c).length })).filter((c) => c.count > 0);
  return (
    <aside className="public-about" aria-label={t("publicAbout")}>
      <div className="popover-header">
        <span className="panel-label">{t("publicAbout")}</span>
        <div className="toolbar-spacer" />
        <button className="icon-button" aria-label={t("close")} title={t("close")} onClick={onClose}>
          <X />
        </button>
      </div>
      <div className="panel-body">
        <section className="panel-section">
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
        </section>
        <section className="panel-section">
          <div className="panel-subtitle">{t("publicWhyTitle")}</div>
          <p>{t("publicWhy")}</p>
        </section>
        <section className="panel-section">
          <div className="panel-subtitle">{t("publicHowTitle")}</div>
          <ul className="public-how">
            <li>{t("publicHowPlace")}</li>
            <li>{t("publicHowClusters")}</li>
            <li>{t("publicHowFilter")}</li>
          </ul>
        </section>
        {counts.length > 0 && (
          <section className="panel-section">
            <div className="panel-subtitle">{t("categories")}</div>
            <div className="public-legend">
              {counts.map(({ category: c, count }) => (
                <button key={c} className={`public-legend-item${category === c ? " active" : ""}`} aria-pressed={category === c} onClick={() => onCategory(category === c ? null : c)}>
                  <CategoryBadge category={c} size={22} />
                  <span>{t(categoryLabel(c))}</span>
                  <span className="muted small">{count}</span>
                </button>
              ))}
            </div>
          </section>
        )}
        <section className="panel-section">
          <div className="panel-subtitle">{t("publicRestrictedTitle")}</div>
          <div className="restricted-notice">
            <Lock size={14} />
            <span>{t("publicRestricted")}</span>
          </div>
          {restricted > 0 && <p className="small muted">{t(restricted === 1 ? "publicRestrictedOne" : "publicRestrictedCount", { n: restricted })}</p>}
        </section>
        <section className="panel-section">
          <div className="panel-subtitle">{t("publicPrivacyTitle")}</div>
          <p className="small muted">{t("publicPrivacy")}</p>
        </section>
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

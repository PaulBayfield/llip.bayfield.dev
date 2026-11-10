// The public page (/public): the map, read-only, for anyone without signing in. Anonymous: each
// place shows its ratings, but no comments and no names (see server/src/public.ts).

import { useEffect, useState } from "react";
import type { PublicPlace } from "../lib/api";
import { densest, type MapApi } from "../lib/app";
import { useApi } from "../lib/hooks";
import type { Route } from "../lib/router";
import { useSettings } from "../lib/settings";
import { MapView } from "./MapView";
import { PlacePopover } from "./PlacePopover";
import { RatingSummary, prettyUrl } from "./PlacePanel";
import { PriceTag } from "./Price";
import { Stars } from "./Stars";
import { CategoryBadge, categoryName } from "./categories";
import { ExternalLink, LinkIcon, MapPin, Navigation, X } from "./icons";

export function PublicPage({ place: selected, navigate }: { place?: string; navigate: (route: Route) => void }) {
  const { t } = useSettings();
  const req = useApi<PublicPlace[]>("/public/places");
  const [map, setMap] = useState<MapApi | null>(null);
  const places = req.data ?? [];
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
        {req.data ? <span className="muted small hide-mobile">{t("publicPlaces", { n: places.length })}</span> : <span className="spinner" aria-label={t("loading")} />}
        <div className="toolbar-spacer" />
        <a className="text-button" href="/">
          {t("signIn")}
        </a>
      </header>
      <div className="content map-content">
        <MapView places={places} selected={selected ?? null} onSelect={open} draft={null} onDraftMove={() => {}} onContextMenu={() => {}} onReady={setMap} closeOnEmptyClick />
      </div>
      {current && (
        <PlacePopover lng={current.lng} lat={current.lat} onClose={() => open(null)} map={map}>
          <PublicPlaceDetails key={current.id} place={current} map={map} onClose={() => open(null)} />
        </PlacePopover>
      )}
    </div>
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

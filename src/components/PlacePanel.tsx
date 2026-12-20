// The side panel on the right (like Calendar's event panel): the list of places, one place with its
// reviews, or the form to add or edit one. Toggled with "." or the button at the end of the toolbar.

import { invalidate, useApi, Avatar, ConfirmDialog, Dropdown, Spinner, useToast, Bookmark, Calendar, ChevronLeft, Copy, ExternalLink, LinkIcon, Lock, MapPin, MoreHorizontal, Navigation, PanelRight, Pencil, Plus, PopOut, Search, Share, Trash, X } from "@paulbayfield/ui";
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { MOBILE_QUERY, useMediaQuery } from "@paulbayfield/ui";
import { api, canContribute, newGeoSession, query as qs, resolveGeo, type GeoResult, type Located, type Place, type PlaceDetail, type Plan } from "../lib/api";
import { SAME_SPOT_M, distance, useApp, type Draft } from "../lib/app";
import { useSettings } from "../lib/settings";
import { useShell } from "@paulbayfield/ui";
import { CATEGORIES, CATEGORY_COLORS, CategoryBadge, CategoryIcon, categoryLabel, categoryName } from "./categories";
import { SEASONS, SEASON_COLORS, SeasonIcon, SeasonTag, seasonLabel } from "./seasons";
import { routePath } from "../lib/router";
import { StarInput, Stars } from "./Stars";
import { PlanDialog } from "./PlanDialog";
import { PlacePlans } from "./PlansPage";
import { SaveButton } from "./SavedPage";
import { NearbyTransit } from "./TransitWindow";
import { PRICED, PRICES, PricePicker, PriceTag, priceLabel, priceSymbol } from "./Price";

/** `details`: the open place shows here; false when it's in the popup on the map instead. */
export function PlacePanel({ details }: { details: boolean }) {
  const { route, draft, map } = useApp();
  const mobile = useMediaQuery(MOBILE_QUERY);
  const ref = useRef<HTMLElement>(null);
  const [snap, setSnap] = useState<Snap>("half");
  const drag = useRef<{ y: number; h: number; moved: boolean; grip: boolean } | null>(null);

  // Something else shown (the form, a place, the list): half open again.
  const mode = draft ? `draft:${draft.id ?? ""}` : route.place && details ? `place:${route.place}` : "list";
  useEffect(() => setSnap("half"), [mode]);
  // A spot picked (on the map or from the search) while the sheet covers the map: lower it to show the pin.
  const spot = draft ? `${draft.lat},${draft.lng}` : "";
  useEffect(() => {
    if (spot) setSnap((s) => (s === "full" ? "half" : s));
  }, [spot]);
  // The map's centre stays in the part the sheet leaves visible.
  useEffect(() => {
    if (!mobile || !map) return;
    map.setBottomInset(snap === "peek" ? PEEK_PX : Math.round(window.innerHeight * HALF));
  }, [mobile, map, snap]);
  useEffect(() => () => map?.setBottomInset(0), [map]);

  /** The grip and the header drag the sheet; a tap on the grip opens it one step further. */
  const onPointerDown = (e: ReactPointerEvent<HTMLElement>) => {
    const el = ref.current;
    const target = e.target as HTMLElement;
    if (!mobile || !el || !target.closest(".sheet-grip, .panel-header") || target.closest("button, input, select, a, label")) return;
    drag.current = { y: e.clientY, h: el.getBoundingClientRect().height, moved: false, grip: !!target.closest(".sheet-grip") };
    el.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLElement>) => {
    const d = drag.current;
    const el = ref.current;
    if (!d || !el) return;
    const dy = e.clientY - d.y;
    if (!d.moved && Math.abs(dy) < 6) return;
    d.moved = true;
    el.classList.add("dragging");
    el.style.height = `${Math.max(PEEK_PX * 0.6, Math.min(window.innerHeight - 48, d.h - dy))}px`;
  };
  const onPointerUp = (e: ReactPointerEvent<HTMLElement>) => {
    const d = drag.current;
    const el = ref.current;
    drag.current = null;
    if (!d || !el) return;
    el.classList.remove("dragging");
    const h = el.getBoundingClientRect().height;
    el.style.height = "";
    if (!d.moved) {
      // (The capture sends the release to the sheet itself: where the press began says what was tapped.)
      if (d.grip) setSnap((s) => (s === "peek" ? "half" : s === "half" ? "full" : "half"));
      return;
    }
    // The nearest height, leaning the way it was pulled.
    const vh = window.innerHeight;
    const flick = (e.clientY - d.y) * -0.25;
    const heights: [Snap, number][] = [["peek", PEEK_PX], ["half", vh * HALF], ["full", vh]];
    setSnap(heights.reduce((best, cur) => (Math.abs(cur[1] - (h + flick)) < Math.abs(best[1] - (h + flick)) ? cur : best))[0]);
  };

  return (
    <aside
      ref={ref}
      className={`panel place-panel${mobile ? ` sheet-${snap}` : ""}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      // Typing on a phone: all the room the keyboard leaves.
      onFocus={(e) => mobile && (e.target as HTMLElement).matches("input:not([type=checkbox]):not([type=radio]), textarea") && setSnap("full")}
    >
      <div className="sheet-grip" aria-hidden="true" />
      {draft ? <PlaceForm draft={draft} /> : route.place && details ? <PlaceDetails key={route.place} id={route.place} variant="panel" /> : <PlaceList />}
    </aside>
  );
}

/** The sheet's heights on phones: its header alone, half the screen, all of it. */
type Snap = "peek" | "half" | "full";
const PEEK_PX = 148;
const HALF = 0.5;

function CloseButton() {
  const { t } = useSettings();
  const { draft, setDraft } = useApp();
  const { togglePanel } = useShell();
  return (
    <button className="icon-button" aria-label={t("close")} title={`${t("close")} (.)`} onClick={() => (draft ? setDraft(null) : togglePanel())}>
      <X />
    </button>
  );
}

/** "4,3 · 5 reviews", or "Not rated". */
export function RatingSummary({ place, size = 13 }: { place: Pick<Place, "rating" | "reviewCount">; size?: number }) {
  const { t, f } = useSettings();
  if (place.rating === null) return <span className="rating-summary muted">{t("notRated")}</span>;
  return (
    <span className="rating-summary">
      <Stars value={place.rating} size={size} />
      <span className="rating-number">{f.rating(place.rating)}</span>
      <span className="muted">· {place.reviewCount === 1 ? t("oneReview") : t("reviewsCount", { n: place.reviewCount })}</span>
    </span>
  );
}

// --- List ---

type Sort = "recent" | "rating" | "name" | "distance";

function PlaceList() {
  const { t, f } = useSettings();
  const { me, visible, places, map, openPlace, startDraft, category, season, list } = useApp();
  const [search, setSearch] = useState("");
  const [inView, setInView] = useState(true);
  const [sort, setSort] = useState<Sort>("recent");
  // Price levels to keep (none: every place, priced or not).
  const [prices, setPrices] = useState<number[]>([]);
  const [, setTick] = useState(0);

  // Refilter when the map moves (in view, distance to the centre).
  useEffect(() => map?.onMove(() => setTick((n) => n + 1)), [map]);

  const q = search.trim().toLowerCase();
  const bounds = inView ? map?.bounds() : null;
  const center = map?.center();
  const shown = visible
    .filter((p) => !q || p.name.toLowerCase().includes(q) || p.address.toLowerCase().includes(q))
    .filter((p) => !bounds || inBounds(p, bounds))
    .filter((p) => prices.length === 0 || (p.price !== null && prices.includes(p.price)));
  const anyPriced = visible.some((p) => p.price !== null);
  const sorted = [...shown].sort((a, b) => {
    if (sort === "rating") return (b.rating ?? -1) - (a.rating ?? -1) || b.reviewCount - a.reviewCount;
    if (sort === "name") return a.name.localeCompare(b.name, f.locale);
    if (sort === "distance" && center) return distance(a, center) - distance(b, center);
    return b.createdAt.localeCompare(a.createdAt);
  });

  const title = category ? t(categoryLabel(category)) : season ? t(seasonLabel(season)) : list === "mine" ? t("myPlaces") : list === "unrated" ? t("toTry") : list === "top" ? t("topRated") : t("places");

  return (
    <>
      <div className="panel-header">
        <span className="panel-label">{title}</span>
        <span className="panel-count">{f.number(shown.length)}</span>
        <div className="toolbar-spacer" />
        <CloseButton />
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
            <option value="recent">{t("sortRecent")}</option>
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
        {!places ? (
          <div className="skeleton" style={{ height: 240, marginTop: 12 }} />
        ) : places.length === 0 ? (
          <div className="panel-empty">
            <MapPin size={28} />
            <strong>{t("noPlaces")}</strong>
            <span className="muted small">{t(canContribute(me) ? "noPlacesHint" : "noPlacesViewerHint")}</span>
            {canContribute(me) && (
              <button className="primary-button" onClick={() => startDraft()}>
                <Plus size={14} />
                {t("addPlace")}
              </button>
            )}
          </div>
        ) : sorted.length === 0 ? (
          <div className="panel-empty">
            <span className="muted small">{t("noPlacesHere")}</span>
            {inView && (
              <button className="link-button" onClick={() => setInView(false)}>
                {t("everywhere")}
              </button>
            )}
          </div>
        ) : (
          sorted.map((p) => (
            <button
              key={p.id}
              className="place-row"
              onClick={() => {
                openPlace(p.id);
                map?.flyTo(p.lng, p.lat);
              }}
            >
              <CategoryBadge category={p.category} size={30} />
              <span className="place-row-text">
                <span className="place-row-name">{p.name}</span>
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
    </>
  );
}

export function inBounds(p: { lat: number; lng: number }, b: { west: number; south: number; east: number; north: number }) {
  if (p.lat < b.south || p.lat > b.north) return false;
  if (b.east - b.west >= 360) return true;
  // Across the antimeridian, west > east.
  return b.west <= b.east ? p.lng >= b.west && p.lng <= b.east : p.lng >= b.west || p.lng <= b.east;
}

// --- One place ---

export function PlaceDetails({ id, variant }: { id: string; variant: "popover" | "panel" }) {
  const { t, f, update } = useSettings();
  const { me, openPlace, openProfile, startDraft, reloadPlaces, map, places } = useApp();
  const toast = useToast();
  const req = useApi<PlaceDetail>(`/app/places/${id}`);
  const [deleting, setDeleting] = useState(false);
  const [planning, setPlanning] = useState(false);
  const [editingPlan, setEditingPlan] = useState<Plan | null>(null);

  // Someone else reviewed or edited this place: show it at once.
  useEffect(() => {
    const onChange = (e: Event) => {
      if ((e as CustomEvent<{ placeId: string }>).detail.placeId !== id) return;
      invalidate(`/app/places/${id}`);
      req.reload();
    };
    window.addEventListener("llip:change", onChange);
    return () => window.removeEventListener("llip:change", onChange);
  }, [id, req.reload]);
  // Shown at once from the list while the reviews load.
  const summary = places?.find((p) => p.id === id);
  const place: Place | undefined = req.data?.id === id ? req.data : summary;

  const reload = () => {
    invalidate("/app/places");
    req.reload();
    reloadPlaces();
  };

  if (!place) {
    return (
      <>
        {variant === "popover" ? (
          <div className="popover-header">
            <div className="toolbar-spacer" />
            <button className="icon-button" aria-label={t("close")} title={`${t("close")} (Esc)`} onClick={() => openPlace(null)}>
              <X />
            </button>
          </div>
        ) : (
          <div className="panel-header">
            <button className="icon-button" aria-label={t("places")} onClick={() => openPlace(null)}>
              <ChevronLeft />
            </button>
            <div className="toolbar-spacer" />
            <CloseButton />
          </div>
        )}
        <div className="panel-body">{req.error ? <p className="error-text">{req.error}</p> : <div className="skeleton" style={{ height: 200, marginTop: 12 }} />}</div>
      </>
    );
  }

  const canEdit = canContribute(me) && (place.createdBy === me.id || me.role === "admin");
  const mine = req.data?.reviews.find((r) => r.userId === me.id);
  const others = req.data?.reviews.filter((r) => r.userId !== me.id) ?? [];

  return (
    <>
      <div className={variant === "popover" ? "popover-header" : "panel-header"}>
        {variant === "panel" && (
          <button className="icon-button" aria-label={t("places")} title={t("places")} onClick={() => openPlace(null)}>
            <ChevronLeft />
          </button>
        )}
        <span className="panel-label">{t(categoryName(place.category))}</span>
        <div className="toolbar-spacer" />
        <button
          className="icon-button"
          aria-label={t("copyLink")}
          title={t("copyLink")}
          onClick={() => void navigator.clipboard.writeText(location.origin + routePath({ name: "map", place: place.id })).then(() => toast(t("linkCopied")))}
        >
          <Share />
        </button>
        <Dropdown
          button={(_, toggle) => (
            <button className="icon-button" aria-label="More" onClick={toggle}>
              <MoreHorizontal />
            </button>
          )}
        >
          {(close) => (
            <>
              <button
                onClick={() => {
                  close();
                  void navigator.clipboard.writeText(`${place.lat.toFixed(6)}, ${place.lng.toFixed(6)}`).then(() => toast(t("copied")));
                }}
              >
                <span>{t("copyCoordinates")}</span>
                <Copy size={14} />
              </button>
              {canEdit && (
                <>
                  <button
                    onClick={() => {
                      close();
                      startDraft({ ...place, id: place.id, rating: 0, comment: "" });
                    }}
                  >
                    <span>{t("editPlace")}</span>
                    <Pencil size={14} />
                  </button>
                  <div className="menu-separator" />
                  <button
                    className="danger"
                    onClick={() => {
                      close();
                      setDeleting(true);
                    }}
                  >
                    <span>{t("deletePlace")}</span>
                    <Trash size={14} />
                  </button>
                </>
              )}
            </>
          )}
        </Dropdown>
        {variant === "popover" ? (
          <>
            <button className="icon-button" title={t("openInPanel")} aria-label={t("openInPanel")} onClick={() => update({ placeDetails: "panel", panel: true })}>
              <PanelRight />
            </button>
            <button className="icon-button" aria-label={t("close")} title={`${t("close")} (Esc)`} onClick={() => openPlace(null)}>
              <X />
            </button>
          </>
        ) : (
          <>
            <button className="icon-button" title={t("openAsPopup")} aria-label={t("openAsPopup")} onClick={() => update({ placeDetails: "popover" })}>
              <PopOut />
            </button>
            <CloseButton />
          </>
        )}
      </div>
      <div className="panel-body place-details">
        <section className="panel-section place-head">
          <div className="place-title">
            <button className="place-title-badge" onClick={() => map?.flyTo(place.lng, place.lat)} title={t("showOnMap")} aria-label={t("showOnMap")}>
              <CategoryBadge category={place.category} size={36} />
            </button>
            {/* The name opens the place's link (its website, menu…), or copies the name when there's none. */}
            {place.url ? (
              <a className="place-title-name" href={place.url} target="_blank" rel="noreferrer noopener" title={t("openLink")}>
                <h2>{place.name}</h2>
              </a>
            ) : (
              <button
                className="place-title-name"
                title={t("copyName")}
                onClick={() => void navigator.clipboard.writeText(place.name).then(() => toast(t("nameCopied", { name: place.name })))}
              >
                <h2>{place.name}</h2>
              </button>
            )}
          </div>
          <div className="place-meta">
            <RatingSummary place={place} />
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
          {place.savedBy.length > 0 && (
            <div className="place-line">
              <Bookmark size={14} />
              <span>{place.savedBy.length === 1 ? t("wantsToGo", { name: place.savedBy[0] }) : t("wantToGo", { names: f.list(place.savedBy) })}</span>
            </div>
          )}
          {req.data && <PlacePlans plans={req.data.plans} onEdit={setEditingPlan} />}
          <div className="place-actions">
            <SaveButton place={place} />
            <button className="text-button" title={t("planVisit")} onClick={() => setPlanning(true)}>
              <Calendar size={14} />
              {t("planIt")}
            </button>
            <a
              className="text-button"
              href={`https://www.google.com/maps/dir/?api=1&destination=${place.lat},${place.lng}`}
              target="_blank"
              rel="noreferrer noopener"
            >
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
          <span className="small muted">
            {place.createdByName && place.createdBy ? (
              <>
                {t("addedBy", { name: "\u0000", when: f.relative(place.createdAt) })
                  .split("\u0000")
                  .map((part, i) =>
                    i === 0 ? (
                      part
                    ) : (
                      <span key={i}>
                        <button className="author-link" title={t("viewProfile")} onClick={() => openProfile(place.createdBy!)}>
                          {place.createdBy === me.id ? t("you") : place.createdByName}
                        </button>
                        {part}
                      </span>
                    ),
                  )}
              </>
            ) : (
              t("addedByUnknown", { when: f.relative(place.createdAt) })
            )}
          </span>
        </section>

        <NearbyTransit lat={place.lat} lng={place.lng} />

        {canContribute(me) && (
          <section className="panel-section">
            <div className="panel-subtitle">{t("yourReview")}</div>
            {req.data ? <ReviewForm key={`${id}:${mine?.updatedAt ?? ""}`} placeId={id} rating={mine?.rating ?? 0} comment={mine?.comment ?? ""} exists={!!mine} onSaved={reload} /> : <Spinner />}
          </section>
        )}

        <section className="panel-section">
          <div className="panel-subtitle">{t("reviews")}</div>
          {req.data && others.length === 0 && !mine && <p className="muted small">{t("noReviews")}</p>}
          {[...(mine ? [mine] : []), ...others].map((r, i) => (
            <div key={r.userId ?? `anonymous-${i}`} className="review">
              <Avatar name={r.userName ?? "?"} size={26} />
              <div className="review-body">
                <div className="review-head">
                  {r.userId ? (
                    <button className="review-author author-link" title={t("viewProfile")} onClick={() => openProfile(r.userId!)}>
                      {r.userId === me.id ? t("you") : r.userName}
                    </button>
                  ) : (
                    // A private profile: no name, no profile page.
                    <span className="review-author muted">{t("anonymous")}</span>
                  )}
                  <Stars value={r.rating} size={12} />
                </div>
                {r.comment && <p className="review-comment">{r.comment}</p>}
                <span className="small muted">
                  {f.relative(r.updatedAt)}
                  {new Date(r.updatedAt).getTime() - new Date(r.createdAt).getTime() > 60_000 && ` · ${t("edited")}`}
                </span>
              </div>
            </div>
          ))}
        </section>
      </div>
      {planning && <PlanDialog place={place} onClose={() => setPlanning(false)} onSaved={req.reload} />}
      {editingPlan && <PlanDialog plan={editingPlan} onClose={() => setEditingPlan(null)} onSaved={req.reload} />}
      {deleting && (
        <ConfirmDialog
          title={t("deletePlace")}
          text={t("deletePlaceConfirm", { name: place.name })}
          action={t("delete")}
          onConfirm={async () => {
            await api(`/app/places/${id}`, { method: "DELETE" });
            invalidate("/app/places");
            reloadPlaces();
            openPlace(null);
            toast(t("placeDeleted"));
          }}
          onClose={() => setDeleting(false)}
        />
      )}
    </>
  );
}

/** A private place: only open on heritage days, private visits or events. */
export function RestrictedNotice() {
  const { t } = useSettings();
  return (
    <div className="restricted-notice">
      <Lock size={14} />
      <span>
        <strong>{t("restrictedTitle")}</strong> {t("restrictedText")}
      </span>
    </div>
  );
}

export const prettyUrl = (url: string) => url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "");

function ReviewForm({ placeId, rating: initialRating, comment: initialComment, exists, onSaved }: { placeId: string; rating: number; comment: string; exists: boolean; onSaved: () => void }) {
  const { t } = useSettings();
  const toast = useToast();
  const [rating, setRating] = useState(initialRating);
  const [comment, setComment] = useState(initialComment);
  const [busy, setBusy] = useState(false);
  const changed = rating !== initialRating || comment.trim() !== initialComment;

  const run = async (fn: () => Promise<unknown>, message: string) => {
    setBusy(true);
    try {
      await fn();
      toast(message);
      onSaved();
    } catch (e) {
      toast((e as Error).message, "error");
      setBusy(false);
    }
  };

  return (
    <form
      className="review-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (rating) void run(() => api(`/app/places/${placeId}/review`, { method: "PUT", body: { rating, comment } }), t("reviewSaved"));
      }}
    >
      <StarInput value={rating} onChange={setRating} />
      {(rating > 0 || exists) && (
        <>
          <textarea className="text-field" rows={3} maxLength={4000} placeholder={t("reviewPlaceholder")} value={comment} onChange={(e) => setComment(e.target.value)} />
          <div className="review-form-actions">
            {exists && (
              <button type="button" className="link-button danger" disabled={busy} onClick={() => void run(() => api(`/app/places/${placeId}/review`, { method: "DELETE" }), t("reviewDeleted"))}>
                {t("deleteReview")}
              </button>
            )}
            <div className="toolbar-spacer" />
            <button className="primary-button" disabled={busy || !rating || !changed}>
              {exists ? t("updateReview") : t("postReview")}
            </button>
          </div>
        </>
      )}
    </form>
  );
}

// --- Add / edit ---

function PlaceForm({ draft }: { draft: Draft }) {
  const { t, lang } = useSettings();
  const { setDraft, reloadPlaces, openPlace, map, server, places } = useApp();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<Draft>) => setDraft({ ...draft, ...patch });
  const located = draft.lat !== null && draft.lng !== null;
  const editing = !!draft.id;
  // Another place on this very spot: the server would refuse it, so say so now.
  const clash = located ? places?.find((p) => p.id !== draft.id && distance(p, { lat: draft.lat!, lng: draft.lng! }) < SAME_SPOT_M) : undefined;

  return (
    <>
      <div className="panel-header">
        <span className="panel-label">{editing ? t("editPlace") : t("addPlace")}</span>
        <div className="toolbar-spacer" />
        <button className="icon-button" aria-label={t("cancel")} title={`${t("cancel")} (Esc)`} onClick={() => setDraft(null)}>
          <X />
        </button>
      </div>
      <form
        className="panel-body place-form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!located) return setError(t("pickOnMap"));
          if (clash) return;
          setBusy(true);
          setError(null);
          const fields = { name: draft.name, category: draft.category, lat: draft.lat, lng: draft.lng, address: draft.address, url: draft.url, price: PRICED.has(draft.category) ? draft.price : null, restricted: draft.restricted, season: draft.season };
          try {
            const saved = editing
              ? await api<Place>(`/app/places/${draft.id}`, { method: "PATCH", body: fields })
              : await api<Place>("/app/places", { body: { ...fields, rating: draft.save ? null : draft.rating || null, comment: draft.comment, save: draft.save } });
            invalidate("/app/places");
            reloadPlaces();
            setDraft(null);
            openPlace(saved.id);
            if (!editing) toast(t("placeAdded"));
          } catch (err) {
            setError((err as Error).message);
            setBusy(false);
          }
        }}
      >
        {(!server || server.geocoder !== null) && (
          <section className="panel-section">
            <AddressSearch
              lang={lang}
              onPick={(r) => {
                set({
                  lat: r.lat,
                  lng: r.lng,
                  address: r.address || draft.address,
                  name: draft.name || (r.poi ? r.name : ""),
                  category: draft.category === "other" && r.category ? r.category : draft.category,
                  url: draft.url || r.url || "",
                  price: draft.price ?? r.price ?? null,
                });
                map?.flyTo(r.lng, r.lat, 16);
              }}
            />
          </section>
        )}
        <section className="panel-section">
          {clash ? (
            <div className="pick-hint">
              <MapPin size={14} />
              <span>{t("sameSpot", { name: clash.name })}</span>
              <button
                type="button"
                className="text-button small"
                onClick={() => {
                  setDraft(null);
                  openPlace(clash.id);
                }}
              >
                {t("openExisting")}
              </button>
            </div>
          ) : (
            <div className={`pick-hint${located ? " done" : ""}`}>
              <MapPin size={14} />
              <span>{located ? `${t("pickedSpot")} · ${draft.lat!.toFixed(5)}, ${draft.lng!.toFixed(5)}` : t("pickOnMap")}</span>
            </div>
          )}
          <label className="field">
            {t("placeName")}
            <input className="text-field" value={draft.name} maxLength={120} required autoFocus={editing} onChange={(e) => set({ name: e.target.value })} />
          </label>
          <div className="field">
            {t("category")}
            <div className="category-picker" role="radiogroup" aria-label={t("category")}>
              {CATEGORIES.map((c) => (
                <button
                  key={c}
                  type="button"
                  role="radio"
                  aria-checked={draft.category === c}
                  className={`category-chip${draft.category === c ? " active" : ""}`}
                  style={{ "--c": CATEGORY_COLORS[c] } as CSSProperties}
                  onClick={() => set({ category: c })}
                >
                  <CategoryIcon category={c} size={14} />
                  {t(categoryName(c))}
                </button>
              ))}
            </div>
          </div>
          {PRICED.has(draft.category) && (
            <div className="field">
              {t("price")}
              <PricePicker value={draft.price} onChange={(price) => set({ price })} />
            </div>
          )}
          <div className="field">
            {t("season")}
            <span className="settings-hint">{t("seasonHint")}</span>
            <div className="category-picker" role="radiogroup" aria-label={t("season")}>
              <button type="button" role="radio" aria-checked={draft.season === null} className={`category-chip${draft.season === null ? " active" : ""}`} style={{ "--c": "var(--text-muted)" } as CSSProperties} onClick={() => set({ season: null })}>
                {t("allYear")}
              </button>
              {SEASONS.map((s) => (
                <button
                  key={s}
                  type="button"
                  role="radio"
                  aria-checked={draft.season === s}
                  className={`category-chip${draft.season === s ? " active" : ""}`}
                  style={{ "--c": SEASON_COLORS[s] } as CSSProperties}
                  onClick={() => set({ season: s })}
                >
                  <SeasonIcon season={s} size={14} />
                  {t(seasonLabel(s))}
                </button>
              ))}
            </div>
          </div>
          <label className="field">
            {t("address")}
            <input className="text-field" value={draft.address} maxLength={300} onChange={(e) => set({ address: e.target.value })} />
          </label>
          <label className="field">
            {t("link")}
            <input className="text-field" type="url" placeholder="https://" value={draft.url} maxLength={500} onChange={(e) => set({ url: e.target.value })} />
          </label>
          <label className="checkbox">
            <input type="checkbox" checked={draft.restricted} onChange={(e) => set({ restricted: e.target.checked })} />
            <span>
              {t("restrictedPlace")}
              <span className="settings-hint">{t("restrictedHint")}</span>
            </span>
          </label>
        </section>
        {!editing && (
          <section className="panel-section">
            <label className="checkbox">
              <input type="checkbox" checked={draft.save} onChange={(e) => set({ save: e.target.checked })} />
              {t("notBeenYet")}
            </label>
            {!draft.save && (
              <>
                <div className="panel-subtitle">{t("ratingAndComment")}</div>
                <span className="small muted">{t("ratingOptional")}</span>
                <StarInput value={draft.rating} onChange={(rating) => set({ rating })} clearable />
              </>
            )}
            {!draft.save && draft.rating > 0 && (
              <textarea className="text-field" rows={3} maxLength={4000} placeholder={t("reviewPlaceholder")} value={draft.comment} onChange={(e) => set({ comment: e.target.value })} />
            )}
          </section>
        )}
        {error && <p className="error-text">{error}</p>}
        <div className="form-actions">
          <button type="button" className="text-button" onClick={() => setDraft(null)}>
            {t("cancel")}
          </button>
          <button className="primary-button" disabled={busy || !draft.name.trim() || !located || !!clash}>
            {editing ? t("save") : t("add")}
          </button>
        </div>
      </form>
    </>
  );
}

/** Search box with results from the server's geocoder (Google or Photon), biased towards the map centre. */
function AddressSearch({ onPick, lang }: { onPick: (r: Located) => void; lang: string }) {
  const { t } = useSettings();
  const toast = useToast();
  const session = useRef(newGeoSession());
  const { map } = useApp();
  const [q, setQ] = useState("");
  const [results, setResults] = useState<GeoResult[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState(0);
  const seq = useRef(0);

  useEffect(() => {
    const query = q.trim();
    if (query.length < 3) {
      setResults(null);
      return;
    }
    const n = ++seq.current;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      const c = map?.center();
      try {
        const r = await api<GeoResult[]>(`/app/geocode${qs({ q: query, lat: c?.lat.toFixed(4), lng: c?.lng.toFixed(4), lang, session: session.current })}`);
        if (n === seq.current) {
          setResults(r);
          setActive(0);
        }
      } catch {
        if (n === seq.current) setResults([]);
      } finally {
        if (n === seq.current) setLoading(false);
      }
    }, 300);
    return () => window.clearTimeout(timer);
  }, [q, map, lang]);

  const pick = async (r: GeoResult) => {
    setLoading(true);
    try {
      onPick(await resolveGeo(r, lang, session.current));
      setQ("");
      setResults(null);
      session.current = newGeoSession();
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="address-search">
      <div className="search-field small">
        <Search size={13} />
        <input
          className="text-field"
          placeholder={t("findAddress")}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (!results?.length) return;
            if (e.key === "ArrowDown") setActive((i) => Math.min(results.length - 1, i + 1));
            else if (e.key === "ArrowUp") setActive((i) => Math.max(0, i - 1));
            else if (e.key === "Enter") void pick(results[active]);
            else if (e.key === "Escape") setResults(null);
            else return;
            e.preventDefault();
            e.stopPropagation();
          }}
          aria-label={t("findAddress")}
          autoFocus
        />
        {loading && <Spinner />}
      </div>
      {results && (
        <div className="address-results">
          {results.length === 0 && <p className="muted small">{t("noResults")}</p>}
          {results.map((r, i) => (
            <button key={r.placeId ?? `${r.lat},${r.lng},${i}`} type="button" className={`address-result${i === active ? " active" : ""}`} onMouseEnter={() => setActive(i)} onClick={() => void pick(r)}>
              {r.category ? <CategoryIcon category={r.category} size={14} /> : <MapPin size={14} />}
              <span className="address-result-text">
                <span>{r.name}</span>
                {r.address && <span className="small muted">{r.address}</span>}
              </span>
            </button>
          ))}
          {/* Google's terms: say where suggestions come from when they're not shown on a Google map. */}
          {results.length > 0 && <span className="geo-attribution">{results[0].source === "google" ? t("byGoogle") : t("byOsm")}</span>}
        </div>
      )}
    </div>
  );
}


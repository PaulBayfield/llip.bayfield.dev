// The moderation page (/admin, admins only): everyone's latest reviews and places, the accounts,
// and the activity log. Removing content asks for a reason; the server keeps a copy of what was
// removed in the log (see server/src/audit.ts).

import { useEffect, useState, type ReactNode } from "react";
import { api, query as qs, type AdminPlace, type AdminReview, type AuditEntry, type Paged } from "../lib/api";
import { useApp } from "../lib/app";
import { useSettings } from "../lib/settings";
import type { StringKey } from "../lib/i18n";
import { Dropdown, useToast } from "./common";
import { CategoryBadge } from "./categories";
import { Ban, Bus, Clock, Globe, Lock, MapPin, MoreHorizontal, Search, Star, Trash, UserIcon, X } from "./icons";
import { Stars } from "./Stars";
import { ReasonDialog, UsersPage } from "./settings/AdminPages";

const TABS = ["reviews", "places", "users", "log"] as const;
type Tab = (typeof TABS)[number];
const TAB_LABELS: Record<Tab, StringKey> = { reviews: "reviewsTab", places: "places", users: "users", log: "activityLog" };

export function AdminPage() {
  const { t } = useSettings();
  const { query, setQuery } = useApp();
  const tab: Tab = TABS.find((x) => x === query.tab) ?? "reviews";
  /** `?user=` narrows reviews, places and the log to one person. */
  const user = query.user || undefined;
  const go = (next: Tab, patch: Record<string, string | undefined> = {}) => setQuery({ tab: next === "reviews" ? undefined : next, user: undefined, ...patch });

  return (
    <div className="saved-overlay">
      <div className="page admin-page">
        <div className="saved-head">
          <div className="segmented">
            {TABS.map((x) => (
              <button key={x} className={tab === x ? "active" : ""} onClick={() => go(x)}>
                {t(TAB_LABELS[x])}
              </button>
            ))}
          </div>
          {user && tab !== "users" && (
            <span className="admin-chip">
              <UserIcon size={12} />@{user}
              <button className="icon-button small" aria-label={t("clearFilter")} onClick={() => setQuery({ user: undefined })}>
                <X size={12} />
              </button>
            </span>
          )}
        </div>
        {tab === "reviews" && <ReviewsTab user={user} onUser={(id) => setQuery({ user: id })} />}
        {tab === "places" && <PlacesTab user={user} onUser={(id) => setQuery({ user: id })} />}
        {tab === "users" && <UsersPage onReviews={(id) => go("reviews", { user: id })} onHistory={(id) => go("log", { user: id })} />}
        {tab === "log" && <LogTab user={user} />}
      </div>
    </div>
  );
}

/**
 * A paged admin feed. `next(loaded)` gives the next page's parameters: an offset, or a cursor
 * from the last item. Starts again whenever the path or `params` change.
 */
function useFeed<T>(path: string, params: Record<string, string | undefined>, next: (loaded: T[]) => Record<string, string | undefined>) {
  const key = path + JSON.stringify(params);
  const [state, setState] = useState<{ key: string; items: T[]; more: boolean; loading: boolean; error: string | null }>({ key, items: [], more: false, loading: true, error: null });
  const [nonce, setNonce] = useState(0);

  const load = async (items: T[], replace: boolean) => {
    setState((s) => ({ ...s, loading: true, error: null }));
    try {
      const page = await api<Paged<T>>(path + qs({ ...params, ...(replace ? {} : next(items)) }));
      setState((s) => (s.key !== key ? s : { key, items: replace ? page.items : [...items, ...page.items], more: page.more, loading: false, error: null }));
    } catch (e) {
      setState((s) => (s.key !== key ? s : { ...s, loading: false, error: (e as Error).message }));
    }
  };

  useEffect(() => {
    setState({ key, items: [], more: false, loading: true, error: null });
    void load([], true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, nonce]);

  return {
    ...state,
    loadMore: () => void load(state.items, false),
    reload: () => setNonce((n) => n + 1),
    /** Drops an item at once, before the reload confirms it. */
    remove: (keep: (item: T) => boolean) => setState((s) => ({ ...s, items: s.items.filter(keep) })),
  };
}

/** A search box that settles 300 ms after typing stops. */
function useSearch() {
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => setQ(text.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [text]);
  return { text, setText, q: q || undefined };
}

function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <div className="search-field small admin-search">
      <Search size={14} />
      <input className="text-field" type="search" value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

function FeedFooter({ feed, empty }: { feed: { items: unknown[]; more: boolean; loading: boolean; error: string | null; loadMore: () => void }; empty: ReactNode }) {
  const { t } = useSettings();
  if (feed.error) return <p className="error-text">{feed.error}</p>;
  if (feed.loading && feed.items.length === 0) return <div className="skeleton" style={{ height: 180 }} />;
  if (feed.items.length === 0) return <div className="panel-empty">{empty}</div>;
  if (!feed.more) return null;
  return (
    <button className="text-button admin-more" disabled={feed.loading} onClick={feed.loadMore}>
      {t("loadMore")}
    </button>
  );
}

/** Opens a place on the map, behind the page. */
function useOpenPlace() {
  const { openPlace, places, map } = useApp();
  return (id: string) => {
    openPlace(id);
    const p = places?.find((x) => x.id === id);
    if (p) map?.flyTo(p.lng, p.lat);
  };
}

/** The "…" button of a row's menu. */
const moreButton = (label: string) => (_: boolean, toggle: () => void) => (
  <button className="icon-button small" aria-label={label} onClick={toggle}>
    <MoreHorizontal size={14} />
  </button>
);

// --- Reviews ---

function ReviewsTab({ user, onUser }: { user?: string; onUser: (id: string) => void }) {
  const { t, f } = useSettings();
  const toast = useToast();
  const open = useOpenPlace();
  const search = useSearch();
  const [comments, setComments] = useState(false);
  const feed = useFeed<AdminReview>("/app/admin/reviews", { q: search.q, user, comments: comments ? "1" : undefined }, (items) => ({ offset: String(items.length) }));
  const [removing, setRemoving] = useState<{ review: AdminReview; part: "review" | "comment" } | null>(null);

  return (
    <>
      <div className="admin-filters">
        <SearchBox value={search.text} onChange={search.setText} placeholder={t("searchReviews")} />
        <div className="segmented">
          <button className={!comments ? "active" : ""} onClick={() => setComments(false)}>
            {t("allReviews")}
          </button>
          <button className={comments ? "active" : ""} onClick={() => setComments(true)}>
            {t("withComment")}
          </button>
        </div>
      </div>
      {feed.items.length > 0 && (
        <div className="admin-list">
          {feed.items.map((r) => (
            <div key={`${r.placeId}/${r.userId}`} className="admin-row">
              <CategoryBadge category={r.category} size={32} />
              <div className="admin-row-main">
                <div className="admin-row-title">
                  <button className="admin-link" onClick={() => open(r.placeId)}>
                    {r.placeName}
                  </button>
                  <Stars value={r.rating} size={11} />
                  <span className="muted small tabular">{f.rating(r.rating)}</span>
                </div>
                <span className="small muted">
                  <button className="admin-link muted" onClick={() => onUser(r.userId)}>
                    {r.userName} @{r.userId}
                  </button>
                  {r.privateProfile && <Lock size={10} />}
                  {r.suspended && <Ban size={10} />} · <span title={new Date(r.updatedAt).toLocaleString(f.locale)}>{f.relative(r.updatedAt, t)}</span>
                  {r.updatedAt !== r.createdAt && <> · {t("edited")}</>}
                </span>
                {r.comment && <p className="admin-comment">{r.comment}</p>}
              </div>
              <Dropdown button={moreButton(t("more"))}>
                {(close) => (
                  <>
                    <button
                      onClick={() => {
                        close();
                        open(r.placeId);
                      }}
                    >
                      {t("showOnMap")}
                      <MapPin size={14} />
                    </button>
                    {!user && (
                      <button
                        onClick={() => {
                          close();
                          onUser(r.userId);
                        }}
                      >
                        {t("onlyThisPerson")}
                        <UserIcon size={14} />
                      </button>
                    )}
                    <div className="menu-separator" />
                    {r.comment && (
                      <button
                        className="danger"
                        onClick={() => {
                          close();
                          setRemoving({ review: r, part: "comment" });
                        }}
                      >
                        {t("removeComment")}
                      </button>
                    )}
                    <button
                      className="danger"
                      onClick={() => {
                        close();
                        setRemoving({ review: r, part: "review" });
                      }}
                    >
                      {t("removeReview")}
                      <Trash size={14} />
                    </button>
                  </>
                )}
              </Dropdown>
            </div>
          ))}
        </div>
      )}
      <FeedFooter
        feed={feed}
        empty={
          <>
            <Star size={28} />
            <strong>{t("noReviewsFound")}</strong>
          </>
        }
      />
      {removing && (
        <ReasonDialog
          title={removing.part === "comment" ? t("removeComment") : t("removeReview")}
          text={t(removing.part === "comment" ? "removeCommentConfirm" : "removeReviewConfirm", { name: removing.review.userName, place: removing.review.placeName })}
          action={t("remove")}
          onConfirm={async (reason) => {
            const r = removing.review;
            await api(`/app/admin/reviews/${r.placeId}/${encodeURIComponent(r.userId)}/remove`, { body: { part: removing.part, reason } });
            if (removing.part === "review") feed.remove((x) => x !== r);
            feed.reload();
            toast(t("removedLogged"));
          }}
          onClose={() => setRemoving(null)}
        />
      )}
    </>
  );
}

// --- Places ---

function PlacesTab({ user, onUser }: { user?: string; onUser: (id: string) => void }) {
  const { t, f } = useSettings();
  const toast = useToast();
  const open = useOpenPlace();
  const { reloadPlaces } = useApp();
  const search = useSearch();
  const feed = useFeed<AdminPlace>("/app/admin/places", { q: search.q, user }, (items) => ({ offset: String(items.length) }));
  const [removing, setRemoving] = useState<AdminPlace | null>(null);

  return (
    <>
      <div className="admin-filters">
        <SearchBox value={search.text} onChange={search.setText} placeholder={t("searchAdminPlaces")} />
      </div>
      {feed.items.length > 0 && (
        <div className="admin-list">
          {feed.items.map((p) => (
            <div key={p.id} className="admin-row">
              <CategoryBadge category={p.category} size={32} />
              <div className="admin-row-main">
                <div className="admin-row-title">
                  <button className="admin-link" onClick={() => open(p.id)}>
                    {p.name}
                  </button>
                  {p.rating !== null && (
                    <>
                      <Stars value={p.rating} size={11} />
                      <span className="muted small tabular">{f.rating(p.rating)}</span>
                    </>
                  )}
                </div>
                <span className="small muted">
                  {p.createdBy ? (
                    <button className="admin-link muted" onClick={() => onUser(p.createdBy!)}>
                      {p.createdByName} @{p.createdBy}
                    </button>
                  ) : (
                    t("deletedAccount")
                  )}{" "}
                  · <span title={new Date(p.createdAt).toLocaleString(f.locale)}>{f.relative(p.createdAt, t)}</span> · {t("reviewsCount", { n: p.reviewCount })}
                </span>
                {p.address && <span className="small muted admin-ellipsis">{p.address}</span>}
              </div>
              <Dropdown button={moreButton(t("more"))}>
                {(close) => (
                  <>
                    <button
                      onClick={() => {
                        close();
                        open(p.id);
                      }}
                    >
                      {t("showOnMap")}
                      <MapPin size={14} />
                    </button>
                    <div className="menu-separator" />
                    <button
                      className="danger"
                      onClick={() => {
                        close();
                        setRemoving(p);
                      }}
                    >
                      {t("removePlace")}
                      <Trash size={14} />
                    </button>
                  </>
                )}
              </Dropdown>
            </div>
          ))}
        </div>
      )}
      <FeedFooter
        feed={feed}
        empty={
          <>
            <MapPin size={28} />
            <strong>{t("noPlacesFound")}</strong>
          </>
        }
      />
      {removing && (
        <ReasonDialog
          title={t("removePlace")}
          text={t("removePlaceConfirm", { name: removing.name, n: removing.reviewCount })}
          action={t("remove")}
          onConfirm={async (reason) => {
            await api(`/app/admin/places/${removing.id}/remove`, { body: { reason } });
            feed.remove((x) => x !== removing);
            feed.reload();
            reloadPlaces();
            toast(t("removedLogged"));
          }}
          onClose={() => setRemoving(null)}
        />
      )}
    </>
  );
}

// --- Activity log ---

const LOG_FILTERS: { id: string; label: StringKey }[] = [
  { id: "", label: "allActivity" },
  { id: "review.", label: "reviewsTab" },
  { id: "place.", label: "places" },
  { id: "user.", label: "users" },
  { id: "setting.", label: "logSettings" },
  { id: "transit.", label: "transit" },
];

function LogTab({ user }: { user?: string }) {
  const { t } = useSettings();
  const [action, setAction] = useState("");
  const feed = useFeed<AuditEntry>("/app/admin/audit", { action: action || undefined, target: user ? `user:${user}` : undefined }, (items) => ({ before: items.at(-1)?.id }));

  return (
    <>
      <div className="admin-filters">
        <div className="segmented">
          {LOG_FILTERS.map((x) => (
            <button key={x.id} className={action === x.id ? "active" : ""} onClick={() => setAction(x.id)}>
              {t(x.label)}
            </button>
          ))}
        </div>
      </div>
      <p className="small muted">{t("activityLogHint")}</p>
      {feed.items.length > 0 && (
        <div className="admin-list">
          {feed.items.map((e) => (
            <LogRow key={e.id} entry={e} />
          ))}
        </div>
      )}
      <FeedFooter
        feed={feed}
        empty={
          <>
            <Clock size={28} />
            <strong>{t("noActivity")}</strong>
          </>
        }
      />
    </>
  );
}

const LOG_ICONS: Record<AuditEntry["targetType"], ReactNode> = {
  user: <UserIcon size={16} />,
  review: <Star size={16} />,
  place: <MapPin size={16} />,
  setting: <Globe size={16} />,
  transit: <Bus size={16} />,
};

function LogRow({ entry: e }: { entry: AuditEntry }) {
  const { t, f } = useSettings();
  const d = e.details;
  const snap = d.snapshot;
  const onOff = (v: boolean | undefined) => t(v ? "on" : "off");
  const role = (r: unknown) => (typeof r === "string" && ["viewer", "collaborator", "admin"].includes(r) ? t(`role_${r as "viewer"}`) : String(r));

  // What changed, in a few words, after the sentence.
  const extra: ReactNode[] = [];
  if (e.action === "user.role") extra.push(`${role(d.from)} → ${role(d.to)}`);
  if (e.action === "user.create" && d.role) extra.push(role(d.role));
  if (e.action === "user.private") extra.push(t(d.private ? "makePrivate" : "makeVisible"));
  if (e.action.startsWith("setting.")) extra.push(onOff(d.enabled));
  if (e.action === "place.edit" && d.changes) extra.push(Object.keys(d.changes).join(", "));

  const reviews = snap?.reviews ?? [];
  return (
    <div className="admin-row">
      <span className={`admin-log-icon${e.action.endsWith("remove") || e.action.endsWith("delete") || e.action === "user.suspend" ? " bad" : ""}`}>{LOG_ICONS[e.targetType]}</span>
      <div className="admin-row-main">
        <span className="admin-log-text">
          {t(`audit_${e.action.replace(".", "_")}` as StringKey, { actor: e.actorName || e.actorId, target: e.targetLabel || e.targetId })}
          {extra.length > 0 && <span className="muted"> · {extra.join(" · ")}</span>}
        </span>
        <span className="small muted">
          <span title={new Date(e.at).toLocaleString(f.locale)}>{f.relative(e.at, t)}</span>
          {d.reason && (
            <>
              {" "}
              · {t("reason")}: <em>{d.reason}</em>
            </>
          )}
        </span>
        {/* What was removed, as it was. */}
        {snap && (snap.comment || snap.rating !== undefined) && e.targetType === "review" && (
          <div className="admin-snapshot">
            {snap.rating !== undefined && <Stars value={snap.rating} size={11} />}
            {snap.comment && <p className="admin-comment">{snap.comment}</p>}
          </div>
        )}
        {reviews.length > 0 && (
          <details className="admin-snapshot">
            <summary className="small muted">{t("removedReviews", { n: reviews.length })}</summary>
            {reviews.map((r, i) => (
              <div key={i} className="admin-snapshot-review">
                <span className="small">
                  <strong>{r.userName ?? r.placeName}</strong> <Stars value={r.rating} size={10} />
                </span>
                {r.comment && <p className="admin-comment">{r.comment}</p>}
              </div>
            ))}
          </details>
        )}
      </div>
    </div>
  );
}

// The to-do list (/saved): places to try, grouped by category. Saving a place puts it here; rating it
// moves it to "Done". "Everyone" shows what the whole group wants to try, and who.

import { Bookmark, ChevronDown, ChevronRight, CircleCheck, MapPin } from "@paulbayfield/ui";
import { useMemo, useState } from "react";
import type { Category, Place } from "../lib/api";
import { useApp } from "../lib/app";
import { useSettings } from "../lib/settings";
import { CATEGORIES, CategoryBadge, CategoryIcon, categoryLabel } from "./categories";
import { PriceTag } from "./Price";
import { Stars } from "./Stars";

type Scope = "mine" | "everyone";

export function SavedPage() {
  const { t, f } = useSettings();
  const { places } = useApp();
  const [scope, setScope] = useState<Scope>("mine");
  const [showDone, setShowDone] = useState(false);
  const all = places ?? [];

  const { todo, done } = useMemo(() => {
    if (scope === "everyone") {
      const wanted = all.filter((p) => p.savedAt || p.savedBy.length > 0);
      // Most wanted first.
      wanted.sort((a, b) => savers(b) - savers(a) || a.name.localeCompare(b.name, f.locale));
      return { todo: wanted, done: [] as Place[] };
    }
    const mine = all.filter((p) => p.savedAt).sort((a, b) => b.savedAt!.localeCompare(a.savedAt!));
    return { todo: mine.filter((p) => p.myRating === null), done: mine.filter((p) => p.myRating !== null) };
  }, [all, scope, f.locale]);

  const groups = CATEGORIES.map((c) => ({ category: c, items: todo.filter((p) => p.category === c) })).filter((g) => g.items.length > 0);

  return (
    <div className="saved-overlay">
      <div className="page saved-page">
        <div className="saved-head">
          <div className="segmented">
            <button className={scope === "mine" ? "active" : ""} onClick={() => setScope("mine")}>
              {t("mine")}
            </button>
            <button className={scope === "everyone" ? "active" : ""} onClick={() => setScope("everyone")}>
              {t("everyone")}
            </button>
          </div>
          <span className="muted small">{scope === "mine" ? t("toDoCount", { n: todo.length, done: done.length }) : t("placesCount", { n: todo.length })}</span>
        </div>

        {!places ? (
          <div className="skeleton" style={{ height: 240 }} />
        ) : todo.length === 0 && done.length === 0 ? (
          <div className="panel-empty">
            <Bookmark size={28} />
            <strong>{scope === "mine" ? t("noSaved") : t("nobodySaved")}</strong>
            <span className="muted small">{t("noSavedHint")}</span>
          </div>
        ) : (
          <>
            {todo.length === 0 && (
              <div className="saved-all-done">
                <CircleCheck size={18} />
                {t("allDone")}
              </div>
            )}
            {groups.map((g) => (
              <section key={g.category} className="saved-group">
                <h2 className="saved-group-title">
                  <CategoryIcon category={g.category as Category} size={16} />
                  {t(categoryLabel(g.category))}
                  <span className="saved-group-count">{g.items.length}</span>
                </h2>
                <div className="saved-grid">
                  {g.items.map((p) => (
                    <SavedCard key={p.id} place={p} scope={scope} />
                  ))}
                </div>
              </section>
            ))}
            {done.length > 0 && (
              <section className="saved-group">
                <button className="saved-group-title saved-done-toggle" onClick={() => setShowDone((s) => !s)} aria-expanded={showDone}>
                  {showDone ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                  {t("done")}
                  <span className="saved-group-count">{done.length}</span>
                </button>
                {showDone && (
                  <div className="saved-grid">
                    {done.map((p) => (
                      <SavedCard key={p.id} place={p} scope={scope} done />
                    ))}
                  </div>
                )}
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}

const savers = (p: Place) => p.savedBy.length + (p.savedAt ? 1 : 0);

function SavedCard({ place: p, scope, done }: { place: Place; scope: Scope; done?: boolean }) {
  const { t, f } = useSettings();
  const { openPlace, map, toggleSave } = useApp();
  const open = () => {
    openPlace(p.id);
    map?.flyTo(p.lng, p.lat);
  };
  // Mine: the others who also saved it. Everyone: who wants to go, me included.
  const others = f.list(p.savedBy);
  const who =
    scope === "mine"
      ? p.savedBy.length > 0 && t("alsoSavedBy", { names: others })
      : p.savedAt
        ? p.savedBy.length > 0
          ? t("youAndWantToGo", { names: others })
          : t("youWantToGo")
        : p.savedBy.length === 1
          ? t("wantsToGo", { name: others })
          : t("wantToGo", { names: others });

  return (
    <div className={`saved-card${done ? " done" : ""}`}>
      <CategoryBadge category={p.category} size={36} />
      <div className="saved-card-text">
        <button className="saved-card-name" onClick={open}>
          {p.name}
        </button>
        <span className="place-row-meta">
          {done && p.myRating !== null ? (
            <>
              <Stars value={p.myRating} size={11} />
              <span>{t("yourRating", { n: f.rating(p.myRating) })}</span>
            </>
          ) : p.rating !== null ? (
            <>
              <Stars value={p.rating} size={11} />
              <span>{f.rating(p.rating)}</span>
            </>
          ) : (
            <span>{t("notRated")}</span>
          )}
          {p.price !== null && (
            <span>
              · <PriceTag level={p.price} />
            </span>
          )}
        </span>
        {p.address && <span className="saved-card-address">{p.address}</span>}
        {who && <span className="saved-card-who">{who}</span>}
      </div>
      <div className="saved-card-actions">
        <button className="icon-button" title={t("showOnMap")} aria-label={t("showOnMap")} onClick={open}>
          <MapPin />
        </button>
        <button
          className={`icon-button${p.savedAt ? " saved-on" : ""}`}
          title={p.savedAt ? t("unsave") : t("save")}
          aria-label={p.savedAt ? t("unsave") : t("save")}
          aria-pressed={!!p.savedAt}
          onClick={() => void toggleSave(p)}
        >
          <Bookmark filled={!!p.savedAt} />
        </button>
      </div>
    </div>
  );
}

/** "Save" / "Saved" on a place, for the place panel. */
export function SaveButton({ place }: { place: Place }) {
  const { t } = useSettings();
  const { toggleSave } = useApp();
  return (
    <button className={`text-button${place.savedAt ? " saved-on" : ""}`} aria-pressed={!!place.savedAt} title={`${place.savedAt ? t("unsave") : t("save")} (S)`} onClick={() => void toggleSave(place)}>
      <Bookmark size={14} filled={!!place.savedAt} />
      {place.savedAt ? t("savedLabel") : t("save")}
    </button>
  );
}

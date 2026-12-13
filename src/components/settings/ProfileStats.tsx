// Settings → Profile: your stats and taste, built by the server from your reviews (each one is a visit),
// your comments and your to-do list. The assistant (MCP) reads the same profile.

import { useApi } from "@paulbayfield/ui";
import type { Profile } from "../../lib/api";
import { useSettings } from "../../lib/settings";
import { CategoryIcon, categoryLabel } from "../categories";
import { priceSymbol } from "../Price";
import { Stars } from "../Stars";

export function ProfileStats({ userId }: { userId: string }) {
  const { t, f } = useSettings();
  const { data: profile } = useApi<Profile>(`/app/profiles/${encodeURIComponent(userId)}`, true);

  if (!profile) return <div className="skeleton" style={{ height: 160 }} />;
  const { stats, taste } = profile;
  if (stats.visits === 0 && stats.placesAdded === 0 && stats.todo.open === 0) {
    return (
      <section>
        <h3>{t("yourStats")}</h3>
        <p className="settings-empty">{t("noVisitsYet")}</p>
      </section>
    );
  }

  const compared = stats.comparedToFriends;
  const month = new Intl.DateTimeFormat(f.locale, { month: "short" });
  const monthLong = new Intl.DateTimeFormat(f.locale, { month: "long", year: "numeric" });
  const maxMonth = Math.max(1, ...stats.activity.map((m) => m.visits));
  const maxCategory = Math.max(1, ...taste.categories.map((c) => c.visits));
  const maxStars = Math.max(1, ...stats.ratings.map((r) => r.count));

  return (
    <>
      <section>
        <h3>{t("yourStats")}</h3>
        <div className="stat-tiles">
          <Tile label={t("statVisits")} value={f.number(stats.visits)} hint={t("statLast30", { n: stats.visitsLast30Days })} />
          <Tile
            label={t("statAverage")}
            value={stats.averageRating === null ? "–" : `${f.rating(stats.averageRating)} ★`}
            hint={
              compared === null
                ? undefined
                : Math.abs(compared) < 0.05
                  ? t("sameAsFriends")
                  : t(compared > 0 ? "aboveFriends" : "belowFriends", { n: f.rating(Math.abs(compared)) })
            }
          />
          <Tile label={t("statToDo")} value={f.number(stats.todo.open)} hint={t("statToDoDone", { n: stats.todo.done })} />
          <Tile label={t("statPlacesAdded")} value={f.number(stats.placesAdded)} />
          <Tile label={t("statComments")} value={f.number(stats.comments)} />
          <Tile label={t("usualPrice")} value={taste.averagePrice === null ? "–" : priceSymbol(Math.round(taste.averagePrice))} />
        </div>
      </section>

      {stats.visits > 0 && (
        <section>
          <h3>{t("activity")}</h3>
          <p className="settings-hint">{t("activityHint")}</p>
          <div className="activity-chart" role="img" aria-label={t("activity")}>
            {stats.activity.map((m) => {
              const date = new Date(`${m.month}-01T12:00:00`);
              return (
                <div key={m.month} className="activity-col" title={t("monthVisits", { month: monthLong.format(date), n: m.visits })}>
                  <div className="activity-track">
                    <div className="activity-bar" style={{ height: `${(m.visits / maxMonth) * 100}%` }} />
                  </div>
                  <span className="activity-label">{month.format(date)}</span>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {taste.categories.length > 0 && (
        <section>
          <h3>{t("favouriteCategories")}</h3>
          <div className="hbars">
            {taste.categories.map((c) => (
              <div key={c.category} className="hbar-row" title={`${t(categoryLabel(c.category))}: ${t("visitsN", { n: c.visits })}, ${f.rating(c.averageRating)} ★`}>
                <span className="hbar-label">
                  <CategoryIcon category={c.category} size={14} />
                  {t(categoryLabel(c.category))}
                </span>
                <span className="hbar-track">
                  <span className="hbar-fill" style={{ width: `${(c.visits / maxCategory) * 100}%` }} />
                </span>
                <span className="hbar-value">
                  {f.number(c.visits)} · {f.rating(c.averageRating)} ★
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      {stats.visits > 0 && (
        <section>
          <h3>{t("ratingStyle")}</h3>
          <div className="hbars">
            {[...stats.ratings].reverse().map((r) => (
              <div key={r.stars} className="hbar-row" title={`${r.stars} ★: ${t("visitsN", { n: r.count })}`}>
                <span className="hbar-label">{r.stars} ★</span>
                <span className="hbar-track">
                  <span className="hbar-fill" style={{ width: `${(r.count / maxStars) * 100}%` }} />
                </span>
                <span className="hbar-value">{f.number(r.count)}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      {taste.keywords.length > 0 && (
        <section>
          <h3>{t("inYourWords")}</h3>
          <p className="settings-hint">{t("inYourWordsHint")}</p>
          <div className="keyword-chips">
            {taste.keywords.map((k) => (
              <span key={k.word} className="badge" title={t("commentsN", { n: k.count })}>
                {k.word}
              </span>
            ))}
          </div>
        </section>
      )}

      {taste.favourites.length > 0 && (
        <section>
          <h3>{t("favourites")}</h3>
          <div className="settings-list">
            {taste.favourites.map((v) => (
              <div key={v.placeId} className="settings-list-row">
                <CategoryIcon category={v.category} />
                <div className="settings-list-main">
                  <span>{v.name}</span>
                  {v.comment && <span className="small muted">{v.comment}</span>}
                </div>
                <Stars value={v.rating} size={12} />
              </div>
            ))}
          </div>
        </section>
      )}
    </>
  );
}

function Tile({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="stat-tile">
      <span className="stat-tile-label">{label}</span>
      <span className="stat-tile-value">{value}</span>
      {hint && <span className="stat-tile-hint">{hint}</span>}
    </div>
  );
}

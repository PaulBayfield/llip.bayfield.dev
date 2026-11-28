// Someone's profile: every place they rated, with their rating and comment. Opens from a review's
// author or "Added by". An admin can make a profile private (Moderation → Users): the server then
// refuses it to everyone but its owner.

import { useMemo, useState } from "react";
import type { UserPlaces } from "../lib/api";
import { useApp } from "../lib/app";
import { useApi } from "../lib/hooks";
import { useSettings } from "../lib/settings";
import { CategoryIcon, categoryName } from "./categories";
import { Avatar, Dialog } from "./common";
import { Lock } from "./icons";
import { priceSymbol } from "./Price";
import { Stars } from "./Stars";

type Sort = "recent" | "best";

export function UserProfileDialog({ userId, onClose }: { userId: string; onClose: () => void }) {
  const { t, f } = useSettings();
  const { me, openPlace } = useApp();
  const { data, error } = useApi<UserPlaces>(`/app/profiles/${encodeURIComponent(userId)}/places`, true);
  const [sort, setSort] = useState<Sort>("recent");

  const places = useMemo(() => {
    const list = [...(data?.places ?? [])];
    if (sort === "best") list.sort((a, b) => b.rating - a.rating || +new Date(b.visitedAt) - +new Date(a.visitedAt));
    return list;
  }, [data, sort]);

  const user = data?.user;
  const average = places.length ? places.reduce((n, p) => n + p.rating, 0) / places.length : null;
  const self = userId === me.id;

  return (
    <Dialog title={user ? (self ? t("yourPlaces") : user.name) : t("profile")} onClose={onClose} wide>
      {error ? (
        <p className="settings-empty">{error}</p>
      ) : !user ? (
        <div className="skeleton" style={{ height: 200 }} />
      ) : (
        <div className="user-profile">
          <div className="user-profile-head">
            <Avatar name={user.name} size={40} />
            <div className="user-profile-who">
              <span>
                <strong>{user.name}</strong> <span className="muted small">@{user.id}</span>
                {user.privateProfile && (
                  <span className="badge" title={t("privateProfileHint")}>
                    <Lock size={11} /> {t("privateProfile")}
                  </span>
                )}
              </span>
              <span className="small muted">
                {t("memberSince", { when: f.mediumDate(user.memberSince) })} · {t("ratedN", { n: places.length })}
                {average !== null && ` · ${t("averageN", { n: f.rating(average) })}`}
              </span>
            </div>
          </div>

          {places.length === 0 ? (
            <p className="settings-empty">{self ? t("noVisitsYet") : t("nothingRatedYet", { name: user.name })}</p>
          ) : (
            <>
              <div className="segmented">
                <button className={sort === "recent" ? "active" : ""} onClick={() => setSort("recent")}>
                  {t("sortRecent")}
                </button>
                <button className={sort === "best" ? "active" : ""} onClick={() => setSort("best")}>
                  {t("sortBest")}
                </button>
              </div>
              <div className="settings-list user-profile-list">
                {places.map((p) => (
                  <button
                    key={p.id}
                    className="settings-list-row user-profile-row"
                    title={t("showOnMap")}
                    onClick={() => {
                      onClose();
                      openPlace(p.id);
                    }}
                  >
                    <CategoryIcon category={p.category} />
                    <div className="settings-list-main">
                      <span>{p.name}</span>
                      <span className="small muted">
                        {t(categoryName(p.category))}
                        {p.price !== null && ` · ${priceSymbol(p.price)}`}
                        {` · ${f.relative(p.visitedAt, t)}`}
                      </span>
                      {p.comment && <span className="small user-profile-comment">{p.comment}</span>}
                    </div>
                    <Stars value={p.rating} size={12} />
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </Dialog>
  );
}

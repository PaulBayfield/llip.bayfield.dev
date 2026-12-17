// Llip's results in the search palette (Ctrl+K): pages, places, categories and seasons, and addresses
// from the server's geocoder (with the option to add one). The shell adds the settings pages.

import { useCallback, useRef, type ReactNode } from "react";
import { Bookmark, Calendar, Clock, MapIcon, MapPin, Plus, Shield, Users, useToast, type SearchLookup, type SearchResult, type SearchSource } from "@paulbayfield/ui";
import { api, canContribute, newGeoSession, query as qs, resolveGeo, type GeoResult } from "../lib/api";
import type { AppContextValue } from "../lib/app";
import { useSettings } from "../lib/settings";
import type { StringKey } from "../lib/i18n";
import { CATEGORIES, CategoryBadge, CategoryIcon, categoryLabel } from "./categories";
import { SEASONS, SeasonIcon, seasonLabel } from "./seasons";

export function useSearch({ me, places, openPlace, setQuery, map, navigate }: AppContextValue): SearchSource {
  const { t, f } = useSettings();
  return useCallback(
    (q, keep) => {
      const out: SearchResult[] = [];
      if (q) {
        const pages: [StringKey, ReactNode, () => void][] = [
          ["map", <MapIcon size={16} />, () => navigate({ name: "map" })],
          ["toDo", <Bookmark size={16} />, () => navigate({ name: "saved" }, {})],
          ["planned", <Calendar size={16} />, () => navigate({ name: "plans" }, {})],
          ...(me.role === "admin"
            ? ([
                ["moderation", <Shield size={16} />, () => navigate({ name: "admin" }, {})],
                ["users", <Users size={16} />, () => navigate({ name: "admin" }, { tab: "users" })],
                ["activityLog", <Clock size={16} />, () => navigate({ name: "admin" }, { tab: "log" })],
              ] as [StringKey, ReactNode, () => void][])
            : []),
        ];
        for (const [label, icon, run] of pages) if (keep(t(label))) out.push({ key: `page:${label}`, section: t("pages"), title: t(label), icon, run });
      }
      const matching = (places ?? []).filter((p) => keep(p.name) || (!!q && (keep(p.address) || keep(t(categoryLabel(p.category))))));
      for (const p of matching.slice(0, q ? 20 : 8)) {
        out.push({
          key: `place:${p.id}`,
          section: t("places"),
          title: p.name,
          extra: p.rating !== null ? `★ ${f.rating(p.rating)}` : p.address,
          icon: <CategoryBadge category={p.category} size={22} />,
          run: () => {
            openPlace(p.id);
            map?.flyTo(p.lng, p.lat);
          },
        });
      }
      if (q) {
        for (const c of CATEGORIES.filter((c) => keep(t(categoryLabel(c)))))
          out.push({ key: `cat:${c}`, section: t("categories"), title: t(categoryLabel(c)), icon: <CategoryIcon category={c} />, run: () => setQuery({ category: c }) });
        for (const s of SEASONS.filter((s) => keep(t(seasonLabel(s)))))
          out.push({ key: `season:${s}`, section: t("seasons"), title: t(seasonLabel(s)), icon: <SeasonIcon season={s} />, run: () => setQuery({ season: s }) });
      }
      return out;
    },
    [me, places, t, f, openPlace, setQuery, map, navigate],
  );
}

/** Addresses, from the server's geocoder (near the map's centre), once three letters are typed; the
 *  first one can be added as a place. */
export function useAddressLookup({ me, map, server, startDraft }: AppContextValue): SearchLookup | undefined {
  const { t, lang } = useSettings();
  const toast = useToast();
  // One geocoder session per palette opening would be ideal; one per screen keeps Google's billing low enough.
  const session = useRef(newGeoSession());
  const lookup = useCallback<SearchLookup>(
    async (raw) => {
      const text = raw.trim();
      if (text.length < 3) return [];
      const c = map?.center();
      const hits = (await api<GeoResult[]>(`/app/geocode${qs({ q: text, lat: c?.lat.toFixed(4), lng: c?.lng.toFixed(4), lang, session: session.current })}`)).slice(0, 5);
      /** A picked address with its position (Google suggestions are looked up first). */
      const located = (a: GeoResult, then: (l: Awaited<ReturnType<typeof resolveGeo>>) => void) => () =>
        void resolveGeo(a, lang, session.current).then(then, (e: Error) => toast(e.message, "error"));
      const out: SearchResult[] = hits.map((a, i) => ({
        key: `addr:${i}:${a.placeId ?? `${a.lat},${a.lng}`}`,
        section: t("addresses"),
        title: a.name,
        extra: a.address,
        icon: <MapPin size={16} />,
        run: located(a, (l) => map?.flyTo(l.lng, l.lat, l.poi ? 17 : 13)),
      }));
      if (hits[0] && canContribute(me)) {
        const a = hits[0];
        out.push({
          key: "add",
          section: t("addresses"),
          title: `${t("addPlace")}: ${a.name}`,
          icon: <Plus size={16} />,
          run: located(a, (l) => {
            startDraft({ name: l.poi ? l.name : "", address: l.address, lat: l.lat, lng: l.lng, category: l.category ?? "other", url: l.url ?? "", price: l.price ?? null });
            map?.flyTo(l.lng, l.lat, 16);
          }),
        });
      }
      return out;
    },
    [me, map, lang, t, toast, startDraft],
  );
  return server?.geocoder === null ? undefined : lookup;
}

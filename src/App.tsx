import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppShell, ErrorBoundary, Floating, Plus, SignIn, ToastProvider, api, invalidate, useApi, useAuth, useShell, useToast } from "@paulbayfield/ui";
import { canContribute, type GeoResult, type Me, type Place, type ServerInfo, type TransitMap, type TransitView } from "./lib/api";
import { AppContext, densest, matches, type AppContextValue, type Draft, type ListFilter, type MapApi } from "./lib/app";
import { useRouter } from "./lib/router";
import { SettingsProvider, useSettings } from "./lib/settings";
import { LlipSidebar } from "./components/Sidebar";
import { useAddressLookup, useSearch } from "./components/search";
import { useSettingsPages, useShortcuts } from "./components/settings/pages";
import { UserProfileDialog } from "./components/UserProfileDialog";
import { SavedPage } from "./components/SavedPage";
import { PlansPage } from "./components/PlansPage";
import { AdminPage } from "./components/AdminPage";
import { TransitWindow } from "./components/TransitWindow";
import type { TransitFocus } from "./components/MapView";
import { PublicPage } from "./components/PublicPage";
import { MapView } from "./components/MapView";
import { PlaceDetails, PlacePanel } from "./components/PlacePanel";
import { PlacePopover } from "./components/PlacePopover";
import { categoryLabel, isCategory } from "./components/categories";
import { isSeason, seasonLabel } from "./components/seasons";

export default function App() {
  return (
    <SettingsProvider>
      <ToastProvider>
        <Root />
      </ToastProvider>
    </SettingsProvider>
  );
}

function Root() {
  const router = useRouter();
  // The public page needs no account: it never asks who is signed in.
  if (router.route.name === "public") return <PublicPage place={router.route.place} navigate={router.navigate} />;
  return <SignedIn router={router} />;
}

function SignedIn({ router }: { router: ReturnType<typeof useRouter> }) {
  const { t } = useSettings();
  const { me, setMe, reload, signOut, signinError } = useAuth<Me>();
  if (me === undefined) return <div className="splash" />;
  if (me === null) return <SignIn appName={t("appName")} tagline={t("signInTagline")} error={signinError} onSignedIn={reload} />;
  return <Shell me={me} setMe={setMe} router={router} signOut={signOut} />;
}

const emptyDraft = (patch?: Partial<Draft>): Draft => ({
  name: "",
  category: "other",
  lat: null,
  lng: null,
  address: "",
  url: "",
  price: null,
  restricted: false,
  season: null,
  rating: 0,
  comment: "",
  save: false,
  ...patch,
});

function Shell({ me, setMe, router, signOut }: { me: Me; setMe: (me: Me) => void; router: ReturnType<typeof useRouter>; signOut: () => void }) {
  const { settings, update, t, lang } = useSettings();
  const [profileUser, setProfileUser] = useState<string | null>(null);
  const [draft, setDraftState] = useState<Draft | null>(null);
  const [map, setMap] = useState<MapApi | null>(null);
  const [menu, setMenu] = useState<{ lng: number; lat: number; x: number; y: number } | null>(null);
  const server = useApi<ServerInfo>("/app/server").data;
  const placesReq = useApi<Place[]>("/app/places", true);
  // Public transport: the layer (when on), and the window's lines and stations, back to front.
  // useApi keeps its last data when its path goes null: turning the layer off must drop it here.
  const transitOn = !!server?.transit && settings.transit;
  const transitMap = useApi<TransitMap>(transitOn ? "/app/transit/map" : null).data;
  const transitData = transitOn ? (transitMap ?? null) : null;
  const [transitStack, setTransitStack] = useState<TransitView[]>([]);
  const [transitFocus, setTransitFocus] = useState<TransitFocus | null>(null);
  const openTransit = useCallback((view: TransitView) => {
    // Opening a stop or a line (from a place's details, say) turns the layer on: it's what the window is about.
    if (!settings.transit) update({ transit: true });
    setTransitStack((s) => {
      const top = s[s.length - 1];
      if (top && JSON.stringify(top) === JSON.stringify(view)) return s;
      // A short trail is enough to go back.
      return [...s.slice(-9), view];
    });
  }, [settings.transit, update]);
  const closeTransit = useCallback(() => {
    setTransitStack([]);
    setTransitFocus(null);
  }, []);

  const r = router.route;
  // The shell closes the phone's sidebar when `location` is a new object, and rebuilds the whole page when
  // its content differs. The map stays under every page: a new object each time, always saying the same.
  const location = useMemo(() => ({ app: "llip" }), [r]);
  const category = isCategory(router.query.category) ? router.query.category : null;
  const season = isSeason(router.query.season) ? router.query.season : null;
  const list: ListFilter = (["mine", "unrated", "top"] as const).find((l) => l === router.query.filter) ?? "all";
  const visible = useMemo(() => (placesReq.data ?? []).filter((p) => matches(p, me, category, list, season)), [placesReq.data, me, category, list, season]);

  // Live updates: whatever anyone adds, edits or rates shows up on every open screen.
  const toast = useToast();
  const live = useRef({ reload: placesReq.reload, place: r.place, me: me.id, t, toast, close: () => {} });
  live.current = { ...live.current, reload: placesReq.reload, place: r.place, me: me.id, t, toast };
  useEffect(() => {
    let connected = false;
    const es = new EventSource("/api/app/events");
    // After a reconnection, catch up on what was missed while offline.
    es.addEventListener("ready", () => {
      if (connected) {
        invalidate("/app/places");
        live.current.reload();
      }
      connected = true;
    });
    es.addEventListener("change", (e) => {
      const change = JSON.parse((e as MessageEvent<string>).data) as LiveChange;
      const { reload, place, me, t, toast, close } = live.current;
      invalidate("/app/places");
      reload();
      window.dispatchEvent(new CustomEvent<LiveChange>("llip:change", { detail: change }));
      if (change.kind === "place" && change.action === "deleted" && change.placeId === place) close();
      // No name: someone with a private profile (see server/src/events.ts).
      if (change.by === me || !change.byName) return;
      if (change.kind === "place" && change.action === "created") toast(t("liveAdded", { name: change.byName, place: change.name }));
      else if (change.kind === "review" && change.action === "created") toast(t("liveReviewed", { name: change.byName, place: change.name }));
    });
    return () => es.close();
  }, []);

  // On opening, show where most places are (unless a shared link points at one place).
  const [centered, setCentered] = useState(false);
  useEffect(() => {
    if (centered || !map || !placesReq.data) return;
    setCentered(true);
    if (!r.place) map.fitPlaces(densest(placesReq.data), false);
  }, [centered, map, placesReq.data, r.place]);

  // A shared link (/p/<id>): fly there once the map and places are in.
  const [flewTo, setFlewTo] = useState<string | null>(null);
  useEffect(() => {
    if (!map || !r.place || flewTo === r.place) return;
    const p = placesReq.data?.find((p) => p.id === r.place);
    if (p) {
      map.flyTo(p.lng, p.lat);
      setFlewTo(r.place);
    }
  }, [map, r.place, placesReq.data, flewTo]);

  // As in Calendar: the open place shows in a popup on the map, or in the side panel (which then
  // opens for it even when hidden).
  const inPopover = r.name === "map" && !!r.place && !draft && settings.placeDetails === "popover";
  const inPanel = r.name === "map" && !!r.place && !inPopover;
  const popoverPlace = inPopover ? placesReq.data?.find((p) => p.id === r.place) : undefined;
  const openPlace = (id: string | null) => {
    setDraftState(null);
    setFlewTo(id);
    router.navigate(id ? { name: "map", place: id } : { name: "map" });
  };
  const closePlace = useCallback(() => router.navigate({ name: "map" }), [router.navigate]);
  // Someone deleted the place on screen: back to the list.
  live.current.close = () => openPlace(null);

  /** Clicking the map while adding: fill the address from the spot, unless one was typed. */
  const moveDraft = (lng: number, lat: number) => {
    setDraftState((d) => (d ? { ...d, lng, lat } : d));
    if (server && server.geocoder === null) return;
    void api<GeoResult | null>(`/app/reverse?lat=${lat}&lng=${lng}&lang=${lang}`)
      .then((hit) => {
        if (!hit) return;
        setDraftState((d) => {
          if (!d || d.lat !== lat || d.lng !== lng) return d;
          // Name and category: filled by an earlier click (not typed or picked) → replaced too.
          const nameFree = !d.name || d.name === auto.name;
          const categoryFree = d.category === "other" || d.category === auto.category;
          const name = nameFree ? (hit.poi ? hit.name : "") : d.name;
          const category = categoryFree ? (hit.poi && hit.category ? hit.category : "other") : d.category;
          if (nameFree) auto.name = name || null;
          if (categoryFree) auto.category = category === "other" ? null : category;
          return {
            ...d,
            address: d.address && !autoAddress.has(d.address) ? d.address : (autoAddress.add(hit.address || hit.name), hit.address || hit.name),
            name,
            category,
          };
        });
      })
      .catch(() => {});
  };

  const toggleSave = async (p: Place) => {
    try {
      await api(`/app/places/${p.id}/save`, { method: p.savedAt ? "DELETE" : "PUT" });
      invalidate("/app/places");
      placesReq.reload();
      toast(p.savedAt ? t("unsaved") : t("savedToList"));
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };

  const startDraft = (patch?: Partial<Draft>) => {
    setMenu(null);
    if (!canContribute(me)) return;
    // The form picks its spot on the map.
    if (r.name !== "map") router.navigate({ name: "map" });
    auto.name = auto.category = null;
    setDraftState(emptyDraft(patch));
  };

  const value: AppContextValue = {
    me,
    setMe,
    server,
    route: r,
    query: router.query,
    navigate: router.navigate,
    setQuery: router.setQuery,
    places: placesReq.data,
    visible,
    category,
    season,
    list,
    reloadPlaces: () => {
      invalidate("/app/places");
      placesReq.reload();
    },
    openPlace,
    startDraft,
    draft,
    setDraft: setDraftState,
    map,
    openProfile: (id) => setProfileUser(id),
    toggleSave,
    openTransit,
  };

  const title = r.name === "saved" ? t("toDo") : r.name === "plans" ? t("planned") : r.name === "admin" ? t("moderation") : category ? t(categoryLabel(category)) : season ? t(seasonLabel(season)) : list === "mine" ? t("myPlaces") : list === "unrated" ? t("toTry") : list === "top" ? t("topRated") : t("map");

  const open = r.place ? placesReq.data?.find((p) => p.id === r.place) : undefined;
  const shortcuts = useShortcuts({
    add: canContribute(me) && !draft ? () => startDraft() : undefined,
    save: open ? () => void toggleSave(open) : undefined,
    fit: r.name === "map" ? () => map?.fitPlaces(visible) : undefined,
  });
  const settingsPages = useSettingsPages(value, shortcuts);
  const search = useSearch(value);
  const lookup = useAddressLookup(value);

  return (
    <AppContext.Provider value={value}>
      <AppShell
        user={me}
        signOut={signOut}
        version={server?.version && server.version !== "dev" ? server.version : __APP_VERSION__}
        title={title}
        loading={placesReq.loading && !placesReq.data}
        actions={
          canContribute(me) && (
            // On the phone map, the round button at the bottom adds instead.
            <button className={`text-button${r.name === "map" ? " hide-mobile" : ""}`} title={`${t("addPlace")} (N)`} disabled={!!draft} onClick={() => startDraft()}>
              <Plus size={14} />
              <span className="hide-mobile">{t("addPlace")}</span>
            </button>
          )
        }
        fab={
          canContribute(me) &&
          r.name === "map" &&
          !r.place &&
          !draft && (
            <button className="fab" onClick={() => startDraft()}>
              <Plus size={20} />
              {t("addPlace")}
            </button>
          )
        }
        sidebar={<LlipSidebar />}
        panel={r.name === "map" || draft ? <PlacePanel details={!inPopover} /> : undefined}
        panelFocus={!!draft || inPanel}
        onPanelDismiss={() => (draft ? setDraftState(null) : closePlace())}
        search={search}
        searchLookup={lookup}
        searchPlaceholder={t("searchPlaceholder")}
        settings={settingsPages}
        shortcuts={shortcuts}
        prefs={{ values: { globe: settings.globe }, apply: ({ globe }) => globe !== undefined && update({ globe }) }}
        onEscape={() => {
          if (menu) {
            setMenu(null);
            return true;
          }
          // The place open in a popup on the map (one in the panel is the shell's).
          if (inPopover && !document.activeElement?.closest("input, textarea, select, [contenteditable]")) {
            closePlace();
            return true;
          }
          return false;
        }}
        contentClassName="map-content"
        location={location}
      >
        <MapView
          places={visible}
          selected={r.place ?? null}
          onSelect={(id) => openPlace(id)}
          draft={draft}
          onDraftMove={moveDraft}
          onContextMenu={canContribute(me) ? setMenu : () => {}}
          onReady={setMap}
          closeOnEmptyClick={settings.placeDetails === "popover"}
          transit={{
            data: transitData,
            focus: transitFocus,
            onSelect: openTransit,
            available: !!server?.transit,
            on: settings.transit,
            onToggle: (on) => update({ transit: on }),
          }}
        />
        {transitStack.length > 0 && r.name === "map" && (
          <TransitWindow
            stack={transitStack}
            onOpen={openTransit}
            onBack={() => setTransitStack((s) => s.slice(0, -1))}
            onClose={closeTransit}
            onFocus={setTransitFocus}
          />
        )}
        {draft && draft.lat === null && <div className="map-hint">{t("pickOnMap")}</div>}
        {/* A page that fails leaves the map alone, and is forgotten on the next one. */}
        <ErrorBoundary key={r.name} message={t("pageFailed")} retry={t("retry")}>
          {r.name === "saved" && <SavedPage />}
          {r.name === "plans" && <PlansPage />}
          {r.name === "admin" && me.role === "admin" && <AdminPage />}
        </ErrorBoundary>
        {menu && <MapMenu at={menu} onClose={() => setMenu(null)} onAdd={() => startDraft({ lat: menu.lat, lng: menu.lng })} onReverse={moveDraft} />}
        {popoverPlace && (
          <PlacePopover lng={popoverPlace.lng} lat={popoverPlace.lat} onClose={closePlace}>
            <PlaceDetails key={popoverPlace.id} id={popoverPlace.id} variant="popover" />
          </PlacePopover>
        )}
        {profileUser && <ProfileDialog userId={profileUser} onClose={() => setProfileUser(null)} />}
      </AppShell>
    </AppContext.Provider>
  );
}

/** Someone's profile. Opened from Settings → Profile, Settings closes: the places it lists open on the map, behind. */
function ProfileDialog({ userId, onClose }: { userId: string; onClose: () => void }) {
  const { closeSettings } = useShell();
  useEffect(() => closeSettings(), [closeSettings]);
  return <UserProfileDialog key={userId} userId={userId} onClose={onClose} />;
}

/** A change someone made, pushed by the server (see server/src/events.ts). */
export interface LiveChange {
  kind: "place" | "review";
  action: "created" | "updated" | "deleted";
  placeId: string;
  name: string;
  by: string;
  byName: string;
}

/** Addresses filled in from a map click (replaced by the next click, unlike typed ones). */
const autoAddress = new Set<string>();
/** The name and category the last map click filled in, so the next click can replace them. */
const auto: { name: string | null; category: string | null } = { name: null, category: null };

/** Right-click (or long press) on the map: add a place there. */
function MapMenu({ at, onClose, onAdd, onReverse }: { at: { lng: number; lat: number; x: number; y: number }; onClose: () => void; onAdd: () => void; onReverse: (lng: number, lat: number) => void }) {
  const { t } = useSettings();
  const anchor = useMemo(() => {
    const el = document.querySelector(".map-content") as HTMLElement | null;
    const box = el?.getBoundingClientRect();
    const fake = { getBoundingClientRect: () => new DOMRect((box?.left ?? 0) + at.x, (box?.top ?? 0) + at.y, 0, 0), contains: () => false } as unknown as HTMLElement;
    return { current: fake };
  }, [at]);
  return (
    <Floating anchor={anchor} onClose={onClose} className="menu-floating">
      <div className="menu" role="menu">
        <div className="menu-label tabular">
          {at.lat.toFixed(5)}, {at.lng.toFixed(5)}
        </div>
        <button
          onClick={() => {
            onAdd();
            onReverse(at.lng, at.lat);
          }}
        >
          <span>{t("addPlaceHere")}</span>
          <Plus size={14} />
        </button>
      </div>
    </Floating>
  );
}

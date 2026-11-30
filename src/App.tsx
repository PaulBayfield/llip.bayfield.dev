import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, ApiError, canContribute, type GeoResult, type Me, type Place, type ServerInfo, type TransitMap, type TransitView } from "./lib/api";
import { AppContext, densest, matches, type AppContextValue, type Draft, type ListFilter, type MapApi, type SettingsPage } from "./lib/app";
import { MOBILE_QUERY, invalidate, useApi, useMediaQuery } from "./lib/hooks";
import { useRouter } from "./lib/router";
import { SettingsProvider, useSettings } from "./lib/settings";
import { ToastProvider, useToast } from "./components/common";
import { Sidebar } from "./components/Sidebar";
import { SignIn } from "./components/SignIn";
import { SettingsDialog } from "./components/SettingsDialog";
import { SearchDialog } from "./components/SearchDialog";
import { UserProfileDialog } from "./components/UserProfileDialog";
import { SavedPage } from "./components/SavedPage";
import { AdminPage } from "./components/AdminPage";
import { TransitWindow } from "./components/TransitWindow";
import type { TransitFocus } from "./components/MapView";
import { PublicPage } from "./components/PublicPage";
import { Toolbar } from "./components/Toolbar";
import { MapView } from "./components/MapView";
import { PlaceDetails, PlacePanel } from "./components/PlacePanel";
import { PlacePopover } from "./components/PlacePopover";
import { categoryLabel, isCategory } from "./components/categories";
import { isSeason, seasonLabel } from "./components/seasons";
import { Dropdown as Floating } from "./components/pickers";
import { Plus } from "./components/icons";
import { usePrefsSync } from "./lib/prefs";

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
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  // Set by the server when single sign-on fails (it redirects back with ?signin_error=…).
  const [signinError] = useState(() => new URLSearchParams(location.search).get("signin_error"));

  const loadMe = useCallback(() => {
    api<Me>("/auth/me").then(setMe, (e) => {
      // Only an answer from the server signs out: while it can't be reached (or restarts), keep trying.
      if (e instanceof ApiError && e.status >= 400 && e.status < 500) setMe(null);
      else window.setTimeout(loadMe, 3000);
    });
  }, []);

  useEffect(() => loadMe(), [loadMe]);

  useEffect(() => {
    if (signinError) router.setQuery({ signin_error: undefined }, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Any API call answering 401 means the session ended (expired, signed out elsewhere).
  useEffect(() => {
    const onSignedOut = () => setMe(null);
    window.addEventListener("llip:signed-out", onSignedOut);
    return () => window.removeEventListener("llip:signed-out", onSignedOut);
  }, []);

  if (me === undefined) return <div className="splash" />;
  if (me === null) return <SignIn error={signinError} onSignedIn={loadMe} />;
  return <Shell me={me} setMe={setMe} router={router} onSignedOut={() => setMe(null)} />;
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

function Shell({ me, setMe, router, onSignedOut }: { me: Me; setMe: (me: Me) => void; router: ReturnType<typeof useRouter>; onSignedOut: () => void }) {
  const { settings, update, t, lang } = useSettings();
  // Shared with the other bayfield.dev apps (prefs.bayfield.dev).
  usePrefsSync({ theme: settings.theme, customThemes: settings.customThemes, customTheme: settings.customTheme, language: settings.language, globe: settings.globe }, update);
  const mobile = useMediaQuery(MOBILE_QUERY);
  const [drawer, setDrawer] = useState(false);
  const [mobilePanel, setMobilePanel] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [profileUser, setProfileUser] = useState<string | null>(null);
  const [draft, setDraftState] = useState<Draft | null>(null);
  const [map, setMap] = useState<MapApi | null>(null);
  const [menu, setMenu] = useState<{ lng: number; lat: number; x: number; y: number } | null>(null);
  const [settingsPage, setSettingsPage] = useState<SettingsPage | null>(() => {
    const p = new URLSearchParams(location.search).get("settings");
    return p ? (p as SettingsPage) : null;
  });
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

  useEffect(() => {
    if (new URLSearchParams(location.search).has("settings")) router.setQuery({ settings: undefined }, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const r = router.route;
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

  // Close the drawers when navigating on phones.
  useEffect(() => {
    setDrawer(false);
  }, [r]);

  const sidebarVisible = mobile ? drawer : settings.sidebar;
  // As in Calendar: the open place shows in a popup on the map, or in the side panel (which then
  // opens for it even when hidden).
  const inPopover = r.name === "map" && !!r.place && !draft && settings.placeDetails === "popover";
  const inPanel = r.name === "map" && !!r.place && !inPopover;
  const popoverPlace = inPopover ? placesReq.data?.find((p) => p.id === r.place) : undefined;
  const panelVisible = !!draft || (r.name === "map" && (mobile ? mobilePanel || inPanel : settings.panel || inPanel));
  const toggleSidebar = () => (mobile ? setDrawer((d) => !d) : update({ sidebar: !settings.sidebar }));
  const togglePanel = () => {
    if (draft) return setDraftState(null);
    if (mobile) {
      if (inPanel) router.navigate({ name: "map" });
      setMobilePanel((p) => !p);
    } else {
      // Closing the panel closes the place it shows, as in Calendar.
      if (panelVisible && inPanel) router.navigate({ name: "map" });
      update({ panel: !panelVisible });
    }
  };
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
    if (mobile) setDrawer(false);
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
    openSettings: (page) => setSettingsPage(page ?? "profile"),
    signOut: () => {
      void api("/auth/logout", { method: "POST" }).finally(() => {
        invalidate();
        onSignedOut();
      });
    },
    sidebarVisible,
    toggleSidebar,
    panelVisible,
    togglePanel,
    openSearch: () => setSearchOpen(true),
    openProfile: (id) => {
      // Opened from Settings → Profile: the places it lists open on the map, behind.
      setSettingsPage(null);
      setProfileUser(id);
    },
    toggleSave,
    openTransit,
  };

  // The same keys as Calendar and Notes.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      const inField = !!target.closest?.("input, textarea, select, [contenteditable]");
      const ctrl = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();

      if (ctrl && !e.altKey && !e.shiftKey && (k === "b" || k === "\\")) {
        e.preventDefault();
        toggleSidebar();
        return;
      }
      if (ctrl && !e.altKey && k === "k") {
        e.preventDefault();
        setSearchOpen(true);
        return;
      }
      if (ctrl && !e.altKey && e.key === ",") {
        e.preventDefault();
        setSettingsPage((p) => p ?? "profile");
        return;
      }
      if (ctrl && !e.altKey && k === ".") {
        e.preventDefault();
        togglePanel();
        return;
      }
      if (k === "escape" && !settingsPage && !searchOpen && !document.querySelector(".dialog-backdrop, .picker")) {
        if (menu) setMenu(null);
        else if (draft) setDraftState(null);
        else if (mobile && (drawer || mobilePanel)) {
          setDrawer(false);
          setMobilePanel(false);
        } else if (r.place && !inField) openPlace(null);
        return;
      }

      // Single keys: not while typing, in a dialog, or with modifiers.
      if (ctrl || e.altKey || inField || settingsPage || searchOpen) return;
      if (document.querySelector(".dialog-backdrop, .picker")) return;
      if (k === "\\") toggleSidebar();
      else if (k === "/") setSearchOpen(true);
      else if (k === ".") togglePanel();
      else if (k === "n" && !draft) startDraft();
      else if (k === "f" && r.name === "map") map?.fitPlaces(visible);
      else if (k === "s" && r.place) {
        const open = placesReq.data?.find((p) => p.id === r.place);
        if (open) void toggleSave(open);
      }
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const title = r.name === "saved" ? t("toDo") : r.name === "admin" ? t("moderation") : category ? t(categoryLabel(category)) : season ? t(seasonLabel(season)) : list === "mine" ? t("myPlaces") : list === "unrated" ? t("toTry") : list === "top" ? t("topRated") : t("map");

  return (
    <AppContext.Provider value={value}>
      <div className="app">
        {sidebarVisible && (
          <>
            {mobile && <div className="sidebar-backdrop" onClick={() => setDrawer(false)} />}
            <Sidebar />
          </>
        )}
        <main className="main">
          <Toolbar title={title} loading={placesReq.loading && !placesReq.data} />
          <div className="content map-content">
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
            {r.name === "saved" && <SavedPage />}
            {r.name === "admin" && me.role === "admin" && <AdminPage />}
            {menu && <MapMenu at={menu} onClose={() => setMenu(null)} onAdd={() => startDraft({ lat: menu.lat, lng: menu.lng })} onReverse={moveDraft} />}
          </div>
        </main>
        {panelVisible && <PlacePanel details={!inPopover} />}
        {popoverPlace && (
          <PlacePopover lng={popoverPlace.lng} lat={popoverPlace.lat} onClose={closePlace}>
            <PlaceDetails key={popoverPlace.id} id={popoverPlace.id} variant="popover" />
          </PlacePopover>
        )}
      </div>
      {searchOpen && <SearchDialog onClose={() => setSearchOpen(false)} />}
      {settingsPage && <SettingsDialog page={settingsPage} onClose={() => setSettingsPage(null)} />}
      {profileUser && <UserProfileDialog key={profileUser} userId={profileUser} onClose={() => setProfileUser(null)} />}
    </AppContext.Provider>
  );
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

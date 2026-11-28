// What every part of the signed-in app can reach: the user, the places, navigation, the map.

import { createContext, useContext } from "react";
import type { Category, Me, Place, Season, ServerInfo, TransitView } from "./api";
import type { Route } from "./router";

export type SettingsPage = "profile" | "preferences" | "security" | "assistant" | "data" | "shortcuts" | "users" | "public" | "transit" | "about";

/** The sidebar's lists: everything, places I added, places I haven't rated, 4 stars and up. */
export type ListFilter = "all" | "mine" | "unrated" | "top";

/** A place being added or edited in the side panel. */
export interface Draft {
  /** Set when editing an existing place. */
  id?: string;
  name: string;
  category: Category;
  lat: number | null;
  lng: number | null;
  address: string;
  url: string;
  price: number | null;
  /** Private: only open on heritage days, private visits or events. */
  restricted: boolean;
  /** Only worth it at that time of year; null all year round. */
  season: Season | null;
  rating: number;
  comment: string;
  /** New places only: put it on my to-do list (not been yet). */
  save: boolean;
}

export interface MapApi {
  flyTo: (lng: number, lat: number, zoom?: number) => void;
  fitPlaces: (places: Pick<Place, "lat" | "lng">[], animate?: boolean) => void;
  center: () => { lng: number; lat: number } | null;
  /** The places within the visible part of the map. */
  bounds: () => { west: number; south: number; east: number; north: number } | null;
  /** Calls `fn` whenever the map stops moving; returns the unsubscribe. */
  onMove: (fn: () => void) => () => void;
  /** Where a point is on screen (viewport pixels), for the popup next to a place. */
  project: (lng: number, lat: number) => { x: number; y: number };
  /** Calls `fn` on every frame the map moves or resizes; returns the unsubscribe. */
  onRender: (fn: () => void) => () => void;
}

export interface AppContextValue {
  me: Me;
  setMe: (me: Me) => void;
  server: ServerInfo | undefined;
  route: Route;
  query: Record<string, string>;
  navigate: (route: Route, query?: Record<string, string>, replace?: boolean) => void;
  setQuery: (patch: Record<string, string | undefined>, replace?: boolean) => void;
  /** Every place, newest first. */
  places: Place[] | undefined;
  /** The places the sidebar's filters leave. */
  visible: Place[];
  category: Category | null;
  /** The sidebar's season filter (?season=christmas). */
  season: Season | null;
  list: ListFilter;
  reloadPlaces: () => void;
  openPlace: (id: string | null) => void;
  /** Starts adding a place (optionally at a spot), or editing one. */
  startDraft: (draft?: Partial<Draft>) => void;
  draft: Draft | null;
  setDraft: (draft: Draft | null) => void;
  map: MapApi | null;
  openSettings: (page?: SettingsPage) => void;
  signOut: () => void;
  sidebarVisible: boolean;
  toggleSidebar: () => void;
  /** The place panel on the right. */
  panelVisible: boolean;
  togglePanel: () => void;
  openSearch: () => void;
  /** Someone's profile: every place they rated (refused by the server for a private one). */
  openProfile: (userId: string) => void;
  /** Adds the place to my to-do list, or takes it off. */
  toggleSave: (place: Place) => Promise<void>;
  /** Opens a line or a station in the transport window. */
  openTransit: (view: TransitView) => void;
}

export const AppContext = createContext<AppContextValue | null>(null);

export function useApp(): AppContextValue {
  const v = useContext(AppContext);
  if (!v) throw new Error("useApp outside the app");
  return v;
}

/** Whether `p` passes the sidebar's filters. */
export function matches(p: Place, me: Me, category: Category | null, list: ListFilter, season: Season | null = null): boolean {
  if (category && p.category !== category) return false;
  if (season && p.season !== season) return false;
  if (list === "mine") return p.createdBy === me.id;
  if (list === "unrated") return p.myRating === null;
  if (list === "top") return (p.rating ?? 0) >= 4;
  return true;
}

/**
 * The busiest area: the place with the most others within `radius` metres, and those neighbours.
 * Quadratic, which is fine for the few thousand places a group of friends adds.
 */
export function densest<T extends { lat: number; lng: number }>(places: T[], radius = 50_000): T[] {
  let best: T[] = [];
  for (const p of places) {
    const near = places.filter((q) => distance(p, q) <= radius);
    if (near.length > best.length) best = near;
  }
  return best;
}

/** Two places closer than this (metres) are on the same spot: the server refuses the second one. */
export const SAME_SPOT_M = 10;

/** Straight-line distance in metres. */
export function distance(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371e3 * Math.asin(Math.sqrt(h));
}

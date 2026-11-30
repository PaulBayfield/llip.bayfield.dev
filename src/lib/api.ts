// Talking to the Llip server (same origin; Vite proxies /api in development).

import type { FeatureCollection } from "geojson";

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function api<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: init?.method ?? (init?.body !== undefined ? "POST" : "GET"),
    headers: init?.body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
    credentials: "same-origin",
  });
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    if (res.status === 401 && !path.startsWith("/auth/")) window.dispatchEvent(new Event("llip:signed-out"));
    throw new ApiError(res.status, data?.error ?? `Request failed (${res.status})`);
  }
  return res.status === 204 ? (undefined as T) : res.json();
}

export function query(params: Record<string, string | number | undefined>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined) q.set(k, String(v));
  const s = q.toString();
  return s ? `?${s}` : "";
}

// --- Types (mirroring the server) ---

export const CATEGORIES = ["restaurant", "bakery", "cafe", "bar", "sight", "monument", "museum", "cinema", "activity", "nature", "shop", "hotel", "other"] as const;
export type Category = (typeof CATEGORIES)[number];

/** Places only worth going to at one time of year. Same list in server/src/db.ts. */
export const SEASONS = ["christmas", "winter", "spring", "summer", "autumn"] as const;
export type Season = (typeof SEASONS)[number];

/** Viewers only look, collaborators add places and review them, admins also manage users. */
export const ROLES = ["viewer", "collaborator", "admin"] as const;
export type Role = (typeof ROLES)[number];

/** Whether someone may add, edit and review places (everyone but viewers). */
export const canContribute = (u: { role: Role }) => u.role !== "viewer";

export interface Me {
  id: string;
  name: string;
  email: string | null;
  role: Role;
  ssoLinked: boolean;
  /** Custom instructions for the assistant (MCP). */
  instructions: string;
  /** Set by an admin: the others see neither my name nor my profile. */
  privateProfile: boolean;
  createdAt: string;
}

export interface Place {
  id: string;
  name: string;
  category: Category;
  lat: number;
  lng: number;
  address: string;
  url: string;
  /** 1 (€) to 4 (€€€€), as on Google Maps; null when unknown. */
  price: number | null;
  /** Private: only open on heritage days, private visits or events. */
  restricted: boolean;
  /** Only worth it at that time of year (Christmas markets, ice rinks…); null all year round. */
  season: Season | null;
  /** Null once its author deleted their account, or when their profile is private. */
  createdBy: string | null;
  createdByName: string | null;
  createdAt: string;
  updatedAt: string;
  /** Average of everyone's ratings; null without reviews. */
  rating: number | null;
  reviewCount: number;
  myRating: number | null;
  /** When I saved it to my to-do list; null if I didn't. */
  savedAt: string | null;
  /** The others who saved it, oldest first. */
  savedBy: string[];
}

/** GET /public/places: a place on the public page. Anonymous: no names, no comments. */
export interface PublicPlace {
  id: string;
  name: string;
  category: Category;
  lat: number;
  lng: number;
  address: string;
  url: string;
  price: number | null;
  /** Private: only open on heritage days, private visits or events. */
  restricted: boolean;
  season: Season | null;
  rating: number | null;
  /** Everyone's ratings, highest first (the order says nothing about who gave them). */
  ratings: number[];
}

export interface Review {
  /** Both null for someone else's private profile: shown as anonymous. */
  userId: string | null;
  userName: string | null;
  rating: number;
  comment: string;
  createdAt: string;
  updatedAt: string;
}

export interface PlaceDetail extends Place {
  reviews: Review[];
}

/** An address search result (Photon). */
/** An address search result: Google Places, or Photon (OpenStreetMap). */
export interface GeoResult {
  name: string;
  address: string;
  /** Null for a Google suggestion until it's picked (see resolveGeo). */
  lat: number | null;
  lng: number | null;
  category: Category | null;
  poi: boolean;
  placeId?: string;
  /** From Google's place details. */
  url?: string;
  price?: number | null;
  source: "google" | "photon";
}

export type Located = GeoResult & { lat: number; lng: number };

/**
 * Google bills autocomplete per session, from the first keystroke until a place is picked: one token
 * per search box use, dropped once a suggestion is resolved.
 */
export const newGeoSession = () => crypto.randomUUID();

/** A picked result with its position: Google suggestions are looked up (with website and price). */
export async function resolveGeo(r: GeoResult, lang: string, session?: string): Promise<Located> {
  if (r.lat !== null && r.lng !== null) return r as Located;
  return api<Located>(`/app/place${query({ id: r.placeId, lang, session })}`);
}

export interface AuthConfig {
  oidc: { name: string } | null;
  /** Local development sign-in (DEV_LOGIN_USER). */
  dev: boolean;
  /** The anonymous public page (/public) is on. */
  publicPage: boolean;
  /** The public assistant (MCP at /api/public/mcp) answers: it and the public page are on. */
  publicMcp: boolean;
}

/** GET /app/updates: whether a newer release is out on GitHub. */
export interface UpdateStatus {
  current: string;
  latest: { version: string; url: string; publishedAt: string | null } | null;
  available: boolean;
  releasesUrl: string;
  checkedAt: string | null;
  /** UPDATE_CHECK=false on the server. */
  disabled?: boolean;
  error?: string;
}

export interface ServerInfo {
  /** `adminGroups`: admin rights follow the provider's groups (OIDC_ADMIN_GROUPS), not Moderation → Users. */
  oidc: { name: string; adminGroups: boolean } | null;
  /** Which address search answers (Google falls back to Photon); null: none. */
  geocoder: "google" | "photon" | null;
  version: string;
  /** The anonymous public page (/public) is on. */
  publicPage: boolean;
  /** The admin's switch for the public assistant (it only answers while the public page is on). */
  publicMcp: boolean;
  /** At least one public transport network is imported: the map can show lines and stops. */
  transit: boolean;
}

// --- Public transport (GTFS from transport.data.gouv.fr) ---

/** A line. `type` is GTFS's route_type: 0 tram, 1 metro, 2 rail, 3 bus, 4 ferry, 6 aerial lift, 7 funicular, 11 trolleybus. */
export interface TransitRoute {
  networkId: string;
  id: string;
  shortName: string;
  longName: string;
  type: number;
  /** "E0001B", or "" when the feed has none. */
  color: string;
  textColor: string;
}

/** GET /app/transit/map: every line and station of the imported networks, for the map layer. */
export interface TransitMap {
  lines: FeatureCollection;
  stations: FeatureCollection;
}

/** A stop along a line, by station. */
export interface TransitLineStop {
  station: string;
  name: string;
  lat: number;
  lng: number;
}

/** GET /app/transit/lines/:network/:route. */
export interface TransitLine extends TransitRoute {
  networkTitle: string;
  directions: {
    direction: number;
    headsign: string;
    stops: TransitLineStop[];
    shape: [number, number][];
    trips: number;
    /** Where some of its trips end instead. */
    otherHeadsigns: string[];
  }[];
}

/** GET /app/transit/stations/:network/:station: its lines and next departures (published timetables, not live). */
export interface TransitStation {
  network: { id: string; title: string; timezone: string };
  station: { id: string; name: string; lat: number; lng: number };
  lines: TransitRoute[];
  /** Seconds after the network's local midnight, when the server answered. */
  now: number;
  /** The next few of each line and direction, soonest first; `time` in seconds after local midnight. */
  departures: { routeId: string; headsign: string; time: number }[];
}

/** GET /app/transit/near: stations within 500 m. */
export interface NearStation {
  networkId: string;
  id: string;
  name: string;
  lat: number;
  lng: number;
  /** Metres. */
  distance: number;
  lines: TransitRoute[];
}

/** What a transport window shows. */
export type TransitView = { kind: "line"; network: string; route: string } | { kind: "station"; network: string; station: string };

/** GET /app/admin/transit: a network on this server and its last import. */
export interface TransitNetwork {
  id: string;
  title: string;
  url: string;
  timezone: string;
  status: "pending" | "importing" | "ready" | "failed";
  error: string;
  stats: { routes?: number; stations?: number; trips?: number; from?: string | null; to?: string | null; bytes?: number; seconds?: number };
  addedAt: string;
  checkedAt: string | null;
  importedAt: string | null;
}

/** GET /app/admin/transit/catalogue: a network on transport.data.gouv.fr. */
export interface TransitCatalogueEntry {
  id: string;
  title: string;
  area: string;
  url: string;
  page: string;
}

export interface Session {
  /** Whether this session may sign that one out (a new one can't sign out older ones). */
  revocable: boolean;
  id: string;
  method: string;
  userAgent: string;
  ip: string;
  createdAt: string;
  lastSeenAt: string;
  current: boolean;
}

export interface AdminUser {
  id: string;
  name: string;
  email: string | null;
  role: Role;
  privateProfile: boolean;
  ssoLinked: boolean;
  createdAt: string;
  lastSeenAt: string | null;
  /** Can't sign in; their places and reviews stay. */
  suspendedAt: string | null;
  suspendedReason: string;
  places: number;
  reviews: number;
}

/** A page of an admin feed: `more` when there is another. */
export interface Paged<T> {
  items: T[];
  more: boolean;
}

/** GET /app/admin/reviews: everyone's reviews, private profiles by name. */
export interface AdminReview {
  placeId: string;
  placeName: string;
  category: Category;
  userId: string;
  userName: string;
  privateProfile: boolean;
  suspended: boolean;
  rating: number;
  comment: string;
  createdAt: string;
  updatedAt: string;
}

/** GET /app/admin/places. */
export interface AdminPlace {
  id: string;
  name: string;
  category: Category;
  address: string;
  url: string;
  restricted: boolean;
  season: Season | null;
  createdAt: string;
  updatedAt: string;
  /** Null once its author deleted their account. */
  createdBy: string | null;
  createdByName: string | null;
  reviewCount: number;
  rating: number | null;
}

/** What the activity log records. Same list in server/src/audit.ts. */
export const AUDIT_ACTIONS = [
  "user.create",
  "user.role",
  "user.private",
  "user.signout",
  "user.suspend",
  "user.unsuspend",
  "user.delete",
  "review.remove",
  "review.comment_remove",
  "place.edit",
  "place.remove",
  "place.delete",
  "setting.public_page",
  "setting.public_mcp",
  "transit.add",
  "transit.remove",
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

/** GET /app/admin/audit: an entry of the activity log. Removed content is in `details.snapshot`. */
export interface AuditEntry {
  id: string;
  at: string;
  actorId: string;
  actorName: string;
  action: AuditAction;
  targetType: "user" | "review" | "place" | "setting" | "transit";
  targetId: string;
  targetLabel: string;
  details: {
    reason?: string;
    from?: string;
    to?: string;
    private?: boolean;
    enabled?: boolean;
    role?: Role;
    owner?: string | null;
    changes?: Record<string, { from: unknown; to: unknown }>;
    /** What was removed: a review, a comment, a place with its reviews, an account with its reviews. */
    snapshot?: { comment?: string; rating?: number; address?: string; reviews?: { userName?: string; placeName?: string; rating: number; comment: string }[]; places?: number; saves?: number };
  };
}

/** GET /app/profiles/:id/places: everything someone rated, newest first (their profile page). */
export interface UserPlaces {
  user: { id: string; name: string; role: Role; memberSince: string; privateProfile: boolean };
  places: {
    id: string;
    name: string;
    category: Category;
    address: string;
    price: number | null;
    restricted: boolean;
    season: Season | null;
    rating: number;
    comment: string;
    visitedAt: string;
    updatedAt: string;
    averageRating: number;
  }[];
}

/** A visit (review) with its place, in a profile. */
export interface ProfileVisit {
  placeId: string;
  name: string;
  category: Category;
  price: number | null;
  address: string;
  rating: number;
  comment: string;
  visitedAt: string;
}

/** GET /app/profiles/:id: someone's taste and stats, from their reviews, comments and to-do list. */
export interface Profile {
  user: { id: string; name: string; role: Role; memberSince: string; lastSeen: string | null };
  stats: {
    placesAdded: number;
    visits: number;
    comments: number;
    averageRating: number | null;
    /** How much higher (or lower) they rate than the others, on the same places. */
    comparedToFriends: number | null;
    firstVisit: string | null;
    lastVisit: string | null;
    visitsLast30Days: number;
    ratings: { stars: number; count: number }[];
    /** The last 12 months, oldest first ("2026-10"). */
    activity: { month: string; visits: number }[];
    todo: { open: number; done: number; byCategory: { category: Category; count: number }[] };
  };
  taste: {
    categories: { category: Category; visits: number; averageRating: number }[];
    prices: { price: number; visits: number; averageRating: number }[];
    averagePrice: number | null;
    favourites: ProfileVisit[];
    leastLiked: ProfileVisit[];
    keywords: { word: string; count: number }[];
    recentComments: ProfileVisit[];
  };
  /** Only in your own. */
  instructions?: string;
}

/** A personal token for MCP clients; `token` only comes back once, when it's created. */
export interface ApiToken {
  id: string;
  name: string;
  createdAt: string;
  lastUsedAt: string | null;
  token?: string;
}

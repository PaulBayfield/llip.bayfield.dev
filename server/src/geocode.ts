// Address search, as in Calendar: Google Places when GOOGLE_MAPS_API_KEY is set (the places Google
// Maps knows, with their website and price level), otherwise, or when Google fails, OpenStreetMap
// through a Photon-compatible API (GeoPol at geo.bayfield.dev by default). Done here rather than in the browser: the key stays on the server and the page's
// CSP only allows its own origin and the map.

import type { Category } from "./db.ts";
import { APP_VERSION, GEOCODER_API_KEY, GEOCODER_URL, GOOGLE_MAPS_API_KEY, PUBLIC_URL } from "./config.ts";
import { HttpError } from "./http.ts";

export interface GeoResult {
  name: string;
  address: string;
  /** Null for a Google suggestion until it's picked: /app/place fills them in. */
  lat: number | null;
  lng: number | null;
  category: Category | null;
  /** Whether this is a named place (a café) rather than a street or a town. */
  poi: boolean;
  /** Google results: resolve with placeDetails(). */
  placeId?: string;
  /** From Google's details. */
  url?: string;
  price?: number | null;
  source: "google" | "photon";
}

const lang2 = (lang?: string) => (lang === "fr" ? "fr" : "en");

// --- Google Places (New) ---

/** Google place types → our categories, most specific first. */
const GOOGLE_TYPES: [string[], Category][] = [
  [["bakery", "pastry_shop"], "bakery"],
  [["cafe", "coffee_shop", "tea_house"], "cafe"],
  [["movie_theater"], "cinema"],
  [["bar", "pub", "wine_bar", "night_club", "cocktail_bar"], "bar"],
  [["museum", "art_gallery"], "museum"],
  [["amusement_park", "amusement_center", "bowling_alley", "zoo", "aquarium", "water_park", "escape_room", "ski_resort"], "activity"],
  [["lodging", "hotel", "hostel", "bed_and_breakfast", "campground", "guest_house"], "hotel"],
  [["park", "national_park", "natural_feature", "beach", "hiking_area", "garden"], "nature"],
  [["restaurant", "meal_takeaway", "food", "brunch_restaurant"], "restaurant"],
  [["monument", "historical_landmark", "castle"], "monument"],
  [["tourist_attraction", "church", "place_of_worship", "landmark"], "sight"],
  [["store", "shopping_mall", "book_store", "clothing_store", "market"], "shop"],
];
const googleCategory = (types: string[] = []): Category | null => GOOGLE_TYPES.find(([ts]) => ts.some((t) => types.includes(t) || types.some((x) => x.endsWith(`_${t}`))))?.[1] ?? null;
const GOOGLE_PRICES: Record<string, number> = {
  PRICE_LEVEL_INEXPENSIVE: 1,
  PRICE_LEVEL_MODERATE: 2,
  PRICE_LEVEL_EXPENSIVE: 3,
  PRICE_LEVEL_VERY_EXPENSIVE: 4,
};

async function google(url: string, init: RequestInit & { fieldMask?: string } = {}) {
  const res = await fetch(url, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": GOOGLE_MAPS_API_KEY!,
      // Lets a key restricted to the site (HTTP referrers, like Calendar's browser key) work from here.
      Referer: `${PUBLIC_URL}/`,
      ...(init.fieldMask ? { "X-Goog-FieldMask": init.fieldMask } : {}),
    },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Google answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

/**
 * Suggestions as you type. Google bills autocomplete per session: the app sends one token from the
 * first keystroke until a place is picked (the details call closes the session).
 */
async function googleSuggest(q: string, lang: string, near: { lat: number; lng: number } | null, session?: string): Promise<GeoResult[]> {
  const body = (await google("https://places.googleapis.com/v1/places:autocomplete", {
    method: "POST",
    body: JSON.stringify({
      input: q,
      languageCode: lang,
      ...(session ? { sessionToken: session } : {}),
      ...(near ? { locationBias: { circle: { center: { latitude: near.lat, longitude: near.lng }, radius: 50_000 } } } : {}),
    }),
  })) as {
    suggestions?: {
      placePrediction?: {
        placeId: string;
        text?: { text: string };
        structuredFormat?: { mainText?: { text: string }; secondaryText?: { text: string } };
        types?: string[];
      };
    }[];
  };
  return (body.suggestions ?? []).flatMap(({ placePrediction: p }) =>
    p?.placeId
      ? [
          {
            name: p.structuredFormat?.mainText?.text ?? p.text?.text ?? "",
            address: p.structuredFormat?.secondaryText?.text ?? "",
            lat: null,
            lng: null,
            category: googleCategory(p.types),
            poi: (p.types ?? []).includes("establishment") || (p.types ?? []).includes("point_of_interest"),
            placeId: p.placeId,
            source: "google" as const,
          },
        ]
      : [],
  );
}

interface GooglePlace {
  id: string;
  displayName?: { text: string };
  formattedAddress?: string;
  location?: { latitude: number; longitude: number };
  types?: string[];
  websiteUri?: string;
  priceLevel?: string;
}

/** A picked Google suggestion: where it is, and what Google knows about it. */
export async function placeDetails(id: string, lang?: string, session?: string): Promise<GeoResult> {
  if (!GOOGLE_MAPS_API_KEY) throw new HttpError(404, "Not found");
  if (!/^[\w-]{10,300}$/.test(id)) throw new HttpError(400, "Invalid place");
  const params = new URLSearchParams({ languageCode: lang2(lang), ...(session ? { sessionToken: session } : {}) });
  const p = (await google(`https://places.googleapis.com/v1/places/${encodeURIComponent(id)}?${params}`, {
    fieldMask: "id,displayName,formattedAddress,location,types,websiteUri,priceLevel",
  }).catch((e) => {
    console.warn("Google place details failed:", e);
    throw new HttpError(503, "Google Maps isn't answering, try again in a moment");
  })) as GooglePlace;
  if (!p.location) throw new HttpError(404, "Google doesn't know where this place is");
  const name = p.displayName?.text ?? "";
  return {
    name,
    // Google's address starts with the name for some places; keep just the address.
    address: (p.formattedAddress ?? "").replace(new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")},\\s*`), ""),
    lat: p.location.latitude,
    lng: p.location.longitude,
    category: googleCategory(p.types),
    poi: (p.types ?? []).some((t) => t !== "street_address" && t !== "route" && t !== "locality" && t !== "political"),
    placeId: p.id,
    url: p.websiteUri ?? "",
    price: p.priceLevel ? (GOOGLE_PRICES[p.priceLevel] ?? null) : null,
    source: "google",
  };
}

/** What's at a spot (Geocoding API), preferring a named place over a street address. */
async function googleReverse(lat: number, lng: number, lang: string): Promise<GeoResult | null> {
  const params = new URLSearchParams({ latlng: `${lat},${lng}`, language: lang, key: GOOGLE_MAPS_API_KEY! });
  const res = await fetch(`https://maps.googleapis.com/maps/api/geocode/json?${params}`, { headers: { Referer: `${PUBLIC_URL}/` }, signal: AbortSignal.timeout(8000) });
  const body = (await res.json()) as {
    status: string;
    error_message?: string;
    results?: { formatted_address: string; types: string[]; address_components: { long_name: string; types: string[] }[] }[];
  };
  if (body.status === "ZERO_RESULTS") return null;
  if (body.status !== "OK" || !body.results?.length) throw new Error(`Google geocoding: ${body.status} ${body.error_message ?? ""}`);
  const named = body.results.find((r) => r.types.includes("point_of_interest") || r.types.includes("establishment"));
  const r = named ?? body.results[0];
  const name = named?.address_components[0]?.long_name ?? "";
  return {
    name: name || r.formatted_address.split(",")[0],
    address: r.formatted_address,
    lat,
    lng,
    category: googleCategory(r.types),
    poi: !!named,
    source: "google",
  };
}

// --- Photon (OpenStreetMap) ---

interface PhotonFeature {
  geometry: { coordinates: [number, number] };
  properties: Record<string, string | undefined>;
}

/** A category from OpenStreetMap tags, to pre-fill the form. */
function osmCategory(key = "", value = ""): Category | null {
  if (key === "amenity" && ["restaurant", "fast_food", "food_court", "ice_cream"].includes(value)) return "restaurant";
  if (key === "shop" && ["bakery", "pastry"].includes(value)) return "bakery";
  if (key === "amenity" && value === "cafe") return "cafe";
  if (key === "amenity" && value === "cinema") return "cinema";
  if (key === "amenity" && ["bar", "pub", "biergarten", "nightclub"].includes(value)) return "bar";
  if (key === "tourism" && ["museum", "gallery"].includes(value)) return "museum";
  if (key === "tourism" && ["hotel", "hostel", "guest_house", "motel", "apartment", "camp_site"].includes(value)) return "hotel";
  if (key === "tourism" && ["theme_park", "zoo", "aquarium"].includes(value)) return "activity";
  if (key === "leisure" && ["amusement_arcade", "bowling_alley", "escape_game", "water_park", "miniature_golf", "trampoline_park"].includes(value)) return "activity";
  if (key === "historic" && ["monument", "memorial", "castle", "fort", "city_gate"].includes(value)) return "monument";
  if (key === "tourism" || key === "historic") return "sight";
  if (key === "natural" || (key === "leisure" && ["park", "garden", "nature_reserve", "beach_resort"].includes(value))) return "nature";
  if (key === "shop") return "shop";
  return null;
}

function photonResult(f: PhotonFeature): GeoResult {
  const p = f.properties;
  const street = [p.housenumber, p.street].filter(Boolean).join(" ");
  const parts = [street, p.postcode && p.city ? `${p.postcode} ${p.city}` : p.city, p.country].filter(Boolean);
  const name = p.name || street || p.city || p.country || "";
  return {
    name,
    address: parts.filter((x) => x !== name).join(", "),
    lat: f.geometry.coordinates[1],
    lng: f.geometry.coordinates[0],
    category: osmCategory(p.osm_key, p.osm_value),
    poi: !!p.name && !["place", "highway", "boundary"].includes(p.osm_key ?? ""),
    source: "photon",
  };
}

async function photon(path: string, params: Record<string, string>): Promise<GeoResult[]> {
  if (!GEOCODER_URL) throw new HttpError(503, "Address search is switched off on this server");
  const res = await fetch(`${GEOCODER_URL}${path}?${new URLSearchParams(params)}`, {
    headers: { "user-agent": `Llip/${APP_VERSION}`, ...(GEOCODER_API_KEY ? { "X-API-Key": GEOCODER_API_KEY } : {}) },
    signal: AbortSignal.timeout(8000),
  }).catch(() => null);
  if (res && !res.ok) console.warn(`Geocoder answered ${res.status}: ${(await res.text().catch(() => "")).slice(0, 200)}`);
  if (!res?.ok) throw new HttpError(503, "Address search isn't answering, try again in a moment");
  const json = (await res.json()) as { features?: PhotonFeature[] };
  return (json.features ?? []).map(photonResult);
}

// --- What the routes use ---

/** Which search the app gets, for the attribution under the results. */
export const geocoder: "google" | "photon" | null = GOOGLE_MAPS_API_KEY ? "google" : GEOCODER_URL ? "photon" : null;

export async function suggest(q: string, lang?: string, near: { lat: number; lng: number } | null = null, session?: string): Promise<GeoResult[]> {
  if (GOOGLE_MAPS_API_KEY) {
    try {
      return await googleSuggest(q, lang2(lang), near, session);
    } catch (e) {
      // Quota, billing, a key restricted to other APIs…: GeoPol still answers.
      console.warn("Google Places failed, falling back to GeoPol:", e);
    }
  }
  return photon("/api", { q, limit: "8", lang: lang2(lang), ...(near ? { lat: String(near.lat), lon: String(near.lng) } : {}) });
}

/**
 * A map click: GeoPol first, Google's Geocoding API only without a GeoPol (or when it fails). The
 * Geocoding API refuses keys restricted to websites (Calendar's browser key works for Places only).
 */
export async function reverse(lat: number, lng: number, lang?: string): Promise<GeoResult | null> {
  if (GEOCODER_URL) {
    try {
      const [hit] = await photon("/reverse", { lat: String(lat), lon: String(lng), limit: "1", lang: lang2(lang) });
      return hit ?? null;
    } catch (e) {
      if (!GOOGLE_MAPS_API_KEY) throw e;
      console.warn("GeoPol reverse failed, falling back to Google geocoding:", e);
    }
  }
  if (!GOOGLE_MAPS_API_KEY) throw new HttpError(503, "Address search is switched off on this server");
  return googleReverse(lat, lng, lang2(lang)).catch((e) => {
    console.warn("Google geocoding failed:", e);
    throw new HttpError(503, "Address search isn't answering, try again in a moment");
  });
}

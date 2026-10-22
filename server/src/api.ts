// The app's API for a signed-in user (cookie session).

import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { sql, CATEGORIES, type Category } from "./db.ts";
import { APP_VERSION, GEOCODER_URL, UPDATE_CHECK, oidc } from "./config.ts";
import { requireAdmin, requireUser, signOutEverywhere, type AppEnv } from "./auth.ts";
import { sha256 } from "./crypto.ts";
import { HttpError, bad, body, rateLimit, str } from "./http.ts";
import { RELEASES_URL, updateStatus } from "./updates.ts";
import { publish, subscribe } from "./events.ts";
import { USERNAME, getUser, meView, type User } from "./users.ts";

export const api = new Hono<AppEnv>();
api.use("*", requireUser);

// --- Places ---

/** Every place with its average rating, review count and the user's own rating. */
const PLACE_COLUMNS = (userId: string) => sql`
  p.id::text AS id, p.name, p.category, p.lat, p.lng, p.address, p.url, p.price,
  p.created_by, coalesce(nullif(u.name, ''), u.id) AS created_by_name, p.created_at, p.updated_at,
  (SELECT round(avg(r.rating)::numeric, 2)::float FROM reviews r WHERE r.place_id = p.id) AS rating,
  (SELECT count(*)::int FROM reviews r WHERE r.place_id = p.id) AS review_count,
  (SELECT r.rating FROM reviews r WHERE r.place_id = p.id AND r.user_id = ${userId}) AS my_rating,
  (SELECT s.created_at FROM saves s WHERE s.place_id = p.id AND s.user_id = ${userId}) AS saved_at,
  (SELECT coalesce(array_agg(coalesce(nullif(su.name, ''), su.id) ORDER BY s.created_at), '{}')
     FROM saves s JOIN users su ON su.id = s.user_id
     WHERE s.place_id = p.id AND s.user_id <> ${userId}) AS saved_by`;

const isId = (id: string) => /^\d{1,18}$/.test(id);

function parsePlace(b: Record<string, unknown>, partial: boolean) {
  const out: Record<string, unknown> = {};
  if (b.name !== undefined || !partial) {
    const name = str(b.name, 120);
    if (!name) throw bad("Give the place a name");
    out.name = name;
  }
  if (b.category !== undefined || !partial) {
    out.category = CATEGORIES.includes(b.category as Category) ? b.category : "other";
  }
  if (b.lat !== undefined || b.lng !== undefined || !partial) {
    const lat = Number(b.lat);
    const lng = Number(b.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) throw bad("Pick a spot on the map");
    out.lat = lat;
    out.lng = lng;
  }
  if (b.address !== undefined) out.address = str(b.address, 300);
  if (b.price !== undefined) {
    // 1 (€) to 4 (€€€€), as on Google Maps; null when unknown.
    const price = b.price === null || b.price === "" ? null : Number(b.price);
    if (price !== null && !(Number.isInteger(price) && price >= 1 && price <= 4)) throw bad("Price goes from € to €€€€");
    out.price = price;
  }
  if (b.url !== undefined) {
    const url = str(b.url, 500);
    if (url && !/^https?:\/\/\S+$/i.test(url)) throw bad("The link should start with http:// or https://");
    out.url = url;
  }
  return out;
}

async function getPlace(id: string, userId: string) {
  const [place] = await sql`SELECT ${PLACE_COLUMNS(userId)} FROM places p LEFT JOIN users u ON u.id = p.created_by WHERE p.id = ${id}`;
  if (!place) throw new HttpError(404, "This place doesn't exist anymore");
  return place;
}

/** Only the person who added a place, or an admin, may change or delete it. */
async function assertCanEdit(id: string, user: User) {
  if (!isId(id)) throw new HttpError(404, "Not found");
  const [p] = await sql<{ createdBy: string | null }[]>`SELECT created_by FROM places WHERE id = ${id}`;
  if (!p) throw new HttpError(404, "This place doesn't exist anymore");
  if (p.createdBy !== user.id && !user.isAdmin) throw new HttpError(403, "Only the person who added this place can change it");
}

api.get("/places", async (c) => {
  const user = c.get("user");
  return c.json(await sql`SELECT ${PLACE_COLUMNS(user.id)} FROM places p LEFT JOIN users u ON u.id = p.created_by ORDER BY p.created_at DESC`);
});

api.get("/places/:id", async (c) => {
  const user = c.get("user");
  const id = c.req.param("id");
  if (!isId(id)) throw new HttpError(404, "Not found");
  const place = await getPlace(id, user.id);
  const reviews = await sql`
    SELECT r.user_id, coalesce(nullif(u.name, ''), u.id) AS user_name, r.rating, r.comment, r.created_at, r.updated_at
    FROM reviews r JOIN users u ON u.id = r.user_id
    WHERE r.place_id = ${id}
    ORDER BY (r.user_id = ${user.id}) DESC, r.updated_at DESC`;
  return c.json({ ...place, reviews });
});

api.post("/places", async (c) => {
  const user = c.get("user");
  rateLimit(c, "new-place", 120, 60 * 60_000);
  const b = await body(c);
  const place = parsePlace(b, false);
  const rating = b.rating === undefined || b.rating === null ? null : parseRating(b.rating);
  const id = await sql.begin(async (tx) => {
    const [{ id }] = await tx<{ id: string }[]>`INSERT INTO places ${tx({ ...place, createdBy: user.id })} RETURNING id::text`;
    if (rating) await tx`INSERT INTO reviews (place_id, user_id, rating, comment) VALUES (${id}, ${user.id}, ${rating}, ${str(b.comment, 4000)})`;
    // "Not been yet": straight onto the to-do list.
    if (b.save === true) await tx`INSERT INTO saves (place_id, user_id) VALUES (${id}, ${user.id})`;
    return id;
  });
  await publish(user, { kind: "place", action: "created", placeId: id, name: place.name as string });
  return c.json(await getPlace(id, user.id), 201);
});

api.patch("/places/:id", async (c) => {
  const user = c.get("user");
  const id = c.req.param("id");
  await assertCanEdit(id, user);
  const patch = parsePlace(await body(c), true);
  if (Object.keys(patch).length) await sql`UPDATE places SET ${sql(patch)}, updated_at = now() WHERE id = ${id}`;
  const updated = await getPlace(id, user.id);
  await publish(user, { kind: "place", action: "updated", placeId: id, name: updated.name });
  return c.json(updated);
});

api.delete("/places/:id", async (c) => {
  const id = c.req.param("id");
  await assertCanEdit(id, c.get("user"));
  const [gone] = await sql<{ name: string }[]>`DELETE FROM places WHERE id = ${id} RETURNING name`;
  if (gone) await publish(c.get("user"), { kind: "place", action: "deleted", placeId: id, name: gone.name });
  return c.json({ ok: true });
});

// --- Reviews: one per person and place ---

function parseRating(v: unknown): number {
  const n = Number(v);
  if (!Number.isInteger(n * 2) || n < 0.5 || n > 5) throw bad("Ratings go from 0.5 to 5 stars, in half stars");
  return n;
}

api.put("/places/:id/review", async (c) => {
  const user = c.get("user");
  const id = c.req.param("id");
  if (!isId(id)) throw new HttpError(404, "Not found");
  const b = await body(c);
  const rating = parseRating(b.rating);
  const comment = str(b.comment, 4000);
  const [exists] = await sql<{ name: string }[]>`SELECT name FROM places WHERE id = ${id}`;
  if (!exists) throw new HttpError(404, "This place doesn't exist anymore");
  const [{ inserted }] = await sql<{ inserted: boolean }[]>`
    INSERT INTO reviews (place_id, user_id, rating, comment) VALUES (${id}, ${user.id}, ${rating}, ${comment})
    ON CONFLICT (place_id, user_id) DO UPDATE SET rating = excluded.rating, comment = excluded.comment, updated_at = now()
    RETURNING (xmax = 0) AS inserted`;
  await publish(user, { kind: "review", action: inserted ? "created" : "updated", placeId: id, name: exists.name });
  return c.json({ ok: true });
});

api.delete("/places/:id/review", async (c) => {
  const id = c.req.param("id");
  if (!isId(id)) throw new HttpError(404, "Not found");
  const [gone] = await sql<{ name: string }[]>`
    DELETE FROM reviews r USING places p
    WHERE r.place_id = ${id} AND r.user_id = ${c.get("user").id} AND p.id = r.place_id
    RETURNING p.name`;
  if (gone) await publish(c.get("user"), { kind: "review", action: "deleted", placeId: id, name: gone.name });
  return c.json({ ok: true });
});

// --- To-do list: places someone wants to go to ---

api.put("/places/:id/save", async (c) => {
  const user = c.get("user");
  const id = c.req.param("id");
  if (!isId(id)) throw new HttpError(404, "Not found");
  const [place] = await sql<{ name: string }[]>`SELECT name FROM places WHERE id = ${id}`;
  if (!place) throw new HttpError(404, "This place doesn't exist anymore");
  const added = await sql`INSERT INTO saves (place_id, user_id) VALUES (${id}, ${user.id}) ON CONFLICT DO NOTHING RETURNING 1`;
  if (added.length) await publish(user, { kind: "save", action: "created", placeId: id, name: place.name });
  return c.json({ ok: true });
});

api.delete("/places/:id/save", async (c) => {
  const user = c.get("user");
  const id = c.req.param("id");
  if (!isId(id)) throw new HttpError(404, "Not found");
  const [gone] = await sql<{ name: string }[]>`
    DELETE FROM saves s USING places p
    WHERE s.place_id = ${id} AND s.user_id = ${user.id} AND p.id = s.place_id
    RETURNING p.name`;
  if (gone) await publish(user, { kind: "save", action: "deleted", placeId: id, name: gone.name });
  return c.json({ ok: true });
});

// --- Live updates (Server-Sent Events) ---

/** Every change to places and reviews, as they happen. The browser reconnects on its own. */
api.get("/events", (c) =>
  streamSSE(c, async (stream) => {
    let unsubscribe = () => {};
    const closed = new Promise<void>((resolve) => stream.onAbort(resolve));
    unsubscribe = subscribe((change) => void stream.writeSSE({ event: "change", data: JSON.stringify(change) }).catch(() => {}));
    await stream.writeSSE({ event: "ready", data: "" });
    // Proxies (Cloudflare) close connections that stay silent too long.
    while (!stream.aborted && !stream.closed) {
      await Promise.race([stream.sleep(25_000), closed]);
      if (stream.aborted || stream.closed) break;
      await stream.writeSSE({ event: "ping", data: "" }).catch(() => {});
    }
    unsubscribe();
  }),
);

// --- Address search (Photon). Done here: the page's CSP only allows its own origin and the map. ---

interface PhotonFeature {
  geometry: { coordinates: [number, number] };
  properties: Record<string, string | undefined>;
}

/** A category from OpenStreetMap tags, to pre-fill the form. */
function guessCategory(key = "", value = ""): Category | null {
  if (key === "amenity" && ["restaurant", "fast_food", "food_court", "ice_cream"].includes(value)) return "restaurant";
  if (key === "amenity" && value === "cafe") return "cafe";
  if (key === "amenity" && ["bar", "pub", "biergarten", "nightclub"].includes(value)) return "bar";
  if (key === "tourism" && ["museum", "gallery"].includes(value)) return "museum";
  if (key === "tourism" && ["hotel", "hostel", "guest_house", "motel", "apartment", "camp_site"].includes(value)) return "hotel";
  if (key === "tourism" || key === "historic") return "sight";
  if (key === "natural" || (key === "leisure" && ["park", "garden", "nature_reserve", "beach_resort"].includes(value))) return "nature";
  if (key === "shop") return "shop";
  return null;
}

function toResult(f: PhotonFeature) {
  const p = f.properties;
  const street = [p.housenumber, p.street].filter(Boolean).join(" ");
  const parts = [street, p.postcode && p.city ? `${p.postcode} ${p.city}` : p.city, p.country].filter(Boolean);
  const name = p.name || street || p.city || p.country || "";
  return {
    name,
    address: parts.filter((x) => x !== name).join(", "),
    lat: f.geometry.coordinates[1],
    lng: f.geometry.coordinates[0],
    category: guessCategory(p.osm_key, p.osm_value),
    /** Whether this is a named place (a café) rather than a street or a town. */
    poi: !!p.name && !["place", "highway", "boundary"].includes(p.osm_key ?? ""),
  };
}

async function photon(path: string, params: Record<string, string>) {
  if (!GEOCODER_URL) throw new HttpError(503, "Address search is switched off on this server");
  const res = await fetch(`${GEOCODER_URL}${path}?${new URLSearchParams(params)}`, {
    headers: { "user-agent": `Llip/${APP_VERSION}` },
    signal: AbortSignal.timeout(8000),
  }).catch(() => null);
  if (!res?.ok) throw new HttpError(503, "Address search isn't answering, try again in a moment");
  const json = (await res.json()) as { features?: PhotonFeature[] };
  return (json.features ?? []).map(toResult);
}

const photonLang = (lang?: string) => (lang === "fr" ? "fr" : "en");

api.get("/geocode", async (c) => {
  rateLimit(c, "geocode", 300, 60 * 60_000);
  const { q, lat, lng, lang } = c.req.query();
  const query = str(q, 200);
  if (query.length < 2) return c.json([]);
  const params: Record<string, string> = { q: query, limit: "8", lang: photonLang(lang) };
  if (Number.isFinite(Number(lat)) && Number.isFinite(Number(lng)) && lat && lng) {
    params.lat = String(Number(lat));
    params.lon = String(Number(lng));
  }
  return c.json(await photon("/api", params));
});

api.get("/reverse", async (c) => {
  rateLimit(c, "geocode", 300, 60 * 60_000);
  const lat = Number(c.req.query("lat"));
  const lng = Number(c.req.query("lng"));
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) throw bad();
  const [hit] = await photon("/reverse", { lat: String(lat), lon: String(lng), limit: "1", lang: photonLang(c.req.query("lang")) });
  return c.json(hit ?? null);
});

// --- Profile ---

api.patch("/profile", async (c) => {
  const user = c.get("user");
  const b = await body(c);
  const patch: Record<string, unknown> = {};
  if (b.name !== undefined) patch.name = str(b.name, 100);
  if (b.email !== undefined) {
    const email = str(b.email, 255).toLowerCase();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw bad("That email doesn't look right");
    if (email) {
      const [taken] = await sql`SELECT 1 FROM users WHERE lower(email) = ${email} AND id <> ${user.id}`;
      if (taken) throw new HttpError(409, "Another account uses that email");
    }
    patch.email = email || null;
  }
  if (Object.keys(patch).length === 0) return c.json(meView(user));
  await sql`UPDATE users SET ${sql(patch)} WHERE id = ${user.id}`;
  return c.json(meView((await getUser(user.id))!));
});

api.post("/profile/delete-account", async (c) => {
  const user = c.get("user");
  const b = await body(c);
  if (str(b.confirm) !== user.id) throw bad("Type your username to confirm");
  if (user.isAdmin) {
    const [{ count }] = await sql<{ count: number }[]>`SELECT count(*)::int AS count FROM users WHERE is_admin AND id <> ${user.id}`;
    if (count === 0) throw bad("You're the only admin. Make someone else an admin first.");
  }
  // Places they added stay for the others; their reviews go with them.
  await sql`DELETE FROM users WHERE id = ${user.id}`;
  return c.json({ ok: true });
});

/** Every place and review, as GeoJSON (Settings → Data). */
api.get("/export", async (c) => {
  const places = await sql<Record<string, unknown>[]>`
    SELECT p.id::text AS id, p.name, p.category, p.lat, p.lng, p.address, p.url, p.price, p.created_by, p.created_at,
           coalesce(json_agg(json_build_object('user', r.user_id, 'rating', r.rating, 'comment', r.comment, 'updatedAt', r.updated_at))
                    FILTER (WHERE r.user_id IS NOT NULL), '[]') AS reviews
    FROM places p LEFT JOIN reviews r ON r.place_id = p.id
    GROUP BY p.id ORDER BY p.created_at`;
  c.header("Content-Disposition", `attachment; filename="llip-places-${new Date().toISOString().slice(0, 10)}.geojson"`);
  return c.json({
    type: "FeatureCollection",
    features: places.map(({ lat, lng, ...properties }) => ({ type: "Feature", geometry: { type: "Point", coordinates: [lng, lat] }, properties })),
  });
});

// --- Sessions ---

api.get("/sessions", async (c) => {
  const current = c.get("session").id;
  const rows = await sql<{ id: string; method: string; userAgent: string; ip: string; createdAt: Date; lastSeenAt: Date }[]>`
    SELECT id, method, user_agent, ip, created_at, last_seen_at FROM sessions
    WHERE user_id = ${c.get("user").id} AND expires_at > now()
    ORDER BY last_seen_at DESC`;
  // The id is the token's hash; hash it again so the page never sees anything a cookie could be checked against.
  return c.json(rows.map((r) => ({ ...r, id: sha256(r.id).slice(0, 24), current: r.id === current })));
});

api.delete("/sessions/:id", async (c) => {
  const user = c.get("user");
  const rows = await sql<{ id: string }[]>`SELECT id FROM sessions WHERE user_id = ${user.id}`;
  const target = rows.find((r) => sha256(r.id).slice(0, 24) === c.req.param("id"));
  if (target) await sql`DELETE FROM sessions WHERE id = ${target.id}`;
  return c.json({ ok: true });
});

api.post("/sessions/revoke-others", async (c) => {
  await signOutEverywhere(c.get("user").id, c.get("session").id);
  return c.json({ ok: true });
});

// --- Server ---

api.get("/server", (c) => c.json({ oidc: oidc ? { name: oidc.name } : null, geocoder: !!GEOCODER_URL, version: APP_VERSION }));

/** Whether a newer release is out. `?refresh=1` skips the cache (the "Check for updates" button). */
api.get("/updates", async (c) => {
  if (!UPDATE_CHECK) {
    return c.json({ current: APP_VERSION, latest: null, available: false, releasesUrl: RELEASES_URL, checkedAt: null, disabled: true });
  }
  const refresh = c.req.query("refresh") === "1";
  if (refresh) rateLimit(c, "update-check", 10, 60 * 60_000);
  return c.json(await updateStatus(refresh));
});

// --- Admin ---

const admin = new Hono<AppEnv>();
admin.use("*", requireAdmin);

admin.get("/users", async (c) =>
  c.json(
    await sql`
      SELECT u.id, u.name, u.email, u.is_admin, (u.oidc_sub IS NOT NULL) AS sso_linked, u.created_at, u.last_seen_at,
             (SELECT count(*)::int FROM places p WHERE p.created_by = u.id) AS places,
             (SELECT count(*)::int FROM reviews r WHERE r.user_id = u.id) AS reviews
      FROM users u ORDER BY u.created_at`,
  ),
);

admin.post("/users", async (c) => {
  const b = await body(c);
  const id = str(b.username, 63);
  const email = str(b.email, 255).toLowerCase() || null;
  if (!USERNAME.test(id)) throw bad("Usernames use letters, numbers, dots, dashes and underscores.");
  const [taken] = await sql`SELECT 1 FROM users WHERE lower(id) = lower(${id}) OR (${email}::text IS NOT NULL AND lower(email) = ${email})`;
  if (taken) throw new HttpError(409, "That username or email is taken");
  await sql`INSERT INTO users (id, name, email, is_admin) VALUES (${id}, ${str(b.name, 100)}, ${email}, ${b.isAdmin === true})`;
  return c.json({ ok: true }, 201);
});

admin.patch("/users/:id", async (c) => {
  const b = await body(c);
  const id = c.req.param("id");
  if (typeof b.isAdmin === "boolean") {
    if (!b.isAdmin && id === c.get("user").id) throw bad("You can't remove your own admin rights");
    await sql`UPDATE users SET is_admin = ${b.isAdmin} WHERE id = ${id}`;
  }
  if (b.signOut === true) await signOutEverywhere(id);
  return c.json({ ok: true });
});

admin.delete("/users/:id", async (c) => {
  const id = c.req.param("id");
  if (id === c.get("user").id) throw bad("Delete your own account from your profile");
  await sql`DELETE FROM users WHERE id = ${id}`;
  return c.json({ ok: true });
});

api.route("/admin", admin);


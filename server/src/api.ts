// The app's API for a signed-in user (cookie session).

import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { sql, CATEGORIES, SEASONS, type Category, type Season, type Sql } from "./db.ts";
import { SESSION_MAX_DAYS, APP_VERSION, UPDATE_CHECK, oidc } from "./config.ts";
import { requireCollaborator, requireUser, type AppEnv } from "./auth.ts";
import { DURATIONS, TOO_RECENT, canRevoke, isDuration, rememberDays, sessionExpiry } from "./sessions.ts";
import { randomToken, sha256 } from "./crypto.ts";
import { TOKEN_PREFIX } from "./mcp.ts";
import { buildProfile } from "./profile.ts";
import { publicPageEnabled } from "./public.ts";
import { publicMcpSetting } from "./public-mcp.ts";
import { HttpError, bad, body, rateLimit, str } from "./http.ts";
import { RELEASES_URL, updateStatus } from "./updates.ts";
import { publish, subscribe } from "./events.ts";
import { geocoder, placeDetails, reverse, suggest } from "./geocode.ts";
import { audit } from "./audit.ts";
import { createPlan, deletePlan, exportPlans, listPlans, updatePlan, upcomingPlans } from "./plans.ts";
import { icsCalendar } from "./ics.ts";
import { adminRoutes, removePlace } from "./admin.ts";
import { transitAvailable, transitRoutes } from "./transit/api.ts";
import { canSeeProfile, getUser, isShown, meView, shownId, shownName, type User } from "./users.ts";

export const api = new Hono<AppEnv>();
api.use("*", requireUser);

// --- Places ---

/** Every place with its average rating, review count and the user's own rating. Private profiles stay anonymous (see users.ts). */
const PLACE_COLUMNS = (userId: string) => sql`
  p.id::text AS id, p.name, p.category, p.lat, p.lng, p.address, p.url, p.price, p.restricted, p.season,
  ${shownId("u", userId)} AS created_by, ${shownName("u", userId)} AS created_by_name, p.created_at, p.updated_at,
  (SELECT round(avg(r.rating)::numeric, 2)::float FROM reviews r WHERE r.place_id = p.id) AS rating,
  (SELECT count(*)::int FROM reviews r WHERE r.place_id = p.id) AS review_count,
  (SELECT r.rating FROM reviews r WHERE r.place_id = p.id AND r.user_id = ${userId}) AS my_rating,
  (SELECT s.created_at FROM saves s WHERE s.place_id = p.id AND s.user_id = ${userId}) AS saved_at,
  (SELECT coalesce(array_agg(coalesce(nullif(su.name, ''), su.id) ORDER BY s.created_at), '{}')
     FROM saves s JOIN users su ON su.id = s.user_id
     WHERE s.place_id = p.id AND s.user_id <> ${userId} AND ${isShown("su", userId)}) AS saved_by`;

const isId = (id: string) => /^\d{1,18}$/.test(id);

/** Two places closer than this (metres) are on the same spot: the second one is refused. Same value in src/lib/app.tsx. */
const SAME_SPOT_M = 10;

/**
 * Refuses a spot another place already takes. Call inside a transaction: the lock makes two
 * people adding the same place at the same moment wait for each other.
 */
async function assertFreeSpot(tx: Sql, lat: number, lng: number, except?: string) {
  await tx`SELECT pg_advisory_xact_lock(4242003)`;
  // A cheap box first (10 m is well under 0.001°), then the exact distance.
  const [hit] = await tx<{ name: string }[]>`
    SELECT name FROM places
    WHERE id <> ${except ?? "0"}
      AND lat BETWEEN ${lat - 0.001} AND ${lat + 0.001}
      AND 2 * 6371000 * asin(least(1, sqrt(
            power(sin(radians(lat - ${lat}) / 2), 2) +
            cos(radians(${lat})) * cos(radians(lat)) * power(sin(radians(lng - ${lng}) / 2), 2)))) < ${SAME_SPOT_M}
    LIMIT 1`;
  if (hit) throw new HttpError(409, `"${hit.name}" is already at this spot`);
}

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
  // Private: only open on heritage days, private visits or events.
  if (b.restricted !== undefined) out.restricted = b.restricted === true;
  // Seasonal: only worth it at Christmas, in summer…; null for all year round.
  if (b.season !== undefined) {
    if (b.season !== null && b.season !== "" && !SEASONS.includes(b.season as Season)) throw bad(`The season is one of ${SEASONS.join(", ")}`);
    out.season = b.season || null;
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
  if (p.createdBy !== user.id && user.role !== "admin") throw new HttpError(403, "Only the person who added this place can change it");
  /** An admin acting on someone else's place: logged (see audit.ts). */
  return { ownedBy: p.createdBy, byAdmin: p.createdBy !== user.id };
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
    SELECT ${shownId("u", user.id)} AS user_id, ${shownName("u", user.id)} AS user_name, r.rating, r.comment, r.created_at, r.updated_at
    FROM reviews r JOIN users u ON u.id = r.user_id
    WHERE r.place_id = ${id}
    ORDER BY (r.user_id = ${user.id}) DESC, r.updated_at DESC`;
  return c.json({ ...place, reviews, plans: await upcomingPlans(user.id, id) });
});

api.post("/places", requireCollaborator, async (c) => {
  const user = c.get("user");
  rateLimit(c, "new-place", 120, 60 * 60_000);
  const b = await body(c);
  const place = parsePlace(b, false);
  const rating = b.rating === undefined || b.rating === null ? null : parseRating(b.rating);
  const id = await sql.begin(async (tx) => {
    await assertFreeSpot(tx as unknown as Sql, place.lat as number, place.lng as number);
    const [{ id }] = await tx<{ id: string }[]>`INSERT INTO places ${tx({ ...place, createdBy: user.id })} RETURNING id::text`;
    if (rating) await tx`INSERT INTO reviews (place_id, user_id, rating, comment) VALUES (${id}, ${user.id}, ${rating}, ${str(b.comment, 4000)})`;
    // "Not been yet": straight onto the to-do list.
    if (b.save === true) await tx`INSERT INTO saves (place_id, user_id) VALUES (${id}, ${user.id})`;
    return id;
  });
  await publish(user, { kind: "place", action: "created", placeId: id, name: place.name as string });
  return c.json(await getPlace(id, user.id), 201);
});

api.patch("/places/:id", requireCollaborator, async (c) => {
  const user = c.get("user");
  const id = c.req.param("id");
  const { byAdmin } = await assertCanEdit(id, user);
  const patch = parsePlace(await body(c), true);
  if (Object.keys(patch).length) {
    await sql.begin(async (tx) => {
      if (patch.lat !== undefined) await assertFreeSpot(tx as unknown as Sql, patch.lat as number, patch.lng as number, id);
      const [before] = await tx<Record<string, unknown>[]>`SELECT ${tx(Object.keys(patch))}, name, created_by FROM places WHERE id = ${id}`;
      await tx`UPDATE places SET ${tx(patch)}, updated_at = now() WHERE id = ${id}`;
      if (byAdmin) {
        const changes = Object.fromEntries(Object.entries(patch).filter(([k, v]) => before[k] !== v).map(([k, v]) => [k, { from: before[k], to: v }]));
        if (Object.keys(changes).length) {
          await audit(user, "place.edit", { type: "place", id, label: String(before.name) }, { changes, owner: before.createdBy }, tx as unknown as Sql);
        }
      }
    });
  }
  const updated = await getPlace(id, user.id);
  await publish(user, { kind: "place", action: "updated", placeId: id, name: updated.name });
  return c.json(updated);
});

api.delete("/places/:id", requireCollaborator, async (c) => {
  const id = c.req.param("id");
  const user = c.get("user");
  const { byAdmin } = await assertCanEdit(id, user);
  // Logged either way: it takes everyone's reviews with it.
  const name = await removePlace(user, id, byAdmin ? "place.remove" : "place.delete", "");
  if (name) await publish(user, { kind: "place", action: "deleted", placeId: id, name });
  return c.json({ ok: true });
});

// --- Reviews: one per person and place ---

function parseRating(v: unknown): number {
  const n = Number(v);
  if (!Number.isInteger(n * 2) || n < 0.5 || n > 5) throw bad("Ratings go from 0.5 to 5 stars, in half stars");
  return n;
}

api.put("/places/:id/review", requireCollaborator, async (c) => {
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

api.delete("/places/:id/review", requireCollaborator, async (c) => {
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

// --- Planned visits (see plans.ts): private, so never announced to the other open screens ---

/** Your plans, and those you're a guest of, between two days (?from=2026-12-01&to=2026-12-31). */
api.get("/plans", async (c) => c.json(await listPlans(c.get("user").id, c.req.query("from"), c.req.query("to"))));

api.post("/plans", async (c) => c.json(await createPlan(c.get("user"), await body(c)), 201));

api.patch("/plans/:id", async (c) => {
  await updatePlan(c.get("user"), c.req.param("id"), await body(c));
  return c.json({ ok: true });
});

api.delete("/plans/:id", async (c) => {
  await deletePlan(c.get("user"), c.req.param("id"));
  return c.json({ ok: true });
});

/** Your plans as a file to import once (?lang=en for English). */
api.get("/plans.ics", async (c) =>
  c.body(icsCalendar(await exportPlans(c.get("user").id), c.req.query("lang")), 200, {
    "Content-Type": "text/calendar; charset=utf-8",
    "Content-Disposition": `attachment; filename="llip-${new Date().toISOString().slice(0, 10)}.ics"`,
  }),
);

/** Your private calendar address (/api/public/calendar/<token>.ics), or null while it's off. */
api.get("/calendar-feed", async (c) => {
  const [u] = await sql<{ calendarToken: string | null }[]>`SELECT calendar_token FROM users WHERE id = ${c.get("user").id}`;
  return c.json({ token: u?.calendarToken ?? null });
});

/** Turns the address on, or replaces it: the old one stops working. */
api.post("/calendar-feed", async (c) => {
  const token = randomToken(24);
  await sql`UPDATE users SET calendar_token = ${token} WHERE id = ${c.get("user").id}`;
  return c.json({ token });
});

api.delete("/calendar-feed", async (c) => {
  await sql`UPDATE users SET calendar_token = NULL WHERE id = ${c.get("user").id}`;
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

// --- Address search: Google Places, or Photon (see geocode.ts) ---

/** `?near=lat,lng` biases results towards the map; `session` groups Google's autocomplete billing. */
api.get("/geocode", async (c) => {
  rateLimit(c, "geocode", 300, 60 * 60_000);
  const { q, lat, lng, lang, session } = c.req.query();
  const query = str(q, 200);
  if (query.length < 2) return c.json([]);
  const near = lat && lng && Number.isFinite(Number(lat)) && Number.isFinite(Number(lng)) ? { lat: Number(lat), lng: Number(lng) } : null;
  return c.json(await suggest(query, lang, near, str(session, 64) || undefined));
});

/** A picked Google suggestion: its position, address, website and price level. */
api.get("/place", async (c) => {
  rateLimit(c, "geocode", 300, 60 * 60_000);
  const { id, lang, session } = c.req.query();
  return c.json(await placeDetails(str(id, 300), lang, str(session, 64) || undefined));
});

api.get("/reverse", async (c) => {
  rateLimit(c, "geocode", 300, 60 * 60_000);
  const lat = Number(c.req.query("lat"));
  const lng = Number(c.req.query("lng"));
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) throw bad();
  return c.json(await reverse(lat, lng, c.req.query("lang")));
});

// --- Profile ---

api.patch("/profile", async (c) => {
  const user = c.get("user");
  const b = await body(c);
  // An account linked to single sign-on gets its name and email from the identity provider's account.
  if (user.oidcSub && (b.name !== undefined || b.email !== undefined)) throw new HttpError(403, "Your name and email come from single sign-on.");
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
  // For the assistant (MCP): kept as written, line breaks included.
  if (b.instructions !== undefined) patch.instructions = typeof b.instructions === "string" ? b.instructions.trim().slice(0, 4000) : "";
  if (Object.keys(patch).length === 0) return c.json(meView(user));
  await sql`UPDATE users SET ${sql(patch)} WHERE id = ${user.id}`;
  return c.json(meView((await getUser(user.id))!));
});

api.post("/profile/delete-account", async (c) => {
  const user = c.get("user");
  const b = await body(c);
  if (str(b.confirm) !== user.id) throw bad("Type your username to confirm");
  if (user.role === "admin") {
    const [{ count }] = await sql<{ count: number }[]>`SELECT count(*)::int AS count FROM users WHERE role = 'admin' AND id <> ${user.id}`;
    if (count === 0) throw bad("You're the only admin. Make someone else an admin first.");
  }
  // Places they added stay for the others; their reviews go with them.
  await sql`DELETE FROM users WHERE id = ${user.id}`;
  return c.json({ ok: true });
});

/** Someone whose profile the signed-in user may open: their own, or one an admin didn't make private. */
async function visibleUser(id: string, me: User) {
  const user = await getUser(id);
  if (!user) throw new HttpError(404, "This user doesn't exist anymore");
  if (!canSeeProfile(user, me)) throw new HttpError(403, "This profile is private");
  return user;
}

/** Someone's taste and stats, from their reviews, comments and to-do list (see profile.ts). Visible as their reviews are, unless private. */
api.get("/profiles/:id", async (c) => {
  const me = c.get("user");
  const user = await visibleUser(c.req.param("id"), me);
  return c.json(await buildProfile(user.id, user.id === me.id));
});

/** Every place someone rated, with their rating and comment, newest first: their profile page. */
api.get("/profiles/:id/places", async (c) => {
  const me = c.get("user");
  const user = await visibleUser(c.req.param("id"), me);
  const places = await sql`
    SELECT p.id::text AS id, p.name, p.category, p.address, p.price, p.restricted, p.season,
           r.rating, r.comment, r.created_at AS visited_at, r.updated_at,
           (SELECT round(avg(x.rating)::numeric, 2)::float FROM reviews x WHERE x.place_id = p.id) AS average_rating
    FROM reviews r JOIN places p ON p.id = r.place_id
    WHERE r.user_id = ${user.id}
    ORDER BY r.created_at DESC`;
  return c.json({
    user: { id: user.id, name: user.name || user.id, role: user.role, memberSince: user.createdAt, privateProfile: user.privateProfile },
    places,
  });
});

// --- Assistant (MCP) tokens: what MCP clients sign in with ---

api.get("/tokens", async (c) =>
  c.json(await sql`SELECT id, name, created_at, last_used_at FROM api_tokens WHERE user_id = ${c.get("user").id} ORDER BY created_at DESC`),
);

/** The token itself is only in this response: the database keeps its hash. */
api.post("/tokens", async (c) => {
  const user = c.get("user");
  rateLimit(c, "new-token", 20, 60 * 60_000);
  const [{ count }] = await sql<{ count: number }[]>`SELECT count(*)::int AS count FROM api_tokens WHERE user_id = ${user.id}`;
  if (count >= 20) throw bad("You have 20 tokens already: delete one you don't use");
  const token = TOKEN_PREFIX + randomToken();
  const [row] = await sql`
    INSERT INTO api_tokens (id, token_hash, user_id, name)
    VALUES (${randomToken(9)}, ${sha256(token)}, ${user.id}, ${str((await body(c)).name, 60) || "MCP"})
    RETURNING id, name, created_at, last_used_at`;
  return c.json({ ...row, token }, 201);
});

api.delete("/tokens/:id", async (c) => {
  await sql`DELETE FROM api_tokens WHERE id = ${c.req.param("id")} AND user_id = ${c.get("user").id}`;
  return c.json({ ok: true });
});

/** Every place and review, as GeoJSON (Settings → Data). */
api.get("/export", async (c) => {
  const me = c.get("user").id;
  const places = await sql<Record<string, unknown>[]>`
    SELECT p.id::text AS id, p.name, p.category, p.lat, p.lng, p.address, p.url, p.price, p.restricted, p.season,
           ${shownId("u", me)} AS created_by, p.created_at,
           coalesce(json_agg(json_build_object('user', ${shownId("ru", me)}, 'rating', r.rating, 'comment', r.comment, 'updatedAt', r.updated_at))
                    FILTER (WHERE r.user_id IS NOT NULL), '[]') AS reviews
    FROM places p LEFT JOIN users u ON u.id = p.created_by LEFT JOIN reviews r ON r.place_id = p.id LEFT JOIN users ru ON ru.id = r.user_id
    GROUP BY p.id, u.id ORDER BY p.created_at`;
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
  return c.json(rows.map((r) => ({ ...r, id: sha256(r.id).slice(0, 24), current: r.id === current, revocable: r.id !== current && canRevoke(c.get("session").createdAt.getTime(), r.createdAt.getTime()) })));
});

/** How long this device stays signed in without activity. */
api.get("/session-duration", (c) => c.json({ days: c.get("session").idleDays, choices: DURATIONS, maxDays: SESSION_MAX_DAYS }));

api.patch("/session-duration", async (c) => {
  const { days } = await body(c);
  if (!isDuration(days)) throw bad("Pick one of the offered durations");
  const s = c.get("session");
  await sql`UPDATE sessions SET idle_days = ${days}, expires_at = ${sessionExpiry(s.createdAt.getTime(), days)} WHERE id = ${s.id}`;
  rememberDays(c, days);
  return c.json({ ok: true });
});

api.delete("/sessions/:id", async (c) => {
  const user = c.get("user");
  const rows = await sql<{ id: string; createdAt: Date }[]>`SELECT id, created_at FROM sessions WHERE user_id = ${user.id}`;
  const target = rows.find((r) => sha256(r.id).slice(0, 24) === c.req.param("id"));
  if (target && !canRevoke(c.get("session").createdAt.getTime(), target.createdAt.getTime())) throw new HttpError(403, TOO_RECENT);
  if (target) await sql`DELETE FROM sessions WHERE id = ${target.id}`;
  return c.json({ ok: true });
});

api.post("/sessions/revoke-others", async (c) => {
  const { id, createdAt } = c.get("session");
  // Only the sessions this one may sign out (see canRevoke).
  const rows = await sql<{ id: string; createdAt: Date }[]>`SELECT id, created_at FROM sessions WHERE user_id = ${c.get("user").id} AND id <> ${id}`;
  for (const r of rows) if (canRevoke(createdAt.getTime(), r.createdAt.getTime())) await sql`DELETE FROM sessions WHERE id = ${r.id}`;
  return c.json({ ok: true });
});

// --- Server ---

api.get("/server", async (c) =>
  c.json({
    oidc: oidc ? { name: oidc.name, adminGroups: oidc.adminGroups.length > 0 } : null,
    geocoder,
    version: APP_VERSION,
    publicPage: await publicPageEnabled(),
    publicMcp: await publicMcpSetting(),
    transit: await transitAvailable(),
  }),
);

/** Whether a newer release is out. `?refresh=1` skips the cache (the "Check for updates" button). */
api.get("/updates", async (c) => {
  if (!UPDATE_CHECK) {
    return c.json({ current: APP_VERSION, latest: null, available: false, releasesUrl: RELEASES_URL, checkedAt: null, disabled: true });
  }
  const refresh = c.req.query("refresh") === "1";
  if (refresh) rateLimit(c, "update-check", 10, 60 * 60_000);
  return c.json(await updateStatus(refresh));
});

api.route("/admin", adminRoutes);
api.route("/transit", transitRoutes);

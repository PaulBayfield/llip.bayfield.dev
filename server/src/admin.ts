// Admin routes (/api/app/admin): users, moderation of reviews and places, the activity log and
// the server's switches. Every change here is logged (see audit.ts).
//
// Admins see everyone by name here, private profiles included: they manage the accounts.

import { Hono } from "hono";
import { sql, type Sql } from "./db.ts";
import { oidc } from "./config.ts";
import { requireAdmin, signOutEverywhere, type AppEnv } from "./auth.ts";
import { AUDIT_ACTIONS, audit, reasonOf, type AuditAction } from "./audit.ts";
import { publish } from "./events.ts";
import { HttpError, bad, body, str } from "./http.ts";
import { setPublicPage } from "./public.ts";
import { setPublicMcp } from "./public-mcp.ts";
import { USERNAME, getUser, isRole, type User } from "./users.ts";
import { catalogueEntry, searchCatalogue } from "./transit/catalogue.ts";
import { queueImport } from "./transit/import.ts";

/** With OIDC_ADMIN_GROUPS set, admin rights follow the provider's groups (see auth.ts), not this page. */
const GROUP_MANAGED = "Admins come from your identity provider's groups: add or remove them there.";
const groupManaged = () => !!oidc && oidc.adminGroups.length > 0;

const isId = (id: string) => /^\d{1,18}$/.test(id);
const userLabel = (u: { id: string; name: string }) => u.name || u.id;

/** `?limit=` and `?offset=` for the feeds: 50 at a time by default, 200 at most. */
function page(q: Record<string, string>) {
  const limit = Math.min(200, Math.max(1, Number(q.limit) || 50));
  const offset = Math.max(0, Number(q.offset) || 0);
  return { limit, offset };
}

/** A search term for ILIKE, with its wildcards escaped. */
const like = (q: string) => `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;

/**
 * Deletes a place, its reviews and its saves, logging what it held first. Returns its name, or
 * null if it was already gone. `action` is place.delete for its author, place.remove for an admin.
 */
export async function removePlace(actor: User, id: string, action: "place.delete" | "place.remove", reason: string): Promise<string | null> {
  return sql.begin(async (t) => {
    const tx = t as unknown as Sql;
    const [place] = await tx<Record<string, unknown>[]>`
      SELECT p.id::text AS id, p.name, p.category, p.lat, p.lng, p.address, p.url, p.price, p.restricted, p.season,
             p.created_by, coalesce(nullif(u.name, ''), u.id) AS created_by_name, p.created_at
      FROM places p LEFT JOIN users u ON u.id = p.created_by WHERE p.id = ${id} FOR UPDATE OF p`;
    if (!place) return null;
    const reviews = await tx`
      SELECT r.user_id, coalesce(nullif(u.name, ''), u.id) AS user_name, r.rating, r.comment, r.created_at, r.updated_at
      FROM reviews r JOIN users u ON u.id = r.user_id WHERE r.place_id = ${id} ORDER BY r.created_at`;
    const [{ saves }] = await tx<{ saves: number }[]>`SELECT count(*)::int AS saves FROM saves WHERE place_id = ${id}`;
    await tx`DELETE FROM places WHERE id = ${id}`;
    await audit(actor, action, { type: "place", id, label: String(place.name) }, { reason, owner: place.createdBy, snapshot: { ...place, reviews, saves } }, tx);
    return String(place.name);
  });
}

export const adminRoutes = new Hono<AppEnv>();
adminRoutes.use("*", requireAdmin);

// --- Users ---

adminRoutes.get("/users", async (c) =>
  c.json(
    await sql`
      SELECT u.id, u.name, u.email, u.role, u.private_profile, (u.oidc_sub IS NOT NULL) AS sso_linked, u.created_at, u.last_seen_at,
             u.suspended_at, u.suspended_reason,
             (SELECT count(*)::int FROM places p WHERE p.created_by = u.id) AS places,
             (SELECT count(*)::int FROM reviews r WHERE r.user_id = u.id) AS reviews
      FROM users u ORDER BY u.created_at`,
  ),
);

adminRoutes.post("/users", async (c) => {
  const b = await body(c);
  const id = str(b.username, 63);
  const email = str(b.email, 255).toLowerCase() || null;
  if (!USERNAME.test(id)) throw bad("Usernames use letters, numbers, dots, dashes and underscores.");
  const [taken] = await sql`SELECT 1 FROM users WHERE lower(id) = lower(${id}) OR (${email}::text IS NOT NULL AND lower(email) = ${email})`;
  if (taken) throw new HttpError(409, "That username or email is taken");
  const role = b.role === undefined ? "collaborator" : b.role;
  if (!isRole(role)) throw bad("Pick a role: viewer, collaborator or admin");
  if (role === "admin" && groupManaged()) throw bad(GROUP_MANAGED);
  const name = str(b.name, 100);
  await sql.begin(async (tx) => {
    await tx`INSERT INTO users (id, name, email, role) VALUES (${id}, ${name}, ${email}, ${role})`;
    await audit(c.get("user"), "user.create", { type: "user", id, label: name || id }, { role, email }, tx as unknown as Sql);
  });
  return c.json({ ok: true }, 201);
});

adminRoutes.patch("/users/:id", async (c) => {
  const me = c.get("user");
  const b = await body(c);
  const id = c.req.param("id");
  const target = await getUser(id);
  if (!target) throw new HttpError(404, "This user doesn't exist anymore");
  const who = { type: "user" as const, id, label: userLabel(target) };

  if (b.role !== undefined && b.role !== target.role) {
    if (!isRole(b.role)) throw bad("Pick a role: viewer, collaborator or admin");
    if (id === me.id) throw bad("You can't change your own role");
    if ((b.role === "admin" || target.role === "admin") && groupManaged()) throw bad(GROUP_MANAGED);
    await sql.begin(async (tx) => {
      await tx`UPDATE users SET role = ${b.role as string} WHERE id = ${id}`;
      await audit(me, "user.role", who, { from: target.role, to: b.role }, tx as unknown as Sql);
    });
  }
  // Private profile: the others see neither their name nor their profile page.
  if (b.privateProfile !== undefined && b.privateProfile !== target.privateProfile) {
    if (typeof b.privateProfile !== "boolean") throw bad();
    await sql.begin(async (tx) => {
      await tx`UPDATE users SET private_profile = ${b.privateProfile as boolean} WHERE id = ${id}`;
      await audit(me, "user.private", who, { private: b.privateProfile }, tx as unknown as Sql);
    });
  }
  // Suspended: signed out everywhere and refused at sign-in; their places and reviews stay.
  if (b.suspended !== undefined && b.suspended !== !!target.suspendedAt) {
    if (typeof b.suspended !== "boolean") throw bad();
    if (id === me.id) throw bad("You can't suspend yourself");
    const reason = reasonOf(b.reason);
    await sql.begin(async (tx) => {
      if (b.suspended) await tx`UPDATE users SET suspended_at = now(), suspended_reason = ${reason} WHERE id = ${id}`;
      else await tx`UPDATE users SET suspended_at = NULL, suspended_reason = '' WHERE id = ${id}`;
      await audit(me, b.suspended ? "user.suspend" : "user.unsuspend", who, { reason }, tx as unknown as Sql);
    });
    if (b.suspended) await signOutEverywhere(id);
  }
  if (b.signOut === true) {
    await signOutEverywhere(id);
    await audit(me, "user.signout", who);
  }
  return c.json({ ok: true });
});

adminRoutes.delete("/users/:id", async (c) => {
  const me = c.get("user");
  const id = c.req.param("id");
  if (id === me.id) throw bad("Delete your own account from your profile");
  const target = await getUser(id);
  if (!target) return c.json({ ok: true });
  await sql.begin(async (t) => {
    const tx = t as unknown as Sql;
    // Their reviews go with them: kept in the log, like a removed review.
    const reviews = await tx`
      SELECT r.place_id::text AS place_id, p.name AS place_name, r.rating, r.comment, r.created_at, r.updated_at
      FROM reviews r JOIN places p ON p.id = r.place_id WHERE r.user_id = ${id} ORDER BY r.created_at`;
    const [{ places }] = await tx<{ places: number }[]>`SELECT count(*)::int AS places FROM places WHERE created_by = ${id}`;
    await tx`DELETE FROM users WHERE id = ${id}`;
    await audit(me, "user.delete", { type: "user", id, label: userLabel(target) }, {
      snapshot: { id, name: target.name, email: target.email, role: target.role, createdAt: target.createdAt, places, reviews },
    }, tx);
  });
  return c.json({ ok: true });
});

// --- Reviews: everyone's, newest first ---

/** `?q=` searches comments, places and people; `?user=` one person's; `?comments=1` only those with a comment. */
adminRoutes.get("/reviews", async (c) => {
  const q = c.req.query();
  const { limit, offset } = page(q);
  const search = str(q.q, 100);
  const user = str(q.user, 63);
  const rows = await sql`
    SELECT r.place_id::text AS place_id, p.name AS place_name, p.category, r.user_id, coalesce(nullif(u.name, ''), u.id) AS user_name,
           u.private_profile, (u.suspended_at IS NOT NULL) AS suspended, r.rating, r.comment, r.created_at, r.updated_at
    FROM reviews r JOIN places p ON p.id = r.place_id JOIN users u ON u.id = r.user_id
    WHERE true
      ${user ? sql`AND r.user_id = ${user}` : sql``}
      ${q.comments === "1" ? sql`AND r.comment <> ''` : sql``}
      ${search ? sql`AND (r.comment ILIKE ${like(search)} OR p.name ILIKE ${like(search)} OR u.id ILIKE ${like(search)} OR u.name ILIKE ${like(search)})` : sql``}
    ORDER BY r.updated_at DESC, r.place_id, r.user_id
    LIMIT ${limit + 1} OFFSET ${offset}`;
  return c.json({ items: rows.slice(0, limit), more: rows.length > limit });
});

/** Removes someone's review, or only its comment (`part: "comment"`, the rating stays). The log keeps what it said. */
adminRoutes.post("/reviews/:placeId/:userId/remove", async (c) => {
  const me = c.get("user");
  const { placeId, userId } = c.req.param();
  if (!isId(placeId)) throw new HttpError(404, "Not found");
  const b = await body(c);
  const commentOnly = b.part === "comment";
  const reason = reasonOf(b.reason);
  const placeName = await sql.begin(async (t) => {
    const tx = t as unknown as Sql;
    const [r] = await tx<{ placeName: string; userName: string; rating: number; comment: string; createdAt: Date; updatedAt: Date }[]>`
      SELECT p.name AS place_name, coalesce(nullif(u.name, ''), u.id) AS user_name, r.rating, r.comment, r.created_at, r.updated_at
      FROM reviews r JOIN places p ON p.id = r.place_id JOIN users u ON u.id = r.user_id
      WHERE r.place_id = ${placeId} AND r.user_id = ${userId} FOR UPDATE OF r`;
    if (!r) throw new HttpError(404, "This review doesn't exist anymore");
    if (commentOnly && !r.comment) throw bad("This review has no comment");
    // Not a change by its author: updated_at stays as they left it.
    if (commentOnly) await tx`UPDATE reviews SET comment = '' WHERE place_id = ${placeId} AND user_id = ${userId}`;
    else await tx`DELETE FROM reviews WHERE place_id = ${placeId} AND user_id = ${userId}`;
    await audit(
      me,
      commentOnly ? "review.comment_remove" : "review.remove",
      { type: "review", id: `${placeId}/${userId}`, label: `${r.userName} · ${r.placeName}` },
      { reason, placeId, userId, snapshot: commentOnly ? { comment: r.comment } : { ...r } },
      tx,
    );
    return r.placeName;
  });
  await publish(me, { kind: "review", action: commentOnly ? "updated" : "deleted", placeId, name: placeName });
  return c.json({ ok: true });
});

// --- Places: newest first ---

adminRoutes.get("/places", async (c) => {
  const q = c.req.query();
  const { limit, offset } = page(q);
  const search = str(q.q, 100);
  const user = str(q.user, 63);
  const rows = await sql`
    SELECT p.id::text AS id, p.name, p.category, p.address, p.url, p.restricted, p.season, p.created_at, p.updated_at,
           p.created_by, coalesce(nullif(u.name, ''), u.id) AS created_by_name,
           (SELECT count(*)::int FROM reviews r WHERE r.place_id = p.id) AS review_count,
           (SELECT round(avg(r.rating)::numeric, 2)::float FROM reviews r WHERE r.place_id = p.id) AS rating
    FROM places p LEFT JOIN users u ON u.id = p.created_by
    WHERE true
      ${user ? sql`AND p.created_by = ${user}` : sql``}
      ${search ? sql`AND (p.name ILIKE ${like(search)} OR p.address ILIKE ${like(search)} OR u.id ILIKE ${like(search)} OR u.name ILIKE ${like(search)})` : sql``}
    ORDER BY p.created_at DESC, p.id DESC
    LIMIT ${limit + 1} OFFSET ${offset}`;
  return c.json({ items: rows.slice(0, limit), more: rows.length > limit });
});

adminRoutes.post("/places/:id/remove", async (c) => {
  const me = c.get("user");
  const id = c.req.param("id");
  if (!isId(id)) throw new HttpError(404, "Not found");
  const name = await removePlace(me, id, "place.remove", reasonOf((await body(c)).reason));
  if (!name) throw new HttpError(404, "This place doesn't exist anymore");
  await publish(me, { kind: "place", action: "deleted", placeId: id, name });
  return c.json({ ok: true });
});

// --- Activity log: newest first ---

/** `?action=` one kind (or a prefix: "review."), `?target=user:camille` one thing's history, `?before=<id>` the next page. */
adminRoutes.get("/audit", async (c) => {
  const q = c.req.query();
  const limit = Math.min(200, Math.max(1, Number(q.limit) || 50));
  const action = str(q.action, 40);
  if (action && !AUDIT_ACTIONS.some((a) => a === action || a.startsWith(action))) throw bad("Unknown action");
  const [targetType, ...rest] = str(q.target, 200).split(":");
  const targetId = rest.join(":");
  const before = isId(q.before ?? "") ? q.before : null;
  const actor = str(q.actor, 63);
  const rows = await sql`
    SELECT id::text AS id, at, actor_id, actor_name, action, target_type, target_id, target_label, details
    FROM audit_log
    WHERE true
      ${action ? (action.endsWith(".") ? sql`AND action LIKE ${action + "%"}` : sql`AND action = ${action as AuditAction}`) : sql``}
      ${
        !targetId
          ? sql``
          : targetType === "user"
            ? // Someone's history: their account, their reviews, and their places.
              sql`AND ((target_type = 'user' AND target_id = ${targetId}) OR (target_type = 'review' AND details->>'userId' = ${targetId}) OR details->>'owner' = ${targetId})`
            : sql`AND target_type = ${targetType} AND target_id = ${targetId}`
      }
      ${actor ? sql`AND actor_id = ${actor}` : sql``}
      ${before ? sql`AND audit_log.id < ${before}` : sql``}
    -- The table's bigint id, not the text alias above (which would sort "9" after "10").
    ORDER BY audit_log.id DESC
    LIMIT ${limit + 1}`;
  return c.json({ items: rows.slice(0, limit), more: rows.length > limit });
});

// --- Public transport networks (see transit/) ---

adminRoutes.get("/transit", async (c) =>
  c.json(
    await sql`
      SELECT id, title, url, timezone, status, error, stats, added_at, checked_at, imported_at
      FROM transit_networks ORDER BY title`,
  ),
);

/** transport.data.gouv.fr's public transport datasets with a GTFS feed, matching `?q=`. */
adminRoutes.get("/transit/catalogue", async (c) => {
  try {
    return c.json(await searchCatalogue(str(c.req.query("q"), 100)));
  } catch (e) {
    throw new HttpError(503, `transport.data.gouv.fr can't be reached: ${(e as Error).message}`);
  }
});

adminRoutes.post("/transit", async (c) => {
  const id = str((await body(c)).id, 64);
  const entry = await catalogueEntry(id).catch(() => undefined);
  if (!entry) throw bad("This network isn't in transport.data.gouv.fr's catalogue");
  const [added] = await sql`
    INSERT INTO transit_networks (id, title, url) VALUES (${entry.id}, ${entry.title}, ${entry.url})
    ON CONFLICT (id) DO NOTHING RETURNING id`;
  if (!added) throw new HttpError(409, "This network is already on Llip");
  await audit(c.get("user"), "transit.add", { type: "transit", id: entry.id, label: entry.title }, { area: entry.area });
  void queueImport(entry.id);
  return c.json({ ok: true }, 201);
});

/** Downloads the feed again now, even if it looks unchanged. */
adminRoutes.post("/transit/:id/refresh", async (c) => {
  const id = c.req.param("id");
  const [n] = await sql`SELECT 1 FROM transit_networks WHERE id = ${id}`;
  if (!n) throw new HttpError(404, "This network isn't on Llip anymore");
  void queueImport(id, true);
  return c.json({ ok: true });
});

adminRoutes.delete("/transit/:id", async (c) => {
  const id = c.req.param("id");
  // Its lines, stops and timetables go with it (ON DELETE CASCADE).
  const [gone] = await sql<{ title: string }[]>`DELETE FROM transit_networks WHERE id = ${id} RETURNING title`;
  if (gone) await audit(c.get("user"), "transit.remove", { type: "transit", id, label: gone.title });
  return c.json({ ok: true });
});

// --- Server switches ---

/** The anonymous public page (/public): on or off. */
adminRoutes.put("/public-page", async (c) => {
  const b = await body(c);
  if (typeof b.enabled !== "boolean") throw bad();
  await setPublicPage(b.enabled);
  await audit(c.get("user"), "setting.public_page", { type: "setting", id: "public-page", label: "Public page" }, { enabled: b.enabled });
  return c.json({ enabled: b.enabled });
});

/** The public assistant (MCP, no token): on or off. It only answers while the public page is on too. */
adminRoutes.put("/public-mcp", async (c) => {
  const b = await body(c);
  if (typeof b.enabled !== "boolean") throw bad();
  await setPublicMcp(b.enabled);
  await audit(c.get("user"), "setting.public_mcp", { type: "setting", id: "public-mcp", label: "Public assistant" }, { enabled: b.enabled });
  return c.json({ enabled: b.enabled });
});

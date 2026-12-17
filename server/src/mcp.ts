// The assistant's way in: a Model Context Protocol server (Streamable HTTP, stateless, JSON responses)
// at /api/mcp. MCP clients (Claude, Claude Code, …) sign in with a personal token created in
// Settings → Assistant, and act as that person: they read everyone's places, reviews and profiles,
// and manage that person's to-do list and planned visits. The person's custom instructions are the server's instructions.

import { Hono, type Context, type Next } from "hono";
import { sql, CATEGORIES, SEASONS } from "./db.ts";
import { APP_VERSION, PUBLIC_URL } from "./config.ts";
import { sha256 } from "./crypto.ts";
import { HttpError, rateLimit } from "./http.ts";
import { publish } from "./events.ts";
import { buildProfile } from "./profile.ts";
import { createPlan, deletePlan, listPlans, type Plan } from "./plans.ts";
import { canSeeProfile, getUser, isShown, shownId, shownName, type User } from "./users.ts";
import { trackEvent } from "./analytics.ts";

type McpEnv = { Variables: { user: User } };

/** Newest first: the first is answered when the client asks for one we don't know. */
const PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];

export const TOKEN_PREFIX = "llip_";

// --- Authentication: Authorization: Bearer llip_… ---

async function requireToken(c: Context<McpEnv>, next: Next) {
  rateLimit(c, "mcp", 1200, 60 * 60_000);
  const token = c.req.header("Authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];
  const [row] = token?.startsWith(TOKEN_PREFIX)
    ? await sql<{ id: string; userId: string; lastUsedAt: Date | null }[]>`SELECT id, user_id, last_used_at FROM api_tokens WHERE token_hash = ${sha256(token)}`
    : [];
  const user = row && (await getUser(row.userId));
  if (!row || !user || user.suspendedAt) {
    c.header("WWW-Authenticate", `Bearer realm="Llip", error="invalid_token"`);
    throw new HttpError(401, "Create a token in Llip's Settings → Assistant, and send it as Authorization: Bearer <token>");
  }
  // At most once a minute per token, like sessions.
  if (!row.lastUsedAt || Date.now() - row.lastUsedAt.getTime() > 60_000) {
    await sql`UPDATE api_tokens SET last_used_at = now() WHERE id = ${row.id}`;
    await sql`UPDATE users SET last_seen_at = now() WHERE id = ${user.id}`;
  }
  c.set("user", user);
  await next();
}

// --- Tools ---

/** A mistake the assistant can fix (bad arguments, unknown place): reported as a tool error, not a protocol one. */
export class ToolError extends Error {}

export type Args = Record<string, unknown>;

/** `C` is who the tool answers: the signed-in person here, nobody on the public server (public-mcp.ts). */
export interface Tool<C = User> {
  description: string;
  inputSchema: Record<string, unknown>;
  /** Changes something (the to-do list and the plans, which viewers keep too). */
  writes?: boolean;
  /** Calling it twice adds two. */
  adds?: boolean;
  run: (args: Args, ctx: C) => Promise<unknown>;
}

export const schema = (properties: Record<string, unknown> = {}, required: string[] = []) => ({ type: "object", properties, required, additionalProperties: false });
const USERNAME_ARG = { type: "string", description: "A username (see list_friends). Leave out for yourself." };
export const PLACE_ID_ARG = { type: "string", description: "The place's id" };
export const NEAR_ARGS = {
  lat: { type: "number", description: "Latitude to search around" },
  lng: { type: "number", description: "Longitude to search around" },
  radius_km: { type: "number", description: "With lat/lng: how far, in km (default 10)" },
};

export const text = (v: unknown, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : "");
export const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
export const limit = (v: unknown, fallback: number, max: number) => Math.min(max, Math.max(1, Math.floor(num(v) ?? fallback)));

async function placeExists(id: unknown) {
  const placeId = text(id, 20);
  if (!/^\d{1,18}$/.test(placeId)) throw new ToolError("Give a place id (see search_places)");
  const [place] = await sql<{ id: string; name: string }[]>`SELECT id::text AS id, name FROM places WHERE id = ${placeId}`;
  if (!place) throw new ToolError(`No place has the id ${placeId}`);
  return place;
}

async function userArg(v: unknown, me: User) {
  const id = text(v, 63);
  if (!id || id === me.id) return me;
  const user = (await getUser(id)) ?? (await sql<User[]>`SELECT * FROM users WHERE lower(id) = lower(${id}) OR lower(name) = lower(${id}) LIMIT 1`)[0];
  // A private profile is as good as unknown: same answer, so nothing tells it exists.
  if (!user || !canSeeProfile(user, me)) throw new ToolError(`Nobody is called ${id} (see list_friends)`);
  return user;
}

/** Distance in km between two points, in SQL (haversine). */
export const distanceKm = (lat: number, lng: number) => sql`
  (6371 * 2 * asin(sqrt(power(sin(radians(p.lat - ${lat}) / 2), 2) + cos(radians(${lat})) * cos(radians(p.lat)) * power(sin(radians(p.lng - ${lng}) / 2), 2))))`;

/** A place as the assistant sees it: who thinks what, and where it stands for the caller. */
const placeColumns = (userId: string, near: { lat: number; lng: number } | null) => sql`
  p.id::text AS id, p.name, p.category, p.address, p.lat, p.lng, p.price, p.url,
  -- Private: only open on heritage days, private visits or events.
  p.restricted,
  -- Seasonal: only worth it at that time of year; null all year round.
  p.season,
  ${PUBLIC_URL} || '/p/' || p.id AS link,
  ${shownName("u", userId)} AS added_by, p.created_at AS added_at,
  (SELECT round(avg(r.rating)::numeric, 2)::float FROM reviews r WHERE r.place_id = p.id) AS rating,
  (SELECT count(*)::int FROM reviews r WHERE r.place_id = p.id) AS review_count,
  (SELECT r.rating FROM reviews r WHERE r.place_id = p.id AND r.user_id = ${userId}) AS my_rating,
  EXISTS (SELECT 1 FROM saves s WHERE s.place_id = p.id AND s.user_id = ${userId}) AS on_my_todo_list,
  (SELECT coalesce(array_agg(coalesce(nullif(su.name, ''), su.id)), '{}') FROM saves s JOIN users su ON su.id = s.user_id
     WHERE s.place_id = p.id AND s.user_id <> ${userId} AND ${isShown("su", userId)}) AS wanted_by
  ${near ? sql`, round(${distanceKm(near.lat, near.lng)}::numeric, 2)::float AS distance_km` : sql``}`;

export function nearArg(args: Args) {
  const lat = num(args.lat);
  const lng = num(args.lng);
  if (lat === null || lng === null) return null;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) throw new ToolError("lat goes from -90 to 90, lng from -180 to 180");
  return { lat, lng, radius: Math.max(0.1, num(args.radius_km) ?? 10) };
}

export const SEASON_ARG = {
  type: "string",
  enum: [...SEASONS],
  description: "Only the places worth going to at that time of year (Christmas markets, ice rinks, summer spots…)",
};

/** What search_places says about seasons, shared with the public server. */
export const SEASON_HINT = "`season` marks a place only worth going to at that time of year (null: all year round); mind today's date when recommending one.";

export function seasonArg(v: unknown) {
  if (v === undefined || v === null || v === "") return null;
  if (!SEASONS.includes(v as (typeof SEASONS)[number])) throw new ToolError(`season is one of ${SEASONS.join(", ")}`);
  return v as string;
}

export function categoryArg(v: unknown) {
  if (v === undefined || v === null || v === "") return null;
  if (!CATEGORIES.includes(v as (typeof CATEGORIES)[number])) throw new ToolError(`category is one of ${CATEGORIES.join(", ")}`);
  return v as string;
}

const TOOLS: Record<string, Tool> = {
  get_profile: {
    description:
      "Someone's taste profile, built from their activity: their reviews (each one is a visit) and the words in their comments, " +
      "favourite and least liked places, the categories and price levels they go for, how they rate compared to their friends, " +
      "their to-do list and their stats (visits per month, ratings). Yours also has your custom instructions. " +
      "Read it before recommending anything.",
    inputSchema: schema({ username: USERNAME_ARG }),
    run: async (args, me) => {
      const user = await userArg(args.username, me);
      return buildProfile(user.id, user.id === me.id);
    },
  },

  list_friends: {
    description: "Everyone on this Llip server (your group of friends), with how many places they added, visited and want to try.",
    inputSchema: schema(),
    run: async (_args, me) =>
      sql`
        SELECT u.id AS username, coalesce(nullif(u.name, ''), u.id) AS name, u.role, (u.id = ${me.id}) AS is_you,
               (SELECT count(*)::int FROM places p WHERE p.created_by = u.id) AS places_added,
               (SELECT count(*)::int FROM reviews r WHERE r.user_id = u.id) AS visits,
               (SELECT count(*)::int FROM saves s WHERE s.user_id = u.id
                  AND NOT EXISTS (SELECT 1 FROM reviews r WHERE r.place_id = s.place_id AND r.user_id = s.user_id)) AS todo
        FROM users u WHERE ${isShown("u", me.id)} ORDER BY visits DESC, u.id`,
  },

  search_places: {
    description:
      "Search the group's places by name, address or what people wrote about them, and filter by category, season, rating, price and distance. " +
      `Categories: ${CATEGORIES.join(", ")}. Prices go from 1 (€) to 4 (€€€€). ${SEASON_HINT}`,
    inputSchema: schema({
      query: { type: "string", description: "Words to look for in the name, address or comments" },
      category: { type: "string", enum: [...CATEGORIES] },
      season: SEASON_ARG,
      min_rating: { type: "number", description: "Lowest average rating, out of 5" },
      max_price: { type: "integer", minimum: 1, maximum: 4 },
      ...NEAR_ARGS,
      visited: { type: "boolean", description: "true: only places you rated; false: only places you haven't" },
      limit: { type: "integer", description: "Default 20, at most 100" },
    }),
    run: async (args, me) => {
      const q = text(args.query, 100);
      const category = categoryArg(args.category);
      const season = seasonArg(args.season);
      const near = nearArg(args);
      const minRating = num(args.min_rating);
      const maxPrice = num(args.max_price);
      const like = `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
      return sql`
        SELECT * FROM (
          SELECT ${placeColumns(me.id, near)} FROM places p LEFT JOIN users u ON u.id = p.created_by
          WHERE true
            ${q ? sql`AND (p.name ILIKE ${like} OR p.address ILIKE ${like} OR EXISTS (SELECT 1 FROM reviews r WHERE r.place_id = p.id AND r.comment ILIKE ${like}))` : sql``}
            ${category ? sql`AND p.category = ${category}` : sql``}
            ${season ? sql`AND p.season = ${season}` : sql``}
            ${maxPrice !== null ? sql`AND p.price <= ${maxPrice}` : sql``}
            ${args.visited === true ? sql`AND EXISTS (SELECT 1 FROM reviews r WHERE r.place_id = p.id AND r.user_id = ${me.id})` : sql``}
            ${args.visited === false ? sql`AND NOT EXISTS (SELECT 1 FROM reviews r WHERE r.place_id = p.id AND r.user_id = ${me.id})` : sql``}
        ) found
        WHERE true
          ${minRating !== null ? sql`AND rating >= ${minRating}` : sql``}
          ${near ? sql`AND distance_km <= ${near.radius}` : sql``}
        ORDER BY ${near ? sql`distance_km` : sql`rating DESC NULLS LAST, review_count DESC`}
        LIMIT ${limit(args.limit, 20, 100)}`;
    },
  },

  get_place: {
    description: "One place with everyone's reviews (rating and comment) and who wants to go.",
    inputSchema: schema({ id: PLACE_ID_ARG }, ["id"]),
    run: async (args, me) => {
      const { id } = await placeExists(args.id);
      const [place] = await sql`SELECT ${placeColumns(me.id, null)} FROM places p LEFT JOIN users u ON u.id = p.created_by WHERE p.id = ${id}`;
      const reviews = await sql`
        SELECT ${shownId("u", me.id)} AS username, coalesce(${shownName("u", me.id)}, 'someone') AS name, r.rating, r.comment, r.created_at AS visited_at
        FROM reviews r JOIN users u ON u.id = r.user_id
        WHERE r.place_id = ${id} ORDER BY r.updated_at DESC`;
      return { ...place, reviews };
    },
  },

  get_todo_list: {
    description: "Someone's to-do list: the places they saved to try, and the ones they've been to since (rated).",
    inputSchema: schema({ username: USERNAME_ARG }),
    run: async (args, me) => {
      const user = await userArg(args.username, me);
      const rows = await sql<{ myRating: number | null }[]>`
        SELECT ${placeColumns(user.id, null)}, s.created_at AS saved_at
        FROM saves s JOIN places p ON p.id = s.place_id LEFT JOIN users u ON u.id = p.created_by
        WHERE s.user_id = ${user.id} ORDER BY s.created_at DESC`;
      return { username: user.id, toDo: rows.filter((r) => r.myRating === null), done: rows.filter((r) => r.myRating !== null) };
    },
  },

  recommend_places: {
    description:
      "Places you haven't been to yet, ranked for you: how you rate their category, what your friends gave them, " +
      "whether they're on your to-do list or other people's. Each comes with the reasons. Combine with get_profile and your custom instructions.",
    inputSchema: schema({ category: { type: "string", enum: [...CATEGORIES] }, ...NEAR_ARGS, limit: { type: "integer", description: "Default 10, at most 50" } }),
    run: async (args, me) => {
      const category = categoryArg(args.category);
      const near = nearArg(args);
      const rows = await sql<{ id: string; name: string; rating: number | null; reviewCount: number; onMyTodoList: boolean; wantedBy: string[]; categoryRating: number | null; categoryVisits: number; distanceKm?: number }[]>`
        WITH taste AS (
          SELECT p.category, avg(r.rating)::float AS rating, count(*)::int AS visits
          FROM reviews r JOIN places p ON p.id = r.place_id WHERE r.user_id = ${me.id} GROUP BY p.category
        )
        SELECT * FROM (
          SELECT ${placeColumns(me.id, near)}, t.rating AS category_rating, coalesce(t.visits, 0) AS category_visits
          FROM places p LEFT JOIN users u ON u.id = p.created_by LEFT JOIN taste t ON t.category = p.category
          WHERE NOT EXISTS (SELECT 1 FROM reviews r WHERE r.place_id = p.id AND r.user_id = ${me.id})
            ${category ? sql`AND p.category = ${category}` : sql``}
        ) candidates
        ${near ? sql`WHERE distance_km <= ${near.radius}` : sql``}`;
      const visits = rows.reduce((n, r) => Math.max(n, r.categoryVisits), 1);
      return rows
        .map((r) => {
          const reasons: string[] = [];
          let score = 0;
          if (r.rating !== null) {
            // Friends' average, trusted more with more reviews.
            score += (r.rating - 3) * Math.min(1, r.reviewCount / 3);
            reasons.push(`friends rate it ${r.rating}/5 (${r.reviewCount} review${r.reviewCount > 1 ? "s" : ""})`);
          }
          if (r.categoryRating !== null) {
            score += (r.categoryRating - 3) * 0.8 + (r.categoryVisits / visits) * 0.5;
            reasons.push(`you rate this category ${Math.round(r.categoryRating * 10) / 10}/5 over ${r.categoryVisits} visit${r.categoryVisits > 1 ? "s" : ""}`);
          }
          if (r.onMyTodoList) {
            score += 1.5;
            reasons.push("on your to-do list");
          }
          if (r.wantedBy.length) {
            score += 0.3 * r.wantedBy.length;
            reasons.push(`${r.wantedBy.join(", ")} want${r.wantedBy.length > 1 ? "" : "s"} to go`);
          }
          if (r.distanceKm !== undefined) score -= r.distanceKm / (near!.radius * 2);
          const { categoryRating: _, categoryVisits: __, ...place } = r;
          return { ...place, score: Math.round(score * 100) / 100, reasons };
        })
        .sort((a, b) => b.score - a.score)
        .slice(0, limit(args.limit, 10, 50));
    },
  },

  add_to_todo_list: {
    description: "Save a place to your to-do list (the places you want to try).",
    inputSchema: schema({ id: PLACE_ID_ARG }, ["id"]),
    writes: true,
    run: async (args, me) => {
      const place = await placeExists(args.id);
      const added = await sql`INSERT INTO saves (place_id, user_id) VALUES (${place.id}, ${me.id}) ON CONFLICT DO NOTHING RETURNING 1`;
      if (added.length) await publish(me, { kind: "save", action: "created", placeId: place.id, name: place.name });
      return { ok: true, message: added.length ? `${place.name} is on your to-do list` : `${place.name} was already on your to-do list` };
    },
  },

  remove_from_todo_list: {
    description: "Take a place off your to-do list.",
    inputSchema: schema({ id: PLACE_ID_ARG }, ["id"]),
    writes: true,
    run: async (args, me) => {
      const place = await placeExists(args.id);
      const gone = await sql`DELETE FROM saves WHERE place_id = ${place.id} AND user_id = ${me.id} RETURNING 1`;
      if (gone.length) await publish(me, { kind: "save", action: "deleted", placeId: place.id, name: place.name });
      return { ok: true, message: gone.length ? `${place.name} is off your to-do list` : `${place.name} wasn't on your to-do list` };
    },
  },

  list_plans: {
    description:
      "Your planned visits between two days (default: today and the next 30 days): your own, and those a friend added you to (mine: false). " +
      "Plans are private. Also returns today's date: use it to turn \"Thursday evening\" into a date.",
    inputSchema: schema({ from: { type: "string", description: "First day, like 2026-12-24" }, to: { type: "string", description: "Last day, like 2026-12-31" } }),
    run: async (args, me) => {
      const today = new Date().toISOString().slice(0, 10);
      const from = text(args.from, 10) || today;
      const start = Date.parse(from);
      const to = text(args.to, 10) || (Number.isNaN(start) ? "" : new Date(start + 30 * 86_400_000).toISOString().slice(0, 10));
      return { today, plans: (await planCall(() => listPlans(me.id, from, to))).map(planView) };
    },
  },

  plan_visit: {
    description:
      "Plan a visit to a place on a day, and optionally at a time. It's private and shows up in your own calendar app. " +
      "Guests (emails) who have a Llip account see it too; nobody gets an email.",
    inputSchema: schema(
      {
        id: PLACE_ID_ARG,
        day: { type: "string", description: "Like 2026-12-24" },
        time: { type: "string", description: "Like 19:30. Leave out for the whole day" },
        time_zone: { type: "string", description: "The time's zone (default Europe/Paris)" },
        note: { type: "string", description: "At most 300 characters" },
        guests: { type: "array", items: { type: "string" }, description: "Emails" },
      },
      ["id", "day"],
    ),
    writes: true,
    adds: true,
    run: async (args, me) => {
      const place = await placeExists(args.id);
      const { id } = await planCall(() =>
        createPlan(me, { placeId: place.id, day: args.day, time: args.time, timeZone: args.time_zone ?? "Europe/Paris", note: args.note, guests: args.guests }),
      );
      return { ok: true, planId: id, message: `${place.name} is planned for ${args.day}${args.time ? ` at ${args.time}` : ""}` };
    },
  },

  cancel_plan: {
    description: "Remove one of your own planned visits (its planId comes from list_plans).",
    inputSchema: schema({ plan_id: { type: "string" } }, ["plan_id"]),
    writes: true,
    run: async (args, me) => {
      await planCall(() => deletePlan(me, text(args.plan_id, 20)));
      return { ok: true };
    },
  },
};

/** Mistakes in a plan (a wrong date, an unknown plan) are the assistant's to fix. */
async function planCall<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof HttpError) throw new ToolError(e.message);
    throw e;
  }
}

const planView = (p: Plan) => ({
  planId: p.id,
  day: p.day,
  time: p.time,
  timeZone: p.timeZone || undefined,
  placeId: p.placeId,
  name: p.name,
  category: p.category,
  address: p.address,
  note: p.note || undefined,
  mine: p.mine,
  plannedBy: p.organizer ?? undefined,
  guests: p.mine ? p.guests : undefined,
  link: `${PUBLIC_URL}/p/${p.placeId}`,
});

// --- Resources: the same profile, for clients that attach context rather than call tools ---

const PROFILE_URI = "llip://profile/me";
const INSTRUCTIONS_URI = "llip://instructions";

function instructionsFor(user: User) {
  const base =
    `Llip is ${user.name || user.id}'s shared map of places to visit, eat and drink with their friends: everyone rates places ` +
    "out of 5 (half stars) and leaves a comment; a review is a visit. Call get_profile to learn their taste before recommending, " +
    "use search_places and recommend_places to find places, and link places with their `link`. Only add to their to-do list or plan a visit (plan_visit) when asked.";
  const own = user.instructions.trim();
  return own ? `${base}\n\nTheir own instructions, follow them:\n${own}` : base;
}

// --- The protocol (JSON-RPC), shared with the public server (public-mcp.ts) ---

/** What one MCP endpoint offers. `C` is who it answers: the signed-in person here, nobody on the public one. */
export interface McpServer<C> {
  name: string;
  title: string;
  /** For Umami: the events' prefix ("mcp", "public mcp") and the path they're counted on. Never the arguments, nor who called. */
  analytics: { prefix: string; path: string };
  tools: Record<string, Tool<C>>;
  instructions: (ctx: C) => string;
  resources: { uri: string; name: string; title: string; description?: string; mimeType: string; read: (ctx: C) => Promise<string> }[];
}

interface Request {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

class RpcError extends Error {
  code: number;
  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}

async function handle<C>(req: Request, server: McpServer<C>, ctx: C): Promise<unknown> {
  const params = req.params ?? {};
  switch (req.method) {
    case "initialize": {
      const asked = typeof params.protocolVersion === "string" ? params.protocolVersion : "";
      return {
        protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
        capabilities: server.resources.length ? { tools: {}, resources: {} } : { tools: {} },
        serverInfo: { name: server.name, title: server.title, version: APP_VERSION },
        instructions: server.instructions(ctx),
      };
    }
    case "ping":
      return {};
    case "tools/list":
      return {
        tools: Object.entries(server.tools).map(([name, t]) => ({
          name,
          description: t.description,
          inputSchema: t.inputSchema,
          annotations: { readOnlyHint: !t.writes, destructiveHint: false, idempotentHint: !t.adds, openWorldHint: false },
        })),
      };
    case "tools/call": {
      const tool = server.tools[String(params.name)];
      if (!tool) throw new RpcError(-32602, `Unknown tool ${String(params.name)}`);
      const args = params.arguments && typeof params.arguments === "object" ? (params.arguments as Args) : {};
      try {
        const result = await tool.run(args, ctx);
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (e) {
        if (e instanceof ToolError) return { content: [{ type: "text", text: e.message }], isError: true };
        throw e;
      }
    }
    case "resources/list":
      return { resources: server.resources.map(({ read: _, ...r }) => r) };
    case "resources/templates/list":
      return { resourceTemplates: [] };
    case "resources/read": {
      const resource = server.resources.find((r) => r.uri === params.uri);
      if (!resource) throw new RpcError(-32002, `No resource at ${String(params.uri)}`);
      return { contents: [{ uri: resource.uri, mimeType: resource.mimeType, text: await resource.read(ctx) }] };
    }
    default:
      throw new RpcError(-32601, `Method not found: ${req.method}`);
  }
}

/** Counts a connection or a tool call in Umami: the tool's name, whether it worked, and the client. */
function track<C>(server: McpServer<C>, req: Request, userAgent: string, ok: boolean) {
  const { prefix, path } = server.analytics;
  if (req.method === "initialize") {
    const info = req.params?.clientInfo as { name?: unknown; version?: unknown } | undefined;
    const client = typeof info?.name === "string" ? `${info.name}${typeof info.version === "string" ? ` ${info.version}` : ""}` : userAgent;
    trackEvent(`${prefix}: connect`, path, { client: client.slice(0, 80) || "unknown" });
  } else if (req.method === "tools/call") {
    const tool = String(req.params?.name);
    // Only the server's own tools: a client can't fill Umami with made-up event names.
    if (Object.hasOwn(server.tools, tool)) trackEvent(`${prefix}: ${tool}`, path, { tool, ok, client: userAgent.slice(0, 80) || "unknown" });
  }
}

/** One message: a response for a request, nothing for a notification. */
async function answer<C>(msg: unknown, server: McpServer<C>, ctx: C, userAgent: string) {
  const req = msg as Request;
  const isRequest = req && typeof req === "object" && req.id !== undefined && req.id !== null;
  if (!req || typeof req !== "object" || req.jsonrpc !== "2.0" || typeof req.method !== "string") {
    return { jsonrpc: "2.0", id: isRequest ? req.id : null, error: { code: -32600, message: "Invalid request" } };
  }
  if (!isRequest) return null;
  try {
    const result = await handle(req, server, ctx);
    track(server, req, userAgent, !(result as { isError?: boolean }).isError);
    return { jsonrpc: "2.0", id: req.id, result };
  } catch (e) {
    track(server, req, userAgent, false);
    if (e instanceof RpcError) return { jsonrpc: "2.0", id: req.id, error: { code: e.code, message: e.message } };
    console.error("MCP:", e);
    return { jsonrpc: "2.0", id: req.id, error: { code: -32603, message: "Internal error" } };
  }
}

/** Answers a POST: one message or a batch (Streamable HTTP, stateless, JSON responses). */
export async function respond<C>(c: Context, server: McpServer<C>, ctx: C) {
  const body = await c.req.json().catch(() => undefined);
  if (body === undefined) return c.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, 400);
  const userAgent = c.req.header("User-Agent") ?? "";
  const responses = (await Promise.all((Array.isArray(body) ? body : [body]).map((m) => answer(m, server, ctx, userAgent)))).filter((r) => r !== null);
  if (responses.length === 0) return c.body(null, 202);
  return c.json(Array.isArray(body) ? responses : responses[0]);
}

// --- The signed-in server ---

const server: McpServer<User> = {
  name: "llip",
  title: "Llip",
  analytics: { prefix: "mcp", path: "/api/mcp" },
  tools: TOOLS,
  instructions: instructionsFor,
  resources: [
    {
      uri: PROFILE_URI,
      name: "profile",
      title: "Your Llip profile",
      description: "Your taste, stats and to-do list, from your activity",
      mimeType: "application/json",
      read: async (user) => JSON.stringify(await buildProfile(user.id, true), null, 2),
    },
    { uri: INSTRUCTIONS_URI, name: "instructions", title: "Your custom instructions", mimeType: "text/plain", read: async (user) => user.instructions },
  ],
};

export const mcp = new Hono<McpEnv>();
mcp.use("*", requireToken);

mcp.post("/", (c) => respond(c, server, c.get("user")));

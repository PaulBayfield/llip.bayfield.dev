// The public assistant: an MCP server anyone can connect to without a token, at /api/public/mcp.
//
// It sees exactly what the public page shows: places and their anonymous ratings, never names or
// comments (its search doesn't look into comments either, or their content could be guessed).
// Read-only. Answers only when an admin turned on both the public page and it (Settings → Public page).

import { Hono } from "hono";
import { sql, CATEGORIES } from "./db.ts";
import { PUBLIC_URL } from "./config.ts";
import { HttpError, rateLimit } from "./http.ts";
import { NEAR_ARGS, PLACE_ID_ARG, SEASON_ARG, SEASON_HINT, ToolError, categoryArg, distanceKm, limit, nearArg, num, respond, schema, seasonArg, text, type McpServer } from "./mcp.ts";
import { publicPageEnabled } from "./public.ts";

const KEY = "public_mcp";

/** The admin's switch, whatever the public page's. */
export async function publicMcpSetting(): Promise<boolean> {
  const [row] = await sql<{ value: string }[]>`SELECT value FROM kv WHERE key = ${KEY}`;
  return row?.value === "on";
}

export async function setPublicMcp(enabled: boolean) {
  await sql`INSERT INTO kv (key, value) VALUES (${KEY}, ${enabled ? "on" : "off"}) ON CONFLICT (key) DO UPDATE SET value = excluded.value`;
}

/** Whether it answers: the public page and the public assistant both on. */
export async function publicMcpEnabled(): Promise<boolean> {
  return (await publicPageEnabled()) && (await publicMcpSetting());
}

/** A place as the public page shows it, with a link to it there. */
const columns = (near: { lat: number; lng: number } | null) => sql`
  p.id::text AS id, p.name, p.category, p.address, p.lat, p.lng, p.price, p.url,
  -- Private: only open on heritage days (Journées du patrimoine), private visits or events.
  p.restricted,
  p.season,
  ${PUBLIC_URL} || '/public/p/' || p.id AS link,
  (SELECT round(avg(r.rating)::numeric, 2)::float FROM reviews r WHERE r.place_id = p.id) AS rating,
  (SELECT count(*)::int FROM reviews r WHERE r.place_id = p.id) AS rating_count
  ${near ? sql`, round(${distanceKm(near.lat, near.lng)}::numeric, 2)::float AS distance_km` : sql``}`;

const tools: McpServer<null>["tools"] = {
  search_places: {
    description:
      "Search the map's places by name or address, and filter by category, season, average rating, price and distance. " +
      `Categories: ${CATEGORIES.join(", ")}. Prices go from 1 (€) to 4 (€€€€). ` +
      "`restricted: true` marks a private place, only open on heritage days (Journées du patrimoine), private visits or events. " +
      SEASON_HINT,
    inputSchema: schema({
      query: { type: "string", description: "Words to look for in the name or address" },
      category: { type: "string", enum: [...CATEGORIES] },
      season: SEASON_ARG,
      min_rating: { type: "number", description: "Lowest average rating, out of 5" },
      max_price: { type: "integer", minimum: 1, maximum: 4 },
      ...NEAR_ARGS,
      include_private: { type: "boolean", description: "false: leave out private places (default true)" },
      limit: { type: "integer", description: "Default 20, at most 50" },
    }),
    run: async (args) => {
      const q = text(args.query, 100);
      const category = categoryArg(args.category);
      const season = seasonArg(args.season);
      const near = nearArg(args);
      const minRating = num(args.min_rating);
      const maxPrice = num(args.max_price);
      const like = `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
      return sql`
        SELECT * FROM (
          SELECT ${columns(near)} FROM places p
          WHERE true
            ${q ? sql`AND (p.name ILIKE ${like} OR p.address ILIKE ${like})` : sql``}
            ${category ? sql`AND p.category = ${category}` : sql``}
            ${season ? sql`AND p.season = ${season}` : sql``}
            ${maxPrice !== null ? sql`AND p.price <= ${maxPrice}` : sql``}
            ${args.include_private === false ? sql`AND NOT p.restricted` : sql``}
        ) found
        WHERE true
          ${minRating !== null ? sql`AND rating >= ${minRating}` : sql``}
          ${near ? sql`AND distance_km <= ${near.radius}` : sql``}
        ORDER BY ${near ? sql`distance_km` : sql`rating DESC NULLS LAST, rating_count DESC`}
        LIMIT ${limit(args.limit, 20, 50)}`;
    },
  },

  get_place: {
    description: "One place with all its ratings (anonymous, highest first). There are no names or comments on the public map.",
    inputSchema: schema({ id: PLACE_ID_ARG }, ["id"]),
    run: async (args) => {
      const id = text(args.id, 20);
      if (!/^\d{1,18}$/.test(id)) throw new ToolError("Give a place id (see search_places)");
      const [place] = await sql`
        SELECT ${columns(null)},
          (SELECT coalesce(array_agg(r.rating ORDER BY r.rating DESC), '{}') FROM reviews r WHERE r.place_id = p.id) AS ratings
        FROM places p WHERE p.id = ${id}`;
      if (!place) throw new ToolError(`No place has the id ${id}`);
      return place;
    },
  },

  map_overview: {
    description: "What the map holds: how many places and ratings, the average rating, how many private places, and each category with its places and average.",
    inputSchema: schema(),
    run: async () => {
      const [[places], [ratings], categories] = await Promise.all([
        sql`SELECT count(*)::int AS places, count(*) FILTER (WHERE restricted)::int AS private_places FROM places`,
        sql`SELECT count(*)::int AS ratings, round(avg(rating)::numeric, 2)::float AS average_rating FROM reviews`,
        sql`
          SELECT p.category, count(DISTINCT p.id)::int AS places, round(avg(r.rating)::numeric, 2)::float AS average_rating
          FROM places p LEFT JOIN reviews r ON r.place_id = p.id
          GROUP BY p.category ORDER BY places DESC`,
      ]);
      return { ...places, ...ratings, categories, publicMap: `${PUBLIC_URL}/public` };
    },
  },
};

const server: McpServer<null> = {
  name: "llip-public",
  title: "Llip (public map)",
  analytics: { prefix: "public mcp", path: "/api/public/mcp" },
  tools,
  instructions: () =>
    "Llip is a map shared by a group of friends: the restaurants, cafés, bars, sights and walks they liked, each rated out of 5 (half stars). " +
    "Only the group's members can rate, so ratings come from real visits, not bots. They're anonymous: there are no names or comments here. " +
    "Some places are private (restricted: true): only open on heritage days (Journées du patrimoine), private visits or events; say so when you mention one. " +
    "Use search_places and get_place, and link places with their `link`.",
  resources: [],
};

export const publicMcp = new Hono();

publicMcp.use("*", async (c, next) => {
  rateLimit(c, "public-mcp", 600, 60 * 60_000);
  if (!(await publicMcpEnabled())) throw new HttpError(404, "This map has no public assistant");
  await next();
});

publicMcp.post("/", (c) => respond(c, server, null));
// Stateless, JSON responses only: no server-sent event stream to open.
publicMcp.get("/", (c) => c.body(null, 405));

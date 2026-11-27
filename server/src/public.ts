// The public page (/public): the places and their ratings, for anyone, without signing in.
//
// Anonymous on purpose: no comments, no names (who added a place, who rated it, who saved it).
// Each place gives its average and the ratings themselves, highest first, so their order says
// nothing about who gave them. Off until an admin turns it on (Settings → Public page).

import { Hono } from "hono";
import { sql } from "./db.ts";
import { HttpError, rateLimit } from "./http.ts";

const KEY = "public_page";

export async function publicPageEnabled(): Promise<boolean> {
  const [row] = await sql<{ value: string }[]>`SELECT value FROM kv WHERE key = ${KEY}`;
  return row?.value === "on";
}

export async function setPublicPage(enabled: boolean) {
  await sql`INSERT INTO kv (key, value) VALUES (${KEY}, ${enabled ? "on" : "off"}) ON CONFLICT (key) DO UPDATE SET value = excluded.value`;
}

export const publicRoutes = new Hono();

publicRoutes.get("/places", async (c) => {
  rateLimit(c, "public", 600, 60 * 60_000);
  if (!(await publicPageEnabled())) throw new HttpError(404, "This map isn't public");
  c.header("Cache-Control", "no-store");
  return c.json(
    await sql`
      SELECT p.id::text AS id, p.name, p.category, p.lat, p.lng, p.address, p.url, p.price, p.restricted, p.season,
        (SELECT round(avg(r.rating)::numeric, 2)::float FROM reviews r WHERE r.place_id = p.id) AS rating,
        (SELECT coalesce(array_agg(r.rating ORDER BY r.rating DESC), '{}') FROM reviews r WHERE r.place_id = p.id) AS ratings
      FROM places p ORDER BY p.created_at DESC`,
  );
});

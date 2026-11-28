// Public transport for the signed-in app (/api/app/transit): the lines and stations on the map, a
// line's stops, a station's lines and next departures (from the published timetables, not live),
// and the stations near a place.

import { promisify } from "node:util";
import { gzip } from "node:zlib";
import { Hono } from "hono";
import { sql } from "../db.ts";
import type { AppEnv } from "../auth.ts";
import { HttpError, bad } from "../http.ts";

export const transitRoutes = new Hono<AppEnv>();

const gzipAsync = promisify(gzip);

/** Networks with data (a failed update keeps the previous import). */
const READY = sql`imported_at IS NOT NULL`;

const ROUTE_COLUMNS = sql`r.network_id, r.id, r.short_name, r.long_name, r.type, r.color, r.text_color`;

/** Drawing order: rail and metro over trams over buses. */
const RANK: Record<number, number> = { 2: 5, 1: 4, 12: 4, 0: 3, 7: 3, 5: 3, 6: 3, 4: 2, 11: 1, 3: 1 };

// --- The map: every line and station, cached until a network is imported again ---

/** Gzipped once per import: a big city's lines and stops are several MB of JSON (Lyon: 7 MB, 1 MB gzipped). */
let mapCache: { version: string; body: string; gzip: Buffer } | null = null;

transitRoutes.get("/map", async (c) => {
  const [{ version }] = await sql<{ version: string }[]>`
    SELECT coalesce(string_agg(id || ':' || extract(epoch FROM imported_at)::bigint, ',' ORDER BY id), '') AS version
    FROM transit_networks WHERE ${READY}`;
  const etag = `"transit-${Buffer.from(version).toString("base64url").slice(0, 60)}-${version.length}"`;
  c.header("ETag", etag);
  c.header("Cache-Control", "private, no-cache");
  if (c.req.header("If-None-Match") === etag) return c.body(null, 304);
  if (mapCache?.version !== version) {
    const lines = await sql<{ networkId: string; id: string; shortName: string; color: string; textColor: string; type: number; shapes: [number, number][][] }[]>`
      SELECT r.network_id, r.id, r.short_name, r.color, r.text_color, r.type,
             json_agg(p.shape ORDER BY p.trips DESC) AS shapes
      FROM transit_routes r
      JOIN transit_networks n ON n.id = r.network_id AND n.imported_at IS NOT NULL
      JOIN transit_patterns p ON p.network_id = r.network_id AND p.route_id = r.id
      GROUP BY r.network_id, r.id`;
    const stations = await sql<{ networkId: string; id: string; name: string; lat: number; lng: number }[]>`
      SELECT s.network_id, s.id, s.name, s.lat, s.lng
      FROM transit_stops s JOIN transit_networks n ON n.id = s.network_id AND n.imported_at IS NOT NULL
      WHERE s.id = s.station_id`;
    const body = JSON.stringify({
      lines: {
        type: "FeatureCollection",
        features: lines.map((l) => ({
          type: "Feature",
          geometry: { type: "MultiLineString", coordinates: dedupe(l.shapes) },
          properties: { network: l.networkId, route: l.id, name: l.shortName, color: `#${l.color || "6B7280"}`, type: l.type, rank: RANK[l.type] ?? 1 },
        })),
      },
      stations: {
        type: "FeatureCollection",
        features: stations.map((s) => ({
          type: "Feature",
          geometry: { type: "Point", coordinates: [Math.round(s.lng * 1e5) / 1e5, Math.round(s.lat * 1e5) / 1e5] },
          properties: { network: s.networkId, station: s.id, name: s.name },
        })),
      },
    });
    mapCache = { version, body, gzip: await gzipAsync(body) };
  }
  c.header("Vary", "Accept-Encoding");
  if (/\bgzip\b/.test(c.req.header("Accept-Encoding") ?? "")) {
    return c.body(new Uint8Array(mapCache.gzip), 200, { "Content-Type": "application/json", "Content-Encoding": "gzip" });
  }
  return c.body(mapCache.body, 200, { "Content-Type": "application/json" });
});

/** A route's variants often share their shape: each drawn once. */
function dedupe(shapes: [number, number][][]) {
  const seen = new Set<string>();
  return shapes.filter((s) => {
    if (s.length < 2) return false;
    const key = JSON.stringify(s);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// --- A line: its stops in each direction ---

transitRoutes.get("/lines/:network/:route", async (c) => {
  const { network, route } = c.req.param();
  const [line] = await sql`
    SELECT ${ROUTE_COLUMNS}, n.title AS network_title
    FROM transit_routes r JOIN transit_networks n ON n.id = r.network_id
    WHERE r.network_id = ${network} AND r.id = ${route}`;
  if (!line) throw new HttpError(404, "This line doesn't exist anymore");
  const patterns = await sql<{ id: number; direction: number; headsign: string; stops: string[]; shape: [number, number][]; trips: number }[]>`
    SELECT id, direction, headsign, stops, shape, trips FROM transit_patterns
    WHERE network_id = ${network} AND route_id = ${route} ORDER BY trips DESC`;
  const ids = [...new Set(patterns.flatMap((p) => p.stops))];
  const stops = await sql<{ id: string; stationId: string; name: string; lat: number; lng: number }[]>`
    SELECT s.id, s.station_id, coalesce(nullif(st.name, ''), s.name) AS name, coalesce(st.lat, s.lat) AS lat, coalesce(st.lng, s.lng) AS lng
    FROM transit_stops s LEFT JOIN transit_stops st ON st.network_id = s.network_id AND st.id = s.station_id
    WHERE s.network_id = ${network} AND s.id = ANY(${ids})`;
  const byId = new Map(stops.map((s) => [s.id, s]));
  // Per direction: the busiest variant in full, and the other headsigns it also runs to.
  const directions = [0, 1]
    .map((d) => patterns.filter((p) => p.direction === d))
    .filter((list) => list.length > 0)
    .map((list) => {
      const main = list[0];
      return {
        direction: main.direction,
        headsign: main.headsign || byId.get(main.stops.at(-1)!)?.name || "",
        stops: main.stops.map((id) => {
          const s = byId.get(id)!;
          return { station: s.stationId, name: s.name, lat: s.lat, lng: s.lng };
        }),
        shape: main.shape,
        trips: list.reduce((n, p) => n + p.trips, 0),
        otherHeadsigns: [...new Set(list.slice(1).map((p) => p.headsign).filter((h) => h && h !== main.headsign))],
      };
    });
  return c.json({ ...line, directions });
});

// --- A station: its lines and next departures ---

/** The date and time in the network's time zone. */
function localNow(timezone: string, at = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23", weekday: "short" })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  const seconds = Number(parts.hour) * 3600 + Number(parts.minute) * 60 + Number(parts.second);
  return { date, seconds };
}

/** The services running on `date` (YYYY-MM-DD): calendar and its exceptions. */
const activeServices = (network: string, date: string) => sql`
  SELECT c.service_id FROM transit_calendar c
  WHERE c.network_id = ${network} AND ${date}::date BETWEEN c.start_date AND c.end_date
    AND c.days & (1 << (extract(isodow FROM ${date}::date)::int - 1)) <> 0
    AND NOT EXISTS (SELECT 1 FROM transit_calendar_dates x WHERE x.network_id = c.network_id AND x.date = ${date}::date AND x.service_id = c.service_id AND NOT x.added)
  UNION
  SELECT service_id FROM transit_calendar_dates WHERE network_id = ${network} AND date = ${date}::date AND added`;

const previousDay = (date: string) => new Date(Date.parse(`${date}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

/** Departures listed per line and direction. */
const PER_DIRECTION = 4;

/** `?window=` minutes ahead (default 90, at most 6 hours). */
transitRoutes.get("/stations/:network/:station", async (c) => {
  const { network, station } = c.req.param();
  const windowMin = Math.min(360, Math.max(10, Number(c.req.query("window")) || 90));
  const [net] = await sql<{ title: string; timezone: string }[]>`SELECT title, timezone FROM transit_networks WHERE id = ${network}`;
  if (!net) throw new HttpError(404, "This network isn't on Llip anymore");
  const [place] = await sql<{ name: string; lat: number; lng: number }[]>`
    SELECT name, lat, lng FROM transit_stops WHERE network_id = ${network} AND id = ${station}`;
  if (!place) throw new HttpError(404, "This stop doesn't exist anymore");
  const stopIds = (await sql<{ id: string }[]>`SELECT id FROM transit_stops WHERE network_id = ${network} AND station_id = ${station}`).map((s) => s.id);

  const lines = await sql`
    SELECT DISTINCT ${ROUTE_COLUMNS}, r.sort
    FROM transit_patterns p JOIN transit_routes r ON r.network_id = p.network_id AND r.id = p.route_id
    WHERE p.network_id = ${network} AND p.stops && ${stopIds}::text[]
    ORDER BY r.sort, r.short_name`;

  const { date, seconds } = localNow(net.timezone);
  const until = seconds + windowMin * 60;
  // Where the station is in each pattern serving it (not as its last stop: nobody boards there).
  // Trips of yesterday's service day still running after midnight count too, 24 hours earlier.
  const departures = await sql<{ routeId: string; headsign: string; time: number }[]>`
    WITH pos AS (
      SELECT p.id AS pattern_id, p.route_id, p.headsign, u.i::int AS i
      FROM transit_patterns p, unnest(p.stops) WITH ORDINALITY AS u(stop_id, i)
      WHERE p.network_id = ${network} AND p.stops && ${stopIds}::text[] AND u.stop_id = ANY(${stopIds}::text[]) AND u.i < cardinality(p.stops)
    ),
    timed AS (
      SELECT pos.route_id, pos.headsign, t.service_id, t.start + pr.offsets[pos.i] AS time
      FROM pos
      JOIN transit_profiles pr ON pr.network_id = ${network} AND pr.pattern_id = pos.pattern_id
      JOIN transit_trips t ON t.network_id = ${network} AND t.profile_id = pr.id
    )
    , upcoming AS (
      SELECT route_id, headsign, time FROM timed
      WHERE time BETWEEN ${seconds} AND ${until} AND service_id IN (${activeServices(network, date)})
      UNION ALL
      SELECT route_id, headsign, time - 86400 FROM timed
      WHERE time - 86400 BETWEEN ${seconds} AND ${until} AND service_id IN (${activeServices(network, previousDay(date))})
    )
    -- The next few of each line and direction: a busy station's buses don't crowd its tram out.
    SELECT route_id, headsign, time FROM (
      SELECT *, row_number() OVER (PARTITION BY route_id, headsign ORDER BY time) AS n FROM upcoming
    ) x
    WHERE n <= ${PER_DIRECTION}
    ORDER BY time`;

  return c.json({
    network: { id: network, title: net.title, timezone: net.timezone },
    station: { id: station, name: place.name, lat: place.lat, lng: place.lng },
    lines,
    /** Seconds after the network's local midnight today. */
    now: seconds,
    departures,
  });
});

// --- Stations near a spot (a place's details) ---

const NEAR_M = 500;

transitRoutes.get("/near", async (c) => {
  const lat = Number(c.req.query("lat"));
  const lng = Number(c.req.query("lng"));
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) throw bad();
  const dLat = NEAR_M / 111_320;
  const dLng = dLat / Math.max(0.1, Math.cos((lat * Math.PI) / 180));
  const stations = await sql<{ networkId: string; id: string; name: string; lat: number; lng: number; distance: number; lines: Record<string, unknown>[] }[]>`
    SELECT s.network_id, s.id, s.name, s.lat, s.lng,
           round(2 * 6371000 * asin(least(1, sqrt(power(sin(radians(s.lat - ${lat}) / 2), 2) + cos(radians(${lat})) * cos(radians(s.lat)) * power(sin(radians(s.lng - ${lng}) / 2), 2)))))::int AS distance,
           (SELECT coalesce(json_agg(l ORDER BY l.sort, l.short_name), '[]') FROM (
              SELECT DISTINCT r.network_id, r.id, r.short_name, r.long_name, r.type, r.color, r.text_color, r.sort
              FROM transit_patterns p JOIN transit_routes r ON r.network_id = p.network_id AND r.id = p.route_id
              WHERE p.network_id = s.network_id
                AND p.stops && ARRAY(SELECT x.id FROM transit_stops x WHERE x.network_id = s.network_id AND x.station_id = s.id)
           ) l) AS lines
    FROM transit_stops s JOIN transit_networks n ON n.id = s.network_id AND n.imported_at IS NOT NULL
    WHERE s.id = s.station_id
      AND s.lat BETWEEN ${lat - dLat} AND ${lat + dLat} AND s.lng BETWEEN ${lng - dLng} AND ${lng + dLng}
    ORDER BY distance
    LIMIT 12`;
  return c.json(stations.filter((s) => s.distance <= NEAR_M && s.lines.length > 0).slice(0, 6));
});

/** Whether any network has data: the app shows the transport layer only then. */
export async function transitAvailable() {
  const [row] = await sql`SELECT 1 FROM transit_networks WHERE ${READY} LIMIT 1`;
  return !!row;
}

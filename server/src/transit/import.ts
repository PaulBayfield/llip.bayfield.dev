// Imports a network's GTFS feed: downloads it (skipped when unchanged), reads it as a stream and
// replaces the network's routes, stops, patterns, timing profiles, trips and calendars at once.
//
// Compact timetables: every trip is reduced to (timing profile, service, start time). A profile is the
// list of departure offsets along a pattern, and a pattern a route's ordered stops; trips that run
// the same stops with the same gaps (most of them) share one. Reims: 452,000 stop times → 17,800
// trips on 1,400 profiles.

import { createWriteStream } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { randomBytes } from "node:crypto";
import { sql, type Sql } from "../db.ts";
import { csvRows, gtfsTime } from "./csv.ts";
import { listZip, openEntry, type ZipEntry } from "./zip.ts";
import { catalogueEntry } from "./catalogue.ts";

/** Feeds bigger than this aren't downloaded. Île-de-France's, the largest in France, is about 230 MB. */
const MAX_DOWNLOAD = 1024 * 1024 * 1024;

/** Extended route types (100–1700, "Hierarchical Vehicle Types") folded into the basic ones. */
function routeType(v: string): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return 3;
  if (n < 100) return n;
  if (n < 200) return 2; // rail
  if (n < 400) return 3; // coach
  if (n < 500) return 1; // urban rail, metro
  if (n < 700) return 1;
  if (n < 800) return 3; // bus
  if (n < 900) return 11; // trolleybus
  if (n < 1000) return 0; // tram
  if (n < 1300) return 4; // water
  if (n < 1400) return 6; // aerial lift
  if (n < 1500) return 7; // funicular
  return 3;
}

const color = (v: string) => (/^[0-9a-f]{6}$/i.test(v) ? v.toUpperCase() : "");
const gtfsDate = (v: string) => (/^\d{8}$/.test(v) ? `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}` : null);

interface Pattern {
  id: number;
  route: string;
  direction: number;
  stops: string[];
  headsigns: Map<string, number>;
  shapeId: string;
  trips: number;
}

/** Douglas–Peucker on [lng, lat] points, in metres (roughly: fine at a city's scale). */
function simplify(points: [number, number][], tolerance = 4): [number, number][] {
  if (points.length < 3) return points;
  const k = 111_320;
  const cos = Math.cos((points[0][1] * Math.PI) / 180);
  const xy = points.map(([lng, lat]) => [lng * k * cos, lat * k]);
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const [ax, ay] = xy[a];
    const [bx, by] = xy[b];
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.hypot(dx, dy) || 1;
    let far = -1;
    let farD = tolerance;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs(dy * xy[i][0] - dx * xy[i][1] + bx * ay - by * ax) / len;
      if (d > farD) (farD = d), (far = i);
    }
    if (far > 0) {
      keep[far] = 1;
      stack.push([a, far], [far, b]);
    }
  }
  return points.filter((_, i) => keep[i]).map(([lng, lat]) => [Math.round(lng * 1e5) / 1e5, Math.round(lat * 1e5) / 1e5]);
}

/** Whether `a`'s items all appear in `b`, in the same order. */
function isSubsequence(a: string[], b: string[]) {
  let j = 0;
  for (const x of b) if (x === a[j]) j++;
  return j === a.length;
}

/**
 * The part of `shape` between the points nearest to `from` and to `to` (projected on its segments),
 * or null if `to` doesn't come after `from` along it.
 */
function sliceShape(shape: [number, number][], from: [number, number], to: [number, number]): [number, number][] | null {
  if (shape.length < 2) return null;
  const cos = Math.cos((shape[0][1] * Math.PI) / 180);
  // The nearest point on segment i: [distance², i, t along it].
  const nearest = (p: [number, number], start = 0): [number, number, number] => {
    let best: [number, number, number] = [Infinity, 0, 0];
    for (let i = Math.floor(start); i < shape.length - 1; i++) {
      const [ax, ay] = [shape[i][0] * cos, shape[i][1]];
      const [bx, by] = [shape[i + 1][0] * cos, shape[i + 1][1]];
      const [px, py] = [p[0] * cos, p[1]];
      const dx = bx - ax;
      const dy = by - ay;
      const len = dx * dx + dy * dy;
      let t = len ? ((px - ax) * dx + (py - ay) * dy) / len : 0;
      if (i === Math.floor(start)) t = Math.max(t, start - Math.floor(start));
      t = Math.max(0, Math.min(1, t));
      const d = (ax + t * dx - px) ** 2 + (ay + t * dy - py) ** 2;
      if (d < best[0]) best = [d, i, t];
    }
    return best;
  };
  const at = (i: number, t: number): [number, number] => {
    const [a, b] = [shape[i], shape[i + 1]];
    return [Math.round((a[0] + t * (b[0] - a[0])) * 1e5) / 1e5, Math.round((a[1] + t * (b[1] - a[1])) * 1e5) / 1e5];
  };
  const [, i0, t0] = nearest(from);
  const [, i1, t1] = nearest(to, i0 + t0);
  if (i1 + t1 <= i0 + t0) return null;
  return [at(i0, t0), ...shape.slice(i0 + 1, i1 + 1), at(i1, t1)];
}

/** Reads a GTFS archive into the compact form. */
export async function parseGtfs(path: string) {
  const files = await listZip(path);
  const rows = async function* (name: string, required = true) {
    const entry: ZipEntry | undefined = files.get(name);
    if (!entry) {
      if (required) throw new Error(`The feed has no ${name}`);
      return;
    }
    yield* csvRows(await openEntry(path, entry));
  };

  let timezone = "Europe/Paris";
  for await (const r of rows("agency.txt", false)) {
    if (r.agency_timezone) timezone = r.agency_timezone;
    break;
  }

  const routes = new Map<string, { id: string; shortName: string; longName: string; type: number; color: string; textColor: string; sort: number }>();
  for await (const r of rows("routes.txt")) {
    if (!r.route_id) continue;
    routes.set(r.route_id, {
      id: r.route_id,
      shortName: r.route_short_name.slice(0, 40),
      longName: r.route_long_name.slice(0, 200),
      type: routeType(r.route_type),
      color: color(r.route_color),
      textColor: color(r.route_text_color),
      sort: Number(r.route_sort_order) || 0,
    });
  }

  // Stations (location_type 1) and stops (0 or empty); entrances and nodes are left out.
  const stations = new Map<string, { name: string; lat: number; lng: number }>();
  const stops = new Map<string, { name: string; lat: number; lng: number; parent: string }>();
  for await (const r of rows("stops.txt")) {
    const lat = Number(r.stop_lat);
    const lng = Number(r.stop_lon);
    if (!r.stop_id || !Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) continue;
    const type = r.location_type || "0";
    if (type === "1") stations.set(r.stop_id, { name: r.stop_name, lat, lng });
    else if (type === "0") stops.set(r.stop_id, { name: r.stop_name, lat, lng, parent: r.parent_station });
  }

  const calendar: { serviceId: string; days: number; startDate: string; endDate: string }[] = [];
  for await (const r of rows("calendar.txt", false)) {
    const start = gtfsDate(r.start_date);
    const end = gtfsDate(r.end_date);
    if (!r.service_id || !start || !end) continue;
    const days = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"].reduce((d, day, i) => d | (r[day] === "1" ? 1 << i : 0), 0);
    calendar.push({ serviceId: r.service_id, days, startDate: start, endDate: end });
  }
  const calendarDates = new Map<string, { serviceId: string; date: string; added: boolean }>();
  for await (const r of rows("calendar_dates.txt", false)) {
    const date = gtfsDate(r.date);
    if (!r.service_id || !date || (r.exception_type !== "1" && r.exception_type !== "2")) continue;
    calendarDates.set(`${date}|${r.service_id}`, { serviceId: r.service_id, date, added: r.exception_type === "1" });
  }

  const trips = new Map<string, { route: string; service: string; direction: number; headsign: string; shape: string }>();
  for await (const r of rows("trips.txt")) {
    if (!r.trip_id || !routes.has(r.route_id)) continue;
    trips.set(r.trip_id, { route: r.route_id, service: r.service_id, direction: r.direction_id === "1" ? 1 : 0, headsign: r.trip_headsign.slice(0, 120), shape: r.shape_id });
  }

  // --- Stop times, trip by trip ---
  const patterns = new Map<string, Pattern>();
  const profiles = new Map<string, { id: number; patternId: number; offsets: number[] }>();
  const tripProfile: number[] = [];
  const tripService: string[] = [];
  const tripStart: number[] = [];

  const finish = (tripId: string, seq: number[], stopIds: string[], times: (number | null)[]) => {
    const trip = trips.get(tripId);
    if (!trip || seq.length < 2) return;
    // Rows are usually in stop order already.
    let order = seq.map((_, i) => i);
    if (seq.some((s, i) => i > 0 && s < seq[i - 1])) order = order.sort((a, b) => seq[a] - seq[b]);
    const ids: string[] = [];
    const t: (number | null)[] = [];
    for (const i of order) {
      if (!stops.has(stopIds[i])) continue;
      ids.push(stopIds[i]);
      t.push(times[i]);
    }
    if (ids.length < 2 || t[0] === null) return;
    // Untimed stops in between: interpolated, as GTFS allows.
    for (let i = 1; i < t.length; i++) {
      if (t[i] !== null) continue;
      let j = i;
      while (j < t.length && t[j] === null) j++;
      if (j === t.length) {
        for (let k = i; k < t.length; k++) t[k] = t[i - 1];
        break;
      }
      for (let k = i; k < j; k++) t[k] = Math.round(t[i - 1]! + ((t[j]! - t[i - 1]!) * (k - i + 1)) / (j - i + 1));
      i = j;
    }
    const start = t[0]!;
    const patternKey = `${trip.route}\u0001${trip.direction}\u0001${ids.join("\u0002")}`;
    let pattern = patterns.get(patternKey);
    if (!pattern) {
      pattern = { id: patterns.size + 1, route: trip.route, direction: trip.direction, stops: ids, headsigns: new Map(), shapeId: trip.shape, trips: 0 };
      patterns.set(patternKey, pattern);
    }
    pattern.trips++;
    if (!pattern.shapeId && trip.shape) pattern.shapeId = trip.shape;
    pattern.headsigns.set(trip.headsign, (pattern.headsigns.get(trip.headsign) ?? 0) + 1);
    const offsets = t.map((x) => x! - start);
    const profileKey = `${pattern.id}:${offsets.join(",")}`;
    let profile = profiles.get(profileKey);
    if (!profile) {
      profile = { id: profiles.size + 1, patternId: pattern.id, offsets };
      profiles.set(profileKey, profile);
    }
    tripProfile.push(profile.id);
    tripService.push(trip.service);
    tripStart.push(start);
  };

  // Most feeds list each trip's stop times together: then a trip is finished when the next starts.
  // If one comes back later, the file is read again, keeping every trip until the end.
  const readStopTimes = async (grouped: boolean) => {
    const open = new Map<string, { seq: number[]; stops: string[]; times: (number | null)[] }>();
    const done = new Set<string>();
    let current = "";
    for await (const r of rows("stop_times.txt")) {
      const id = r.trip_id;
      if (!trips.has(id)) continue;
      if (grouped && id !== current) {
        if (current) {
          const t = open.get(current)!;
          finish(current, t.seq, t.stops, t.times);
          open.delete(current);
          done.add(current);
        }
        if (done.has(id)) return false;
        current = id;
      }
      let t = open.get(id);
      if (!t) open.set(id, (t = { seq: [], stops: [], times: [] }));
      t.seq.push(Number(r.stop_sequence));
      t.stops.push(r.stop_id);
      t.times.push(gtfsTime(r.departure_time) ?? gtfsTime(r.arrival_time));
    }
    for (const [id, t] of open) finish(id, t.seq, t.stops, t.times);
    return true;
  };
  if (!(await readStopTimes(true))) {
    patterns.clear();
    profiles.clear();
    tripProfile.length = tripService.length = tripStart.length = 0;
    await readStopTimes(false);
  }
  if (tripProfile.length === 0) throw new Error("The feed has no usable trips");

  // --- Shapes: only those the patterns use ---
  const wanted = new Set([...patterns.values()].map((p) => p.shapeId).filter(Boolean));
  const shapes = new Map<string, [number, number, number][]>();
  if (wanted.size) {
    for await (const r of rows("shapes.txt", false)) {
      if (!wanted.has(r.shape_id)) continue;
      let pts = shapes.get(r.shape_id);
      if (!pts) shapes.set(r.shape_id, (pts = []));
      pts.push([Number(r.shape_pt_sequence), Number(r.shape_pt_lon), Number(r.shape_pt_lat)]);
    }
  }
  const drawn = new Map<string, [number, number][]>();
  for (const [id, pts] of shapes) {
    pts.sort((a, b) => a[0] - b[0]);
    drawn.set(id, simplify(pts.filter((p) => Number.isFinite(p[1]) && Number.isFinite(p[2])).map((p) => [p[1], p[2]])));
  }

  // --- Variants without a drawn shape ---
  // Feeds often give a shape only to a line's main variants. A variant whose stops are all on
  // another one's (a short turn) borrows that track, cut between its first and last stop; drawing
  // straight lines from stop to stop would cut corners across the real track.
  const real = (p: Pattern) => drawn.get(p.shapeId);
  const byRoute = new Map<string, Pattern[]>();
  for (const p of patterns.values()) byRoute.set(p.route, [...(byRoute.get(p.route) ?? []), p]);
  const borrowed = new Map<number, [number, number][]>();
  for (const p of patterns.values()) {
    if (real(p)) continue;
    const donors = (byRoute.get(p.route) ?? [])
      .filter((d) => d !== p && real(d) && isSubsequence(p.stops, d.stops))
      .sort((a, b) => Number(b.direction === p.direction) - Number(a.direction === p.direction) || b.trips - a.trips);
    for (const d of donors) {
      const first = stops.get(p.stops[0])!;
      const last = stops.get(p.stops.at(-1)!)!;
      const cut = sliceShape(real(d)!, [first.lng, first.lat], [last.lng, last.lat]);
      if (cut) {
        borrowed.set(p.id, cut);
        break;
      }
    }
  }

  // --- What gets stored ---
  const usedStops = new Set<string>();
  for (const p of patterns.values()) for (const s of p.stops) usedStops.add(s);
  const stopRows: { id: string; name: string; lat: number; lng: number; stationId: string }[] = [];
  const stationRows = new Set<string>();
  for (const id of usedStops) {
    const s = stops.get(id)!;
    const station = s.parent && stations.has(s.parent) ? s.parent : id;
    stopRows.push({ id, name: s.name.slice(0, 200), lat: s.lat, lng: s.lng, stationId: station });
    if (station !== id && !stationRows.has(station)) {
      stationRows.add(station);
      const st = stations.get(station)!;
      stopRows.push({ id: station, name: st.name.slice(0, 200), lat: st.lat, lng: st.lng, stationId: station });
    }
  }
  const usedRoutes = new Set([...patterns.values()].map((p) => p.route));
  const patternRows = [...patterns.values()].map((p) => {
    const headsign = [...p.headsigns].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
    const shape = drawn.get(p.shapeId) ?? borrowed.get(p.id) ?? simplify(p.stops.map((s) => [stops.get(s)!.lng, stops.get(s)!.lat] as [number, number]), 1);
    return { id: p.id, routeId: p.route, direction: p.direction, headsign, stops: p.stops, shape, trips: p.trips };
  });
  const usedServices = new Set(tripService);
  const dates = calendar.flatMap((c) => [c.startDate, c.endDate]).concat([...calendarDates.values()].map((d) => d.date)).sort();

  return {
    timezone,
    routes: [...routes.values()].filter((r) => usedRoutes.has(r.id)),
    stops: stopRows,
    patterns: patternRows,
    profiles: [...profiles.values()],
    trips: { profile: tripProfile, service: tripService, start: tripStart },
    calendar: calendar.filter((c) => usedServices.has(c.serviceId)),
    calendarDates: [...calendarDates.values()].filter((d) => usedServices.has(d.serviceId)),
    from: dates[0] ?? null,
    to: dates.at(-1) ?? null,
  };
}

type Parsed = Awaited<ReturnType<typeof parseGtfs>>;

/** Inserts `rows` in batches that keep under Postgres' 65,535 parameters. */
async function insertAll(tx: Sql, table: string, rows: Record<string, unknown>[]) {
  if (!rows.length) return;
  const size = Math.max(1, Math.floor(60_000 / Object.keys(rows[0]).length));
  for (let i = 0; i < rows.length; i += size) await tx`INSERT INTO ${tx(table)} ${tx(rows.slice(i, i + size))}`;
}

/** Replaces everything the network had with `data`, at once. */
async function store(networkId: string, data: Parsed) {
  await sql.begin(async (t) => {
    const tx = t as unknown as Sql;
    for (const table of ["transit_trips", "transit_profiles", "transit_patterns", "transit_stops", "transit_routes", "transit_calendar", "transit_calendar_dates"]) {
      await tx`DELETE FROM ${tx(table)} WHERE network_id = ${networkId}`;
    }
    const n = { networkId };
    await insertAll(tx, "transit_routes", data.routes.map((r) => ({ ...n, ...r })));
    await insertAll(tx, "transit_stops", data.stops.map((s) => ({ ...n, ...s })));
    await insertAll(tx, "transit_patterns", data.patterns.map((p) => ({ ...n, ...p, shape: tx.json(p.shape as never) })));
    await insertAll(tx, "transit_profiles", data.profiles.map((p) => ({ ...n, id: p.id, patternId: p.patternId, offsets: p.offsets })));
    const { profile, service, start } = data.trips;
    await insertAll(tx, "transit_trips", profile.map((p, i) => ({ ...n, profileId: p, serviceId: service[i], start: start[i] })));
    await insertAll(tx, "transit_calendar", data.calendar.map((c) => ({ ...n, ...c })));
    await insertAll(tx, "transit_calendar_dates", data.calendarDates.map((d) => ({ ...n, ...d })));
  });
  // Fresh statistics: right after a bulk load the planner can pick a plan that takes minutes
  // (seen on Lyon) until autovacuum gets round to it.
  await sql`ANALYZE transit_trips, transit_profiles, transit_patterns, transit_stops, transit_routes, transit_calendar, transit_calendar_dates`;
}

/**
 * Imports one network, unless another server is already at it. `force` downloads even when the
 * feed looks unchanged (the admin's "Update now"). Never throws: a failure is kept on the network.
 */
export async function importNetwork(id: string, force = false): Promise<void> {
  // Claimed in the database, so two containers don't import the same network.
  const [claimed] = await sql<{ url: string; etag: string; importedAt: Date | null }[]>`
    UPDATE transit_networks SET status = 'importing', importing_since = now()
    WHERE id = ${id} AND (importing_since IS NULL OR importing_since < now() - interval '2 hours')
    RETURNING url, etag, imported_at`;
  if (!claimed) return;
  const file = join(tmpdir(), `llip-gtfs-${randomBytes(6).toString("hex")}.zip`);
  const started = Date.now();
  try {
    // The catalogue has the current download link (feeds move); the stored one if it's unreachable.
    const fresh = await catalogueEntry(id).catch(() => null);
    const url = fresh?.url ?? claimed.url;
    const res = await fetch(url, {
      headers: { "User-Agent": "Llip (self-hosted places map)", ...(!force && claimed.etag && claimed.importedAt ? { "If-None-Match": claimed.etag } : {}) },
      redirect: "follow",
      signal: AbortSignal.timeout(10 * 60_000),
    });
    if (res.status === 304) {
      await sql`UPDATE transit_networks SET status = 'ready', error = '', importing_since = NULL, checked_at = now() WHERE id = ${id}`;
      return;
    }
    if (!res.ok || !res.body) throw new Error(`Download failed (${res.status})`);
    if (Number(res.headers.get("content-length")) > MAX_DOWNLOAD) throw new Error("The feed is too big");
    let bytes = 0;
    const counted = Readable.fromWeb(res.body as never).on("data", (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > MAX_DOWNLOAD) counted.destroy(new Error("The feed is too big"));
    });
    await pipeline(counted, createWriteStream(file));

    const data = await parseGtfs(file);
    await store(id, data);
    const stats = {
      routes: data.routes.length,
      stations: new Set(data.stops.map((s) => s.stationId)).size,
      patterns: data.patterns.length,
      profiles: data.profiles.length,
      trips: data.trips.profile.length,
      from: data.from,
      to: data.to,
      bytes,
      seconds: Math.round((Date.now() - started) / 1000),
    };
    await sql`
      UPDATE transit_networks
      SET status = 'ready', error = '', importing_since = NULL, checked_at = now(), imported_at = now(),
          etag = ${res.headers.get("etag") ?? ""}, url = ${url}, timezone = ${data.timezone}, stats = ${sql.json(stats)},
          title = ${fresh?.title ?? sql`title`}
      WHERE id = ${id}`;
    console.log(`Transit: imported ${id} (${stats.routes} routes, ${stats.trips} trips) in ${stats.seconds}s`);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.warn(`Transit: import of ${id} failed:`, message);
    await sql`UPDATE transit_networks SET status = 'failed', error = ${message.slice(0, 500)}, importing_since = NULL, checked_at = now() WHERE id = ${id}`.catch(() => {});
  } finally {
    await rm(file, { force: true }).catch(() => {});
  }
}

/** One import at a time in this process: feeds can be big. */
let queue: Promise<void> = Promise.resolve();
export function queueImport(id: string, force = false) {
  queue = queue.then(() => importNetwork(id, force));
  return queue;
}

/** Imports what's new, then checks again every half hour. Feeds are checked once a day. */
export function startTransitImports() {
  const run = async () => {
    const due = await sql<{ id: string }[]>`
      SELECT id FROM transit_networks
      WHERE (importing_since IS NULL OR importing_since < now() - interval '2 hours')
        AND (checked_at IS NULL
          OR checked_at < now() - interval '20 hours'
          OR (status = 'failed' AND checked_at < now() - interval '1 hour'))
      ORDER BY added_at`.catch(() => []);
    for (const { id } of due) await queueImport(id);
  };
  setTimeout(() => void run(), 15_000);
  setInterval(() => void run(), 30 * 60_000);
}

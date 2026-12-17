// Planned visits: when someone means to go to which place, as in Cooking. Plans are private: only
// their organiser sees and changes them, admins included. The organiser can add guests by email:
// whoever signs in to Llip with that email sees the plan too (read-only), in the app and in their
// calendar feed (see ics.ts). Nobody is notified: Llip sends no email, and calendar apps don't
// invite the guests of a calendar they follow.

import { sql } from "./db.ts";
import { HttpError, bad, isDate, isTimeZone, str } from "./http.ts";
import { shownName, type User } from "./users.ts";

const MAX_GUESTS = 30;
const MAX_AHEAD = 500;

export interface Plan {
  id: string;
  placeId: string;
  /** "2026-12-24". */
  day: string;
  /** "19:30" where it was planned from (timeZone); null for the whole day. */
  time: string | null;
  timeZone: string;
  /** The instant it starts; null for the whole day. */
  startsAt: Date | null;
  note: string;
  name: string;
  category: string;
  address: string;
  lat: number;
  lng: number;
  /** I planned it (and may change it); otherwise I'm a guest. */
  mine: boolean;
  /** Who planned it, for a guest; null when it's me, or someone with a private profile. */
  organizer: string | null;
  /** The guests' emails, for the organiser only. */
  guests: string[];
}

const planColumns = (userId: string) => sql`
  p.id::text AS id, p.place_id::text AS place_id, p.day::text AS day, to_char(p.time, 'HH24:MI') AS time, p.time_zone,
  (p.day + p.time) AT TIME ZONE p.time_zone AS starts_at,
  p.note, pl.name, pl.category, pl.address, pl.lat, pl.lng,
  (p.user_id = ${userId}) AS mine,
  CASE WHEN p.user_id = ${userId} THEN NULL ELSE ${shownName("u", userId)} END AS organizer,
  CASE WHEN p.user_id = ${userId}
    THEN (SELECT coalesce(array_agg(g.email ORDER BY g.email), '{}') FROM plan_guests g WHERE g.plan_id = p.id)
    ELSE '{}'::text[] END AS guests`;

/** The plans someone sees: their own, and those they're a guest of. */
const visibleTo = (userId: string) => sql`
  (p.user_id = ${userId} OR EXISTS (
    SELECT 1 FROM plan_guests g JOIN users me ON lower(me.email) = g.email
    WHERE g.plan_id = p.id AND me.id = ${userId}))`;

/** A person's plans from `from` to `to` (inclusive), in order; whole-day ones first. */
export async function listPlans(userId: string, from: unknown, to: unknown, maxDays = 400): Promise<Plan[]> {
  if (!isDate(from) || !isDate(to)) throw bad("Give the days as dates like 2026-12-24");
  const span = (Date.parse(to) - Date.parse(from)) / 86_400_000;
  if (span < 0 || span > maxDays) throw bad(`Ask for ${maxDays} days at most`);
  return sql<Plan[]>`
    SELECT ${planColumns(userId)}
    FROM plans p JOIN places pl ON pl.id = p.place_id JOIN users u ON u.id = p.user_id
    WHERE ${visibleTo(userId)} AND p.day BETWEEN ${from}::date AND ${to}::date
    ORDER BY p.day, p.time NULLS FIRST, p.id`;
}

/** A person's plans for one place, from today on, for its page. */
export async function upcomingPlans(userId: string, placeId: string): Promise<Plan[]> {
  return sql<Plan[]>`
    SELECT ${planColumns(userId)}
    FROM plans p JOIN places pl ON pl.id = p.place_id JOIN users u ON u.id = p.user_id
    WHERE ${visibleTo(userId)} AND p.place_id = ${placeId} AND p.day >= current_date
    ORDER BY p.day, p.time NULLS FIRST, p.id
    LIMIT 20`;
}

function parseDay(v: unknown): string {
  if (!isDate(v)) throw bad("The day is a date like 2026-12-24");
  return v;
}

function parseTime(v: unknown): string | null {
  if (v === undefined || v === null || v === "") return null;
  if (typeof v !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) throw bad("The time looks like 19:30, or is empty");
  return v;
}

/** A named time zone ("Europe/Paris") that PostgreSQL knows too: reading the plan back relies on it. */
async function parseTimeZone(v: unknown): Promise<string> {
  // Names only: PostgreSQL reads offsets like "+01:00" the other way round.
  if (!isTimeZone(v) || !/^[A-Za-z]/.test(v)) throw bad("Unknown time zone");
  await sql`SELECT now() AT TIME ZONE ${v}`.catch(() => {
    throw bad("Unknown time zone");
  });
  return v;
}

function parseGuests(v: unknown, user: User): string[] {
  if (!Array.isArray(v)) throw bad("The guests are a list of emails");
  const emails = new Set<string>();
  for (const raw of v) {
    const email = str(raw, 256).toLowerCase();
    if (!email) continue;
    if (email.length > 255 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw bad(`"${email.slice(0, 80)}" doesn't look like an email`);
    // Their own email would change nothing: it's their plan already.
    if (email !== user.email?.toLowerCase()) emails.add(email);
  }
  if (emails.size > MAX_GUESTS) throw bad(`${MAX_GUESTS} guests at most`);
  return [...emails];
}

const guestRows = (planId: string, guests: string[]) => guests.map((email) => ({ planId, email }));

export async function createPlan(user: User, b: Record<string, unknown>): Promise<{ id: string }> {
  const placeId = String(b.placeId ?? "");
  if (!/^\d{1,18}$/.test(placeId)) throw bad("Which place?");
  const [place] = await sql`SELECT 1 FROM places WHERE id = ${placeId}`;
  if (!place) throw new HttpError(404, "This place doesn't exist anymore");
  const day = parseDay(b.day);
  const time = parseTime(b.time);
  const timeZone = time ? await parseTimeZone(b.timeZone) : "";
  const guests = parseGuests(b.guests ?? [], user);
  const [{ count }] = await sql<{ count: number }[]>`SELECT count(*)::int AS count FROM plans WHERE user_id = ${user.id} AND day >= current_date`;
  if (count >= MAX_AHEAD) throw bad("That's a lot of plans ahead: remove some first");
  return sql.begin(async (tx) => {
    const [{ id }] = await tx<{ id: string }[]>`
      INSERT INTO plans (user_id, place_id, day, time, time_zone, note)
      VALUES (${user.id}, ${placeId}, ${day}, ${time}, ${timeZone}, ${str(b.note, 300)})
      RETURNING id::text`;
    if (guests.length) await tx`INSERT INTO plan_guests ${tx(guestRows(id, guests))}`;
    return { id };
  });
}

/** The plan, if this person organises it; otherwise "not found", for its guests and for admins too. */
async function ownPlan(user: User, id: string) {
  const [p] = /^\d{1,18}$/.test(id) ? await sql<{ timeZone: string }[]>`SELECT time_zone FROM plans WHERE id = ${id} AND user_id = ${user.id}` : [];
  if (!p) throw new HttpError(404, "This plan doesn't exist anymore");
  return p;
}

/** Moves a plan, or changes its note or guests. Its time stays in the zone it was planned in unless another is given. */
export async function updatePlan(user: User, id: string, b: Record<string, unknown>) {
  const before = await ownPlan(user, id);
  const patch: Record<string, string | null> = {};
  if (b.day !== undefined) patch.day = parseDay(b.day);
  if (b.time !== undefined) {
    patch.time = parseTime(b.time);
    patch.timeZone = patch.time ? await parseTimeZone(b.timeZone ?? before.timeZone) : "";
  }
  if (b.note !== undefined) patch.note = str(b.note, 300);
  const guests = b.guests === undefined ? null : parseGuests(b.guests, user);
  await sql.begin(async (tx) => {
    if (Object.keys(patch).length) await tx`UPDATE plans SET ${tx(patch)} WHERE id = ${id}`;
    if (guests) {
      await tx`DELETE FROM plan_guests WHERE plan_id = ${id}`;
      if (guests.length) await tx`INSERT INTO plan_guests ${tx(guestRows(id, guests))}`;
    }
  });
}

export async function deletePlan(user: User, id: string) {
  await ownPlan(user, id);
  await sql`DELETE FROM plans WHERE id = ${id}`;
}

/** What a person's calendar holds: their plans from 3 months ago to a year ahead. */
export function exportPlans(userId: string): Promise<Plan[]> {
  const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  return listPlans(userId, day(-92), day(366), 460);
}

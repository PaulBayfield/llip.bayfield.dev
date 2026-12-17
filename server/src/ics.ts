// A person's planned visits as an iCalendar file (RFC 5545), for Google Calendar, Apple Calendar or
// Outlook: downloaded once (.ics), or followed through a private address that the calendar app
// refreshes (see public.ts). The same as Cooking's, with a time and an address when there is one.

import { PUBLIC_URL } from "./config.ts";
import type { Plan } from "./plans.ts";

/** Plans only have a start: a visit takes two hours in the calendar. */
const VISIT_MS = 2 * 60 * 60_000;

/** Text values: backslash, semicolon, comma and newlines escaped. */
const text = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r\n|\r|\n/g, "\\n");

/** Lines longer than 75 octets continue on the next line after a space (without cutting a character). */
function fold(line: string): string {
  const bytes = Buffer.from(line, "utf8");
  if (bytes.length <= 75) return line;
  const parts: string[] = [];
  let start = 0;
  while (start < bytes.length) {
    let end = Math.min(start + (parts.length ? 74 : 75), bytes.length);
    // Back up to a character boundary (UTF-8 continuation bytes are 10xxxxxx).
    while (end < bytes.length && (bytes[end] & 0xc0) === 0x80) end--;
    parts.push(bytes.subarray(start, end).toString("utf8"));
    start = end;
  }
  return parts.join("\r\n ");
}

const dateValue = (day: string) => day.replace(/-/g, "");
const nextDay = (day: string) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
};
/** An instant in UTC: 20261224T183000Z. */
const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");

export function icsCalendar(plans: Plan[], lang: string | undefined): string {
  const host = new URL(PUBLIC_URL).hostname;
  const now = stamp(new Date());
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Llip//Calendar//FR",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "X-WR-CALNAME:Llip",
    // How often a subscribed calendar should come back (some apps listen).
    "REFRESH-INTERVAL;VALUE=DURATION:PT1H",
    "X-PUBLISHED-TTL:PT1H",
  ];
  for (const p of plans) {
    const url = `${PUBLIC_URL}/p/${p.placeId}`;
    const organizer = p.organizer && (lang === "en" ? `Planned by ${p.organizer}` : `Prévu par ${p.organizer}`);
    lines.push("BEGIN:VEVENT", `UID:plan-${p.id}@${host}`, `DTSTAMP:${now}`);
    if (p.startsAt) lines.push(`DTSTART:${stamp(p.startsAt)}`, `DTEND:${stamp(new Date(p.startsAt.getTime() + VISIT_MS))}`);
    // The whole day: shown above the day, without making it busy.
    else lines.push(`DTSTART;VALUE=DATE:${dateValue(p.day)}`, `DTEND;VALUE=DATE:${dateValue(nextDay(p.day))}`, "TRANSP:TRANSPARENT");
    lines.push(
      `SUMMARY:${text(p.name)}`,
      `DESCRIPTION:${text([p.note, organizer, url].filter(Boolean).join("\n"))}`,
      `LOCATION:${text(p.address || p.name)}`,
      `GEO:${p.lat};${p.lng}`,
      `URL:${url}`,
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}

// Days as plain "YYYY-MM-DD" strings in local time, as in Cooking: a visit is planned for a day, not an instant.

export type Day = string;

const pad = (n: number) => String(n).padStart(2, "0");

export const toDay = (d: Date): Day => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** "2026-12-24" → that day at local midnight. */
export function fromDay(day: Day): Date {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d);
}

/** Today, or so many days from now. */
export function today(offset = 0): Day {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return toDay(d);
}

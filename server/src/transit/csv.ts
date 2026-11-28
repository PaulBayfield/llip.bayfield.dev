// Streaming CSV reader for GTFS files (RFC 4180: quoted fields, doubled quotes, CRLF, a UTF-8 BOM).
// Rows come out as objects keyed by the header, one at a time, so a file of millions of rows
// (stop_times.txt) never sits in memory.

import type { Readable } from "node:stream";

export type Row = Record<string, string>;

/** Splits one line; `rest` is set when a quoted field runs over the line break. */
function splitLine(line: string, carry: { fields: string[]; field: string } | null): { fields: string[]; open: { fields: string[]; field: string } | null } {
  // Most GTFS lines have no quotes at all: the fast path.
  if (!carry && !line.includes('"')) return { fields: line.split(","), open: null };
  const fields = carry ? carry.fields : [];
  let field = carry ? carry.field + "\n" : "";
  let quoted = !!carry;
  let i = 0;
  while (i < line.length) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        quoted = false;
      } else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      fields.push(field);
      field = "";
    } else field += ch;
    i++;
  }
  if (quoted) return { fields, open: { fields, field } };
  fields.push(field);
  return { fields, open: null };
}

/** Rows of a CSV stream, keyed by the (trimmed) header names. */
export async function* csvRows(stream: Readable): AsyncGenerator<Row> {
  stream.setEncoding("utf8");
  let header: string[] | null = null;
  let buffered = "";
  let open: { fields: string[]; field: string } | null = null;

  const emit = (line: string): Row | null => {
    if (line.endsWith("\r")) line = line.slice(0, -1);
    if (!header) {
      header = line.replace(/^﻿/, "").split(",").map((h) => h.trim().replace(/^"|"$/g, ""));
      return null;
    }
    if (!open && line === "") return null;
    const split = splitLine(line, open);
    open = split.open;
    if (open) return null;
    const row: Row = {};
    for (let i = 0; i < header.length; i++) row[header[i]] = (split.fields[i] ?? "").trim();
    return row;
  };

  for await (const chunk of stream as AsyncIterable<string>) {
    buffered += chunk;
    let start = 0;
    let nl: number;
    while ((nl = buffered.indexOf("\n", start)) >= 0) {
      const row = emit(buffered.slice(start, nl));
      if (row) yield row;
      start = nl + 1;
    }
    buffered = buffered.slice(start);
  }
  if (buffered) {
    const row = emit(buffered);
    if (row) yield row;
  }
}

/** "25:14:00" → seconds after the service day's start (GTFS times go past 24:00 for late trips). */
export function gtfsTime(s: string): number | null {
  const m = /^(\d{1,3}):(\d{2})(?::(\d{2}))?$/.exec(s);
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3] ?? 0) : null;
}

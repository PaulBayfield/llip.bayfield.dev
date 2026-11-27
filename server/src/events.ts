// Live updates: every change to a place or a review is announced through PostgreSQL LISTEN/NOTIFY
// (so it works with several containers too), then pushed to every open app as a Server-Sent Event.

import { sql } from "./db.ts";
import type { User } from "./users.ts";

export interface Change {
  kind: "place" | "review" | "save";
  action: "created" | "updated" | "deleted";
  placeId: string;
  /** The place's name, for "Camille added Septime". */
  name: string;
  /** Both empty for someone with a private profile. */
  by: string;
  byName: string;
}

const CHANNEL = "llip_changes";
const listeners = new Set<(change: Change) => void>();
let listening: Promise<unknown> | null = null;

function listen() {
  listening ??= sql
    .listen(CHANNEL, (payload) => {
      let change: Change;
      try {
        change = JSON.parse(payload);
      } catch {
        return;
      }
      for (const fn of listeners) fn(change);
    })
    .catch((e) => {
      listening = null;
      console.error("Live updates: LISTEN failed", e);
    });
  return listening;
}

/** Calls `fn` for every change, from any server; returns the unsubscribe. */
export function subscribe(fn: (change: Change) => void): () => void {
  void listen();
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Tells every open app about a change. Never fails the request that made it. A private profile stays anonymous (and gets no toast). */
export async function publish(user: User, change: Omit<Change, "by" | "byName">) {
  const full: Change = user.privateProfile ? { ...change, by: "", byName: "" } : { ...change, by: user.id, byName: user.name || user.id };
  await sql.notify(CHANNEL, JSON.stringify(full)).catch((e) => console.error("Live updates: NOTIFY failed", e));
}

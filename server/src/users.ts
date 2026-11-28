// The user record and the shape the app sees.

import { sql } from "./db.ts";

/** Viewers only look, collaborators add places and review them, admins also manage users. */
export const ROLES = ["viewer", "collaborator", "admin"] as const;
export type Role = (typeof ROLES)[number];
export const isRole = (v: unknown): v is Role => ROLES.includes(v as Role);

export interface User {
  id: string;
  name: string;
  email: string | null;
  oidcSub: string | null;
  role: Role;
  /** Custom instructions for the assistant (MCP), written by the user. */
  instructions: string;
  /** Set by an admin: the others see neither their name nor their profile. */
  privateProfile: boolean;
  /** Set by an admin: can't sign in (sessions, SSO, assistant tokens), but their places and reviews stay. */
  suspendedAt: Date | null;
  suspendedReason: string;
  createdAt: Date;
  lastSeenAt: Date | null;
}

export async function getUser(id: string): Promise<User | undefined> {
  const [u] = await sql<User[]>`SELECT * FROM users WHERE id = ${id}`;
  return u;
}

/** What the signed-in user's app gets: no secrets. */
export function meView(u: User) {
  return {
    id: u.id,
    name: u.name || u.id,
    email: u.email,
    role: u.role,
    /** False for accounts created by an admin until their first sign-in. */
    ssoLinked: !!u.oidcSub,
    instructions: u.instructions,
    privateProfile: u.privateProfile,
    createdAt: u.createdAt,
  };
}

// Private profiles: everyone but the person themselves sees them as anonymous. `alias` is the
// users table's alias in the query, `viewerId` who is looking.

/** Someone's name: null for a private profile, unless it's the viewer's own. */
export const shownName = (alias: string, viewerId: string) =>
  sql`CASE WHEN ${sql(alias)}.private_profile AND ${sql(alias)}.id <> ${viewerId} THEN NULL ELSE coalesce(nullif(${sql(alias)}.name, ''), ${sql(alias)}.id) END`;

/** Someone's username: null for a private profile, unless it's the viewer's own. */
export const shownId = (alias: string, viewerId: string) =>
  sql`CASE WHEN ${sql(alias)}.private_profile AND ${sql(alias)}.id <> ${viewerId} THEN NULL ELSE ${sql(alias)}.id END`;

/** Whether the viewer may see someone by name. */
export const isShown = (alias: string, viewerId: string) => sql`(NOT ${sql(alias)}.private_profile OR ${sql(alias)}.id = ${viewerId})`;

/** Whether `viewer` may open someone's profile: their own, or one that isn't private. */
export const canSeeProfile = (target: User, viewer: User) => target.id === viewer.id || !target.privateProfile;

/** Usernames: keep them simple. */
export const USERNAME = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,62}$/;

/** A free username based on `wanted` ("paul", "paul2", …). */
export async function freeUsername(wanted: string): Promise<string> {
  const base =
    wanted
      .normalize("NFKD")
      .replace(/[^a-zA-Z0-9_.-]+/g, "")
      .replace(/^[^a-zA-Z0-9]+/, "")
      .slice(0, 50) || "user";
  for (let i = 1; ; i++) {
    const candidate = i === 1 ? base : `${base}${i}`;
    const [taken] = await sql`SELECT 1 FROM users WHERE lower(id) = lower(${candidate})`;
    if (!taken) return candidate;
  }
}

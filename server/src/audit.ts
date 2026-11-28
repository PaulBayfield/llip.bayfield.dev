// The activity log: what admins did (roles, suspensions, removed content, settings) and every
// place deletion, since one takes everyone's reviews with it. Rows are never changed or deleted.
//
// Removed content is copied into `details.snapshot` before it goes, so the log still shows what it
// said. The actor and target are copied too (id and name): the log outlives the accounts.

import { sql, type Sql } from "./db.ts";
import type { User } from "./users.ts";

export const AUDIT_ACTIONS = [
  "user.create",
  "user.role",
  "user.private",
  "user.signout",
  "user.suspend",
  "user.unsuspend",
  "user.delete",
  "review.remove",
  "review.comment_remove",
  "place.edit",
  "place.remove",
  "place.delete",
  "setting.public_page",
  "setting.public_mcp",
  "transit.add",
  "transit.remove",
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export interface AuditTarget {
  type: "user" | "review" | "place" | "setting" | "transit";
  id: string;
  /** What to call it in the log: a name, "Septime", "Camille on Septime". */
  label: string;
}

/** Records an action. Pass the transaction that made the change, so both happen or neither does. */
export async function audit(actor: User, action: AuditAction, target: AuditTarget, details: Record<string, unknown> = {}, tx: Sql = sql) {
  await tx`
    INSERT INTO audit_log (actor_id, actor_name, action, target_type, target_id, target_label, details)
    VALUES (${actor.id}, ${actor.name || actor.id}, ${action}, ${target.type}, ${target.id}, ${target.label}, ${tx.json(details as never)})`;
}

/** A reason given by an admin, kept with the entry. */
export const reasonOf = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, 500) : "");

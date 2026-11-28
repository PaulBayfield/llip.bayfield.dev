// PostgreSQL connection and schema migrations.
//
// Columns are snake_case in the database and camelCase in JS (postgres.camel transform).

import postgres from "postgres";
import { DATABASE_URL } from "./config.ts";

export const sql = postgres(DATABASE_URL, {
  max: Number(process.env.DATABASE_POOL_MAX ?? 10),
  // Close idle connections: each one is a Postgres process holding several MB.
  idle_timeout: 60,
  onnotice: () => {},
  transform: postgres.camel,
});

export type Sql = typeof sql;

/** Kinds of places. The app gives each one an icon and a colour. */
export const CATEGORIES = ["restaurant", "bakery", "cafe", "bar", "sight", "monument", "museum", "cinema", "activity", "nature", "shop", "hotel", "other"] as const;
export type Category = (typeof CATEGORIES)[number];

/** Places only worth going to at one time of year (Christmas markets, ice rinks, beaches…). Null: all year round. */
export const SEASONS = ["christmas", "winter", "spring", "summer", "autumn"] as const;
export type Season = (typeof SEASONS)[number];

const MIGRATIONS: string[] = [
  /* 1: initial schema */ `
  CREATE TABLE users (
    id text PRIMARY KEY,
    name text NOT NULL DEFAULT '',
    email text UNIQUE,
    oidc_sub text UNIQUE,
    is_admin boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    last_seen_at timestamptz
  );

  CREATE TABLE sessions (
    id text PRIMARY KEY,
    user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    method text NOT NULL,
    user_agent text NOT NULL DEFAULT '',
    ip text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT now(),
    last_seen_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL
  );
  CREATE INDEX sessions_user ON sessions(user_id);

  CREATE TABLE oidc_states (
    state text PRIMARY KEY,
    verifier text NOT NULL,
    nonce text NOT NULL,
    expires_at timestamptz NOT NULL
  );

  -- Everyone signed in sees every place: the group of friends is whoever the identity provider lets in.
  CREATE TABLE places (
    id bigserial PRIMARY KEY,
    -- Kept when the author deletes their account (the place stays for the others).
    created_by text REFERENCES users(id) ON DELETE SET NULL,
    name text NOT NULL,
    category text NOT NULL DEFAULT 'other',
    lat double precision NOT NULL CHECK (lat BETWEEN -90 AND 90),
    lng double precision NOT NULL CHECK (lng BETWEEN -180 AND 180),
    address text NOT NULL DEFAULT '',
    url text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX places_created ON places(created_at DESC);

  -- One review per person and place: a rating out of 5 and an optional comment.
  CREATE TABLE reviews (
    place_id bigint NOT NULL REFERENCES places(id) ON DELETE CASCADE,
    user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    rating smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
    comment text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (place_id, user_id)
  );
  CREATE INDEX reviews_user ON reviews(user_id);

  CREATE TABLE kv (key text PRIMARY KEY, value text NOT NULL);
  `,
  /* 2: half stars (4.5). real holds every multiple of 0.5 exactly and comes back as a JS number. */ `
  ALTER TABLE reviews DROP CONSTRAINT reviews_rating_check;
  ALTER TABLE reviews ALTER COLUMN rating TYPE real;
  ALTER TABLE reviews ADD CONSTRAINT reviews_rating_check CHECK (rating BETWEEN 0.5 AND 5 AND rating * 2 = round(rating * 2));
  `,
  /* 3: price level, as on Google Maps: 1 (€) to 4 (€€€€), or unknown */ `
  ALTER TABLE places ADD COLUMN price smallint CHECK (price BETWEEN 1 AND 4);
  `,
  /* 4: places people want to go to (the "À faire" list); one row per person and place */ `
  CREATE TABLE saves (
    place_id bigint NOT NULL REFERENCES places(id) ON DELETE CASCADE,
    user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (place_id, user_id)
  );
  CREATE INDEX saves_user ON saves(user_id);
  `,
  /* 5: roles. Viewers only look (and keep their own to-do list), collaborators add and review, admins run the server. */ `
  ALTER TABLE users ADD COLUMN role text NOT NULL DEFAULT 'collaborator' CHECK (role IN ('viewer', 'collaborator', 'admin'));
  UPDATE users SET role = 'admin' WHERE is_admin;
  ALTER TABLE users DROP COLUMN is_admin;
  `,
  /* 6: the assistant (MCP): custom instructions per person, and personal tokens for MCP clients */ `
  ALTER TABLE users ADD COLUMN instructions text NOT NULL DEFAULT '';

  -- Only the token's SHA-256 is stored; the token itself is shown once, when it's created.
  CREATE TABLE api_tokens (
    id text PRIMARY KEY,
    token_hash text NOT NULL UNIQUE,
    user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT now(),
    last_used_at timestamptz
  );
  CREATE INDEX api_tokens_user ON api_tokens(user_id);
  `,
  /* 7: private places, only open on heritage days (Journées du patrimoine), private visits or events */ `
  ALTER TABLE places ADD COLUMN restricted boolean NOT NULL DEFAULT false;
  `,
  /* 8: seasonal places (Christmas markets, ice rinks, summer beaches…); null for all year round */ `
  ALTER TABLE places ADD COLUMN season text CHECK (season IN ('christmas', 'winter', 'spring', 'summer', 'autumn'));
  `,
  /* 9: private profiles, set by an admin: the others see neither the person's name nor their profile page */ `
  ALTER TABLE users ADD COLUMN private_profile boolean NOT NULL DEFAULT false;
  `,
  /* 10: moderation. Suspended accounts can't sign in but keep their places and reviews; the activity log (see audit.ts). */ `
  ALTER TABLE users ADD COLUMN suspended_at timestamptz;
  ALTER TABLE users ADD COLUMN suspended_reason text NOT NULL DEFAULT '';

  -- No foreign keys: the log keeps the actor's and target's names after their accounts are gone.
  CREATE TABLE audit_log (
    id bigserial PRIMARY KEY,
    at timestamptz NOT NULL DEFAULT now(),
    actor_id text NOT NULL,
    actor_name text NOT NULL DEFAULT '',
    action text NOT NULL,
    target_type text NOT NULL,
    target_id text NOT NULL,
    target_label text NOT NULL DEFAULT '',
    details jsonb NOT NULL DEFAULT '{}'
  );
  CREATE INDEX audit_log_at ON audit_log(at DESC);
  CREATE INDEX audit_log_target ON audit_log(target_type, target_id);

  CREATE INDEX reviews_updated ON reviews(updated_at DESC);
  `,
];

export async function migrate() {
  await sql.begin(async (tx) => {
    // Several containers starting at once: only one migrates.
    await tx`SELECT pg_advisory_xact_lock(4242002)`;
    await tx`CREATE TABLE IF NOT EXISTS schema_migrations (version integer PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`;
    const [{ v }] = await tx<{ v: number }[]>`SELECT coalesce(max(version), 0)::int AS v FROM schema_migrations`;
    for (let i = v; i < MIGRATIONS.length; i++) {
      await tx.unsafe(MIGRATIONS[i]);
      await tx`INSERT INTO schema_migrations (version) VALUES (${i + 1})`;
      console.log(`Database migrated to version ${i + 1}`);
    }
  });
}

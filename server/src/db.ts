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
  /* 11: public transport (see transit/). Networks come from transport.data.gouv.fr (GTFS); admins pick them.
     Timetables are stored compactly: a trip is a start time on a timing profile (offsets from the first stop)
     of a pattern (a route's ordered stops), so the thousands of trips sharing one profile store it once. */ `
  CREATE TABLE transit_networks (
    -- The dataset's id on transport.data.gouv.fr.
    id text PRIMARY KEY,
    title text NOT NULL,
    -- The GTFS download, refreshed from the catalogue at each import.
    url text NOT NULL,
    timezone text NOT NULL DEFAULT 'Europe/Paris',
    -- pending (never imported), importing, ready, failed (the last import; data from an earlier one stays).
    status text NOT NULL DEFAULT 'pending',
    error text NOT NULL DEFAULT '',
    etag text NOT NULL DEFAULT '',
    stats jsonb NOT NULL DEFAULT '{}',
    added_at timestamptz NOT NULL DEFAULT now(),
    importing_since timestamptz,
    checked_at timestamptz,
    imported_at timestamptz
  );

  CREATE TABLE transit_routes (
    network_id text NOT NULL REFERENCES transit_networks(id) ON DELETE CASCADE,
    id text NOT NULL,
    short_name text NOT NULL DEFAULT '',
    long_name text NOT NULL DEFAULT '',
    -- GTFS route_type: 0 tram, 1 metro, 2 rail, 3 bus, 4 ferry, 5 cable tram, 6 aerial lift, 7 funicular, 11 trolleybus, 12 monorail.
    type smallint NOT NULL DEFAULT 3,
    color text NOT NULL DEFAULT '',
    text_color text NOT NULL DEFAULT '',
    sort integer NOT NULL DEFAULT 0,
    PRIMARY KEY (network_id, id)
  );

  -- Stations and the stops (platforms) in them; a stop without a station is its own (station_id = id).
  CREATE TABLE transit_stops (
    network_id text NOT NULL REFERENCES transit_networks(id) ON DELETE CASCADE,
    id text NOT NULL,
    name text NOT NULL DEFAULT '',
    lat double precision NOT NULL,
    lng double precision NOT NULL,
    station_id text NOT NULL,
    PRIMARY KEY (network_id, id)
  );
  CREATE INDEX transit_stops_station ON transit_stops(network_id, station_id);
  CREATE INDEX transit_stops_lat ON transit_stops(lat);

  -- A route's ordered stops in one direction, its headsign and its drawn shape ([[lng, lat], …]).
  CREATE TABLE transit_patterns (
    network_id text NOT NULL REFERENCES transit_networks(id) ON DELETE CASCADE,
    id integer NOT NULL,
    route_id text NOT NULL,
    direction smallint NOT NULL DEFAULT 0,
    headsign text NOT NULL DEFAULT '',
    stops text[] NOT NULL,
    shape jsonb NOT NULL DEFAULT '[]',
    trips integer NOT NULL DEFAULT 0,
    PRIMARY KEY (network_id, id)
  );
  CREATE INDEX transit_patterns_stops ON transit_patterns USING gin (stops);

  -- Departure times at each stop of a pattern, in seconds after its first stop.
  CREATE TABLE transit_profiles (
    network_id text NOT NULL REFERENCES transit_networks(id) ON DELETE CASCADE,
    id integer NOT NULL,
    pattern_id integer NOT NULL,
    offsets integer[] NOT NULL,
    PRIMARY KEY (network_id, id)
  );
  CREATE INDEX transit_profiles_pattern ON transit_profiles(network_id, pattern_id);

  -- start: seconds after midnight of the service day (past 86400 for trips after midnight).
  CREATE TABLE transit_trips (
    network_id text NOT NULL REFERENCES transit_networks(id) ON DELETE CASCADE,
    profile_id integer NOT NULL,
    service_id text NOT NULL,
    start integer NOT NULL
  );
  CREATE INDEX transit_trips_profile ON transit_trips(network_id, profile_id, start);

  -- days: Monday = 1, Tuesday = 2, … Sunday = 64.
  CREATE TABLE transit_calendar (
    network_id text NOT NULL REFERENCES transit_networks(id) ON DELETE CASCADE,
    service_id text NOT NULL,
    days smallint NOT NULL,
    start_date date NOT NULL,
    end_date date NOT NULL,
    PRIMARY KEY (network_id, service_id)
  );
  CREATE TABLE transit_calendar_dates (
    network_id text NOT NULL REFERENCES transit_networks(id) ON DELETE CASCADE,
    service_id text NOT NULL,
    date date NOT NULL,
    added boolean NOT NULL,
    PRIMARY KEY (network_id, date, service_id)
  );

  -- Reims (Grand Reims Mobilités) to start with.
  INSERT INTO transit_networks (id, title, url) VALUES
    ('63b4c3d200fbf8e5ed9dde9a', 'Réseau urbain Grand Reims Mobilités', 'https://transport.data.gouv.fr/resources/80594/download');
  `,
  /* each device picks how long it stays signed in without activity */ `
  ALTER TABLE sessions ADD COLUMN idle_days integer NOT NULL DEFAULT 30;
  `,
  /* 13: planned visits (see plans.ts), their guests, and each person's private calendar address
     (/api/public/calendar/<token>.ics) */ `
  CREATE TABLE plans (
    id bigserial PRIMARY KEY,
    user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    place_id bigint NOT NULL REFERENCES places(id) ON DELETE CASCADE,
    day date NOT NULL,
    -- Null: the whole day. Otherwise the local time in time_zone (an IANA name, empty without a time).
    time time,
    time_zone text NOT NULL DEFAULT '',
    note text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX plans_user ON plans(user_id, day);
  CREATE INDEX plans_place ON plans(place_id, day);

  -- By email (lowercase), not by account: someone may join Llip after being added.
  CREATE TABLE plan_guests (
    plan_id bigint NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
    email text NOT NULL,
    PRIMARY KEY (plan_id, email)
  );
  CREATE INDEX plan_guests_email ON plan_guests(email);

  ALTER TABLE users ADD COLUMN calendar_token text UNIQUE;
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

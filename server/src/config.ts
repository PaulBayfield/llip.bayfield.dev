// Server configuration, read once from the environment (see server/.env.example).

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing environment variable ${name} (see server/.env.example)`);
  return value;
}

const flag = (name: string, fallback: boolean) => {
  const v = process.env[name]?.trim().toLowerCase();
  return v ? v === "true" || v === "1" || v === "yes" : fallback;
};

const list = (name: string) =>
  (process.env[name] ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

export const PUBLIC_URL = required("PUBLIC_URL").replace(/\/+$/, "");
export const PORT = Number(process.env.PORT ?? 8800);
export const DATABASE_URL = required("DATABASE_URL");
export const DIST_DIR = resolve(process.env.DIST_DIR ?? resolve(import.meta.dirname, "../../dist"));
export const SECURE_COOKIES = PUBLIC_URL.startsWith("https://");

/** Set by the Docker build; when running from a checkout, the root package.json's version. */
export const APP_VERSION = (() => {
  const env = process.env.APP_VERSION?.trim();
  if (env && env !== "dev") return env;
  try {
    return (JSON.parse(readFileSync(resolve(import.meta.dirname, "../../package.json"), "utf8")) as { version?: string }).version ?? "dev";
  } catch {
    return "dev";
  }
})();

/** Look on GitHub for a newer release (shown in Settings → About). */
export const UPDATE_CHECK = flag("UPDATE_CHECK", true);

/**
 * Local development only: signs straight in as this user, without the identity provider.
 * Ignored unless PUBLIC_URL is localhost, so it can't be switched on in production by mistake.
 */
export const DEV_LOGIN_USER = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(PUBLIC_URL) ? process.env.DEV_LOGIN_USER?.trim() || null : null;

if (!process.env.OIDC_ISSUER && !DEV_LOGIN_USER) {
  throw new Error("Set OIDC_ISSUER, OIDC_CLIENT_ID and OIDC_CLIENT_SECRET: Llip signs in through your identity provider (see server/.env.example)");
}

/** Sign in with Authentik (or any OIDC provider): the only way in. */
export const oidc = process.env.OIDC_ISSUER
  ? {
      // Tolerates what .env files tend to add: spaces, a CR from Windows line endings, quotes.
      issuer: process.env.OIDC_ISSUER.trim()
        .replace(/^["']|["']$/g, "")
        .replace(/\/+$/, ""),
      clientId: required("OIDC_CLIENT_ID"),
      clientSecret: required("OIDC_CLIENT_SECRET"),
      /** Shown on the sign-in button. */
      name: process.env.OIDC_NAME ?? "Authentik",
      redirectUri: `${PUBLIC_URL}/api/auth/oidc/callback`,
      /** New users signing in through the provider get an account (default), or must be created first. */
      autoCreate: flag("OIDC_AUTO_CREATE", true),
      /** If set, only members of one of these groups (the `groups` claim) may sign in. */
      allowedGroups: list("OIDC_ALLOWED_GROUPS"),
      /** Members of these groups are admins. */
      adminGroups: list("OIDC_ADMIN_GROUPS"),
      /** The role of accounts created on first sign-in: collaborator (default) or viewer. */
      defaultRole: (() => {
        const role = (process.env.OIDC_DEFAULT_ROLE?.trim().toLowerCase() || "collaborator") as "viewer" | "collaborator";
        if (role !== "viewer" && role !== "collaborator") throw new Error("OIDC_DEFAULT_ROLE is collaborator or viewer");
        return role;
      })(),
    }
  : null;


/** Header your reverse proxy puts the visitor IP in (e.g. cf-connecting-ip). Unset: the TCP peer. */
export const CLIENT_IP_HEADER = process.env.CLIENT_IP_HEADER?.toLowerCase();

const days = (name: string, fallback: number) => {
  const v = Number(process.env[name] || fallback);
  if (!Number.isFinite(v) || v <= 0) throw new Error(`${name} must be a number of days (see server/.env.example)`);
  return v;
};
/** A device that hasn't picked its own duration stays signed in this long without activity. */
export const SESSION_IDLE_DAYS = days("SESSION_IDLE_DAYS", 30);
/** However active, a session ends this long after its sign-in. */
export const SESSION_MAX_DAYS = days("SESSION_MAX_DAYS", 90);

/** Address search with Google Places (map clicks use GeoPol), as in Calendar. Unset: GeoPol only. */
export const GOOGLE_MAPS_API_KEY = process.env.GOOGLE_MAPS_API_KEY?.trim() || null;

/**
 * Address search on OpenStreetMap data through a Photon-compatible API (/api, /reverse): GeoPol
 * (geo.bayfield.dev) by default, or any Photon instance. The fallback when Google is unset or fails. Empty: off.
 */
export const GEOCODER_URL = (process.env.GEOCODER_URL ?? "https://geo.bayfield.dev").trim().replace(/\/+$/, "") || null;
/** GeoPol API key (sent as X-API-Key), when the instance requires one. */
export const GEOCODER_API_KEY = process.env.GEOCODER_API_KEY?.trim() || null;

/** An http(s) URL from the environment, or null when unset; anything else stops the server. */
function httpUrl(name: string): URL | null {
  const v = process.env[name]?.trim();
  if (!v) return null;
  try {
    const url = new URL(v);
    if (url.protocol === "https:" || url.protocol === "http:") return url;
  } catch {
    // Reported below.
  }
  throw new Error(`${name} should be an http(s) URL`);
}

/**
 * Umami analytics (https://umami.is): its tracker script on every page, when UMAMI_WEBSITE_ID and
 * UMAMI_SCRIPT_URL are set. It counts page views on its own, including the app's moves between pages.
 */
export const umami = (() => {
  const websiteId = process.env.UMAMI_WEBSITE_ID?.trim();
  const scriptUrl = httpUrl("UMAMI_SCRIPT_URL");
  if (!websiteId && !scriptUrl) return null;
  if (!websiteId || !scriptUrl) throw new Error("Umami needs both UMAMI_WEBSITE_ID and UMAMI_SCRIPT_URL");
  if (!/^[\w-]{1,64}$/.test(websiteId)) throw new Error("UMAMI_WEBSITE_ID should be the website's id from Umami (a UUID)");
  return {
    websiteId,
    scriptUrl: scriptUrl.href,
    /** Where the tracker sends its data, when not where the script comes from (data-host-url). */
    hostUrl: httpUrl("UMAMI_HOST_URL")?.href.replace(/\/+$/, "") ?? null,
    /** Only track on these hostnames (data-domains), e.g. to leave development out. */
    domains: list("UMAMI_DOMAINS"),
  };
})();

/** With Umami on: also count the MCP servers' connections and tool calls, from the server (see analytics.ts). */
export const UMAMI_TRACK_MCP = process.env.UMAMI_TRACK_MCP?.trim().toLowerCase() !== "false";

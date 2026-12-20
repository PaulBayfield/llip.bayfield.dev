// Llip server: the web app and its API.

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { secureHeaders } from "hono/secure-headers";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { DEV_LOGIN_USER, DIST_DIR, GEOCODER_URL, GOOGLE_MAPS_API_KEY, PORT, PUBLIC_URL, oidc, umami } from "./config.ts";
import { migrate, sql } from "./db.ts";
import { startTransitImports } from "./transit/import.ts";
import { api } from "./api.ts";
import { authRoutes, sameOrigin } from "./auth.ts";
import { mcp } from "./mcp.ts";
import { publicRoutes } from "./public.ts";
import { publicMcp } from "./public-mcp.ts";
import { HttpError } from "./http.ts";

await migrate();
// Public transport feeds: imported in the background, then checked once a day (see transit/import.ts).
startTransitImports();

const indexPath = resolve(DIST_DIR, "index.html");
const attr = (v: string) => v.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
/** Umami's tracker, when configured (see config.ts): one tag in the page's head. */
const umamiTag = umami
  ? `<script defer src="${attr(umami.scriptUrl)}" data-website-id="${attr(umami.websiteId)}"` +
    (umami.hostUrl ? ` data-host-url="${attr(umami.hostUrl)}"` : "") +
    (umami.domains.length ? ` data-domains="${attr(umami.domains.join(","))}"` : "") +
    `></script>`
  : "";
const indexHtml = existsSync(indexPath) ? readFileSync(indexPath, "utf8").replace("</head>", `${umamiTag}</head>`) : null;
/** Where Umami's script comes from and where it sends its data, for the content security policy. */
const UMAMI_ORIGINS = umami ? [...new Set([new URL(umami.scriptUrl).origin, ...(umami.hostUrl ? [new URL(umami.hostUrl).origin] : [])])] : [];
// index.html applies the theme in a tiny inline script before the bundle loads (no flash of the
// wrong theme). The policy allows exactly that script, by hash.
const inlineScripts = [...(indexHtml ?? "").matchAll(/<script>([\s\S]*?)<\/script>/g)].map(
  (m) => `'sha256-${createHash("sha256").update(m[1]).digest("base64")}'`,
);

/**
 * The base maps (see src/components/MapView.tsx): CARTO's styles, tiles, fonts and sprites, EOX's satellite imagery,
 * IGN's aerial photographs and BD TOPO buildings in France, and the Terrain Tiles relief for 3D.
 */
const MAP_ORIGINS = [
  "https://basemaps.cartocdn.com",
  "https://*.basemaps.cartocdn.com",
  "https://tiles.maps.eox.at",
  "https://data.geopf.fr",
  "https://s3.amazonaws.com",
];

const app = new Hono();

app.onError((err, c) => {
  if (err instanceof HttpError) return c.json({ error: err.message }, err.status);
  console.error(err);
  return c.json({ error: "Internal error" }, 500);
});

app.use(
  "*",
  secureHeaders({
    contentSecurityPolicy: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", ...inlineScripts, ...UMAMI_ORIGINS],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", "data:", "blob:", ...MAP_ORIGINS],
      // prefs.bayfield.dev: the preferences shared with the other apps.
      connectSrc: ["'self'", ...MAP_ORIGINS, ...UMAMI_ORIGINS, "https://prefs.bayfield.dev"],
      // MapLibre decodes tiles in web workers it creates from blobs.
      workerSrc: ["'self'", "blob:"],
      childSrc: ["blob:"],
      frameAncestors: ["'none'"],
      formAction: ["'self'"],
      baseUri: ["'self'"],
    },
    referrerPolicy: "strict-origin-when-cross-origin",
  }),
);
app.use("/api/*", bodyLimit({ maxSize: 256 * 1024, onError: (c) => c.json({ error: "Request too large" }, 413) }));
app.use("/api/*", sameOrigin);

app.get("/api/health", async (c) => {
  await sql`SELECT 1`;
  return c.json({ ok: true });
});

app.route("/api/auth", authRoutes);
app.route("/api/app", api);
// Token-authenticated (no cookie), so the sameOrigin guard lets MCP clients through.
app.route("/api/mcp", mcp);
// No sign-in: the anonymous public page, when an admin turned it on (see public.ts).
app.route("/api/public/mcp", publicMcp);
app.route("/api/public", publicRoutes);
app.all("/api/*", (c) => c.json({ error: "Not found" }, 404));

if (indexHtml) {
  const index = indexHtml;
  app.use("/assets/*", async (c, next) => {
    await next();
    c.header("Cache-Control", "public, max-age=31536000, immutable");
  });
  const page = (c: Context) => {
    c.header("Cache-Control", "no-cache");
    return c.html(index);
  };
  // The page always comes from memory, with the Umami tag: never index.html straight from disk.
  app.get("/", page);
  app.get("/index.html", page);
  app.use("/*", serveStatic({ root: relative(process.cwd(), DIST_DIR) }));
  app.get("*", page);
} else {
  console.warn(`No web build at ${DIST_DIR}; only the API is served. Run \`npm run build\` in the project root.`);
}

// Expired sessions and sign-in attempts, once an hour.
setInterval(
  () => {
    void sql`DELETE FROM sessions WHERE expires_at < now()`.catch(() => {});
    void sql`DELETE FROM oidc_states WHERE expires_at < now()`.catch(() => {});
  },
  60 * 60_000,
);

serve({ fetch: app.fetch, port: PORT }, ({ port }) => {
  console.log(`Llip on http://localhost:${port} (public URL ${PUBLIC_URL})`);
  console.log(`  sign-in: ${[oidc && `SSO (${oidc.name})`, DEV_LOGIN_USER && `development sign-in as ${DEV_LOGIN_USER}`].filter(Boolean).join(", ")}`);
  console.log(`  address search: ${[GOOGLE_MAPS_API_KEY && "Google Places", GEOCODER_URL && `OpenStreetMap (${GEOCODER_URL})`].filter(Boolean).join(", then ") || "off"}`);
  console.log(`  analytics: ${umami ? `Umami (${new URL(umami.hostUrl ?? umami.scriptUrl).origin})` : "off"}`);
});

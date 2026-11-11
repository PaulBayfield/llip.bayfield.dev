// Server-side Umami events, for what never loads a page: the MCP servers' connections and tool calls.
//
// Sent to Umami's API (POST /api/send) in the background: a slow or unreachable Umami never slows
// an answer down. Off unless Umami is configured (UMAMI_WEBSITE_ID, UMAMI_SCRIPT_URL), and with
// UMAMI_TRACK_MCP=false.

import { PUBLIC_URL, UMAMI_TRACK_MCP, umami } from "./config.ts";

/** Where the tracker script sends its data, so the server sends there too. */
const endpoint = umami ? `${umami.hostUrl ?? new URL(umami.scriptUrl).origin}/api/send` : null;
const hostname = new URL(PUBLIC_URL).hostname;
/** As the tracker's data-domains: nothing from other hostnames (local development, staging). */
const enabled = !!endpoint && UMAMI_TRACK_MCP && (umami!.domains.length === 0 || umami!.domains.includes(hostname));

/**
 * Umami drops requests whose User-Agent looks like a bot (or is missing), and that includes
 * anything that isn't a browser's. Its own docs ask server-side senders for a browser-like one.
 */
const USER_AGENT = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export type EventData = Record<string, string | number | boolean>;

/** One custom event, on the page `url` (a path). Never throws, never waits. */
export function trackEvent(name: string, url: string, data: EventData = {}) {
  if (!enabled) return;
  void fetch(endpoint!, {
    method: "POST",
    headers: { "Content-Type": "application/json", "User-Agent": USER_AGENT },
    body: JSON.stringify({
      type: "event",
      payload: { website: umami!.websiteId, hostname, url, name: name.slice(0, 50), data, language: "", screen: "", title: "", referrer: "" },
    }),
    signal: AbortSignal.timeout(5000),
  }).catch(() => {});
}

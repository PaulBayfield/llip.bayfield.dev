// Address-bar routing: /p/<id> opens a place (a link to share with friends), /saved is the to-do
// list, /plans the planned visits, /admin the moderation page (?tab=reviews|places|users|log, admins only), /public the anonymous
// public map (/public/p/<id> for a place); the query string holds the filters (?category=cafe&filter=mine).

import { useCallback, useEffect, useState } from "react";

export type Route = { name: "map" | "saved" | "plans" | "admin" | "public"; place?: string };

export function parseRoute(path: string): Route {
  const parts = path.replace(/^\/+|\/+$/g, "").split("/").map(decodeURIComponent);
  if (parts[0] === "p" && parts[1] && /^\d+$/.test(parts[1])) return { name: "map", place: parts[1] };
  if (parts[0] === "saved") return { name: "saved" };
  if (parts[0] === "plans") return { name: "plans" };
  if (parts[0] === "admin") return { name: "admin" };
  if (parts[0] === "public") return parts[1] === "p" && parts[2] && /^\d+$/.test(parts[2]) ? { name: "public", place: parts[2] } : { name: "public" };
  return { name: "map" };
}

export function routePath(r: Route): string {
  if (r.name === "saved") return "/saved";
  if (r.name === "plans") return "/plans";
  if (r.name === "admin") return "/admin";
  if (r.name === "public") return r.place ? `/public/p/${encodeURIComponent(r.place)}` : "/public";
  return r.place ? `/p/${encodeURIComponent(r.place)}` : "/";
}

const readQuery = () => Object.fromEntries(new URLSearchParams(location.search));

export function useRouter() {
  const [state, setState] = useState(() => ({ route: parseRoute(location.pathname), query: readQuery() }));

  useEffect(() => {
    const onPop = () => setState({ route: parseRoute(location.pathname), query: readQuery() });
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  /** Goes to a page; the filters carry over unless `query` says otherwise. */
  const navigate = useCallback((route: Route, query?: Record<string, string>, replace = false) => {
    setState((s) => {
      const q = query ?? s.query;
      const search = new URLSearchParams(q).toString();
      history[replace ? "replaceState" : "pushState"](null, "", routePath(route) + (search ? `?${search}` : ""));
      return { route, query: q };
    });
  }, []);

  /** Changes the query string of the current page (filters). */
  const setQuery = useCallback((patch: Record<string, string | undefined>, replace = false) => {
    setState((s) => {
      const q = { ...s.query };
      for (const [k, v] of Object.entries(patch)) {
        if (v === undefined) delete q[k];
        else q[k] = v;
      }
      const search = new URLSearchParams(q).toString();
      history[replace ? "replaceState" : "pushState"](null, "", location.pathname + (search ? `?${search}` : ""));
      return { ...s, query: q };
    });
  }, []);

  return { route: state.route, query: state.query, navigate, setQuery };
}

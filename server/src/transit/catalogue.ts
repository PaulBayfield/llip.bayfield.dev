// The networks admins can add: every public transport dataset on transport.data.gouv.fr that has a
// GTFS feed (French law requires transport authorities to publish theirs there). Cached for a day.

const CATALOGUE_URL = "https://transport.data.gouv.fr/api/datasets";
const TTL = 24 * 60 * 60_000;

export interface CatalogueEntry {
  /** The dataset's id: a network's id in Llip. */
  id: string;
  title: string;
  /** The areas it covers ("CU du Grand Reims"), for the search. */
  area: string;
  url: string;
  page: string;
}

interface Dataset {
  id: string;
  title: string;
  type: string;
  page_url: string;
  covered_area?: { nom?: string }[] | { nom?: string };
  resources: { format: string; url: string; is_available?: boolean; updated?: string }[];
}

let cache: { at: number; entries: Promise<CatalogueEntry[]> } | null = null;

async function load(): Promise<CatalogueEntry[]> {
  const res = await fetch(CATALOGUE_URL, { headers: { "User-Agent": "Llip (self-hosted places map)" }, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`transport.data.gouv.fr answered ${res.status}`);
  const datasets = (await res.json()) as Dataset[];
  const out: CatalogueEntry[] = [];
  for (const d of datasets) {
    if (d.type !== "public-transit") continue;
    // The most recently updated GTFS that is up.
    const gtfs = d.resources
      .filter((r) => r.format === "GTFS" && r.is_available !== false)
      .sort((a, b) => (b.updated ?? "").localeCompare(a.updated ?? ""))[0];
    if (!gtfs) continue;
    const areas = Array.isArray(d.covered_area) ? d.covered_area : d.covered_area ? [d.covered_area] : [];
    out.push({ id: d.id, title: d.title, area: areas.map((a) => a.nom).filter(Boolean).join(", "), url: gtfs.url, page: d.page_url });
  }
  return out.sort((a, b) => a.title.localeCompare(b.title, "fr"));
}

export function catalogue(): Promise<CatalogueEntry[]> {
  if (!cache || Date.now() - cache.at > TTL) {
    const entries = load();
    cache = { at: Date.now(), entries };
    // A failure isn't cached.
    entries.catch(() => {
      if (cache?.entries === entries) cache = null;
    });
  }
  return cache.entries;
}

export async function catalogueEntry(id: string): Promise<CatalogueEntry | undefined> {
  return (await catalogue()).find((e) => e.id === id);
}

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Datasets whose title or area contain every word of `q`. */
export async function searchCatalogue(q: string, limit = 30): Promise<CatalogueEntry[]> {
  const words = norm(q).split(/\s+/).filter(Boolean);
  const all = await catalogue();
  return (words.length ? all.filter((e) => words.every((w) => norm(`${e.title} ${e.area}`).includes(w))) : all).slice(0, limit);
}

// The world map (MapLibre GL, CARTO base maps, globe projection as on maps.bayfield.dev).
// Places are one clustered GeoJSON source: a coloured disc per place with its category icon.
// Public transport, when on, is drawn underneath: lines in their colours, stations from zoom 13.

import { useEffect, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import type { GeoJSONSource, MapMouseEvent, StyleSpecification } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import type { FeatureCollection, Point } from "geojson";
import type { Category, Place, TransitMap, TransitView } from "../lib/api";
import type { MapApi } from "../lib/app";
import { useSettings } from "../lib/settings";
import { CATEGORIES, CATEGORY_COLORS, categoryImage } from "./categories";
import { Check, Compass, Layers, Locate, Maximize, Minus, Plus } from "./icons";
import { Dropdown, Spinner, useToast } from "./common";

const STYLES = {
  light: "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json",
  dark: "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json",
};
type Layer = "map" | "satellite";
const LAYERS: Layer[] = ["map", "satellite"];

/**
 * Satellite: EOX Sentinel-2 cloudless (free, no key, CC BY-NC-SA 4.0: fine for this non-commercial app) under the
 * labels of CARTO's dark vector style (its raster label tiles are watermarked without a key, the vector ones aren't).
 * The imagery is 10 m, so past zoom 14 MapLibre just enlarges it. Built once, from the dark style.
 */
let satellite: Promise<StyleSpecification> | null = null;
function satelliteStyle(): Promise<StyleSpecification> {
  if (satellite) return satellite;
  const built = fetch(STYLES.dark)
    .then((r) => {
      if (!r.ok) throw new Error(`Base map style: HTTP ${r.status}`);
      return r.json() as Promise<StyleSpecification>;
    })
    .then((dark): StyleSpecification => ({
      ...dark,
      name: "Satellite",
      sources: {
        ...dark.sources,
        imagery: {
          type: "raster",
          tiles: ["https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/g/{z}/{y}/{x}.jpg"],
          tileSize: 256,
          maxzoom: 14,
          attribution:
            '<a href="https://s2maps.eu">Sentinel-2 cloudless</a> by <a href="https://eox.at">EOX IT Services GmbH</a> (contains modified Copernicus Sentinel data 2024)',
        },
      },
      layers: [
        { id: "imagery-background", type: "background", paint: { "background-color": "#0b0f14" } },
        { id: "imagery", type: "raster", source: "imagery" },
        // The dark style's muted grey labels, made white with a dark halo to read on photos.
        ...dark.layers
          .filter((l) => l.type === "symbol")
          .map((l) => ({ ...l, paint: { ...l.paint, "text-color": "#f5f5f5", "text-halo-color": "rgba(0, 0, 0, 0.8)", "text-halo-width": 1.4 } })),
      ],
    }))
    .catch((e: unknown) => {
      satellite = null; // Try again next time.
      throw e;
    });
  satellite = built;
  return built;
}
const FONT = ["Montserrat SemiBold", "Open Sans Bold", "Noto Sans Regular"];
const ACCENT = "#e2704a";
const VIEW_KEY = "llip.view";
const LAYER_KEY = "llip.layer";
const ICON_PX = 32;

// MapLibre v6 can't find its worker inside a bundle, so point it at Vite's copy.
maplibregl.setWorkerUrl(workerUrl);

/** Category icons, rasterised once and added to every style the map loads. */
const icons: Promise<[Category, ImageData][]> = Promise.all(CATEGORIES.map(async (c) => [c, await categoryImage(c, ICON_PX)] as [Category, ImageData]));
let iconCache: [Category, ImageData][] | null = null;
void icons.then((list) => (iconCache = list));

function savedView(): { center: [number, number]; zoom: number } {
  try {
    const v = JSON.parse(localStorage.getItem(VIEW_KEY) ?? "null");
    if (Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === "number")) return { center: [v[0], v[1]], zoom: v[2] };
  } catch {
    // Fall through.
  }
  return { center: [8, 30], zoom: 1.6 };
}

function savedLayer(): Layer {
  try {
    if (localStorage.getItem(LAYER_KEY) === "satellite") return "satellite";
  } catch {
    // Fall through.
  }
  return "map";
}

/** What the map needs of a place (the public page has fewer fields). */
type MapPlace = Pick<Place, "id" | "name" | "category" | "lat" | "lng">;

interface Props {
  places: MapPlace[];
  selected: string | null;
  onSelect: (id: string | null) => void;
  /** While adding or editing a place: where its marker is, and clicks move it. */
  draft: { lat: number | null; lng: number | null } | null;
  onDraftMove: (lng: number, lat: number) => void;
  onContextMenu: (at: { lng: number; lat: number; x: number; y: number }) => void;
  onReady: (api: MapApi) => void;
  /** Popup mode: a click on the empty map closes the place, as a click outside Calendar's popup does. */
  closeOnEmptyClick?: boolean;
  /** Public transport (signed-in app only). */
  transit?: MapTransit;
}

/** The line (or station) a transport window shows, drawn over everything else. */
export interface TransitFocus {
  color: string;
  shapes: [number, number][][];
  stops: { network: string; station: string; name: string; lat: number; lng: number }[];
  /** The station the window is about, ringed. */
  station?: { lat: number; lng: number };
}

export interface MapTransit {
  /** The layer's lines and stations; null while it's off (or loading). */
  data: TransitMap | null;
  focus: TransitFocus | null;
  onSelect: (view: TransitView) => void;
  /** Whether there is a network at all: the Layers menu offers the layer only then. */
  available: boolean;
  on: boolean;
  onToggle: (on: boolean) => void;
}

const EMPTY: FeatureCollection = { type: "FeatureCollection", features: [] };

function focusLines(f: TransitFocus | null): FeatureCollection {
  if (!f) return EMPTY;
  return { type: "FeatureCollection", features: [{ type: "Feature", geometry: { type: "MultiLineString", coordinates: f.shapes }, properties: { color: f.color } }] };
}

function focusStops(f: TransitFocus | null): FeatureCollection {
  if (!f) return EMPTY;
  return {
    type: "FeatureCollection",
    features: f.stops.map((s) => ({ type: "Feature", geometry: { type: "Point", coordinates: [s.lng, s.lat] }, properties: { network: s.network, station: s.station, name: s.name, color: f.color } })),
  };
}

function focusStation(f: TransitFocus | null): FeatureCollection {
  if (!f?.station) return EMPTY;
  return { type: "FeatureCollection", features: [{ type: "Feature", geometry: { type: "Point", coordinates: [f.station.lng, f.station.lat] }, properties: { color: f.color } }] };
}

const TRANSIT_CLICKABLE = { stations: ["transit-focus-stops", "transit-stations"], lines: ["transit-focus-lines", "transit-lines"] };

export function MapView({ places, selected, onSelect, draft, onDraftMove, onContextMenu, onReady, closeOnEmptyClick, transit }: Props) {
  const { dark, settings, t } = useSettings();
  const toast = useToast();
  const container = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<maplibregl.Map | null>(null);
  const [bearing, setBearing] = useState(0);
  const [locating, setLocating] = useState(false);
  const [layer, setLayer] = useState<Layer>(savedLayer);
  // Imagery is dark whatever the theme, so the places are drawn as on the dark map.
  const darkLook = dark || layer === "satellite";
  // The handlers below are attached once; they read the latest props through this.
  const latest = useRef({ places, selected, onSelect, draft, onDraftMove, onContextMenu, closeOnEmptyClick, globe: settings.globe, dark: darkLook, transit });
  latest.current = { places, selected, onSelect, draft, onDraftMove, onContextMenu, closeOnEmptyClick, globe: settings.globe, dark: darkLook, transit };

  // --- Create the map once ---
  useEffect(() => {
    const view = savedView();
    const m = new maplibregl.Map({
      container: container.current!,
      // Satellite is put on by the effect below once its style is built.
      style: dark ? STYLES.dark : STYLES.light,
      center: view.center,
      zoom: view.zoom,
      attributionControl: { compact: true },
      renderWorldCopies: false,
      maxPitch: 60,
    });

    // Every style (first load, theme change) gets the places layers again.
    m.on("style.load", () => install(m));
    m.setMissingStyleImageResolver(async (id) => {
      const hit = (iconCache ?? (await icons)).find(([c]) => `cat-${c}` === id);
      if (hit && !m.hasImage(id)) m.addImage(id, hit[1], { pixelRatio: 2 });
    });

    let saveTimer: number | undefined;
    m.on("moveend", () => {
      window.clearTimeout(saveTimer);
      saveTimer = window.setTimeout(() => {
        const c = m.getCenter();
        try {
          localStorage.setItem(VIEW_KEY, JSON.stringify([+c.lng.toFixed(5), +c.lat.toFixed(5), +m.getZoom().toFixed(2)]));
        } catch {
          // Not critical.
        }
      }, 400);
    });
    m.on("rotate", () => setBearing(m.getBearing()));

    m.on("click", "clusters", async (e) => {
      const feature = e.features?.[0];
      if (!feature) return;
      const source = m.getSource("places") as GeoJSONSource;
      const zoom = await source.getClusterExpansionZoom(feature.properties.cluster_id as number);
      m.easeTo({ center: (feature.geometry as Point).coordinates as [number, number], zoom });
    });
    m.on("click", (e: MapMouseEvent) => {
      const { draft, onDraftMove, onSelect } = latest.current;
      const hits = m.getLayer("places") ? m.queryRenderedFeatures(e.point, { layers: ["places", "clusters"] }) : [];
      if (draft) {
        // Adding or editing: a click anywhere (but on a cluster) moves the new place there.
        if (!hits.some((h) => h.layer.id === "clusters")) onDraftMove(e.lngLat.lng, e.lngLat.lat);
        return;
      }
      const place = hits.find((h) => h.layer.id === "places");
      if (place) return onSelect(String(place.properties.id));
      // Then a station, then a line: a few pixels around the click, lines being thin.
      const tr = latest.current.transit;
      if (tr && hits.length === 0) {
        const pad = 6;
        const box: [[number, number], [number, number]] = [
          [e.point.x - pad, e.point.y - pad],
          [e.point.x + pad, e.point.y + pad],
        ];
        const layers = (ids: string[]) => ids.filter((id) => m.getLayer(id));
        const station = m.queryRenderedFeatures(box, { layers: layers(TRANSIT_CLICKABLE.stations) })[0];
        if (station) return tr.onSelect({ kind: "station", network: String(station.properties.network), station: String(station.properties.station) });
        const line = m.queryRenderedFeatures(box, { layers: layers(["transit-lines"]) })[0];
        if (line) return tr.onSelect({ kind: "line", network: String(line.properties.network), route: String(line.properties.route) });
      }
      if (latest.current.closeOnEmptyClick && hits.length === 0 && latest.current.selected) onSelect(null);
    });
    m.on("contextmenu", (e) => {
      e.preventDefault();
      latest.current.onContextMenu({ lng: e.lngLat.lng, lat: e.lngLat.lat, x: e.point.x, y: e.point.y });
    });
    for (const layer of ["places", "clusters", ...TRANSIT_CLICKABLE.stations, "transit-lines"]) {
      m.on("mouseenter", layer, () => (m.getCanvas().style.cursor = "pointer"));
      m.on("mouseleave", layer, () => (m.getCanvas().style.cursor = ""));
    }

    setMap(m);
    onReady({
      flyTo: (lng, lat, zoom) => m.flyTo({ center: [lng, lat], zoom: Math.max(zoom ?? 15, m.getZoom()), essential: true }),
      fitPlaces: (list, animate = true) => {
        if (list.length === 0) return;
        if (list.length === 1) return void m.flyTo({ center: [list[0].lng, list[0].lat], zoom: 14, animate });
        const b = new maplibregl.LngLatBounds();
        for (const p of list) b.extend([p.lng, p.lat]);
        m.fitBounds(b, { padding: 80, maxZoom: 15, animate });
      },
      center: () => m.getCenter(),
      bounds: () => {
        const b = m.getBounds();
        return { west: b.getWest(), south: b.getSouth(), east: b.getEast(), north: b.getNorth() };
      },
      onMove: (fn) => {
        m.on("moveend", fn);
        return () => void m.off("moveend", fn);
      },
      project: (lng, lat) => {
        const p = m.project([lng, lat]);
        const box = m.getContainer().getBoundingClientRect();
        return { x: box.left + p.x, y: box.top + p.y };
      },
      onRender: (fn) => {
        m.on("move", fn);
        m.on("resize", fn);
        return () => {
          m.off("move", fn);
          m.off("resize", fn);
        };
      },
    });

    // The container changes size when the sidebar or panel opens.
    const resize = new ResizeObserver(() => m.resize());
    resize.observe(container.current!);
    return () => {
      resize.disconnect();
      window.clearTimeout(saveTimer);
      m.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Sources, layers, projection and icons for the current style. */
  function install(m: maplibregl.Map) {
    const { globe, dark } = latest.current;
    m.setProjection({ type: globe ? "globe" : "mercator" });
    if (globe) {
      // A soft atmosphere around the globe, fading out as you zoom in.
      m.setSky({
        "sky-color": dark ? "#0d1117" : "#dbe7f3",
        "horizon-color": dark ? "#1b2330" : "#f4f8fc",
        "atmosphere-blend": ["interpolate", ["linear"], ["zoom"], 0, 1, 5, 1, 7, 0],
      });
    }
    void icons.then((list) => {
      for (const [c, img] of list) if (!m.hasImage(`cat-${c}`)) m.addImage(`cat-${c}`, img, { pixelRatio: 2 });
    });
    installTransit(m, dark);
    if (m.getSource("places")) return;
    m.addSource("places", { type: "geojson", data: toGeoJson(latest.current.places), cluster: true, clusterRadius: 44, clusterMaxZoom: 13 });
    const ring = dark ? "#1c1c1f" : "#ffffff";
    m.addLayer({
      id: "clusters",
      type: "circle",
      source: "places",
      filter: ["has", "point_count"],
      paint: {
        "circle-color": ACCENT,
        "circle-radius": ["step", ["get", "point_count"], 16, 10, 20, 50, 25],
        "circle-stroke-width": 3,
        "circle-stroke-color": ring,
        "circle-opacity": 0.95,
      },
    });
    m.addLayer({
      id: "cluster-count",
      type: "symbol",
      source: "places",
      filter: ["has", "point_count"],
      layout: { "text-field": ["get", "point_count_abbreviated"], "text-font": FONT, "text-size": 13, "text-allow-overlap": true },
      paint: { "text-color": "#ffffff" },
    });
    m.addLayer({
      id: "selected",
      type: "circle",
      source: "places",
      filter: ["==", ["get", "id"], latest.current.selected ?? ""],
      paint: { "circle-radius": 21, "circle-color": ACCENT, "circle-opacity": 0.25, "circle-stroke-width": 2, "circle-stroke-color": ACCENT },
    });
    m.addLayer({
      id: "places",
      type: "circle",
      source: "places",
      filter: ["!", ["has", "point_count"]],
      paint: {
        "circle-radius": 13,
        "circle-color": ["get", "color"],
        "circle-stroke-width": 2,
        "circle-stroke-color": ring,
      },
    });
    m.addLayer({
      id: "place-icons",
      type: "symbol",
      source: "places",
      filter: ["!", ["has", "point_count"]],
      layout: { "icon-image": ["concat", "cat-", ["get", "category"]], "icon-size": 0.95, "icon-allow-overlap": true, "icon-ignore-placement": true },
    });
    m.addLayer({
      id: "place-labels",
      type: "symbol",
      source: "places",
      filter: ["!", ["has", "point_count"]],
      minzoom: 12,
      layout: {
        "text-field": ["get", "name"],
        "text-font": FONT,
        "text-size": 12,
        "text-offset": [0, 1.5],
        "text-anchor": "top",
        "text-max-width": 10,
        "text-optional": true,
      },
      paint: { "text-color": dark ? "#e6e6e6" : "#24292f", "text-halo-color": ring, "text-halo-width": 1.5 },
    });
  }

  /** The transport layers, under the places (added first, or below the clusters if those exist). */
  function installTransit(m: maplibregl.Map, dark: boolean) {
    if (m.getSource("transit-lines")) return;
    const tr = latest.current.transit;
    const before = m.getLayer("clusters") ? "clusters" : undefined;
    const ring = dark ? "#1c1c1f" : "#ffffff";
    const ink = dark ? "#9ca3af" : "#4b5563";
    m.addSource("transit-lines", { type: "geojson", data: tr?.data?.lines ?? EMPTY });
    m.addSource("transit-stations", { type: "geojson", data: tr?.data?.stations ?? EMPTY });
    m.addSource("transit-focus-lines", { type: "geojson", data: focusLines(tr?.focus ?? null) });
    m.addSource("transit-focus-stops", { type: "geojson", data: focusStops(tr?.focus ?? null) });
    m.addSource("transit-focus-station", { type: "geojson", data: focusStation(tr?.focus ?? null) });
    // Wider for trams and metros (rank 3+) than for buses.
    const width = (scale: number): maplibregl.ExpressionSpecification => [
      "interpolate", ["linear"], ["zoom"],
      10, ["*", scale, ["case", [">=", ["get", "rank"], 3], 2, 1]],
      16, ["*", scale, ["case", [">=", ["get", "rank"], 3], 6, 3.5]],
    ];
    m.addLayer(
      {
        id: "transit-lines",
        type: "line",
        source: "transit-lines",
        layout: { "line-join": "round", "line-cap": "round", "line-sort-key": ["get", "rank"] },
        paint: { "line-color": ["get", "color"], "line-width": width(1), "line-opacity": tr?.focus?.shapes.length ? 0.25 : 0.8 },
      },
      before,
    );
    m.addLayer(
      {
        id: "transit-stations",
        type: "circle",
        source: "transit-stations",
        minzoom: 13,
        paint: {
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 13, 2, 17, 5],
          "circle-color": ring,
          "circle-stroke-color": ink,
          "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], 13, 1, 17, 2],
          "circle-opacity": tr?.focus?.shapes.length ? 0.4 : 1,
          "circle-stroke-opacity": tr?.focus?.shapes.length ? 0.4 : 1,
        },
      },
      before,
    );
    m.addLayer(
      {
        id: "transit-station-labels",
        type: "symbol",
        source: "transit-stations",
        minzoom: 15.5,
        layout: { "text-field": ["get", "name"], "text-font": FONT, "text-size": 11, "text-offset": [0, 0.9], "text-anchor": "top", "text-max-width": 9, "text-optional": true },
        paint: { "text-color": ink, "text-halo-color": ring, "text-halo-width": 1.2 },
      },
      before,
    );
    // The line in a transport window: white casing, its colour, its stops.
    m.addLayer(
      {
        id: "transit-focus-casing",
        type: "line",
        source: "transit-focus-lines",
        layout: { "line-join": "round", "line-cap": "round" },
        paint: { "line-color": ring, "line-width": ["interpolate", ["linear"], ["zoom"], 10, 6, 16, 11] },
      },
      before,
    );
    m.addLayer(
      {
        id: "transit-focus-lines",
        type: "line",
        source: "transit-focus-lines",
        layout: { "line-join": "round", "line-cap": "round" },
        paint: { "line-color": ["get", "color"], "line-width": ["interpolate", ["linear"], ["zoom"], 10, 3.5, 16, 7] },
      },
      before,
    );
    m.addLayer(
      {
        id: "transit-focus-stops",
        type: "circle",
        source: "transit-focus-stops",
        paint: {
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 10, 2.5, 16, 6],
          "circle-color": ring,
          "circle-stroke-color": ["get", "color"],
          "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], 10, 1.5, 16, 3],
        },
      },
      before,
    );
    m.addLayer(
      {
        id: "transit-focus-labels",
        type: "symbol",
        source: "transit-focus-stops",
        minzoom: 13,
        layout: { "text-field": ["get", "name"], "text-font": FONT, "text-size": 11, "text-offset": [0, 1], "text-anchor": "top", "text-max-width": 9, "text-optional": true },
        paint: { "text-color": dark ? "#e6e6e6" : "#24292f", "text-halo-color": ring, "text-halo-width": 1.5 },
      },
      before,
    );
    m.addLayer(
      {
        id: "transit-focus-station",
        type: "circle",
        source: "transit-focus-station",
        paint: { "circle-radius": 11, "circle-color": ["get", "color"], "circle-opacity": 0.2, "circle-stroke-width": 2.5, "circle-stroke-color": ["get", "color"] },
      },
      before,
    );
  }

  // --- Follow the props ---

  // The first style was set at creation; swap it when the theme or the layer changes ("style.load" reinstalls the layers).
  const currentStyle = useRef<string>(dark ? "dark" : "light");
  useEffect(() => {
    const key = layer === "satellite" ? "satellite" : dark ? "dark" : "light";
    if (!map || key === currentStyle.current) return;
    currentStyle.current = key;
    if (key !== "satellite") return void map.setStyle(dark ? STYLES.dark : STYLES.light, { diff: false });
    let stale = false;
    satelliteStyle().then(
      (style) => !stale && map.setStyle(style, { diff: false }),
      () => {
        if (stale) return;
        toast(t("satelliteFailed"), "error");
        setLayer("map");
      },
    );
    return () => void (stale = true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, dark, layer]);

  const firstGlobe = useRef(true);
  useEffect(() => {
    if (!map) return;
    if (firstGlobe.current) {
      firstGlobe.current = false;
      return;
    }
    try {
      install(map);
    } catch {
      // The style is still loading: "style.load" applies the setting.
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, settings.globe]);

  useEffect(() => {
    (map?.getSource("places") as GeoJSONSource | undefined)?.setData(toGeoJson(places));
  }, [map, places]);

  useEffect(() => {
    if (map?.getLayer("selected")) map.setFilter("selected", ["==", ["get", "id"], selected ?? ""]);
  }, [map, selected]);

  // The transport layer, and the line or station in focus (the rest fades while one is).
  const transitData = transit?.data ?? null;
  const transitFocus = transit?.focus ?? null;
  useEffect(() => {
    (map?.getSource("transit-lines") as GeoJSONSource | undefined)?.setData(transitData?.lines ?? EMPTY);
    (map?.getSource("transit-stations") as GeoJSONSource | undefined)?.setData(transitData?.stations ?? EMPTY);
  }, [map, transitData]);
  useEffect(() => {
    if (!map?.getSource("transit-focus-lines")) return;
    (map.getSource("transit-focus-lines") as GeoJSONSource).setData(focusLines(transitFocus));
    (map.getSource("transit-focus-stops") as GeoJSONSource).setData(focusStops(transitFocus));
    (map.getSource("transit-focus-station") as GeoJSONSource).setData(focusStation(transitFocus));
    // A line in focus fades the others; a station alone doesn't.
    const dimmed = !!transitFocus?.shapes.length;
    map.setPaintProperty("transit-lines", "line-opacity", dimmed ? 0.25 : 0.8);
    map.setPaintProperty("transit-stations", "circle-opacity", dimmed ? 0.4 : 1);
    map.setPaintProperty("transit-stations", "circle-stroke-opacity", dimmed ? 0.4 : 1);
  }, [map, transitFocus]);

  // The draggable marker of the place being added or edited.
  const marker = useRef<maplibregl.Marker | null>(null);
  useEffect(() => {
    if (!map) return;
    if (!draft || draft.lat === null || draft.lng === null) {
      marker.current?.remove();
      marker.current = null;
      return;
    }
    if (!marker.current) {
      marker.current = new maplibregl.Marker({ color: ACCENT, draggable: true }).setLngLat([draft.lng, draft.lat]).addTo(map);
      marker.current.on("dragend", () => {
        const p = marker.current!.getLngLat();
        latest.current.onDraftMove(p.lng, p.lat);
      });
    } else marker.current.setLngLat([draft.lng, draft.lat]);
  }, [map, draft]);

  // Crosshair while picking a spot.
  useEffect(() => {
    if (map) map.getCanvas().classList.toggle("picking", !!draft);
  }, [map, draft]);

  return (
    <div className="map-wrap">
      <div ref={container} className="map" />
      <div className="map-controls">
        <div className="map-control-group">
          <button className="map-control" title={t("zoomIn")} aria-label={t("zoomIn")} onClick={() => map?.zoomIn()}>
            <Plus />
          </button>
          <button className="map-control" title={t("zoomOut")} aria-label={t("zoomOut")} onClick={() => map?.zoomOut()}>
            <Minus />
          </button>
        </div>
        <Dropdown
          button={(open, toggle) => (
            <button className="map-control" title={t("mapLayers")} aria-label={t("mapLayers")} aria-expanded={open} onClick={toggle}>
              <Layers />
            </button>
          )}
        >
          {(close) => (
            <>
              {LAYERS.map((l) => (
                <button
                  key={l}
                  className={layer === l ? "active" : ""}
                  onClick={() => {
                    close();
                    setLayer(l);
                    try {
                      localStorage.setItem(LAYER_KEY, l);
                    } catch {
                      // Not critical.
                    }
                  }}
                >
                  {t(l === "map" ? "layerMap" : "layerSatellite")}
                  {layer === l && <Check size={14} />}
                </button>
              ))}
              {transit?.available && (
                <>
                  <div className="menu-separator" />
                  <button
                    role="menuitemcheckbox"
                    aria-checked={transit.on}
                    className={transit.on ? "active" : ""}
                    onClick={() => {
                      close();
                      transit.onToggle(!transit.on);
                    }}
                  >
                    {t("layerTransit")}
                    {transit.on && <Check size={14} />}
                  </button>
                </>
              )}
            </>
          )}
        </Dropdown>
        {Math.abs(bearing) > 0.5 && (
          <button className="map-control" title={t("resetNorth")} aria-label={t("resetNorth")} onClick={() => map?.easeTo({ bearing: 0, pitch: 0 })}>
            <span style={{ display: "grid", transform: `rotate(${-bearing}deg)` }}>
              <Compass />
            </span>
          </button>
        )}
        <button
          className="map-control"
          title={t(locating ? "locating" : "locateMe")}
          aria-label={t(locating ? "locating" : "locateMe")}
          aria-busy={locating}
          disabled={locating}
          onClick={() => {
            setLocating(true);
            navigator.geolocation.getCurrentPosition(
              (pos) => {
                setLocating(false);
                map?.flyTo({ center: [pos.coords.longitude, pos.coords.latitude], zoom: 14 });
              },
              () => {
                setLocating(false);
                toast(t("locationDenied"), "error");
              },
              { enableHighAccuracy: true, timeout: 10_000 },
            );
          }}
        >
          {locating ? <Spinner /> : <Locate />}
        </button>
        <button
          className="map-control"
          title={`${t("fitAll")} (F)`}
          aria-label={t("fitAll")}
          onClick={() => {
            const list = latest.current.places;
            if (!map || list.length === 0) return;
            if (list.length === 1) return void map.flyTo({ center: [list[0].lng, list[0].lat], zoom: 14 });
            const b = new maplibregl.LngLatBounds();
            for (const p of list) b.extend([p.lng, p.lat]);
            map.fitBounds(b, { padding: 80, maxZoom: 15 });
          }}
        >
          <Maximize />
        </button>
      </div>
    </div>
  );
}

function toGeoJson(places: MapPlace[]): FeatureCollection {
  return {
    type: "FeatureCollection",
    features: places.map((p) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [p.lng, p.lat] },
      properties: { id: p.id, name: p.name, category: p.category, color: CATEGORY_COLORS[p.category] ?? CATEGORY_COLORS.other },
    })),
  };
}

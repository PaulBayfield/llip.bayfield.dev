// The world map (MapLibre GL, CARTO base maps, globe projection as on maps.bayfield.dev).
// Places are one clustered GeoJSON source: a coloured disc per place with its category icon.

import { useEffect, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import type { GeoJSONSource, MapMouseEvent, StyleSpecification } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import type { FeatureCollection, Point } from "geojson";
import type { Category, Place } from "../lib/api";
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
}

export function MapView({ places, selected, onSelect, draft, onDraftMove, onContextMenu, onReady, closeOnEmptyClick }: Props) {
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
  const latest = useRef({ places, selected, onSelect, draft, onDraftMove, onContextMenu, closeOnEmptyClick, globe: settings.globe, dark: darkLook });
  latest.current = { places, selected, onSelect, draft, onDraftMove, onContextMenu, closeOnEmptyClick, globe: settings.globe, dark: darkLook };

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
      if (place) onSelect(String(place.properties.id));
      else if (latest.current.closeOnEmptyClick && hits.length === 0 && latest.current.selected) onSelect(null);
    });
    m.on("contextmenu", (e) => {
      e.preventDefault();
      latest.current.onContextMenu({ lng: e.lngLat.lng, lat: e.lngLat.lat, x: e.point.x, y: e.point.y });
    });
    for (const layer of ["places", "clusters"]) {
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
          {(close) =>
            LAYERS.map((l) => (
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
            ))
          }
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

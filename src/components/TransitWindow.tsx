// The small public transport window over the map: a line (its stops in each direction, drawn on
// the map) or a station (its lines and next departures). Clicking a stop opens it, clicking a line
// opens that; "Back" returns to the previous one. Timetables are the published ones, not live.

import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { NearStation, TransitLine, TransitRoute, TransitStation, TransitView } from "../lib/api";
import { useApp } from "../lib/app";
import { useApi } from "../lib/hooks";
import { useSettings } from "../lib/settings";
import type { StringKey } from "../lib/i18n";
import { ChevronDown, ChevronLeft, ChevronRight, MapPin, X } from "./icons";
import { Spinner } from "./common";
import type { TransitFocus } from "./MapView";

/** Highlight for a station on the map (it has no colour of its own). */
const STATION_COLOR = "#2383e2";

const lineColor = (r: Pick<TransitRoute, "color">) => (r.color ? `#${r.color}` : "#6b7280");

/** A line's number in its colours, as on the buses. */
export function LineBadge({ route, onClick, title }: { route: Pick<TransitRoute, "shortName" | "longName" | "color" | "textColor">; onClick?: () => void; title?: string }) {
  const style = { "--line": route.color ? `#${route.color}` : "#6b7280", "--line-text": route.textColor ? `#${route.textColor}` : "#ffffff" } as CSSProperties;
  const label = route.shortName || route.longName.slice(0, 8);
  return onClick ? (
    <button type="button" className="line-badge" style={style} onClick={onClick} title={title ?? route.longName}>
      {label}
    </button>
  ) : (
    <span className="line-badge" style={style} title={title ?? route.longName}>
      {label}
    </span>
  );
}

/** "Tram", "Bus"… from GTFS's route_type. */
export function modeKey(type: number): StringKey {
  const known = [0, 1, 2, 3, 4, 6, 7, 11];
  return `transitMode_${known.includes(type) ? type : 3}` as StringKey;
}

/** 63240 → "17:34" (times past midnight wrap round). */
function clock(seconds: number) {
  const s = ((seconds % 86400) + 86400) % 86400;
  return `${String(Math.floor(s / 3600)).padStart(2, "0")}:${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}`;
}

export function TransitWindow({
  stack,
  onOpen,
  onBack,
  onClose,
  onFocus,
}: {
  stack: TransitView[];
  onOpen: (view: TransitView) => void;
  onBack: () => void;
  onClose: () => void;
  onFocus: (focus: TransitFocus | null) => void;
}) {
  const { t } = useSettings();
  const view = stack[stack.length - 1];

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || document.querySelector(".dialog-backdrop, .picker, .settings-modal")) return;
      // First the window, then (next Escape) the place behind it.
      e.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  return (
    <div className="transit-window" role="dialog" aria-label={t("transit")}>
      <div className="transit-window-bar">
        {stack.length > 1 && (
          <button className="icon-button small" onClick={onBack} aria-label={t("back")} title={t("back")}>
            <ChevronLeft size={16} />
          </button>
        )}
        <span className="transit-window-kind">{t(view.kind === "line" ? "transitLine" : "transitStop")}</span>
        <button className="icon-button small" onClick={onClose} aria-label={t("close")} title={t("close")}>
          <X size={16} />
        </button>
      </div>
      {view.kind === "line" ? (
        <LineView key={`${view.network}/${view.route}`} network={view.network} route={view.route} onOpen={onOpen} onFocus={onFocus} />
      ) : (
        <StationView key={`${view.network}/${view.station}`} network={view.network} station={view.station} onOpen={onOpen} onFocus={onFocus} />
      )}
    </div>
  );
}

function LineView({ network, route, onOpen, onFocus }: { network: string; route: string; onOpen: (v: TransitView) => void; onFocus: (f: TransitFocus | null) => void }) {
  const { t, f } = useSettings();
  const { map } = useApp();
  const req = useApi<TransitLine>(`/app/transit/lines/${encodeURIComponent(network)}/${encodeURIComponent(route)}`);
  const line = req.data;
  const [dirIndex, setDirIndex] = useState(0);
  const dir = line?.directions[Math.min(dirIndex, (line?.directions.length ?? 1) - 1)];

  // Drawn on the map; the map fits the line the first time it opens.
  const fitted = useRef(false);
  useEffect(() => {
    if (!line || !dir) return;
    onFocus({ color: lineColor(line), shapes: line.directions.map((d) => d.shape), stops: dir.stops.map((s) => ({ ...s, network })) });
    if (!fitted.current) {
      fitted.current = true;
      map?.fitPlaces(line.directions.flatMap((d) => d.stops));
    }
  }, [line, dir, network, map, onFocus]);

  if (req.error) return <p className="error-text transit-window-body">{req.error}</p>;
  if (!line || !dir) return <WindowLoading />;
  return (
    <div className="transit-window-body">
      <div className="transit-line-head">
        <LineBadge route={line} />
        <div className="transit-line-title">
          <strong>{line.longName || line.shortName}</strong>
          <span className="small muted">
            {t(modeKey(line.type))} · {line.networkTitle}
          </span>
        </div>
      </div>
      {line.directions.length > 1 && (
        <div className="segmented transit-directions">
          {line.directions.map((d, i) => (
            <button key={d.direction} className={i === dirIndex ? "active" : ""} onClick={() => setDirIndex(i)} title={d.headsign}>
              → {d.headsign}
            </button>
          ))}
        </div>
      )}
      <span className="small muted">
        {t("transitStopsCount", { n: dir.stops.length })}
        {dir.otherHeadsigns.length > 0 && <> · {t("transitAlsoTo", { names: f.list(dir.otherHeadsigns) })}</>}
      </span>
      <ol className="transit-stops" style={{ "--line": lineColor(line) } as CSSProperties}>
        {dir.stops.map((s, i) => (
          <li key={`${s.station}-${i}`} className={i === 0 || i === dir.stops.length - 1 ? "end" : ""}>
            <button
              onClick={() => {
                onOpen({ kind: "station", network, station: s.station });
              }}
            >
              {s.name}
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}

function StationView({ network, station, onOpen, onFocus }: { network: string; station: string; onOpen: (v: TransitView) => void; onFocus: (f: TransitFocus | null) => void }) {
  const { t } = useSettings();
  const { map } = useApp();
  // Refreshed every minute while open.
  const req = useApi<TransitStation>(`/app/transit/stations/${encodeURIComponent(network)}/${encodeURIComponent(station)}`, true);
  const data = req.data;
  const fetchedAt = useMemo(() => Date.now(), [data]);
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => tick((n) => n + 1), 20_000);
    return () => window.clearInterval(timer);
  }, []);

  const flown = useRef(false);
  useEffect(() => {
    if (!data) return;
    onFocus({ color: STATION_COLOR, shapes: [], stops: [], station: data.station });
    if (!flown.current) {
      flown.current = true;
      map?.flyTo(data.station.lng, data.station.lat, 16);
    }
  }, [data, map, onFocus]);

  // Next departures, by line and direction, in the order the first one leaves.
  const groups = useMemo(() => {
    if (!data) return [];
    const byKey = new Map<string, { route: TransitRoute | undefined; headsign: string; times: number[] }>();
    for (const d of data.departures) {
      const key = `${d.routeId}\u0001${d.headsign}`;
      let g = byKey.get(key);
      if (!g) byKey.set(key, (g = { route: data.lines.find((l) => l.id === d.routeId), headsign: d.headsign, times: [] }));
      g.times.push(d.time);
    }
    return [...byKey.values()];
  }, [data]);

  if (req.error) return <p className="error-text transit-window-body">{req.error}</p>;
  if (!data) return <WindowLoading />;
  const now = data.now + (Date.now() - fetchedAt) / 1000;
  const when = (time: number) => {
    const min = Math.floor((time - now) / 60);
    return min <= 0 ? t("transitNow") : min < 60 ? t("transitInMin", { n: min }) : clock(time);
  };

  return (
    <div className="transit-window-body">
      <div className="transit-line-head">
        <span className="transit-stop-icon">
          <MapPin size={16} />
        </span>
        <div className="transit-line-title">
          <strong>{data.station.name}</strong>
          <span className="small muted">{data.network.title}</span>
        </div>
      </div>
      {data.lines.length > 0 && (
        <div className="transit-badges">
          {data.lines.map((l) => (
            <LineBadge key={l.id} route={l} onClick={() => onOpen({ kind: "line", network, route: l.id })} title={`${t(modeKey(l.type))} ${l.shortName} · ${l.longName}`} />
          ))}
        </div>
      )}
      <div className="transit-departures-head">
        <strong className="small">{t("transitNext")}</strong>
        {req.loading && <Spinner />}
      </div>
      {groups.length === 0 ? (
        <p className="small muted">{t("transitNoDepartures")}</p>
      ) : (
        <ul className="transit-departures">
          {groups.map((g) => (
            <li key={`${g.route?.id}-${g.headsign}`}>
              {g.route ? <LineBadge route={g.route} onClick={() => onOpen({ kind: "line", network, route: g.route!.id })} /> : <span />}
              <span className="transit-headsign" title={g.headsign}>
                {g.headsign}
              </span>
              <span className="transit-times">
                <strong>{when(g.times[0])}</strong>
                {g.times.slice(1, 3).map((x) => (
                  <span key={x}>{clock(x)}</span>
                ))}
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="transit-note">{t("transitTheoretical")}</p>
    </div>
  );
}

/**
 * In a place's details: the stations within 500 m and their lines; one opens the transport window.
 * Folded while the transport layer is off (its title and the number of stops stay), open while it's on.
 */
export function NearbyTransit({ lat, lng }: { lat: number; lng: number }) {
  const { t, f, settings } = useSettings();
  const { server, openTransit } = useApp();
  const near = useApi<NearStation[]>(server?.transit ? `/app/transit/near?lat=${lat.toFixed(5)}&lng=${lng.toFixed(5)}` : null).data;
  const [open, setOpen] = useState(settings.transit);
  // Turning the layer on or off opens or folds it.
  useEffect(() => setOpen(settings.transit), [settings.transit]);
  if (!near || near.length === 0) return null;
  return (
    <section className="panel-section">
      <button className="panel-subtitle transit-nearby-toggle" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        {t("transitNearby")}
        {!open && <span className="transit-nearby-count">{t("transitStopsCount", { n: Math.min(near.length, 4) })}</span>}
      </button>
      {open && (
      <ul className="transit-nearby">
        {near.slice(0, 4).map((s) => (
          <li key={`${s.networkId}/${s.id}`}>
            <button className="transit-nearby-stop" onClick={() => openTransit({ kind: "station", network: s.networkId, station: s.id })} title={t("transitOpenStop")}>
              <span className="transit-nearby-name">{s.name}</span>
              <span className="small muted tabular">{f.distance(s.distance)}</span>
            </button>
            <span className="transit-badges">
              {s.lines.slice(0, 8).map((l) => (
                <LineBadge key={l.id} route={l} onClick={() => openTransit({ kind: "line", network: s.networkId, route: l.id })} />
              ))}
              {s.lines.length > 8 && <span className="small muted">+{s.lines.length - 8}</span>}
            </span>
          </li>
        ))}
      </ul>
      )}
    </section>
  );
}

function WindowLoading() {
  return (
    <div className="transit-window-body">
      <div className="skeleton" style={{ height: 120 }} />
    </div>
  );
}

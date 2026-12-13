// The place popup, the same as Calendar's event popover: a frosted-glass card beside the place's
// marker on the map (following it as the map moves), a bottom sheet on phones.

import { MOBILE_QUERY, useMediaQuery } from "@paulbayfield/ui";
import { useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { AppContext, type MapApi } from "../lib/app";

const MARGIN = 8;
/** Clear of the marker (13px radius plus its ring). */
const GAP = 22;

interface Props {
  /** Where the place is. */
  lng: number;
  lat: number;
  onClose: () => void;
  children: ReactNode;
  /** Outside the signed-in app (the public page), the map to follow. */
  map?: MapApi | null;
}

export function PlacePopover({ lng, lat, onClose, children, map: ownMap }: Props) {
  const app = useContext(AppContext);
  const map = ownMap ?? app?.map ?? null;
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const sheet = useMediaQuery(MOBILE_QUERY);

  // Keep it beside the marker as the map pans, zooms, the window resizes or the card grows.
  useLayoutEffect(() => {
    if (sheet || !map) return;
    let frame = 0;
    const place = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const card = ref.current;
        if (!card) return;
        const p = map.project(lng, lat);
        const w = card.offsetWidth;
        const h = card.offsetHeight;
        const fitsRight = p.x + GAP + w <= window.innerWidth - MARGIN;
        const left = fitsRight ? p.x + GAP : Math.max(MARGIN, p.x - GAP - w);
        // Its top a little above the marker, as Calendar's lines up with the event's top.
        const top = Math.min(Math.max(MARGIN, p.y - 40), window.innerHeight - h - MARGIN);
        setPos((prev) => (prev && prev.left === left && prev.top === top ? prev : { left, top }));
      });
    };
    place();
    const resize = new ResizeObserver(place);
    resize.observe(ref.current!);
    window.addEventListener("resize", place);
    const off = map.onRender(place);
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      off();
      window.removeEventListener("resize", place);
    };
  }, [map, lng, lat, sheet]);

  // Clicks outside close it. The map handles its own clicks (another place, or empty map to close),
  // as Calendar's grid does.
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const target = e.target as Element;
      if (!target.closest(".popover, .picker, .map-wrap, .menu, .dialog-backdrop, .toast, .place-panel, .sidebar")) onClose();
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [onClose]);

  if (sheet) {
    return (
      <>
        {/* Closed by the outside-press handler above. No onClick: the tap that opened the sheet
            fires a late click that would land here and close it again. */}
        <div className="sheet-backdrop" />
        <div ref={ref} className="popover sheet" role="dialog">
          <div className="sheet-handle" />
          {children}
        </div>
      </>
    );
  }

  return (
    <div ref={ref} className="popover" role="dialog" style={pos ? { left: pos.left, top: pos.top } : { left: -9999, top: 0, visibility: "hidden" }}>
      {children}
    </div>
  );
}

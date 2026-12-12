"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  type GeoJSONSource,
  LngLatBounds,
  Map as MapLibreMap,
  Marker,
  setWorkerUrl,
} from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import {
  Anchor,
  ExternalLink,
  LocateFixed,
  Maximize2,
  Minus,
  Plus,
  X,
} from "lucide-react";
import {
  formatPortDistanceKm,
  type ExportSeaPort,
  type NearestSeaPortResult,
} from "@/lib/plan/core/country-ports";

export type ExportMapPinTier = "thai_verified" | "general";

export interface ExportMapPin {
  id: string;
  name: string;
  city?: string | null;
  address?: string | null;
  lat: number;
  lng: number;
  tier: ExportMapPinTier;
  buyersCount?: number;
  nearestPortLabel?: string | null;
}

export interface ExportSingleMapPin {
  lat: number;
  lng: number;
  name: string;
  address?: string | null;
}

export interface ExportLocationMapMultiProps {
  mode: "multi";
  pins: ExportMapPin[];
  ports?: ExportSeaPort[];
  hoveredId?: string | null;
  selectedId?: string | null;
  onSelectPin?: (id: string) => void;
  onHoverPin?: (id: string | null) => void;
  totalImportersCount?: number;
  countryName?: string | null;
  className?: string;
}

export interface ExportLocationMapSingleProps {
  mode: "single";
  pin: ExportSingleMapPin;
  nearestPort?: NearestSeaPortResult | null;
  className?: string;
}

export type ExportLocationMapProps =
  | ExportLocationMapMultiProps
  | ExportLocationMapSingleProps;

const MAPLIBRE_WORKER_URL = "/maplibre/maplibre-gl-worker.mjs";
const LIGHT_MAP_STYLE_URL = "https://tiles.openfreemap.org/styles/liberty";
const PORT_ROUTE_SOURCE_ID = "export-nearest-port-route-source";
const PORT_ROUTE_LAYER_ID = "export-nearest-port-route-layer";
const COMPANY_LABEL_MIN_ZOOM = 11;
const PORT_LABEL_MIN_ZOOM = 8.5;
const SINGLE_FIT_PORT_MAX_DISTANCE_KM = 120;

const EMPTY_PINS: ExportMapPin[] = [];
const EMPTY_PORTS: ExportSeaPort[] = [];

const TIER_COLORS: Record<ExportMapPinTier, string> = {
  thai_verified: "#C7F33C",
  general: "#F59E0B",
};

const CONTROL_SURFACE_CLS =
  "bg-white/95 border border-slate-300 text-slate-800 hover:bg-slate-50 hover:border-slate-400";
const BADGE_SURFACE_CLS =
  "bg-white/95 border border-slate-300 text-slate-700";
const ATTRIB_SURFACE_CLS =
  "bg-white/90 border border-slate-300 text-slate-600";

function isValidCoord(lat: unknown, lng: unknown): boolean {
  return (
    typeof lat === "number" &&
    typeof lng === "number" &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180 &&
    !(Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001)
  );
}

interface MarkerHandle {
  marker: Marker;
  root: HTMLDivElement;
  dot: HTMLSpanElement;
  zoomLabel: HTMLDivElement;
  tooltip: HTMLDivElement;
  tier: ExportMapPinTier;
}

interface PortMarkerHandle {
  marker: Marker;
  root: HTMLDivElement;
  label: HTMLDivElement;
  tooltip: HTMLDivElement;
}

function createAnchorSvgElement(): SVGSVGElement {
  const svgNs = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(svgNs, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "13");
  svg.setAttribute("height", "13");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2.2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");

  const circle = document.createElementNS(svgNs, "circle");
  circle.setAttribute("cx", "12");
  circle.setAttribute("cy", "5");
  circle.setAttribute("r", "3");
  svg.appendChild(circle);

  const line = document.createElementNS(svgNs, "line");
  line.setAttribute("x1", "12");
  line.setAttribute("y1", "22");
  line.setAttribute("x2", "12");
  line.setAttribute("y2", "8");
  svg.appendChild(line);

  const path = document.createElementNS(svgNs, "path");
  path.setAttribute("d", "M5 12H2a10 10 0 0 0 20 0h-3");
  svg.appendChild(path);

  return svg;
}

/**
 * Multi-pin company marker.
 * Root DOM node NEVER sets position/top/left/margin/transform so MapLibre's
 * `.maplibregl-marker` absolute coordinate positioning stays exact.
 */
function createMultiMarkerDom(
  pin: ExportMapPin,
  onClick: () => void,
  onEnter: () => void,
  onLeave: () => void
): {
  root: HTMLDivElement;
  dot: HTMLSpanElement;
  zoomLabel: HTMLDivElement;
  tooltip: HTMLDivElement;
} {
  const root = document.createElement("div");
  root.setAttribute("role", "button");
  root.setAttribute("tabindex", "0");
  root.setAttribute(
    "aria-label",
    pin.city ? `${pin.name}, ${pin.city}` : pin.name
  );
  root.style.cursor = "pointer";
  root.style.outline = "none";
  root.style.zIndex = pin.tier === "thai_verified" ? "8" : "4";

  const inner = document.createElement("div");
  inner.className = "relative flex items-center justify-center w-6 h-6";
  root.appendChild(inner);

  const dot = document.createElement("span");
  dot.className =
    pin.tier === "thai_verified"
      ? "w-3.5 h-3.5 rounded-full border-2 border-slate-900 block"
      : "w-3 h-3 rounded-full border-2 border-slate-900 block";
  dot.style.backgroundColor = TIER_COLORS[pin.tier];
  dot.style.transition = "transform 140ms ease, outline-color 140ms ease";
  inner.appendChild(dot);

  const zoomLabel = document.createElement("div");
  zoomLabel.className =
    "bg-white/95 text-slate-900 border border-slate-300 text-[10px] font-semibold px-1.5 py-0.5 rounded whitespace-nowrap max-w-[140px] truncate pointer-events-none";
  zoomLabel.style.position = "absolute";
  zoomLabel.style.left = "calc(100% + 2px)";
  zoomLabel.style.top = "50%";
  zoomLabel.style.transform = "translateY(-50%)";
  zoomLabel.style.display = "none";
  zoomLabel.textContent = pin.name;
  inner.appendChild(zoomLabel);

  const tooltip = document.createElement("div");
  tooltip.className =
    "bg-slate-900 text-white border border-slate-700 text-[11px] font-semibold px-2 py-0.5 rounded-md pointer-events-none whitespace-nowrap";
  tooltip.style.position = "absolute";
  tooltip.style.bottom = "calc(100% + 4px)";
  tooltip.style.left = "50%";
  tooltip.style.transform = "translateX(-50%)";
  tooltip.style.display = "none";
  tooltip.style.maxWidth = "300px";
  tooltip.style.overflow = "hidden";
  tooltip.style.textOverflow = "ellipsis";

  const nameSpan = document.createElement("span");
  nameSpan.textContent = pin.name;
  tooltip.appendChild(nameSpan);

  if (pin.city && pin.city.trim()) {
    const citySpan = document.createElement("span");
    citySpan.className = "text-slate-300 font-normal";
    citySpan.textContent = ` · ${pin.city.trim()}`;
    tooltip.appendChild(citySpan);
  }

  if (pin.nearestPortLabel && pin.nearestPortLabel.trim()) {
    const portSpan = document.createElement("span");
    portSpan.className = "text-indigo-300 font-medium";
    portSpan.textContent = ` · ${pin.nearestPortLabel.trim()}`;
    tooltip.appendChild(portSpan);
  }

  if (typeof pin.buyersCount === "number" && pin.buyersCount > 0) {
    const buyersSpan = document.createElement("span");
    buyersSpan.className = "text-[#C7F33C] font-semibold";
    buyersSpan.textContent = ` · ${pin.buyersCount}`;
    tooltip.appendChild(buyersSpan);
  }

  inner.appendChild(tooltip);

  root.addEventListener("click", (e) => {
    e.stopPropagation();
    onClick();
  });
  root.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      e.stopPropagation();
      onClick();
    }
  });
  root.addEventListener("mouseenter", onEnter);
  root.addEventListener("mouseleave", onLeave);
  root.addEventListener("focus", onEnter);
  root.addEventListener("blur", onLeave);

  return { root, dot, zoomLabel, tooltip };
}

/**
 * Single-pin company marker with always-visible crisp name label beside pin.
 * Uses the same inner-wrapper pattern so `root` never overrides MapLibre positioning.
 */
function createSingleMarkerDom(name: string): HTMLDivElement {
  const root = document.createElement("div");
  root.setAttribute("aria-label", name);
  root.style.outline = "none";
  root.style.zIndex = "20";

  const inner = document.createElement("div");
  inner.className = "relative flex items-center justify-center w-7 h-7";
  root.appendChild(inner);

  const badge = document.createElement("div");
  badge.className =
    "w-7 h-7 rounded-full bg-[#C7F33C] border-2 border-slate-900 flex items-center justify-center";

  const svgNs = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(svgNs, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "14");
  svg.setAttribute("height", "14");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "#0F172A");
  svg.setAttribute("stroke-width", "2.4");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");

  const path = document.createElementNS(svgNs, "path");
  path.setAttribute(
    "d",
    "M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0"
  );
  svg.appendChild(path);

  const circle = document.createElementNS(svgNs, "circle");
  circle.setAttribute("cx", "12");
  circle.setAttribute("cy", "10");
  circle.setAttribute("r", "3");
  svg.appendChild(circle);

  badge.appendChild(svg);
  inner.appendChild(badge);

  const label = document.createElement("div");
  label.className =
    "bg-white/95 text-slate-900 border border-slate-300 text-[10px] font-semibold px-1.5 py-0.5 rounded whitespace-nowrap max-w-[150px] truncate pointer-events-none";
  label.style.position = "absolute";
  label.style.left = "calc(100% + 5px)";
  label.style.top = "50%";
  label.style.transform = "translateY(-50%)";
  label.textContent = name;
  inner.appendChild(label);

  return root;
}

/**
 * Indigo Anchor commercial sea port marker.
 * Uses the same inner-wrapper pattern so `root` never overrides MapLibre positioning.
 */
function createPortMarkerDom(
  port: ExportSeaPort,
  alwaysShowLabel: boolean,
  onEnter?: () => void,
  onLeave?: () => void
): {
  root: HTMLDivElement;
  label: HTMLDivElement;
  tooltip: HTMLDivElement;
} {
  const root = document.createElement("div");
  root.setAttribute("aria-label", `${port.name} (${port.code})`);
  root.setAttribute("tabindex", "0");
  root.style.cursor = "pointer";
  root.style.outline = "none";
  root.style.zIndex = alwaysShowLabel ? "18" : "10";

  const inner = document.createElement("div");
  inner.className = "relative flex items-center justify-center w-6 h-6";
  root.appendChild(inner);

  const iconBox = document.createElement("div");
  iconBox.className =
    "w-6 h-6 rounded-md bg-indigo-600 text-white border-2 border-white flex items-center justify-center";
  iconBox.appendChild(createAnchorSvgElement());
  inner.appendChild(iconBox);

  const label = document.createElement("div");
  label.className =
    "bg-indigo-600 text-white border border-white text-[10px] font-semibold px-1.5 py-0.5 rounded whitespace-nowrap max-w-[140px] truncate pointer-events-none";
  label.style.position = "absolute";
  label.style.left = "calc(100% + 4px)";
  label.style.top = "50%";
  label.style.transform = "translateY(-50%)";
  label.style.display = alwaysShowLabel ? "block" : "none";
  label.textContent = port.shortName;
  inner.appendChild(label);

  const tooltip = document.createElement("div");
  tooltip.className =
    "bg-indigo-950 text-white border border-indigo-400 text-[11px] font-semibold px-2 py-0.5 rounded-md pointer-events-none whitespace-nowrap";
  tooltip.style.position = "absolute";
  tooltip.style.bottom = "calc(100% + 4px)";
  tooltip.style.left = "50%";
  tooltip.style.transform = "translateX(-50%)";
  tooltip.style.display = "none";
  tooltip.textContent = `${port.name} (${port.code})`;
  inner.appendChild(tooltip);

  if (onEnter && onLeave) {
    root.addEventListener("mouseenter", onEnter);
    root.addEventListener("mouseleave", onLeave);
    root.addEventListener("focus", onEnter);
    root.addEventListener("blur", onLeave);
  }

  return { root, label, tooltip };
}

function buildPortRouteFeatureCollection(
  pin: ExportSingleMapPin | null,
  nearestPort: NearestSeaPortResult | null
): GeoJSON.FeatureCollection<GeoJSON.LineString> {
  if (
    !pin ||
    !nearestPort ||
    !isValidCoord(pin.lat, pin.lng) ||
    !isValidCoord(nearestPort.port.lat, nearestPort.port.lng)
  ) {
    return { type: "FeatureCollection", features: [] };
  }

  return {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: { portCode: nearestPort.port.code },
        geometry: {
          type: "LineString",
          coordinates: [
            [pin.lng, pin.lat],
            [nearestPort.port.lng, nearestPort.port.lat],
          ],
        },
      },
    ],
  };
}

interface InternalMapCanvasProps {
  mode: "multi" | "single";
  pins: ExportMapPin[];
  ports: ExportSeaPort[];
  singlePin: ExportSingleMapPin | null;
  nearestPort: NearestSeaPortResult | null;
  hoveredId?: string | null;
  selectedId?: string | null;
  totalImportersCount?: number;
  isFullscreen: boolean;
  className?: string;
  onSelectPin?: (id: string) => void;
  onHoverPin?: (id: string | null) => void;
  onRequestExpand?: () => void;
}

function InternalMapCanvas({
  mode,
  pins,
  ports,
  singlePin,
  nearestPort,
  hoveredId,
  selectedId,
  totalImportersCount,
  isFullscreen,
  className,
  onSelectPin,
  onHoverPin,
  onRequestExpand,
}: InternalMapCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const mapLoadedRef = useRef(false);
  const multiMarkersRef = useRef<Map<string, MarkerHandle>>(new Map());
  const portMarkersRef = useRef<Map<string, PortMarkerHandle>>(new Map());
  const singleMarkerRef = useRef<Marker | null>(null);
  const singlePortMarkerRef = useRef<Marker | null>(null);
  const hoveredPortCodeRef = useRef<string | null>(null);
  const activeHoverIdRef = useRef<string | null>(null);
  const selectedIdRef = useRef<string | null>(null);
  const onSelectPinRef = useRef(onSelectPin);
  const onHoverPinRef = useRef(onHoverPin);

  const [localHoveredId, setLocalHoveredId] = useState<string | null>(null);
  const [mapInitError, setMapInitError] = useState(false);

  useEffect(() => {
    onSelectPinRef.current = onSelectPin;
    onHoverPinRef.current = onHoverPin;
  }, [onSelectPin, onHoverPin]);

  const validLocalHoveredId =
    localHoveredId && pins.some((p) => p.id === localHoveredId)
      ? localHoveredId
      : null;
  const activeHoverId = validLocalHoveredId ?? hoveredId ?? null;

  useEffect(() => {
    activeHoverIdRef.current = activeHoverId;
    selectedIdRef.current = selectedId ?? null;
  }, [activeHoverId, selectedId]);

  const updateZoomLabels = useCallback(() => {
    const map = mapRef.current;
    if (!map || mode !== "multi") return;

    const zoom = map.getZoom();
    const showCompanyNames = zoom >= COMPANY_LABEL_MIN_ZOOM;
    const showPortNames = zoom >= PORT_LABEL_MIN_ZOOM;
    const hoveredCompany = activeHoverIdRef.current;
    const selectedCompany = selectedIdRef.current;
    const hoveredPort = hoveredPortCodeRef.current;

    for (const [id, handle] of multiMarkersRef.current.entries()) {
      const isHighlighted = hoveredCompany === id || selectedCompany === id;
      handle.zoomLabel.style.display =
        showCompanyNames && !isHighlighted ? "block" : "none";
    }

    for (const [code, handle] of portMarkersRef.current.entries()) {
      const isPortHovered = hoveredPort === code;
      handle.label.style.display =
        showPortNames && !isPortHovered ? "block" : "none";
      handle.tooltip.style.display = isPortHovered ? "block" : "none";
      handle.root.style.zIndex = isPortHovered ? "35" : "10";
    }
  }, [mode]);

  const updateZoomLabelsRef = useRef(updateZoomLabels);
  useEffect(() => {
    updateZoomLabelsRef.current = updateZoomLabels;
  }, [updateZoomLabels]);

  const initialCenter = useMemo<[number, number]>(() => {
    if (mode === "single" && singlePin) {
      return [singlePin.lng, singlePin.lat];
    }
    if (pins.length > 0) {
      return [pins[0].lng, pins[0].lat];
    }
    return [100.5018, 13.7563];
  }, [mode, pins, singlePin]);

  const pinsBoundsKey = useMemo(() => {
    if (mode === "single" && singlePin) {
      const portPart = nearestPort
        ? `|port:${nearestPort.port.code}:${nearestPort.port.lat.toFixed(5)},${nearestPort.port.lng.toFixed(5)}:${nearestPort.distanceKm.toFixed(1)}`
        : "";
      return `single:${singlePin.lat.toFixed(6)},${singlePin.lng.toFixed(6)}${portPart}`;
    }
    return pins
      .map((p) => `${p.id}:${p.lat.toFixed(5)},${p.lng.toFixed(5)}`)
      .join("|");
  }, [mode, nearestPort, pins, singlePin]);

  const fitAllPins = useCallback(
    (animate: boolean) => {
      const map = mapRef.current;
      if (!map) return;

      if (mode === "single" && singlePin) {
        if (
          nearestPort &&
          nearestPort.distanceKm <= SINGLE_FIT_PORT_MAX_DISTANCE_KM &&
          isValidCoord(nearestPort.port.lat, nearestPort.port.lng)
        ) {
          const samePoint =
            Math.abs(singlePin.lat - nearestPort.port.lat) < 0.0001 &&
            Math.abs(singlePin.lng - nearestPort.port.lng) < 0.0001;
          if (samePoint) {
            if (animate) {
              map.easeTo({
                center: [singlePin.lng, singlePin.lat],
                zoom: 13.5,
                duration: 380,
              });
            } else {
              map.jumpTo({
                center: [singlePin.lng, singlePin.lat],
                zoom: 13.5,
              });
            }
          } else {
            const bounds = new LngLatBounds();
            bounds.extend([singlePin.lng, singlePin.lat]);
            bounds.extend([nearestPort.port.lng, nearestPort.port.lat]);
            map.fitBounds(bounds, {
              padding: 44,
              maxZoom: 13.5,
              duration: animate ? 420 : 0,
            });
          }
        } else if (animate) {
          map.easeTo({
            center: [singlePin.lng, singlePin.lat],
            zoom: 13,
            duration: 380,
          });
        } else {
          map.jumpTo({
            center: [singlePin.lng, singlePin.lat],
            zoom: 13,
          });
        }
        return;
      }

      if (pins.length === 0) return;
      if (pins.length === 1) {
        const only = pins[0];
        if (animate) {
          map.easeTo({ center: [only.lng, only.lat], zoom: 11, duration: 380 });
        } else {
          map.jumpTo({ center: [only.lng, only.lat], zoom: 11 });
        }
        updateZoomLabelsRef.current();
        return;
      }

      const bounds = new LngLatBounds();
      for (const p of pins) {
        bounds.extend([p.lng, p.lat]);
      }
      map.fitBounds(bounds, {
        padding: isFullscreen ? 72 : 40,
        maxZoom: 12,
        duration: animate ? 420 : 0,
      });
      updateZoomLabelsRef.current();
    },
    [isFullscreen, mode, nearestPort, pins, singlePin]
  );

  // Initialize MapLibre instance once per canvas mount (Light cartography only)
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let map: MapLibreMap;
    try {
      if (typeof window !== "undefined") {
        setWorkerUrl(MAPLIBRE_WORKER_URL);
      }
      mapLoadedRef.current = false;
      map = new MapLibreMap({
        container,
        style: LIGHT_MAP_STYLE_URL,
        center: initialCenter,
        zoom: mode === "single" ? 13 : 5,
        minZoom: 1.2,
        renderWorldCopies: false,
        attributionControl: false,
        dragRotate: false,
        pitchWithRotate: false,
      });
    } catch {
      queueMicrotask(() => setMapInitError(true));
      return;
    }

    mapRef.current = map;
    const multiMarkers = multiMarkersRef.current;
    const portMarkers = portMarkersRef.current;

    const handleZoom = () => {
      updateZoomLabelsRef.current();
    };
    const handleLoad = () => {
      mapLoadedRef.current = true;
      updateZoomLabelsRef.current();
    };

    map.on("zoom", handleZoom);
    map.on("zoomend", handleZoom);
    map.on("load", handleLoad);

    const resizeObserver = new ResizeObserver(() => {
      map.resize();
    });
    resizeObserver.observe(container);

    return () => {
      resizeObserver.disconnect();
      map.off("zoom", handleZoom);
      map.off("zoomend", handleZoom);
      map.off("load", handleLoad);
      for (const handle of multiMarkers.values()) {
        handle.marker.remove();
      }
      multiMarkers.clear();
      for (const handle of portMarkers.values()) {
        handle.marker.remove();
      }
      portMarkers.clear();
      if (singleMarkerRef.current) {
        singleMarkerRef.current.remove();
        singleMarkerRef.current = null;
      }
      if (singlePortMarkerRef.current) {
        singlePortMarkerRef.current.remove();
        singlePortMarkerRef.current = null;
      }
      mapLoadedRef.current = false;
      map.remove();
      mapRef.current = null;
    };
    // Intentionally initialize once per mounted canvas; pins, ports, and route sync in dedicated effects
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Synchronize markers for multi (companies + sea ports) or single (company + nearest sea port)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    for (const handle of multiMarkersRef.current.values()) {
      handle.marker.remove();
    }
    multiMarkersRef.current.clear();
    for (const handle of portMarkersRef.current.values()) {
      handle.marker.remove();
    }
    portMarkersRef.current.clear();
    hoveredPortCodeRef.current = null;

    if (singleMarkerRef.current) {
      singleMarkerRef.current.remove();
      singleMarkerRef.current = null;
    }
    if (singlePortMarkerRef.current) {
      singlePortMarkerRef.current.remove();
      singlePortMarkerRef.current = null;
    }

    if (mode === "single" && singlePin) {
      const companyEl = createSingleMarkerDom(singlePin.name);
      singleMarkerRef.current = new Marker({
        element: companyEl,
        anchor: "center",
      })
        .setLngLat([singlePin.lng, singlePin.lat])
        .addTo(map);

      if (
        nearestPort &&
        isValidCoord(nearestPort.port.lat, nearestPort.port.lng)
      ) {
        const portDom = createPortMarkerDom(
          nearestPort.port,
          true,
          () => {
            portDom.tooltip.style.display = "block";
            portDom.root.style.zIndex = "35";
          },
          () => {
            portDom.tooltip.style.display = "none";
            portDom.root.style.zIndex = "18";
          }
        );
        singlePortMarkerRef.current = new Marker({
          element: portDom.root,
          anchor: "center",
        })
          .setLngLat([nearestPort.port.lng, nearestPort.port.lat])
          .addTo(map);
      }
      return;
    }

    // Multi mode: plot sea ports first, then company pins
    for (const port of ports) {
      if (!isValidCoord(port.lat, port.lng)) continue;
      const portDom = createPortMarkerDom(
        port,
        false,
        () => {
          hoveredPortCodeRef.current = port.code;
          updateZoomLabelsRef.current();
        },
        () => {
          if (hoveredPortCodeRef.current === port.code) {
            hoveredPortCodeRef.current = null;
          }
          updateZoomLabelsRef.current();
        }
      );
      const marker = new Marker({ element: portDom.root, anchor: "center" })
        .setLngLat([port.lng, port.lat])
        .addTo(map);
      portMarkersRef.current.set(port.code, {
        marker,
        root: portDom.root,
        label: portDom.label,
        tooltip: portDom.tooltip,
      });
    }

    for (const pin of pins) {
      const { root, dot, zoomLabel, tooltip } = createMultiMarkerDom(
        pin,
        () => onSelectPinRef.current?.(pin.id),
        () => {
          setLocalHoveredId(pin.id);
          onHoverPinRef.current?.(pin.id);
        },
        () => {
          setLocalHoveredId((cur) => (cur === pin.id ? null : cur));
          onHoverPinRef.current?.(null);
        }
      );
      const marker = new Marker({ element: root, anchor: "center" })
        .setLngLat([pin.lng, pin.lat])
        .addTo(map);
      multiMarkersRef.current.set(pin.id, {
        marker,
        root,
        dot,
        zoomLabel,
        tooltip,
        tier: pin.tier,
      });
    }

    updateZoomLabelsRef.current();
  }, [mode, nearestPort, pins, ports, singlePin]);

  // Draw/update dashed GeoJSON route line between company and nearest sea port in single mode
  useEffect(() => {
    const map = mapRef.current;
    if (!map || mode !== "single") return;

    const applyRouteLine = () => {
      const activeMap = mapRef.current;
      if (!activeMap) return;
      try {
        const data = buildPortRouteFeatureCollection(singlePin, nearestPort);
        const existingSource = activeMap.getSource(PORT_ROUTE_SOURCE_ID) as
          | GeoJSONSource
          | undefined;

        if (existingSource) {
          existingSource.setData(data);
          return;
        }

        if (data.features.length === 0) return;

        activeMap.addSource(PORT_ROUTE_SOURCE_ID, {
          type: "geojson",
          data,
        });
        activeMap.addLayer({
          id: PORT_ROUTE_LAYER_ID,
          type: "line",
          source: PORT_ROUTE_SOURCE_ID,
          layout: {
            "line-cap": "round",
            "line-join": "round",
          },
          paint: {
            "line-color": "#4F46E5",
            "line-width": 2,
            "line-dasharray": [3, 2],
            "line-opacity": 0.9,
          },
        });
      } catch {
        // Ignore transient style teardown races on rapid unmount
      }
    };

    if (mapLoadedRef.current || map.isStyleLoaded()) {
      applyRouteLine();
      return;
    }

    map.on("load", applyRouteLine);
    return () => {
      map.off("load", applyRouteLine);
    };
  }, [mode, nearestPort, singlePin]);

  // Fit bounds when pin coordinate set changes
  useEffect(() => {
    fitAllPins(false);
    // Re-fit using stable key only when coordinate set changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pinsBoundsKey, isFullscreen]);

  // Update active hover/selected marker visual ring, rich tooltip, and zoom label visibility
  useEffect(() => {
    if (mode !== "multi") return;
    activeHoverIdRef.current = activeHoverId;
    selectedIdRef.current = selectedId ?? null;

    for (const [id, handle] of multiMarkersRef.current.entries()) {
      const isHovered = activeHoverId === id;
      const isSelected = selectedId === id;
      const isHighlighted = isHovered || isSelected;

      handle.root.style.zIndex = isHovered
        ? "40"
        : isSelected
          ? "30"
          : handle.tier === "thai_verified"
            ? "8"
            : "4";
      handle.dot.style.transform = isHighlighted ? "scale(1.4)" : "scale(1)";
      handle.dot.style.outline = isHighlighted ? "2px solid #0F172A" : "none";
      handle.dot.style.outlineOffset = isHighlighted ? "2px" : "0px";
      handle.tooltip.style.display = isHighlighted ? "block" : "none";
    }

    updateZoomLabels();
  }, [activeHoverId, mode, selectedId, pins, updateZoomLabels]);

  const handleZoomIn = () => {
    mapRef.current?.zoomIn({ duration: 220 });
  };

  const handleZoomOut = () => {
    mapRef.current?.zoomOut({ duration: 220 });
  };

  const googleMapsUrl =
    mode === "single" && singlePin
      ? `https://www.google.com/maps/search/?api=1&query=${singlePin.lat},${singlePin.lng}`
      : null;

  const containerSizeCls = isFullscreen
    ? "w-full h-full"
    : mode === "multi"
      ? "w-full h-[220px] rounded-2xl border border-[#4E4F50]"
      : "w-full h-[180px] rounded-xl border border-[#4E4F50]";

  return (
    <div
      className={`relative overflow-hidden select-none bg-slate-100 ${containerSizeCls} ${
        className ?? ""
      }`}
      onTouchStart={(e) => e.stopPropagation()}
      onTouchMove={(e) => e.stopPropagation()}
    >
      {/* MapLibre Canvas */}
      <div ref={containerRef} className="w-full h-full" />

      {mapInitError && (
        <div className="absolute inset-0 flex items-center justify-center bg-slate-100 text-xs text-slate-600 p-4 text-center">
          Interactive map unavailable in this browser context.
        </div>
      )}

      {/* Top-Left Overlay: Multi mapped count badge OR Single compact attribution */}
      {mode === "multi" && (
        <div className="absolute top-2.5 left-2.5 z-10 flex items-center gap-1.5 pointer-events-auto">
          <span
            className={`inline-flex items-center h-7 px-2.5 rounded-full text-[11px] font-semibold tabular-nums ${BADGE_SURFACE_CLS}`}
          >
            {typeof totalImportersCount === "number" && totalImportersCount > 0
              ? `${pins.length} / ${totalImportersCount} mapped`
              : `${pins.length} mapped`}
          </span>
        </div>
      )}

      {mode === "single" && (
        <div
          className={`absolute top-2 left-2 z-10 inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] leading-none pointer-events-auto ${ATTRIB_SURFACE_CLS}`}
        >
          <a
            href="https://openfreemap.org"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:underline"
          >
            OpenFreeMap
          </a>
          <span>·</span>
          <a
            href="https://www.openstreetmap.org/copyright"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:underline"
          >
            OSM
          </a>
        </div>
      )}

      {/* Top-Right Controls: Zoom +/-, Fit All, Expand */}
      <div className="absolute top-2.5 right-2.5 z-10 flex items-center gap-1.5 pointer-events-auto">
        <div className="inline-flex items-center rounded-lg overflow-hidden">
          <button
            type="button"
            onClick={handleZoomIn}
            title="Zoom in"
            aria-label="Zoom in"
            className={`w-7 h-7 flex items-center justify-center rounded-l-lg transition-colors cursor-pointer ${CONTROL_SURFACE_CLS}`}
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleZoomOut}
            title="Zoom out"
            aria-label="Zoom out"
            className={`w-7 h-7 flex items-center justify-center rounded-r-lg -ml-px transition-colors cursor-pointer ${CONTROL_SURFACE_CLS}`}
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
        </div>

        {mode === "multi" && (
          <button
            type="button"
            onClick={() => fitAllPins(true)}
            title="Fit all pins"
            aria-label="Fit all pins"
            className={`inline-flex items-center gap-1 h-7 px-2 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer ${CONTROL_SURFACE_CLS}`}
          >
            <LocateFixed className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden sm:inline">Fit All</span>
          </button>
        )}

        {mode === "multi" && !isFullscreen && onRequestExpand && (
          <button
            type="button"
            onClick={onRequestExpand}
            title="Expand map"
            aria-label="Expand map"
            className={`w-7 h-7 flex items-center justify-center rounded-lg transition-colors cursor-pointer ${CONTROL_SURFACE_CLS}`}
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* Bottom-Left Overlay: Multi attribution OR Single nearest sea port distance badge */}
      {mode === "multi" && (
        <div
          className={`absolute bottom-2 left-2 z-10 inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] leading-none pointer-events-auto ${ATTRIB_SURFACE_CLS}`}
        >
          <a
            href="https://openfreemap.org"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:underline"
          >
            OpenFreeMap
          </a>
          <span>·</span>
          <a
            href="https://www.openstreetmap.org/copyright"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:underline"
          >
            OSM
          </a>
        </div>
      )}

      {mode === "single" && nearestPort && (
        <div
          title={`${formatPortDistanceKm(nearestPort.distanceKm)} to ${nearestPort.port.name} (${nearestPort.port.code})`}
          className={`absolute bottom-2 left-2 z-10 inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg text-[11px] font-semibold tabular-nums max-w-[calc(100%-175px)] pointer-events-none ${BADGE_SURFACE_CLS}`}
        >
          <Anchor className="w-3 h-3 text-indigo-600 shrink-0" />
          <span className="truncate">
            {formatPortDistanceKm(nearestPort.distanceKm)} to{" "}
            {nearestPort.port.shortName}
          </span>
        </div>
      )}

      {/* Bottom-Right Overlay: Multi Legend OR Single Google Maps Link */}
      {mode === "multi" && (
        <div
          className={`absolute bottom-2 right-2 z-10 inline-flex items-center gap-2 px-2.5 py-1 rounded-full text-[10px] font-semibold pointer-events-none ${BADGE_SURFACE_CLS}`}
        >
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-[#C7F33C] border border-slate-900" />
            <span>Thai Importer</span>
          </span>
          <span className="text-slate-400">·</span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-amber-500 border border-slate-900" />
            <span>General</span>
          </span>
          <span className="text-slate-400">·</span>
          <span className="inline-flex items-center gap-1">
            <Anchor className="w-3 h-3 text-indigo-600 shrink-0" />
            <span>Sea Port</span>
          </span>
        </div>
      )}

      {mode === "single" && googleMapsUrl && (
        <a
          href={googleMapsUrl}
          target="_blank"
          rel="noopener noreferrer"
          className={`absolute bottom-2 right-2 z-10 inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer ${CONTROL_SURFACE_CLS}`}
        >
          <span>Open in Google Maps</span>
          <ExternalLink className="w-3 h-3 shrink-0 text-slate-600" />
        </a>
      )}
    </div>
  );
}

export function ExportLocationMap(props: ExportLocationMapProps) {
  const [isExpanded, setIsExpanded] = useState(false);

  // Capture-phase Escape handler so Esc closes ONLY the fullscreen modal
  useEffect(() => {
    if (!isExpanded) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        setIsExpanded(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown, { capture: true });
    return () =>
      window.removeEventListener("keydown", handleKeyDown, { capture: true });
  }, [isExpanded]);

  const rawMultiPins = props.mode === "multi" ? props.pins : null;
  const rawMultiPorts = props.mode === "multi" ? props.ports ?? null : null;
  const rawSingleLat = props.mode === "single" ? props.pin.lat : null;
  const rawSingleLng = props.mode === "single" ? props.pin.lng : null;
  const rawSingleName = props.mode === "single" ? props.pin.name : "";
  const rawSingleAddress =
    props.mode === "single" ? props.pin.address ?? null : null;
  const rawNearestPort =
    props.mode === "single" ? props.nearestPort ?? null : null;

  const validMultiPins = useMemo(
    () =>
      rawMultiPins
        ? rawMultiPins.filter((p) => isValidCoord(p.lat, p.lng))
        : EMPTY_PINS,
    [rawMultiPins]
  );

  const validMultiPorts = useMemo(
    () =>
      rawMultiPorts
        ? rawMultiPorts.filter((p) => isValidCoord(p.lat, p.lng))
        : EMPTY_PORTS,
    [rawMultiPorts]
  );

  const validSinglePin = useMemo<ExportSingleMapPin | null>(() => {
    if (
      props.mode !== "single" ||
      rawSingleLat === null ||
      rawSingleLng === null ||
      !isValidCoord(rawSingleLat, rawSingleLng)
    ) {
      return null;
    }
    return {
      lat: rawSingleLat,
      lng: rawSingleLng,
      name: rawSingleName,
      address: rawSingleAddress,
    };
  }, [props.mode, rawSingleLat, rawSingleLng, rawSingleName, rawSingleAddress]);

  const validNearestPort = useMemo<NearestSeaPortResult | null>(() => {
    if (
      props.mode !== "single" ||
      !rawNearestPort ||
      !Number.isFinite(rawNearestPort.distanceKm) ||
      !isValidCoord(rawNearestPort.port.lat, rawNearestPort.port.lng)
    ) {
      return null;
    }
    return rawNearestPort;
  }, [props.mode, rawNearestPort]);

  if (props.mode === "single") {
    if (!validSinglePin) return null;
    return (
      <InternalMapCanvas
        mode="single"
        pins={EMPTY_PINS}
        ports={EMPTY_PORTS}
        singlePin={validSinglePin}
        nearestPort={validNearestPort}
        isFullscreen={false}
        className={props.className}
      />
    );
  }

  if (validMultiPins.length === 0) return null;

  const handleFullscreenSelectPin = (id: string) => {
    setIsExpanded(false);
    props.onSelectPin?.(id);
  };

  return (
    <>
      {!isExpanded ? (
        <InternalMapCanvas
          mode="multi"
          pins={validMultiPins}
          ports={validMultiPorts}
          singlePin={null}
          nearestPort={null}
          hoveredId={props.hoveredId}
          selectedId={props.selectedId}
          totalImportersCount={props.totalImportersCount}
          isFullscreen={false}
          className={props.className}
          onSelectPin={props.onSelectPin}
          onHoverPin={props.onHoverPin}
          onRequestExpand={() => setIsExpanded(true)}
        />
      ) : (
        <div
          className={`w-full h-[220px] rounded-2xl border border-[#4E4F50] bg-[#1C1C1D] flex items-center justify-center text-xs text-slate-400 ${
            props.className ?? ""
          }`}
        >
          Map open in expanded view
        </div>
      )}

      {isExpanded &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="fixed inset-0 z-[150] bg-black/75 backdrop-blur-sm flex items-center justify-center p-2 sm:p-3"
            onClick={() => setIsExpanded(false)}
          >
            <div
              className="w-[96vw] h-[94vh] bg-[#252728] border border-[#4E4F50] rounded-2xl overflow-hidden flex flex-col"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between px-4 py-2 border-b border-[#1C1C1D] bg-[#252728] shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  <h3 className="text-sm font-bold text-slate-100 truncate">
                    {props.countryName
                      ? `${props.countryName} — Importer & Sea Port Locations`
                      : "Importer & Sea Port Locations"}
                  </h3>
                  <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[#3A3B3C] border border-[#4E4F50] text-slate-200 tabular-nums shrink-0">
                    {typeof props.totalImportersCount === "number" &&
                    props.totalImportersCount > 0
                      ? `${validMultiPins.length} / ${props.totalImportersCount} mapped`
                      : `${validMultiPins.length} mapped`}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setIsExpanded(false)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#3A3B3C] border border-[#4E4F50] text-xs font-semibold text-slate-200 hover:text-white hover:border-slate-400 transition-colors cursor-pointer shrink-0"
                  aria-label="Close expanded map"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Close</span>
                </button>
              </div>
              <div className="flex-1 min-h-0">
                <InternalMapCanvas
                  mode="multi"
                  pins={validMultiPins}
                  ports={validMultiPorts}
                  singlePin={null}
                  nearestPort={null}
                  hoveredId={props.hoveredId}
                  selectedId={props.selectedId}
                  totalImportersCount={props.totalImportersCount}
                  isFullscreen={true}
                  onSelectPin={handleFullscreenSelectPin}
                  onHoverPin={props.onHoverPin}
                />
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}

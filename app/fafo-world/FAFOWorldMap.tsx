"use client";

import { useEffect, useRef, useState } from "react";
import maplibregl, {
  Map as MapLibreMap,
  Marker,
  Popup,
} from "maplibre-gl";
import { GEAR_DEPLOYMENTS, MEMBER_LOCATIONS } from "./deployments";
import { REPORTED_REPEAT_SHIPMENTS } from "@/lib/fafo-world/static-data";

type MarkerKind = "standard" | "gold-star" | "member";

const MAP_STYLE = "https://demotiles.maplibre.org/style.json";

const LAYERS = [
  { kind: "standard", label: "Standard Gear Deployments", symbol: "\u25C6", color: "#C0C6CC" },
  { kind: "gold-star", label: "Gold Star FAFO", symbol: "\u2605", color: "#D4AF37" },
  { kind: "member", label: "FAFO Member Locations", symbol: "FN", color: "#F87171" },
] as const;

function createMarkerElement(
  kind: MarkerKind,
  label: string,
  repeatCount?: number,
) {
  const layer = LAYERS.find((item) => item.kind === kind)!;
  const marker = document.createElement("button");

  marker.type = "button";
  marker.setAttribute("aria-label", label);
  marker.dataset.axeMapMarker = "true";
  marker.dataset.fafoMarkerKind = kind;

  marker.style.cssText = [
    "width:44px",
    "height:44px",
    "display:grid",
    "place-items:center",
    "cursor:pointer",
    "background:#080808",
    "border-radius:50%",
    "font-weight:900",
    "line-height:1",
    `border:2px solid ${layer.color}`,
    `color:${layer.color}`,
    `box-shadow:0 0 12px ${layer.color}66`,
  ].join(";");

  const emblem = document.createElement("span");
  emblem.setAttribute("aria-hidden", "true");
  emblem.style.fontSize = kind === "member" ? "17px" : "25px";
  emblem.textContent = layer.symbol;
  marker.append(emblem);

  if (repeatCount !== undefined) {
    const badge = document.createElement("span");
    badge.dataset.fafoRepeatBadge = "true";
    badge.setAttribute("aria-hidden", "true");
    badge.style.cssText =
      "position:absolute;top:-9px;right:-14px;padding:4px 7px;border-radius:12px;background:#D4AF37;color:#080808;border:2px solid #080808;font-size:13px;font-weight:900;white-space:nowrap";
    badge.textContent = `\u00D7${repeatCount}`;
    marker.append(badge);
  }

  return marker;
}

function createPopupContent(title: string, location: string, detail: string) {
  const container = document.createElement("div");
  container.style.cssText =
    "min-width:190px;background:#050505;color:#fff;padding:12px;border:1px solid rgba(212,175,55,.45)";

  const heading = document.createElement("div");
  heading.style.cssText =
    "color:#D4AF37;font-size:12px;font-weight:900;text-transform:uppercase";
  heading.textContent = title;

  const place = document.createElement("div");
  place.style.cssText = "margin-top:7px;font-size:14px;font-weight:800";
  place.textContent = location;

  const description = document.createElement("div");
  description.style.cssText =
    "margin-top:6px;color:rgba(255,255,255,.75);font-size:12px;line-height:1.5";
  description.textContent = detail;

  container.append(heading, place, description);
  return container;
}

export default function FAFOWorldMap() {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const markersRef = useRef<{ kind: MarkerKind; marker: Marker }[]>([]);

  const [mapUnavailable, setMapUnavailable] = useState(false);
  const [visible, setVisible] = useState({
    standard: true,
    "gold-star": true,
    member: true,
    repeat: true,
  });

  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    let map: MapLibreMap;

    try {
      map = new maplibregl.Map({
        container: mapContainerRef.current,
        style: MAP_STYLE,
        center: [-103, 49],
        zoom: 2.7,
        minZoom: 1.5,
        maxZoom: 16,
      });
    } catch {
      queueMicrotask(() => setMapUnavailable(true));
      return;
    }

    mapRef.current = map;

    const handleMapError = () => setMapUnavailable(true);
    const handleMapLoad = () => setMapUnavailable(false);

    map.on("error", handleMapError);
    map.on("load", handleMapLoad);
    map.addControl(new maplibregl.NavigationControl({
      showCompass: true,
      showZoom: true,
      visualizePitch: true,
    }), "top-right");
    map.addControl(new maplibregl.FullscreenControl(), "top-right");

    const locationCounts = new Map<string, number>();

    function addMarker(
      kind: MarkerKind,
      longitude: number,
      latitude: number,
      location: string,
      title: string,
      detail: string,
      repeatCount?: number,
    ) {
      const index = locationCounts.get(location) ?? 0;
      locationCounts.set(location, index + 1);

      const element = createMarkerElement(
        kind,
        `${title}, ${location}. ${detail}`,
        repeatCount,
      );

      const popup = new Popup({
        offset: 24,
        closeButton: true,
        closeOnClick: true,
        className: "fafo-world-popup",
      }).setDOMContent(createPopupContent(title, location, detail));

      const marker = new Marker({
        element,
        anchor: "center",
        offset: [index * 58, 0],
      })
        .setLngLat([longitude, latitude])
        .setPopup(popup)
        .addTo(map);

      markersRef.current.push({ kind, marker });
    }

    GEAR_DEPLOYMENTS.forEach((deployment) => {
      const gold = deployment.markerType === "gold-star-fafo";
      const repeat = REPORTED_REPEAT_SHIPMENTS[deployment.id];

      const detail = gold
        ? "Verified custom gear deployment."
        : "Verified FAFO Nation gear deployment.";

      const recognition = repeat
        ? ` Owner-confirmed: ${repeat.shipmentCount} shipments to the same supporter. Individual shipment records await reconciliation.`
        : "";

      addMarker(
        gold ? "gold-star" : "standard",
        deployment.longitude,
        deployment.latitude,
        `${deployment.city}, ${deployment.region}, ${deployment.country}`,
        deployment.publicLabel,
        detail + recognition,
        repeat?.shipmentCount,
      );
    });

    MEMBER_LOCATIONS.forEach((member) => {
      addMarker(
        "member",
        member.longitude,
        member.latitude,
        `${member.city}, ${member.region}, ${member.country}`,
        member.publicLabel,
        member.role,
      );
    });

    return () => {
      markersRef.current.forEach(({ marker }) => marker.remove());
      markersRef.current = [];
      map.off("error", handleMapError);
      map.off("load", handleMapLoad);
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    markersRef.current.forEach(({ kind, marker }) => {
      const element = marker.getElement();
      element.style.display = visible[kind] ? "grid" : "none";

      if (!visible[kind]) marker.getPopup()?.remove();

      const badge = element.querySelector<HTMLElement>("[data-fafo-repeat-badge]");
      if (badge) badge.style.display = visible.repeat ? "" : "none";
    });
  }, [visible]);

  return (
    <>
      <fieldset
        data-fafo-map-filters="v1"
        className="mb-4 flex flex-wrap gap-3 border border-white/15 bg-black p-4"
      >
        <legend className="px-2 text-xs font-black uppercase tracking-wider text-[#D4AF37]">
          Map Layers
        </legend>

        {LAYERS.map(({ kind, label, symbol, color }) => (
          <label key={kind} className="flex cursor-pointer items-center gap-2 border border-white/15 px-3 py-2 text-sm text-white">
            <input
              type="checkbox"
              checked={visible[kind]}
              onChange={(event) => {
                const checked = event.currentTarget.checked;
                setVisible((previous) => ({ ...previous, [kind]: checked }));
              }}
              className="accent-[#D4AF37]"
            />
            <span aria-hidden="true" style={{ color }}>{symbol}</span>
            {label}
          </label>
        ))}

        <label className="flex cursor-pointer items-center gap-2 border border-white/15 px-3 py-2 text-sm text-white">
          <input
            type="checkbox"
            checked={visible.repeat}
            onChange={(event) => {
              const checked = event.currentTarget.checked;
              setVisible((previous) => ({ ...previous, repeat: checked }));
            }}
            className="accent-[#D4AF37]"
          />
          <span aria-hidden="true" className="font-black text-[#D4AF37]">{"\u00D7"}</span>
          Repeat Shipment Badges
        </label>
      </fieldset>

      <div className="relative overflow-hidden border border-[#D4AF37]/35 bg-black shadow-[0_0_30px_rgba(212,175,55,0.12)]">
        <div
          ref={mapContainerRef}
          aria-label="Interactive FAFO World map"
          className="h-[62dvh] min-h-[440px] w-full lg:h-[70dvh]"
        />

        {mapUnavailable && (
          <div role="status" className="absolute inset-x-4 top-4 z-20 border border-red-600/60 bg-black/95 px-4 py-3 text-sm font-bold text-white">
            The interactive map is temporarily unavailable. The public deployment summary remains available below.
          </div>
        )}
      </div>

      <section aria-labelledby="public-map-locations" className="mt-6 border border-white/15 bg-white/[0.02] p-5 sm:p-7">
        <h3 id="public-map-locations" className="text-sm font-black uppercase tracking-[0.18em] text-[#F1D36A]">
          Public Map Locations
        </h3>

        <p className="mt-3 text-sm leading-7 text-white/65">
          City-level locations only. Repeat shipment recognition is separate from merchandise classification and verified deployment totals.
        </p>

        <ul className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {GEAR_DEPLOYMENTS.filter((deployment) =>
            visible[deployment.markerType === "gold-star-fafo" ? "gold-star" : "standard"]
          ).map((deployment) => {
            const repeat = REPORTED_REPEAT_SHIPMENTS[deployment.id];

            return (
              <li key={deployment.id} className="border border-white/10 px-4 py-3 text-sm leading-6 text-white/75">
                <strong className="block text-white">{deployment.publicLabel}</strong>
                {deployment.city}, {deployment.region}, {deployment.country}

                {visible.repeat && repeat && (
                  <div className="mt-2 text-xs font-bold text-[#D4AF37]">
                    {repeat.shipmentCount} shipments to the same supporter — owner-confirmed
                  </div>
                )}
              </li>
            );
          })}

          {visible.member && MEMBER_LOCATIONS.map((member) => (
            <li key={member.id} className="border border-white/10 px-4 py-3 text-sm leading-6 text-white/75">
              <strong className="block text-white">{member.publicLabel}</strong>
              {member.city}, {member.region}, {member.country}
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
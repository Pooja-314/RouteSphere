'use client';
import { CircleMarker, MapContainer, Polyline, TileLayer, Tooltip, useMap } from 'react-leaflet';
import { useEffect } from 'react';

export interface MapMarker { id: string; lat: number; lng: number; label: string; color?: string; radius?: number }
export interface MapLine { id: string; positions: [number, number][]; color?: string; dashed?: boolean }

function FitBounds({ points }: { points: [number, number][] }) {
  const map = useMap();
  const key = JSON.stringify(points);
  useEffect(() => {
    if (points.length > 1) map.fitBounds(points, { padding: [30, 30], maxZoom: 15, animate: false });
    else if (points.length === 1) map.setView(points[0], 14, { animate: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, map]); // animations off: an in-flight zoom after unmount throws inside Leaflet
  return null;
}

/** OpenStreetMap tiles via Leaflet (free). Routes drawn here are simulated estimates. */
export default function FleetMap({ markers = [], lines = [], height = 420 }: { markers?: MapMarker[]; lines?: MapLine[]; height?: number }) {
  const points: [number, number][] = [...markers.map((m) => [m.lat, m.lng] as [number, number]), ...lines.flatMap((l) => l.positions)];
  return (
    <div style={{ height }} role="region" aria-label="Map">
      <MapContainer center={[30.7333, 76.7794]} zoom={12} style={{ height: '100%', width: '100%' }} scrollWheelZoom={false} zoomAnimation={false} fadeAnimation={false} markerZoomAnimation={false}>
        <TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
        {lines.map((l) => <Polyline key={l.id} positions={l.positions} pathOptions={{ color: l.color ?? '#2f6fed', weight: 4, opacity: 0.8, dashArray: l.dashed ? '6 8' : undefined }} />)}
        {markers.map((m) => (
          <CircleMarker key={m.id} center={[m.lat, m.lng]} radius={m.radius ?? 8} pathOptions={{ color: '#fff', weight: 2, fillColor: m.color ?? '#2f6fed', fillOpacity: 1 }}>
            <Tooltip>{m.label}</Tooltip>
          </CircleMarker>
        ))}
        <FitBounds points={points} />
      </MapContainer>
    </div>
  );
}

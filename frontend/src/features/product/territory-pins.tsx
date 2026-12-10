import { useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { LngLatBounds, Marker, type Map as MapLibreMap } from 'maplibre-gl';
import { usesCloudflareSession } from '@/config/env';
import {
  confirmedLinkCenter,
  useSpatialLinks,
} from '@/features/bagua-master/components/spatial-links';
import { personQuery, predioQuery } from './territory-data';
import { limaToday } from '@/features/operacion/tipos';

type Point = [number, number];

export function TerritoryPins({
  map,
  visible,
  predio,
  person,
}: {
  map: MapLibreMap | null;
  visible: boolean;
  predio: string;
  person: string;
}) {
  const record = useQuery(predioQuery(predio));
  const links = useSpatialLinks(usesCloudflareSession ? '' : predio);
  const related = useQuery(personQuery(person));
  const today = limaToday();
  const linksAtDate = [
    ...(related.data?.vinculos ?? []),
    ...(related.data?.unidades ?? []).filter((link) => link.unidad_activa),
  ].filter(
    (link) =>
      !link.archivado &&
      link.desde.slice(0, 10) <= today &&
      (!link.hasta || link.hasta.slice(0, 10) >= today),
  );
  const linkedPoints = new Map(
    linksAtDate.flatMap((link) =>
      link.ubicacion ? [[link.predio_id, link.ubicacion.coordinates] as const] : [],
    ),
  );
  const property = record.data?.predio;
  const point =
    property?.estado_ubicacion === 'conflictiva'
      ? null
      : (property?.ubicacion?.coordinates ?? confirmedLinkCenter(links.data?.items));
  const coordinates = predio ? (point ? [point] : []) : [...linkedPoints.values()];
  const encoded = JSON.stringify(coordinates);
  const focused = useRef<{ map: MapLibreMap; key: string } | null>(null);
  useEffect(() => {
    if (!map) return;
    const points = JSON.parse(encoded) as Point[];
    if (!points.length) {
      focused.current = null;
      return;
    }
    const markers = points.map((position) => {
      const element = document.createElement('div');
      element.className = 'bm-predio-marker';
      element.setAttribute('aria-hidden', 'true');
      return new Marker({ element }).setLngLat(position).addTo(map);
    });
    return () => markers.forEach((marker) => marker.remove());
  }, [map, encoded]);
  useEffect(() => {
    if (!map || !visible) return;
    const points = JSON.parse(encoded) as Point[];
    const key = `${predio}|${person}|${encoded}`;
    if (!points.length || (focused.current?.map === map && focused.current.key === key)) return;
    focused.current = { map, key };
    map.resize();
    if (points.length === 1) {
      map.easeTo({ center: points[0]!, zoom: 17.8, padding: 0, duration: 650 });
    } else {
      const bounds = points
        .slice(1)
        .reduce((box, p) => box.extend(p), new LngLatBounds(points[0]!, points[0]!));
      map.fitBounds(bounds, { padding: 76, maxZoom: 17.8, duration: 650 });
    }
  }, [map, encoded, visible, person, predio]);
  const unlocated =
    !coordinates.length &&
    ((record.isSuccess && (usesCloudflareSession || links.isSuccess)) || related.isSuccess);
  return visible && unlocated ? (
    <p className="tr-map-location" role="status">
      {predio
        ? 'Predio sin ubicación disponible'
        : 'Sin predios vinculados con ubicación disponible'}
    </p>
  ) : null;
}

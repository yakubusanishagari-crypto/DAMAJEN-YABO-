import L from 'leaflet';

export type MapBaseLayerId = 'hybrid' | 'satellite' | 'street' | 'topo';

export interface MapLayerOption {
  id: MapBaseLayerId;
  label: string;
  shortLabel: string;
  description: string;
  attribution: string;
}

export const MAP_LAYER_OPTIONS: MapLayerOption[] = [
  {
    id: 'hybrid',
    label: 'Satellite + Roads',
    shortLabel: 'Hybrid',
    description: 'Real aerial imagery with Yabo & Shagari road & village labels',
    attribution: 'Imagery &copy; Esri, Maxar, Earthstar Geographics',
  },
  {
    id: 'satellite',
    label: 'Pure Satellite',
    shortLabel: 'Satellite',
    description: 'High-resolution aerial rooftop & terrain imagery',
    attribution: 'Imagery &copy; Esri, Maxar, Earthstar Geographics',
  },
  {
    id: 'street',
    label: 'Street Map',
    shortLabel: 'Street',
    description: 'OpenStreetMap roads, boundaries & landmarks',
    attribution:
      (import.meta.env.VITE_MAP_TILE_ATTRIBUTION as string | undefined)?.trim() ||
      '&copy; OpenStreetMap contributors',
  },
  {
    id: 'topo',
    label: 'Topographic',
    shortLabel: 'Terrain',
    description: 'Elevation & regional terrain reference map',
    attribution: 'Tiles &copy; Esri &mdash; Esri, DeLorme, NAVTEQ',
  },
];

export function attachBaseTileLayers(
  layerGroup: L.LayerGroup,
  layerId: MapBaseLayerId,
  callbacks?: { onTileError?: () => void; onTileLoad?: () => void }
): void {
  layerGroup.clearLayers();

  const customStreetUrl = (import.meta.env.VITE_MAP_TILE_URL as string | undefined)?.trim();
  const streetUrl = customStreetUrl || 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
  const streetAttribution =
    (import.meta.env.VITE_MAP_TILE_ATTRIBUTION as string | undefined)?.trim() ||
    '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors';

  const wireEvents = (tl: L.TileLayer) => {
    if (callbacks?.onTileError) tl.on('tileerror', callbacks.onTileError);
    if (callbacks?.onTileLoad) tl.on('tileload', callbacks.onTileLoad);
    return tl;
  };

  if (layerId === 'hybrid' || layerId === 'satellite') {
    const imagery = wireEvents(
      L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        {
          attribution: 'Imagery &copy; Esri, Maxar, Earthstar Geographics',
          maxZoom: 19,
          minZoom: 5,
        }
      )
    );
    imagery.addTo(layerGroup);

    if (layerId === 'hybrid') {
      const roads = L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}',
        {
          maxZoom: 19,
          minZoom: 5,
          opacity: 0.78,
        }
      );
      const labels = L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
        {
          maxZoom: 19,
          minZoom: 5,
          opacity: 0.92,
        }
      );
      roads.addTo(layerGroup);
      labels.addTo(layerGroup);
    }
    return;
  }

  if (layerId === 'topo') {
    const topo = wireEvents(
      L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
        {
          attribution: 'Tiles &copy; Esri',
          maxZoom: 19,
          minZoom: 5,
        }
      )
    );
    topo.addTo(layerGroup);
    return;
  }

  const street = wireEvents(
    L.tileLayer(streetUrl, {
      attribution: streetAttribution,
      maxZoom: 19,
      minZoom: 5,
    })
  );
  street.addTo(layerGroup);
}

export function extractAccuracyFromSource(source?: string | null): number | null {
  if (!source) return null;
  const match = source.match(/(?:±|\+\/-|accuracy=)\s*([\d.]+)\s*m/i);
  if (!match) return null;
  const num = Number(match[1]);
  return Number.isFinite(num) && num >= 0 ? num : null;
}

export function buildGoogleMapsLink(latitude: number, longitude: number): string {
  return `https://www.google.com/maps?q=${encodeURIComponent(`${latitude},${longitude}`)}`;
}

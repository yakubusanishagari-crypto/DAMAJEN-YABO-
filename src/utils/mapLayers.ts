import L from 'leaflet';

export type MapBaseLayerId =
  | 'hybrid'
  | 'satellite'
  | 'street'
  | 'terrain'
  | 'topo'
  | 'dark_gis'
  | 'light_gis';

export interface MapLayerOption {
  id: MapBaseLayerId;
  label: string;
  shortLabel: string;
  description: string;
  attribution: string;
  isDarkSurface?: boolean;
  previewPalette: {
    base: string;
    secondary: string;
    roads: string;
    water: string;
    text: string;
  };
}

export const MAP_LAYER_OPTIONS: MapLayerOption[] = [
  {
    id: 'hybrid',
    label: 'Hybrid Satellite + Roads',
    shortLabel: 'Hybrid',
    description: 'Esri aerial imagery overlaid with roads, wards & village labels',
    attribution: 'Imagery &copy; Esri, Maxar, Earthstar Geographics',
    isDarkSurface: true,
    previewPalette: {
      base: '#2D4A36',
      secondary: '#4C6444',
      roads: '#F6E08D',
      water: '#1F4B6E',
      text: '#FFFFFF',
    },
  },
  {
    id: 'satellite',
    label: 'Satellite Imagery',
    shortLabel: 'Satellite',
    description: 'Pure high-resolution overhead aerial photography',
    attribution: 'Imagery &copy; Esri, Maxar, Earthstar Geographics',
    isDarkSurface: true,
    previewPalette: {
      base: '#31452C',
      secondary: '#5E6E47',
      roads: '#8B8970',
      water: '#22455D',
      text: '#FFFFFF',
    },
  },
  {
    id: 'street',
    label: 'Standard Streets',
    shortLabel: 'Streets',
    description: 'OpenStreetMap streets, paths, schools & public buildings',
    attribution:
      (import.meta.env.VITE_MAP_TILE_ATTRIBUTION as string | undefined)?.trim() ||
      '&copy; OpenStreetMap contributors',
    previewPalette: {
      base: '#EFECE4',
      secondary: '#DCEAD5',
      roads: '#F5B841',
      water: '#9BD3EC',
      text: '#1E293B',
    },
  },
  {
    id: 'terrain',
    label: 'Terrain Relief',
    shortLabel: 'Terrain',
    description: 'Shaded elevation relief with roads and settlement boundaries',
    attribution: 'Tiles &copy; Esri World Shaded Relief',
    previewPalette: {
      base: '#D9DFCF',
      secondary: '#B8C7AE',
      roads: '#9C8A6D',
      water: '#8CBEDB',
      text: '#1F2937',
    },
  },
  {
    id: 'topo',
    label: 'Topographic',
    shortLabel: 'Topo',
    description: 'Regional contour lines, hydrography & elevation reference map',
    attribution: 'Tiles &copy; Esri, DeLorme, NAVTEQ',
    previewPalette: {
      base: '#E7E4D8',
      secondary: '#C9D9BA',
      roads: '#B97848',
      water: '#7DBAE0',
      text: '#1F2937',
    },
  },
  {
    id: 'dark_gis',
    label: 'Dark GIS',
    shortLabel: 'Dark GIS',
    description: 'High-contrast CARTO dark command canvas for field telemetry',
    attribution: '&copy; OpenStreetMap contributors &copy; CARTO',
    isDarkSurface: true,
    previewPalette: {
      base: '#12191F',
      secondary: '#1D2933',
      roads: '#3A4E5E',
      water: '#0A1016',
      text: '#E2E8F0',
    },
  },
  {
    id: 'light_gis',
    label: 'Light GIS',
    shortLabel: 'Light GIS',
    description: 'Clean minimal CARTO Positron base for boundary & density analysis',
    attribution: '&copy; OpenStreetMap contributors &copy; CARTO',
    previewPalette: {
      base: '#F5F6F7',
      secondary: '#E7EAED',
      roads: '#CFD5DC',
      water: '#CDE2F0',
      text: '#334155',
    },
  },
];

export interface TileLayerCallbacks {
  onTileStart?: () => void;
  onTileLoad?: () => void;
  onTileError?: () => void;
}

export function attachBaseTileLayers(
  layerGroup: L.LayerGroup,
  layerId: MapBaseLayerId,
  callbacks?: TileLayerCallbacks
): void {
  layerGroup.clearLayers();

  const customStreetUrl = (import.meta.env.VITE_MAP_TILE_URL as string | undefined)?.trim();
  const streetUrl = customStreetUrl || 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
  const streetAttribution =
    (import.meta.env.VITE_MAP_TILE_ATTRIBUTION as string | undefined)?.trim() ||
    '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors';

  const baseTileOpts: L.TileLayerOptions = {
    maxZoom: 19,
    minZoom: 5,
    keepBuffer: 4,
    updateWhenIdle: true,
    updateWhenZooming: false,
    crossOrigin: 'anonymous',
  };

  const wireEvents = (tl: L.TileLayer) => {
    if (callbacks?.onTileStart) tl.on('loading', callbacks.onTileStart);
    if (callbacks?.onTileLoad) tl.on('load', callbacks.onTileLoad);
    if (callbacks?.onTileError) tl.on('tileerror', callbacks.onTileError);
    return tl;
  };

  if (layerId === 'hybrid' || layerId === 'satellite') {
    const imagery = wireEvents(
      L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        {
          ...baseTileOpts,
          attribution: 'Imagery &copy; Esri, Maxar, Earthstar Geographics',
        }
      )
    );
    imagery.addTo(layerGroup);

    if (layerId === 'hybrid') {
      const roads = L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}',
        {
          ...baseTileOpts,
          opacity: 0.82,
        }
      );
      const labels = L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
        {
          ...baseTileOpts,
          opacity: 0.94,
        }
      );
      roads.addTo(layerGroup);
      labels.addTo(layerGroup);
    }
    return;
  }

  if (layerId === 'terrain') {
    const shaded = wireEvents(
      L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Shaded_Relief/MapServer/tile/{z}/{y}/{x}',
        {
          ...baseTileOpts,
          maxNativeZoom: 13,
          attribution: 'Tiles &copy; Esri World Shaded Relief',
        }
      )
    );
    const roads = L.tileLayer(
      'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}',
      {
        ...baseTileOpts,
        opacity: 0.72,
      }
    );
    const labels = L.tileLayer(
      'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
      {
        ...baseTileOpts,
        opacity: 0.88,
      }
    );
    shaded.addTo(layerGroup);
    roads.addTo(layerGroup);
    labels.addTo(layerGroup);
    return;
  }

  if (layerId === 'topo') {
    const topo = wireEvents(
      L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
        {
          ...baseTileOpts,
          attribution: 'Tiles &copy; Esri, DeLorme, NAVTEQ',
        }
      )
    );
    topo.addTo(layerGroup);
    return;
  }

  if (layerId === 'dark_gis') {
    const dark = wireEvents(
      L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
        ...baseTileOpts,
        subdomains: 'abcd',
        attribution:
          '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions" target="_blank" rel="noopener noreferrer">CARTO</a>',
      })
    );
    dark.addTo(layerGroup);
    return;
  }

  if (layerId === 'light_gis') {
    const light = wireEvents(
      L.tileLayer('https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png', {
        ...baseTileOpts,
        subdomains: 'abcd',
        attribution:
          '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions" target="_blank" rel="noopener noreferrer">CARTO</a>',
      })
    );
    light.addTo(layerGroup);
    return;
  }

  const street = wireEvents(
    L.tileLayer(streetUrl, {
      ...baseTileOpts,
      attribution: streetAttribution,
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

export function haversineDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

export function calculateBearingDegrees(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const toDeg = (rad: number) => (rad * 180) / Math.PI;
  const phi1 = toRad(lat1);
  const phi2 = toRad(lat2);
  const dLambda = toRad(lng2 - lng1);
  const y = Math.sin(dLambda) * Math.cos(phi2);
  const x =
    Math.cos(phi1) * Math.sin(phi2) -
    Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLambda);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

export function formatDistance(meters: number): string {
  if (!Number.isFinite(meters) || meters < 0) return '0 m';
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(2)} km`;
}

export function formatCoordinateDms(value: number, isLat: boolean): string {
  const abs = Math.abs(value);
  const deg = Math.floor(abs);
  const minFloat = (abs - deg) * 60;
  const min = Math.floor(minFloat);
  const sec = ((minFloat - min) * 60).toFixed(1);
  const hemi = isLat ? (value >= 0 ? 'N' : 'S') : value >= 0 ? 'E' : 'W';
  return `${deg}°${String(min).padStart(2, '0')}'${sec.padStart(4, '0')}"${hemi}`;
}

/**
 * Andrew's monotone chain convex hull strictly enclosing existing database coordinates.
 * Used ONLY to draw observed spatial point envelopes when official shapefile polygons are absent.
 */
export function computeConvexHull(points: Array<[number, number]>): Array<[number, number]> {
  if (points.length < 3) return points;
  const sorted = points
    .slice()
    .sort((a, b) => (a[1] === b[1] ? a[0] - b[0] : a[1] - b[1]));

  const cross = (o: [number, number], a: [number, number], b: [number, number]) =>
    (a[1] - o[1]) * (b[0] - o[0]) - (a[0] - o[0]) * (b[1] - o[1]);

  const lower: Array<[number, number]> = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }

  const upper: Array<[number, number]> = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }

  lower.pop();
  upper.pop();
  return [...lower, ...upper];
}

import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { MarkerClusterGroup } from 'leaflet.markercluster';
import 'leaflet.markercluster/dist/MarkerCluster.Default.css';
import {
  AlertTriangle,
  BarChart3,
  Camera,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Compass,
  Crosshair,
  Download,
  Filter,
  Layers,
  List,
  Lock,
  Map as MapIcon,
  MapPin,
  MapPinOff,
  Maximize2,
  Minimize2,
  Minus,
  Navigation,
  Plus,
  Radio,
  RefreshCw,
  RotateCcw,
  Ruler,
  Search,
  SlidersHorizontal,
  UserCheck,
  X,
} from 'lucide-react';
import { adminFetch } from '../utils/adminAuth';
import {
  MAP_LAYER_OPTIONS,
  attachBaseTileLayers,
  calculateBearingDegrees,
  computeConvexHull,
  extractAccuracyFromSource,
  formatDistance,
  haversineDistanceMeters,
  type MapBaseLayerId,
} from '../utils/mapLayers';
import { exportMapSnapshotPng } from '../utils/mapSnapshotExport';
import { MapLayerSelector } from './gis/MapLayerSelector';
import { PollingUnitDetailPanel } from './gis/PollingUnitDetailPanel';
import { GisCoverageAnalysisPanel } from './gis/GisCoverageAnalysisPanel';
import type {
  GisOverlayState,
  MapDataResponse,
  MapIndicatorStatus,
  MapStats,
  PollingUnitMapItem,
} from './gis/types';

export type { MapIndicatorStatus, PollingUnitMapItem };

interface Props {
  mode?: 'admin' | 'public';
  canEditCoordinates?: boolean;
  onOpenGpsEnrollment?: () => void;
  currentLang?: string;
  translations?: Record<string, unknown>;
}

const DEFAULT_MAP_CENTER: [number, number] = [12.66, 4.96];
const DEFAULT_MAP_ZOOM = 10;
const PAGE_SIZE = 25;

const MARKER_META: Record<
  MapIndicatorStatus,
  { label: string; color: string; ring: string; bgClass: string; textClass: string; borderClass: string }
> = {
  CRITICAL_INCIDENT: {
    label: 'Critical Incident',
    color: '#DC2626',
    ring: '#FECACA',
    bgClass: 'bg-rose-50',
    textClass: 'text-rose-800',
    borderClass: 'border-rose-300',
  },
  SUBMITTED_REPORT: {
    label: 'Report Submitted',
    color: '#0284C7',
    ring: '#BAE6FD',
    bgClass: 'bg-sky-50',
    textClass: 'text-sky-800',
    borderClass: 'border-sky-300',
  },
  ACTIVE_AGENT: {
    label: 'Active Agent',
    color: '#059669',
    ring: '#A7F3D0',
    bgClass: 'bg-emerald-50',
    textClass: 'text-emerald-800',
    borderClass: 'border-emerald-300',
  },
  PENDING_AGENT: {
    label: 'Pending Agent',
    color: '#D97706',
    ring: '#FDE68A',
    bgClass: 'bg-amber-50',
    textClass: 'text-amber-800',
    borderClass: 'border-amber-300',
  },
  REPORT_PENDING: {
    label: 'Report Pending',
    color: '#EA580C',
    ring: '#FED7AA',
    bgClass: 'bg-orange-50',
    textClass: 'text-orange-800',
    borderClass: 'border-orange-300',
  },
  MISSING_AGENT: {
    label: 'Unassigned / Missing',
    color: '#64748B',
    ring: '#CBD5E1',
    bgClass: 'bg-stone-100',
    textClass: 'text-stone-700',
    borderClass: 'border-stone-300',
  },
};

function escapeHtml(raw: string | number | null | undefined): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function resolveGpsVisualColor(pu: PollingUnitMapItem): string {
  if (pu.indicatorStatus === 'CRITICAL_INCIDENT') return '#DC2626';
  if (!pu.coordinateVerified) return '#D97706';
  if (pu.indicatorStatus === 'ACTIVE_AGENT') return '#059669';
  if (pu.indicatorStatus === 'SUBMITTED_REPORT') return '#047857';
  return MARKER_META[pu.indicatorStatus].color;
}

function buildMarkerIcon(
  pu: PollingUnitMapItem,
  isSelected: boolean,
  isMeasured: boolean
): L.DivIcon {
  const status = pu.indicatorStatus;
  const isVerified = pu.coordinateVerified;
  const fillColor = resolveGpsVisualColor(pu);
  const size = isSelected ? 40 : 30;

  const pendingHalo = !isVerified
    ? `<circle cx="18" cy="18" r="16" fill="none" stroke="#F59E0B" stroke-width="2.1" stroke-dasharray="3.2 2.4" opacity="0.96"></circle>`
    : '';
  const criticalRing =
    status === 'CRITICAL_INCIDENT'
      ? `<circle cx="18" cy="18" r="16.8" fill="#DC2626" opacity="0.28"></circle><circle cx="18" cy="18" r="15.5" fill="none" stroke="#DC2626" stroke-width="1.6"></circle>`
      : '';
  const measureRing = isMeasured
    ? `<circle cx="18" cy="18" r="16.8" fill="none" stroke="#D4AF37" stroke-width="2.5"></circle>`
    : '';

  const gpsCornerBadge = isVerified
    ? `<circle cx="28" cy="8" r="4.6" fill="#059669" stroke="#ffffff" stroke-width="1.5"></circle><path d="M26.1 8l1.3 1.3 2.5-2.5" stroke="#fff" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`
    : `<circle cx="28" cy="8" r="4.6" fill="#D97706" stroke="#ffffff" stroke-width="1.5"></circle><circle cx="28" cy="8" r="1.5" fill="#fff"/>`;

  const innerSymbol =
    status === 'CRITICAL_INCIDENT'
      ? `<path d="M18 11v7M18 22h.01" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/>`
      : status === 'ACTIVE_AGENT'
        ? `<circle cx="18" cy="15.5" r="2.6" fill="#fff"/><path d="M13.8 22.2c.6-2 2.2-3 4.2-3s3.6 1 4.2 3" stroke="#fff" stroke-width="1.9" stroke-linecap="round" fill="none"/>`
        : status === 'SUBMITTED_REPORT'
          ? `<path d="M13 18l3.2 3.2L23 14.5" stroke="#fff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`
          : status === 'PENDING_AGENT'
            ? `<circle cx="18" cy="18" r="3.5" fill="none" stroke="#fff" stroke-width="2.2"/>`
            : `<circle cx="18" cy="18" r="3.2" fill="#fff"/>`;

  const html = `
    <div style="width:${size}px;height:${size}px;display:flex;align-items:center;justify-content:center;filter:drop-shadow(0 2px 6px rgba(9,41,31,0.55));">
      <svg width="${size}" height="${size}" viewBox="0 0 36 36" xmlns="http://www.w3.org/2000/svg">
        ${criticalRing}
        ${pendingHalo}
        ${measureRing}
        <circle cx="18" cy="18" r="${isSelected ? 12.5 : 11}" fill="${fillColor}" stroke="${isSelected ? '#D4AF37' : '#ffffff'}" stroke-width="${isSelected ? 3.2 : 2.2}"></circle>
        ${innerSymbol}
        ${gpsCornerBadge}
      </svg>
    </div>
  `;

  return L.divIcon({
    html,
    className: 'pu-map-custom-marker',
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    popupAnchor: [0, -size / 2],
  });
}

function isPlottableVerifiedUnit(
  pu: PollingUnitMapItem
): pu is PollingUnitMapItem & { latitude: number; longitude: number; coordinateVerified: true } {
  return (
    pu.coordinateVerified === true &&
    typeof pu.latitude === 'number' &&
    typeof pu.longitude === 'number' &&
    Number.isFinite(pu.latitude) &&
    Number.isFinite(pu.longitude)
  );
}

function isPlottableAnyUnit(
  pu: PollingUnitMapItem
): pu is PollingUnitMapItem & { latitude: number; longitude: number } {
  return (
    pu.hasCoordinates === true &&
    typeof pu.latitude === 'number' &&
    typeof pu.longitude === 'number' &&
    Number.isFinite(pu.latitude) &&
    Number.isFinite(pu.longitude)
  );
}

export const PollingUnitInteractiveMap: React.FC<Props> = ({
  mode = 'public',
  canEditCoordinates,
  onOpenGpsEnrollment,
}) => {
  const isAdminMode = mode === 'admin';
  const allowCoordEdit = isAdminMode && canEditCoordinates !== false;

  const [data, setData] = useState<MapDataResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [autoSyncEnabled, setAutoSyncEnabled] = useState<boolean>(isAdminMode);

  // Layer & Overlays
  const [baseLayer, setBaseLayer] = useState<MapBaseLayerId>(isAdminMode ? 'hybrid' : 'street');
  const [showLayerPanel, setShowLayerPanel] = useState(false);
  const [overlays, setOverlays] = useState<GisOverlayState>({
    densityHeatmap: false,
    gpsCoverageRings: true,
    wardSpatialHulls: false,
    lgaSpatialHulls: false,
    showCompass: true,
  });

  // UI Panels & Mobile-First Expandables
  const [isMapFullscreen, setIsMapFullscreen] = useState(false);
  const [showMobileStats, setShowMobileStats] = useState(false);
  const [showFilterDrawer, setShowFilterDrawer] = useState(false);
  const [showCoverageModal, setShowCoverageModal] = useState(false);
  const [showMobileSheet, setShowMobileSheet] = useState(false);

  // GIS Navigation / Telemetry HUD
  const [mapZoomLevel, setMapZoomLevel] = useState<number>(DEFAULT_MAP_ZOOM);
  const [cursorCoords, setCursorCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [tilesLoading, setTilesLoading] = useState(false);
  const [tileWarning, setTileWarning] = useState(false);
  const [mapInitError, setMapInitError] = useState<string | null>(null);
  const [exportingSnapshot, setExportingSnapshot] = useState(false);

  // GIS Analytical Tools
  const [measureMode, setMeasureMode] = useState(false);
  const [measureQueue, setMeasureQueue] = useState<PollingUnitMapItem[]>([]);
  const [coordInspectMode, setCoordInspectMode] = useState(false);

  // Filters (All driven from authoritative Supabase dataset)
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedLga, setSelectedLga] = useState<string>('All');
  const [selectedWard, setSelectedWard] = useState<string>('All');
  const [agentStatusFilter, setAgentStatusFilter] = useState<string>('All');
  const [assignmentStatusFilter, setAssignmentStatusFilter] = useState<string>('All');
  const [reportStatusFilter, setReportStatusFilter] = useState<string>('All');
  const [incidentFilter, setIncidentFilter] = useState<string>('All');
  const [coordFilter, setCoordFilter] = useState<'all' | 'verified' | 'pending' | 'missing'>('all');

  // Directory & Selection
  const [listMode, setListMode] = useState<'all' | 'mapped' | 'pending' | 'missing'>('all');
  const [page, setPage] = useState(1);
  const [selectedUnitId, setSelectedUnitId] = useState<string | null>(null);
  const [copiedCoordId, setCopiedCoordId] = useState<string | null>(null);

  // Admin GPS verification & editing state
  const [editingCoords, setEditingCoords] = useState(false);
  const [showRecaptureBox, setShowRecaptureBox] = useState(false);
  const [recaptureReason, setRecaptureReason] = useState('');
  const [inputLat, setInputLat] = useState('');
  const [inputLng, setInputLng] = useState('');
  const [inputSource, setInputSource] = useState('Field GPS Verification');
  const [inputVerified, setInputVerified] = useState(true);
  const [savingCoords, setSavingCoords] = useState(false);
  const [coordError, setCoordError] = useState<string | null>(null);
  const [coordSuccess, setCoordSuccess] = useState<string | null>(null);
  const [coordWarning, setCoordWarning] = useState<string | null>(null);

  // Leaflet & DOM Refs
  const mapStageWrapperRef = useRef<HTMLDivElement | null>(null);
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const baseTileLayerGroupRef = useRef<L.LayerGroup | null>(null);
  const overlayLayerRef = useRef<L.LayerGroup | null>(null);
  const measureLayerRef = useRef<L.LayerGroup | null>(null);
  const clusterGroupRef = useRef<MarkerClusterGroup | null>(null);
  const markerMapRef = useRef<Map<string, L.Marker>>(new Map());
  const hasFittedInitialBoundsRef = useRef(false);
  const popupTimerRef = useRef<number | null>(null);
  const measureModeRef = useRef(false);
  const coordInspectModeRef = useRef(false);
  const mappedUnitsRef = useRef<PollingUnitMapItem[]>([]);

  measureModeRef.current = measureMode;
  coordInspectModeRef.current = coordInspectMode;

  const isUnitPlottable = useCallback(
    (pu: PollingUnitMapItem) => (isAdminMode ? isPlottableAnyUnit(pu) : isPlottableVerifiedUnit(pu)),
    [isAdminMode]
  );

  const fetchMapData = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      setError(null);
      try {
        const endpoint = isAdminMode
          ? '/api/admin/election/polling-units-map'
          : '/api/election/polling-units-map-public';
        const res = isAdminMode
          ? await adminFetch(endpoint, { cache: 'no-store' })
          : await fetch(endpoint, { cache: 'no-store', credentials: 'same-origin' });
        const rawText = await res.text();
        let json: (MapDataResponse & { error?: string }) | null = null;
        try {
          json = rawText ? (JSON.parse(rawText) as MapDataResponse & { error?: string }) : null;
        } catch {
          json = null;
        }
        if (!res.ok) {
          throw new Error(json?.error || `Failed to load polling unit map data (HTTP ${res.status}).`);
        }
        if (!json || typeof json !== 'object') {
          throw new Error('Server returned an unexpected response for polling unit map data.');
        }
        setData({
          pollingUnits: Array.isArray(json.pollingUnits) ? json.pollingUnits : [],
          lgas: Array.isArray(json.lgas) ? json.lgas : [],
          wards: Array.isArray(json.wards) ? json.wards : [],
          stats: json.stats,
          coordinateSchemaNote: json.coordinateSchemaNote,
        });
        setLastSyncedAt(
          new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
        );
      } catch (err: unknown) {
        if (!silent) {
          setError(err instanceof Error ? err.message : 'Unable to load polling unit data from database.');
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [isAdminMode]
  );

  useEffect(() => {
    void fetchMapData(false);
  }, [fetchMapData]);

  // Real-time background sync (30s) in Admin mode; paused during coordinate edits
  useEffect(() => {
    if (!isAdminMode || !autoSyncEnabled || editingCoords || showRecaptureBox) return;
    const timer = window.setInterval(() => {
      void fetchMapData(true);
    }, 30000);
    return () => window.clearInterval(timer);
  }, [isAdminMode, autoSyncEnabled, editingCoords, showRecaptureBox, fetchMapData]);

  const wardsForSelectedLga = useMemo(() => {
    if (!data) return [];
    if (selectedLga === 'All') return data.wards;
    return data.wards.filter(
      (w) => w.lgaId === selectedLga || w.lgaName.toLowerCase() === selectedLga.toLowerCase()
    );
  }, [data, selectedLga]);

  const activeFilterCount = useMemo(() => {
    let n = 0;
    if (searchQuery.trim()) n += 1;
    if (selectedLga !== 'All') n += 1;
    if (selectedWard !== 'All') n += 1;
    if (agentStatusFilter !== 'All') n += 1;
    if (assignmentStatusFilter !== 'All') n += 1;
    if (reportStatusFilter !== 'All') n += 1;
    if (incidentFilter !== 'All') n += 1;
    if (isAdminMode && coordFilter !== 'all') n += 1;
    return n;
  }, [
    searchQuery,
    selectedLga,
    selectedWard,
    agentStatusFilter,
    assignmentStatusFilter,
    reportStatusFilter,
    incidentFilter,
    coordFilter,
    isAdminMode,
  ]);

  const filteredUnits = useMemo(() => {
    if (!data) return [];
    const q = searchQuery.trim().toLowerCase();
    return data.pollingUnits.filter((pu) => {
      if (q) {
        const hit =
          pu.name.toLowerCase().includes(q) ||
          pu.code.toLowerCase().includes(q) ||
          pu.wardName.toLowerCase().includes(q) ||
          pu.lgaName.toLowerCase().includes(q) ||
          (isAdminMode && pu.assignedAgent?.fullName.toLowerCase().includes(q));
        if (!hit) return false;
      }
      if (selectedLga !== 'All') {
        if (pu.lgaId !== selectedLga && pu.lgaName.toLowerCase() !== selectedLga.toLowerCase()) {
          return false;
        }
      }
      if (selectedWard !== 'All') {
        if (pu.wardId !== selectedWard && pu.wardName !== selectedWard) return false;
      }
      if (agentStatusFilter !== 'All') {
        if (agentStatusFilter === 'NONE') {
          if (pu.agentStatus !== null) return false;
        } else if (pu.agentStatus !== agentStatusFilter) {
          return false;
        }
      }
      if (assignmentStatusFilter !== 'All') {
        if (pu.assignmentStatus !== assignmentStatusFilter) return false;
      }
      if (reportStatusFilter !== 'All') {
        if (pu.reportSubmissionStatus !== reportStatusFilter) return false;
      }
      if (incidentFilter !== 'All') {
        if (pu.incidentStatus !== incidentFilter) return false;
      }
      if (isAdminMode && coordFilter !== 'all') {
        const hasCoords = isPlottableAnyUnit(pu);
        if (coordFilter === 'verified' && !(hasCoords && pu.coordinateVerified)) return false;
        if (coordFilter === 'pending' && !(hasCoords && !pu.coordinateVerified)) return false;
        if (coordFilter === 'missing' && hasCoords) return false;
      }
      return true;
    });
  }, [
    data,
    searchQuery,
    selectedLga,
    selectedWard,
    agentStatusFilter,
    assignmentStatusFilter,
    reportStatusFilter,
    incidentFilter,
    coordFilter,
    isAdminMode,
  ]);

  const mappedUnits = useMemo(
    () => filteredUnits.filter(isUnitPlottable),
    [filteredUnits, isUnitPlottable]
  );
  mappedUnitsRef.current = mappedUnits;

  const verifiedMappedUnits = useMemo(
    () => filteredUnits.filter(isPlottableVerifiedUnit),
    [filteredUnits]
  );
  const pendingReviewUnits = useMemo(
    () =>
      isAdminMode
        ? filteredUnits.filter((pu) => isPlottableAnyUnit(pu) && !pu.coordinateVerified)
        : [],
    [filteredUnits, isAdminMode]
  );
  const missingCoordUnits = useMemo(
    () =>
      filteredUnits.filter((pu) =>
        isAdminMode ? !isPlottableAnyUnit(pu) : !isPlottableVerifiedUnit(pu)
      ),
    [filteredUnits, isAdminMode]
  );
  const unverifiedPublicHiddenCount = useMemo(
    () =>
      isAdminMode
        ? pendingReviewUnits.length
        : missingCoordUnits.filter((pu) => pu.hasCoordinates && !pu.coordinateVerified).length,
    [isAdminMode, pendingReviewUnits, missingCoordUnits]
  );

  const legendCounts = useMemo(() => {
    const counts: Record<MapIndicatorStatus, number> = {
      ACTIVE_AGENT: 0,
      PENDING_AGENT: 0,
      SUBMITTED_REPORT: 0,
      MISSING_AGENT: 0,
      REPORT_PENDING: 0,
      CRITICAL_INCIDENT: 0,
    };
    for (const pu of filteredUnits) {
      counts[pu.indicatorStatus] += 1;
    }
    return counts;
  }, [filteredUnits]);

  const activeList = useMemo(() => {
    if (listMode === 'mapped') return mappedUnits;
    if (listMode === 'pending') return pendingReviewUnits;
    if (listMode === 'missing') return missingCoordUnits;
    return filteredUnits;
  }, [listMode, mappedUnits, pendingReviewUnits, missingCoordUnits, filteredUnits]);

  const totalPages = Math.max(1, Math.ceil(activeList.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedUnits = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return activeList.slice(start, start + PAGE_SIZE);
  }, [activeList, safePage]);

  useEffect(() => {
    setPage(1);
  }, [
    searchQuery,
    selectedLga,
    selectedWard,
    agentStatusFilter,
    assignmentStatusFilter,
    reportStatusFilter,
    incidentFilter,
    coordFilter,
    listMode,
  ]);

  const selectedUnit = useMemo(() => {
    if (!data || !selectedUnitId) return null;
    return data.pollingUnits.find((pu) => pu.id === selectedUnitId) || null;
  }, [data, selectedUnitId]);

  const handleToggleMeasureUnit = useCallback((pu: PollingUnitMapItem) => {
    if (!isUnitPlottable(pu)) return;
    setMeasureMode(true);
    setMeasureQueue((prev) => {
      const exists = prev.some((item) => item.id === pu.id);
      if (exists) return prev.filter((item) => item.id !== pu.id);
      if (prev.length >= 6) return [...prev.slice(1), pu];
      return [...prev, pu];
    });
  }, [isUnitPlottable]);

  const measureSummary = useMemo(() => {
    if (measureQueue.length < 2) return null;
    let totalMeters = 0;
    const segments: Array<{ from: string; to: string; distance: string; bearing: number }> = [];
    for (let i = 1; i < measureQueue.length; i++) {
      const a = measureQueue[i - 1];
      const b = measureQueue[i];
      if (
        a.latitude !== null &&
        a.longitude !== null &&
        b.latitude !== null &&
        b.longitude !== null
      ) {
        const dist = haversineDistanceMeters(a.latitude, a.longitude, b.latitude, b.longitude);
        const brg = calculateBearingDegrees(a.latitude, a.longitude, b.latitude, b.longitude);
        totalMeters += dist;
        segments.push({
          from: a.code,
          to: b.code,
          distance: formatDistance(dist),
          bearing: Math.round(brg),
        });
      }
    }
    return {
      totalDistance: formatDistance(totalMeters),
      segments,
    };
  }, [measureQueue]);

  // Initialize Leaflet Map once container mounts
  const hasData = Boolean(data);
  useEffect(() => {
    if (!hasData) return;
    const container = mapContainerRef.current;
    if (!container || mapInstanceRef.current) return;

    let map: L.Map;
    try {
      setMapInitError(null);
      setTileWarning(false);
      map = L.map(container, {
        center: DEFAULT_MAP_CENTER,
        zoom: DEFAULT_MAP_ZOOM,
        minZoom: 5,
        maxZoom: 19,
        zoomControl: false,
        scrollWheelZoom: true,
        preferCanvas: true,
        attributionControl: true,
      });

      L.control.scale({ metric: true, imperial: false, position: 'bottomleft' }).addTo(map);

      const baseTileGroup = L.layerGroup().addTo(map);
      attachBaseTileLayers(baseTileGroup, baseLayer, {
        onTileStart: () => setTilesLoading(true),
        onTileLoad: () => {
          setTilesLoading(false);
          setTileWarning(false);
        },
        onTileError: () => {
          setTilesLoading(false);
          setTileWarning(true);
        },
      });

      const overlayGroup = L.layerGroup().addTo(map);
      const measureGroup = L.layerGroup().addTo(map);

      const clusterGroup = new MarkerClusterGroup({
        maxClusterRadius: 48,
        disableClusteringAtZoom: 15,
        spiderfyOnMaxZoom: true,
        showCoverageOnHover: false,
        zoomToBoundsOnClick: true,
        removeOutsideVisibleBounds: true,
        chunkedLoading: true,
        animate: true,
        iconCreateFunction: (cluster) => {
          const children = cluster.getAllChildMarkers();
          const count = cluster.getChildCount();
          let hasCritical = false;
          let hasPending = false;
          for (const child of children) {
            const meta = (child as L.Marker & { _puMeta?: { critical: boolean; verified: boolean } })._puMeta;
            if (meta?.critical) hasCritical = true;
            if (meta && !meta.verified) hasPending = true;
          }
          const px = count >= 100 ? 48 : count >= 25 ? 42 : 36;
          const borderColor = hasCritical ? '#DC2626' : hasPending ? '#F59E0B' : '#C6A15B';
          const bg = hasCritical ? '#7F1D1D' : '#103C2E';
          return L.divIcon({
            html: `<div style="width:${px}px;height:${px}px;border-radius:9999px;background:${bg};color:#FAF9F5;border:3px solid ${borderColor};display:flex;align-items:center;justify-content:center;font-family:JetBrains Mono,monospace;font-weight:800;font-size:12px;box-shadow:0 3px 10px rgba(9,41,31,0.48);">${count}</div>`,
            className: 'pu-cluster-icon',
            iconSize: [px, px],
            iconAnchor: [px / 2, px / 2],
          });
        },
      });
      map.addLayer(clusterGroup as unknown as L.Layer);

      baseTileLayerGroupRef.current = baseTileGroup;
      overlayLayerRef.current = overlayGroup;
      measureLayerRef.current = measureGroup;
      clusterGroupRef.current = clusterGroup;
      mapInstanceRef.current = map;

      map.on('zoomend', () => {
        setMapZoomLevel(map.getZoom());
      });

      map.on('mousemove', (ev: L.LeafletMouseEvent) => {
        setCursorCoords({ lat: ev.latlng.lat, lng: ev.latlng.lng });
      });

      map.on('click', (ev: L.LeafletMouseEvent) => {
        if (!coordInspectModeRef.current) return;
        const clickLat = ev.latlng.lat;
        const clickLng = ev.latlng.lng;
        let nearest: PollingUnitMapItem | null = null;
        let minMeters = Infinity;
        for (const pu of mappedUnitsRef.current) {
          if (pu.latitude === null || pu.longitude === null) continue;
          const d = haversineDistanceMeters(clickLat, clickLng, pu.latitude, pu.longitude);
          if (d < minMeters) {
            minMeters = d;
            nearest = pu;
          }
        }
        const nearestHtml = nearest
          ? `<div style="margin-top:6px;padding-top:6px;border-top:1px solid #e7e5e4;font-size:11px;color:#334155;">
              Nearest Plotted PU: <strong style="color:#103C2E;">${escapeHtml(nearest.name)}</strong> (${escapeHtml(nearest.code)})<br/>
              Distance: <strong style="font-family:JetBrains Mono,monospace;">${escapeHtml(formatDistance(minMeters))}</strong>
            </div>`
          : '';
        L.popup()
          .setLatLng(ev.latlng)
          .setContent(
            `<div style="font-family:Plus Jakarta Sans,sans-serif;min-width:205px;">
              <div style="font-size:10px;font-weight:700;color:#64748b;text-transform:uppercase;">Coordinate Inspector</div>
              <div style="font-family:JetBrains Mono,monospace;font-size:12px;font-weight:700;color:#103C2E;margin-top:3px;">
                ${clickLat.toFixed(6)}, ${clickLng.toFixed(6)}
              </div>
              ${nearestHtml}
            </div>`
          )
          .openOn(map);
      });
    } catch (err: unknown) {
      setMapInitError(
        err instanceof Error
          ? `Map viewer could not initialize: ${err.message}`
          : 'Interactive map viewer could not initialize in this browser context.'
      );
      return;
    }

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        if (mapInstanceRef.current === map) {
          try {
            map.invalidateSize({ pan: false });
          } catch {
            // ignore detached race
          }
        }
      });
      resizeObserver.observe(container);
    }

    const resizeTimer = window.setTimeout(() => {
      if (mapInstanceRef.current !== map) return;
      try {
        map.invalidateSize();
      } catch {
        // ignore resize race
      }
    }, 200);

    return () => {
      window.clearTimeout(resizeTimer);
      resizeObserver?.disconnect();
      if (popupTimerRef.current !== null) {
        window.clearTimeout(popupTimerRef.current);
        popupTimerRef.current = null;
      }
      try {
        map.remove();
      } catch {
        // ignore cleanup race
      }
      mapInstanceRef.current = null;
      baseTileLayerGroupRef.current = null;
      overlayLayerRef.current = null;
      measureLayerRef.current = null;
      clusterGroupRef.current = null;
      markerMapRef.current.clear();
      hasFittedInitialBoundsRef.current = false;
    };
  }, [hasData]);

  // Swap base tile layer cleanly when user switches between 7 providers
  useEffect(() => {
    const baseGroup = baseTileLayerGroupRef.current;
    if (!baseGroup) return;
    setTileWarning(false);
    setTilesLoading(true);
    attachBaseTileLayers(baseGroup, baseLayer, {
      onTileStart: () => setTilesLoading(true),
      onTileLoad: () => {
        setTilesLoading(false);
        setTileWarning(false);
      },
      onTileError: () => {
        setTilesLoading(false);
        setTileWarning(true);
      },
    });
  }, [baseLayer]);

  // Sync browser Fullscreen state & resize map
  useEffect(() => {
    const onFsChange = () => {
      if (!document.fullscreenElement) {
        setIsMapFullscreen(false);
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;
    const t = window.setTimeout(() => {
      try {
        map.invalidateSize();
      } catch {
        // ignore
      }
    }, 180);
    return () => window.clearTimeout(t);
  }, [isMapFullscreen, showFilterDrawer, showCoverageModal]);

  // Render Clustered Polling Unit Markers cleanly without overlap
  useEffect(() => {
    const map = mapInstanceRef.current;
    const clusterGroup = clusterGroupRef.current;
    if (!map || !clusterGroup) return;

    clusterGroup.clearLayers();
    markerMapRef.current.clear();

    const measuredIds = new Set(measureQueue.map((m) => m.id));
    const markerList: L.Marker[] = [];

    for (const pu of mappedUnits) {
      if (!isUnitPlottable(pu)) continue;
      const lat = pu.latitude as number;
      const lng = pu.longitude as number;
      const isSelected = pu.id === selectedUnitId;
      const isMeasured = measuredIds.has(pu.id);

      const marker = L.marker([lat, lng], {
        icon: buildMarkerIcon(pu, isSelected, isMeasured),
        title: `${pu.name} (${pu.code})`,
        zIndexOffset: isSelected ? 700 : pu.indicatorStatus === 'CRITICAL_INCIDENT' ? 400 : !pu.coordinateVerified ? 250 : 0,
      }) as L.Marker & { _puMeta?: { critical: boolean; verified: boolean } };

      marker._puMeta = {
        critical: pu.indicatorStatus === 'CRITICAL_INCIDENT',
        verified: pu.coordinateVerified,
      };

      const meta = MARKER_META[pu.indicatorStatus];
      const accuracyMeters = extractAccuracyFromSource(pu.coordinateSource);
      const agentLine =
        isAdminMode && pu.assignedAgent
          ? `<div style="font-size:11px;color:#103C2E;margin-top:4px;"><strong>Agent:</strong> ${escapeHtml(pu.assignedAgent.fullName)}${pu.assignedAgent.phone ? ` (${escapeHtml(pu.assignedAgent.phone)})` : ''}</div>`
          : '';
      const accuracyLabel = accuracyMeters !== null ? ` &bull; &plusmn;${Math.round(accuracyMeters)}m` : '';
      const coordStatusHtml = pu.coordinateVerified
        ? `<div style="margin-top:5px;font-size:10px;color:#059669;font-weight:700;">Verified GPS${accuracyLabel}</div>`
        : `<div style="margin-top:5px;font-size:10px;color:#B45309;font-weight:800;">Agent GPS Pending Review${accuracyLabel}</div>`;

      const popupHtml = `
        <div style="min-width:225px;font-family:Plus Jakarta Sans,system-ui,sans-serif;color:#242824;">
          <div style="font-family:JetBrains Mono,monospace;font-size:10px;font-weight:700;color:#103C2E;margin-bottom:2px;">${escapeHtml(pu.code)}</div>
          <div style="font-weight:800;font-size:13px;line-height:1.25;color:#103C2E;">${escapeHtml(pu.name)}</div>
          <div style="font-size:11px;color:#6B716D;margin-top:2px;">${escapeHtml(pu.lgaName)} LGA &bull; ${escapeHtml(pu.wardName)}</div>
          ${agentLine}
          <div style="margin-top:6px;font-size:11px;font-weight:700;color:${meta.color};">
            ${escapeHtml(meta.label)} <span style="color:#64748b;font-weight:500;">&middot; Report: ${escapeHtml(pu.reportSubmissionStatus)}</span>
          </div>
          <div style="margin-top:4px;font-family:JetBrains Mono,monospace;font-size:10px;color:#334155;">${lat.toFixed(6)}, ${lng.toFixed(6)}</div>
          ${coordStatusHtml}
        </div>
      `;

      marker.bindPopup(popupHtml);
      marker.on('click', () => {
        if (measureModeRef.current) {
          handleToggleMeasureUnit(pu);
          return;
        }
        setSelectedUnitId(pu.id);
        setShowMobileSheet(true);
        setEditingCoords(false);
        setShowRecaptureBox(false);
        setCoordError(null);
        setCoordSuccess(null);
        setCoordWarning(null);
      });

      markerList.push(marker);
      markerMapRef.current.set(pu.id, marker);
    }

    clusterGroup.addLayers(markerList);

    if (markerList.length > 0 && !hasFittedInitialBoundsRef.current) {
      const pts: Array<[number, number]> = mappedUnits
        .filter(isUnitPlottable)
        .map((pu) => [pu.latitude as number, pu.longitude as number]);
      if (pts.length > 0) {
        map.fitBounds(L.latLngBounds(pts), { padding: [46, 46], maxZoom: 15 });
        hasFittedInitialBoundsRef.current = true;
      }
    }
  }, [
    mappedUnits,
    selectedUnitId,
    measureQueue,
    isUnitPlottable,
    isAdminMode,
    handleToggleMeasureUnit,
  ]);

  // Render Analytical Spatial Overlays (Density, GPS Accuracy Buffers, Observed Ward/LGA Envelopes)
  useEffect(() => {
    const overlayLayer = overlayLayerRef.current;
    if (!overlayLayer) return;
    overlayLayer.clearLayers();

    // 1. Observed LGA Spatial Envelopes (Strictly derived from plotted points)
    if (overlays.lgaSpatialHulls) {
      const byLga = new Map<string, { name: string; pts: Array<[number, number]> }>();
      for (const pu of mappedUnits) {
        if (!isUnitPlottable(pu)) continue;
        const entry = byLga.get(pu.lgaId) || { name: pu.lgaName, pts: [] };
        entry.pts.push([pu.latitude as number, pu.longitude as number]);
        byLga.set(pu.lgaId, entry);
      }
      byLga.forEach(({ name, pts }, idx) => {
        const strokeColor = idx.includes('yabo') ? '#059669' : '#0284C7';
        if (pts.length >= 3) {
          const hull = computeConvexHull(pts);
          L.polygon(hull, {
            color: strokeColor,
            weight: 2.2,
            dashArray: '6 4',
            fillColor: strokeColor,
            fillOpacity: 0.06,
          })
            .bindTooltip(`${name} LGA Observed Spatial Extent (${pts.length} plotted PUs)`, {
              sticky: true,
            })
            .addTo(overlayLayer);
        } else if (pts.length === 2) {
          L.polyline(pts, { color: strokeColor, weight: 2.2, dashArray: '6 4' }).addTo(overlayLayer);
        }
      });
    }

    // 2. Observed Ward Spatial Envelopes (Strictly derived from plotted points)
    if (overlays.wardSpatialHulls) {
      const byWard = new Map<string, { name: string; pts: Array<[number, number]> }>();
      for (const pu of mappedUnits) {
        if (!isUnitPlottable(pu)) continue;
        const entry = byWard.get(pu.wardId) || { name: pu.wardName, pts: [] };
        entry.pts.push([pu.latitude as number, pu.longitude as number]);
        byWard.set(pu.wardId, entry);
      }
      byWard.forEach(({ name, pts }) => {
        if (pts.length >= 3) {
          const hull = computeConvexHull(pts);
          L.polygon(hull, {
            color: '#C6A15B',
            weight: 1.8,
            dashArray: '4 4',
            fillColor: '#C6A15B',
            fillOpacity: 0.09,
          })
            .bindTooltip(`${name} Ward Envelope (${pts.length} plotted PUs)`, { sticky: true })
            .addTo(overlayLayer);
        } else if (pts.length === 2) {
          L.polyline(pts, { color: '#C6A15B', weight: 1.8, dashArray: '4 4' }).addTo(overlayLayer);
        }
      });
    }

    // 3. Polling Unit Density Visualization
    if (overlays.densityHeatmap) {
      for (const pu of mappedUnits) {
        if (!isUnitPlottable(pu)) continue;
        const latLng: [number, number] = [pu.latitude as number, pu.longitude as number];
        const heatColor = pu.indicatorStatus === 'CRITICAL_INCIDENT' ? '#EF4444' : '#10B981';
        L.circle(latLng, {
          radius: 750,
          stroke: false,
          fillColor: heatColor,
          fillOpacity: 0.1,
          interactive: false,
        }).addTo(overlayLayer);
        L.circle(latLng, {
          radius: 320,
          stroke: false,
          fillColor: heatColor,
          fillOpacity: 0.16,
          interactive: false,
        }).addTo(overlayLayer);
      }
    }

    // 4. GPS Coverage & Accuracy Rings (for selected unit, or all when coverage overlay active)
    for (const pu of mappedUnits) {
      if (!isUnitPlottable(pu)) continue;
      const isSelected = pu.id === selectedUnitId;
      if (!overlays.gpsCoverageRings && !isSelected) continue;
      const acc = extractAccuracyFromSource(pu.coordinateSource);
      const radiusMeters = acc && acc > 0 ? Math.max(acc, 18) : isSelected ? 40 : 120;
      L.circle([pu.latitude as number, pu.longitude as number], {
        radius: radiusMeters,
        color: pu.coordinateVerified ? '#059669' : '#D97706',
        fillColor: pu.coordinateVerified ? '#10B981' : '#F59E0B',
        fillOpacity: isSelected ? 0.18 : 0.08,
        weight: isSelected ? 2 : 1,
        dashArray: pu.coordinateVerified ? undefined : '4 3',
        interactive: false,
      }).addTo(overlayLayer);
    }
  }, [mappedUnits, selectedUnitId, overlays, isUnitPlottable]);

  // Render Distance Measurement Polylines & Midpoint Labels
  useEffect(() => {
    const mLayer = measureLayerRef.current;
    if (!mLayer) return;
    mLayer.clearLayers();
    if (measureQueue.length === 0) return;

    const coords: Array<[number, number]> = [];
    for (const pu of measureQueue) {
      if (pu.latitude === null || pu.longitude === null) continue;
      coords.push([pu.latitude, pu.longitude]);
    }

    if (coords.length >= 2) {
      L.polyline(coords, {
        color: '#D97706',
        weight: 3,
        dashArray: '7 5',
      }).addTo(mLayer);

      for (let i = 1; i < coords.length; i++) {
        const a = coords[i - 1];
        const b = coords[i];
        const midLat = (a[0] + b[0]) / 2;
        const midLng = (a[1] + b[1]) / 2;
        const dist = haversineDistanceMeters(a[0], a[1], b[0], b[1]);
        L.marker([midLat, midLng], {
          interactive: false,
          icon: L.divIcon({
            html: `<div style="background:#09291F;color:#FAF9F5;border:1px solid #C6A15B;padding:2px 7px;border-radius:6px;font-family:JetBrains Mono,monospace;font-size:10px;font-weight:700;white-space:nowrap;box-shadow:0 2px 6px rgba(0,0,0,0.35);">${escapeHtml(formatDistance(dist))}</div>`,
            className: 'pu-measure-label',
            iconSize: [72, 22],
            iconAnchor: [36, 11],
          }),
        }).addTo(mLayer);
      }
    }
  }, [measureQueue]);

  const handleFitBoundsForUnits = useCallback(
    (unitsList: PollingUnitMapItem[]) => {
      const map = mapInstanceRef.current;
      if (!map) return;
      const pts: Array<[number, number]> = unitsList
        .filter(isUnitPlottable)
        .map((pu) => [pu.latitude as number, pu.longitude as number]);
      if (pts.length > 0) {
        map.fitBounds(L.latLngBounds(pts), { padding: [46, 46], maxZoom: 16 });
      } else {
        map.setView(DEFAULT_MAP_CENTER, DEFAULT_MAP_ZOOM);
      }
    },
    [isUnitPlottable]
  );

  const handleFitAllUnits = () => {
    const allUnits = data?.pollingUnits || [];
    handleFitBoundsForUnits(mappedUnits.length > 0 ? mappedUnits : allUnits);
  };

  const handleFitSelectedLga = () => {
    if (!data) return;
    if (selectedLga !== 'All') {
      handleFitBoundsForUnits(
        data.pollingUnits.filter(
          (pu) => pu.lgaId === selectedLga || pu.lgaName.toLowerCase() === selectedLga.toLowerCase()
        )
      );
      return;
    }
    handleFitBoundsForUnits(mappedUnits);
  };

  const handleFitSelectedWard = () => {
    if (!data || selectedWard === 'All') return;
    handleFitBoundsForUnits(
      data.pollingUnits.filter((pu) => pu.wardId === selectedWard || pu.wardName === selectedWard)
    );
  };

  const handleResetOrientation = () => {
    const map = mapInstanceRef.current;
    if (!map) return;
    map.setView(DEFAULT_MAP_CENTER, DEFAULT_MAP_ZOOM, { animate: true });
    if (mappedUnits.length > 0) {
      window.setTimeout(() => handleFitBoundsForUnits(mappedUnits), 260);
    }
  };

  const handleToggleFullscreen = async () => {
    const next = !isMapFullscreen;
    setIsMapFullscreen(next);
    const el = mapStageWrapperRef.current;
    if (!el) return;
    try {
      if (next && el.requestFullscreen && !document.fullscreenElement) {
        await el.requestFullscreen();
      } else if (!next && document.fullscreenElement) {
        await document.exitFullscreen();
      }
    } catch {
      // Viewport fixed overlay fallback covers iOS Safari / restricted iframes seamlessly
    }
  };

  const handleSelectLgaZoom = (lgaId: string) => {
    setSelectedLga(lgaId);
    setSelectedWard('All');
    hasFittedInitialBoundsRef.current = false;
  };

  const handleSelectUnit = (pu: PollingUnitMapItem) => {
    setSelectedUnitId(pu.id);
    setShowMobileSheet(true);
    setEditingCoords(false);
    setShowRecaptureBox(false);
    setCoordError(null);
    setCoordSuccess(null);
    setCoordWarning(null);
    if (isUnitPlottable(pu)) {
      const map = mapInstanceRef.current;
      if (map) {
        map.flyTo([pu.latitude as number, pu.longitude as number], Math.max(map.getZoom(), 16), {
          duration: 0.55,
        });
        if (popupTimerRef.current !== null) {
          window.clearTimeout(popupTimerRef.current);
        }
        popupTimerRef.current = window.setTimeout(() => {
          popupTimerRef.current = null;
          if (mapInstanceRef.current === map) {
            markerMapRef.current.get(pu.id)?.openPopup();
          }
        }, 620);
      }
    }
  };

  const handleCopyCoords = async (unit: PollingUnitMapItem) => {
    if (unit.latitude === null || unit.longitude === null) return;
    const text = `${unit.latitude}, ${unit.longitude}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedCoordId(unit.id);
      window.setTimeout(() => {
        setCopiedCoordId((prev) => (prev === unit.id ? null : prev));
      }, 2000);
    } catch {
      // Fallback ignored cleanly
    }
  };

  const handleQuickCoordinateAction = async (
    unit: PollingUnitMapItem,
    action: 'VERIFY' | 'REVOKE_VERIFICATION' | 'REQUEST_RECAPTURE'
  ) => {
    if (!allowCoordEdit) return;
    if (action === 'REQUEST_RECAPTURE' && !recaptureReason.trim()) {
      setCoordError('Enter a clear reason before requesting GPS recapture from the agent.');
      return;
    }
    setSavingCoords(true);
    setCoordError(null);
    setCoordSuccess(null);
    setCoordWarning(null);
    try {
      const body =
        action === 'REQUEST_RECAPTURE'
          ? { action: 'REQUEST_RECAPTURE', reason: recaptureReason.trim() }
          : action === 'REVOKE_VERIFICATION'
            ? { action: 'REVOKE_VERIFICATION' }
            : { action: 'VERIFY' };

      const res = await adminFetch(
        `/api/admin/polling-units/${encodeURIComponent(unit.id)}/coordinates`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }
      );
      const json = (await res.json()) as { error?: string; warning?: string };
      if (!res.ok) {
        throw new Error(json.error || `Coordinate update failed (HTTP ${res.status}).`);
      }

      if (action === 'VERIFY') {
        setCoordSuccess('Agent GPS coordinates verified and published to public map.');
      } else if (action === 'REVOKE_VERIFICATION') {
        setCoordSuccess('Verification revoked. Coordinates remain visible only to Admin.');
      } else {
        setCoordSuccess('Recapture requested and assigned agent notified.');
        setShowRecaptureBox(false);
        setRecaptureReason('');
      }
      if (json.warning) setCoordWarning(json.warning);
      await fetchMapData(true);
    } catch (err: unknown) {
      setCoordError(err instanceof Error ? err.message : 'Unable to execute coordinate action.');
    } finally {
      setSavingCoords(false);
    }
  };

  const handleSaveCoordinates = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedUnit || !allowCoordEdit) return;
    setSavingCoords(true);
    setCoordError(null);
    setCoordSuccess(null);
    setCoordWarning(null);
    try {
      const res = await adminFetch(
        `/api/admin/polling-units/${encodeURIComponent(selectedUnit.id)}/coordinates`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: inputVerified ? 'VERIFY' : 'SAVE_UNVERIFIED',
            latitude: inputLat.trim(),
            longitude: inputLng.trim(),
            verified: inputVerified,
            source: inputSource.trim() || 'Admin Verified Entry',
          }),
        }
      );
      const json = (await res.json()) as {
        success?: boolean;
        error?: string;
        warning?: string;
        code?: string;
      };
      if (!res.ok) {
        throw new Error(json.error || `Failed to save coordinates (HTTP ${res.status}).`);
      }
      setCoordSuccess(
        inputVerified
          ? 'Coordinates verified and saved to database.'
          : 'Coordinates saved as pending review.'
      );
      if (json.warning) setCoordWarning(json.warning);
      await fetchMapData(true);
      setEditingCoords(false);
    } catch (err: unknown) {
      setCoordError(err instanceof Error ? err.message : 'Unable to save coordinates.');
    } finally {
      setSavingCoords(false);
    }
  };

  const handleClearCoordinates = async () => {
    if (!selectedUnit || !allowCoordEdit) return;
    setSavingCoords(true);
    setCoordError(null);
    setCoordSuccess(null);
    setCoordWarning(null);
    try {
      const res = await adminFetch(
        `/api/admin/polling-units/${encodeURIComponent(selectedUnit.id)}/coordinates`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ clear: true }),
        }
      );
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        throw new Error(json.error || 'Failed to clear coordinates.');
      }
      setCoordSuccess('Coordinates cleared back to missing status.');
      await fetchMapData(true);
      setEditingCoords(false);
    } catch (err: unknown) {
      setCoordError(err instanceof Error ? err.message : 'Failed to clear coordinates.');
    } finally {
      setSavingCoords(false);
    }
  };

  const handleExportGeoJson = () => {
    const features = mappedUnits.filter(isUnitPlottable).map((pu) => ({
      type: 'Feature',
      geometry: {
        type: 'Point',
        coordinates: [pu.longitude, pu.latitude],
      },
      properties: {
        id: pu.id,
        code: pu.code,
        name: pu.name,
        lga: pu.lgaName,
        ward: pu.wardName,
        coordinateVerified: pu.coordinateVerified,
        coordinateSource: pu.coordinateSource,
        indicatorStatus: pu.indicatorStatus,
        reportStatus: pu.reportSubmissionStatus,
        incidentStatus: pu.incidentStatus,
        ...(isAdminMode && pu.assignedAgent ? { agentName: pu.assignedAgent.fullName } : {}),
      },
    }));
    const geoJson = {
      type: 'FeatureCollection',
      generatedAt: new Date().toISOString(),
      features,
    };
    const blob = new Blob([JSON.stringify(geoJson, null, 2)], {
      type: 'application/geo+json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `yabo-shagari-polling-units-${new Date().toISOString().slice(0, 10)}.geojson`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleExportSnapshot = async () => {
    const map = mapInstanceRef.current;
    const container = mapContainerRef.current;
    if (!map || !container || exportingSnapshot) return;
    setExportingSnapshot(true);
    try {
      const layerLabel =
        MAP_LAYER_OPTIONS.find((o) => o.id === baseLayer)?.label || 'Hybrid Satellite + Roads';
      const measurePts = measureQueue
        .filter((pu) => pu.latitude !== null && pu.longitude !== null)
        .map((pu) => [pu.latitude as number, pu.longitude as number] as [number, number]);
      await exportMapSnapshotPng({
        map,
        mapContainer: container,
        title: 'Yabo & Shagari Federal Constituency · GIS Election Command Map',
        layerLabel,
        points: mappedUnits.filter(isUnitPlottable).map((pu) => ({
          code: pu.code,
          name: pu.name,
          latitude: pu.latitude as number,
          longitude: pu.longitude as number,
          color: resolveGpsVisualColor(pu),
          verified: pu.coordinateVerified,
          critical: pu.indicatorStatus === 'CRITICAL_INCIDENT',
        })),
        measureLine: measurePts.length >= 2 ? measurePts : undefined,
        statsSummary: `${stats.unitsWithVerifiedCoordinates} Verified · ${pendingGpsCountTotal} Pending · ${stats.missingCoordinatesCount} Missing`,
      });
    } catch {
      // ignore snapshot cancel cleanly
    } finally {
      setExportingSnapshot(false);
    }
  };

  const resetFilters = () => {
    setSearchQuery('');
    setSelectedLga('All');
    setSelectedWard('All');
    setAgentStatusFilter('All');
    setAssignmentStatusFilter('All');
    setReportStatusFilter('All');
    setIncidentFilter('All');
    setCoordFilter('all');
    hasFittedInitialBoundsRef.current = false;
  };

  const renderIndicatorBadge = (status: MapIndicatorStatus) => {
    const meta = MARKER_META[status];
    return (
      <span className="inline-flex items-center gap-1.5 text-[11px] font-bold whitespace-nowrap">
        <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: meta.color }} />
        <span className={meta.textClass}>{meta.label}</span>
      </span>
    );
  };

  if (loading && !data) {
    return (
      <div className="py-20 text-center space-y-3 bg-white rounded-2xl border border-stone-200">
        <RefreshCw className="w-8 h-8 animate-spin text-[#103C2E] mx-auto" />
        <p className="text-xs font-bold text-stone-600 tracking-wide">
          Loading Polling Unit GIS Telemetry from Database...
        </p>
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="py-16 px-6 text-center space-y-4 bg-white rounded-2xl border border-rose-200">
        <AlertTriangle className="w-10 h-10 text-rose-600 mx-auto" />
        <h2 className="text-base font-extrabold text-[#103C2E]">Unable to Load Polling Unit Data</h2>
        <p className="text-xs text-stone-600 max-w-md mx-auto">{error}</p>
        <button
          type="button"
          onClick={() => void fetchMapData(false)}
          className="min-h-[44px] px-5 rounded-xl bg-[#103C2E] hover:bg-[#09291F] text-white text-xs font-bold cursor-pointer inline-flex items-center gap-2"
        >
          <RefreshCw className="w-3.5 h-3.5" /> Retry Database Load
        </button>
      </div>
    );
  }

  const stats: MapStats = data?.stats || {
    totalPollingUnits: 0,
    assignedPollingUnits: 0,
    unassignedPollingUnits: 0,
    activeAgentsCount: 0,
    pendingAgentsCount: 0,
    reportsSubmitted: 0,
    reportsPending: 0,
    pollingUnitsWithIncidents: 0,
    criticalIncidentsCount: 0,
    unitsWithCoordinates: 0,
    unitsWithVerifiedCoordinates: 0,
    pendingVerificationCount: 0,
    missingCoordinatesCount: 0,
  };

  const pendingGpsCountTotal =
    stats.pendingVerificationCount ??
    Math.max(0, stats.unitsWithCoordinates - stats.unitsWithVerifiedCoordinates);
  const activeAgentsDisplay = stats.activeAgentsCount ?? stats.assignedPollingUnits;
  const pendingAgentsDisplay = stats.pendingAgentsCount ?? 0;

  const activeLayerOption =
    MAP_LAYER_OPTIONS.find((o) => o.id === baseLayer) || MAP_LAYER_OPTIONS[0];

  const displayHudCoords =
    cursorCoords ||
    (selectedUnit && selectedUnit.latitude !== null && selectedUnit.longitude !== null
      ? { lat: selectedUnit.latitude, lng: selectedUnit.longitude }
      : null);

  return (
    <div className={`${isAdminMode ? '' : 'portal-page'} space-y-3 sm:space-y-4 pb-10 min-w-0 max-w-full`}>
      {/* 1. Compact Command Header + Expandable Live GIS Statistics Strip */}
      <div className="bg-gradient-to-br from-[#09291F] via-[#103C2E] to-[#0B2D22] text-white rounded-2xl p-3.5 sm:p-5 border border-emerald-500/30 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold text-emerald-200/90">
              <span className="inline-flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-[#C6A15B]" />
                {isAdminMode
                  ? 'GIS Election Command Center'
                  : 'Public Constituency Coverage Map'}
              </span>
              {lastSyncedAt && (
                <>
                  <span aria-hidden="true" className="text-emerald-500">·</span>
                  <span className="font-mono text-emerald-100/90 tabular-nums">
                    Synced {lastSyncedAt}
                  </span>
                </>
              )}
              {!isAdminMode && (
                <>
                  <span aria-hidden="true" className="text-emerald-500">·</span>
                  <span className="inline-flex items-center gap-1 text-emerald-100">
                    <Lock className="w-3 h-3 text-[#C6A15B]" /> Zero-PII Public Mode
                  </span>
                </>
              )}
            </div>
            <h2 className="text-lg sm:text-2xl font-extrabold font-['Manrope'] text-white tracking-tight mt-0.5 leading-tight">
              Yabo &amp; Shagari Live Polling Unit GIS Monitor
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isAdminMode && (
              <button
                type="button"
                onClick={() => setAutoSyncEnabled((v) => !v)}
                className={`min-h-[40px] inline-flex items-center gap-1.5 px-3 rounded-xl text-xs font-bold border cursor-pointer transition whitespace-nowrap ${
                  autoSyncEnabled
                    ? 'bg-emerald-900/90 border-emerald-400/50 text-emerald-100'
                    : 'bg-white/10 border-white/20 text-stone-300'
                }`}
              >
                <Radio className="w-3.5 h-3.5 text-emerald-300" />
                <span>Auto-Sync: {autoSyncEnabled ? 'Live (30s)' : 'Paused'}</span>
              </button>
            )}
            {isAdminMode && onOpenGpsEnrollment && (
              <button
                type="button"
                onClick={onOpenGpsEnrollment}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-3 rounded-xl bg-[#C6A15B] hover:bg-[#b59049] text-[#09291F] text-xs font-extrabold cursor-pointer transition whitespace-nowrap"
              >
                <Crosshair className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">GPS Enrollment Desk</span>
                <span className="sm:hidden">Enrollment</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void fetchMapData(false)}
              disabled={loading}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3 rounded-xl bg-emerald-800/80 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-bold border border-emerald-500/40 cursor-pointer transition whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* Mobile Compact Stats Summary + Toggle (Preserves Screen Height for Map!) */}
        <div className="flex sm:hidden items-center justify-between gap-2 pt-1 border-t border-emerald-500/20">
          <div className="flex items-center gap-3 text-xs font-mono tabular-nums overflow-x-auto py-0.5">
            <span>
              <strong className="text-[#C6A15B]">{stats.totalPollingUnits}</strong> PUs
            </span>
            <span className="text-emerald-300">
              <strong>{stats.unitsWithVerifiedCoordinates}</strong> Verified
            </span>
            {isAdminMode && (
              <span className="text-amber-300">
                <strong>{pendingGpsCountTotal}</strong> Pending
              </span>
            )}
            <span className="text-stone-300">
              <strong>{stats.missingCoordinatesCount}</strong> Missing
            </span>
          </div>
          <button
            type="button"
            onClick={() => setShowMobileStats((v) => !v)}
            className="min-h-[38px] px-2.5 rounded-lg bg-emerald-950/70 border border-emerald-500/30 text-[11px] font-bold text-emerald-100 inline-flex items-center gap-1 shrink-0 cursor-pointer"
          >
            <span>All Stats</span>
            {showMobileStats ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
        </div>

        {/* Live 8-Metric GIS Database Dashboard Strip */}
        <div
          className={`${
            showMobileStats ? 'grid' : 'hidden sm:grid'
          } grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 gap-2 pt-1`}
        >
          {[
            { label: 'Total Polling Units', value: stats.totalPollingUnits, color: 'text-[#C6A15B]' },
            { label: 'Verified GPS', value: stats.unitsWithVerifiedCoordinates, color: 'text-emerald-300' },
            { label: 'Pending GPS', value: pendingGpsCountTotal, color: 'text-amber-300' },
            { label: 'Missing GPS', value: stats.missingCoordinatesCount, color: 'text-rose-200' },
            { label: 'Active Agents', value: activeAgentsDisplay, color: 'text-emerald-200' },
            { label: 'Pending Agents', value: pendingAgentsDisplay, color: 'text-amber-200' },
            { label: 'Submitted Reports', value: stats.reportsSubmitted, color: 'text-sky-200' },
            { label: 'Critical Incidents', value: stats.criticalIncidentsCount, color: 'text-rose-300' },
          ].map((kpi) => (
            <div
              key={kpi.label}
              className="bg-emerald-950/75 border border-emerald-500/25 rounded-xl px-2.5 py-2 text-center"
            >
              <div className={`text-lg sm:text-xl font-extrabold font-mono tabular-nums ${kpi.color}`}>
                {kpi.value}
              </div>
              <div className="text-[10px] font-semibold text-emerald-100/90 mt-0.5 truncate">
                {kpi.label}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 2. Search & Quick LGA Bar + Expandable Filters Drawer */}
      <div className="bg-white rounded-2xl p-3 sm:p-4 border border-stone-200 space-y-3">
        <div className="flex flex-col lg:flex-row gap-2.5 items-stretch lg:items-center justify-between">
          {/* Map Search */}
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={
                isAdminMode
                  ? 'Search polling unit name, code, ward, LGA, or agent...'
                  : 'Search polling unit name, code, ward, or LGA...'
              }
              className="w-full min-h-[44px] pl-10 pr-9 py-2 rounded-xl border border-stone-300 bg-stone-50 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-[#103C2E] focus:bg-white"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-stone-400 hover:text-stone-700 cursor-pointer"
                aria-label="Clear search"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* LGA Segmented Controls + Expand Filters + Coverage Analysis */}
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="flex items-center gap-1 p-1 bg-stone-100 rounded-xl overflow-x-auto max-w-full">
              <button
                type="button"
                onClick={() => handleSelectLgaZoom('All')}
                className={`min-h-[36px] px-3 rounded-lg text-xs font-bold cursor-pointer transition whitespace-nowrap ${
                  selectedLga === 'All'
                    ? 'bg-[#103C2E] text-white'
                    : 'text-stone-700 hover:text-stone-900'
                }`}
              >
                All LGAs
              </button>
              {(data?.lgas || []).map((lga) => (
                <button
                  key={lga.id}
                  type="button"
                  onClick={() => handleSelectLgaZoom(lga.id)}
                  className={`min-h-[36px] px-3 rounded-lg text-xs font-bold cursor-pointer transition whitespace-nowrap ${
                    selectedLga === lga.id
                      ? 'bg-[#103C2E] text-white'
                      : 'text-stone-700 hover:text-stone-900'
                  }`}
                >
                  {lga.name}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setShowFilterDrawer((v) => !v)}
              className={`min-h-[44px] sm:min-h-[40px] px-3 rounded-xl text-xs font-bold border inline-flex items-center gap-1.5 cursor-pointer transition whitespace-nowrap ${
                showFilterDrawer || activeFilterCount > 0
                  ? 'bg-emerald-50 border-[#103C2E] text-[#103C2E]'
                  : 'bg-white border-stone-300 text-stone-700 hover:bg-stone-50'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>Filters</span>
              {activeFilterCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-md bg-[#103C2E] text-white font-mono text-[10px] tabular-nums">
                  {activeFilterCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setShowCoverageModal((v) => !v)}
              className={`min-h-[44px] sm:min-h-[40px] px-3 rounded-xl text-xs font-bold border inline-flex items-center gap-1.5 cursor-pointer transition whitespace-nowrap ${
                showCoverageModal
                  ? 'bg-[#103C2E] border-[#103C2E] text-white'
                  : 'bg-white border-stone-300 text-[#103C2E] hover:bg-stone-50'
              }`}
            >
              <BarChart3 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Coverage Analysis</span>
              <span className="sm:hidden">Coverage</span>
            </button>

            {activeFilterCount > 0 && (
              <button
                type="button"
                onClick={resetFilters}
                className="min-h-[44px] sm:min-h-[40px] px-3 rounded-xl text-xs font-bold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 cursor-pointer whitespace-nowrap"
              >
                Clear All
              </button>
            )}
          </div>
        </div>

        {/* Expandable Advanced GIS Filters */}
        {showFilterDrawer && (
          <div className="pt-3 border-t border-stone-200 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-2.5 text-xs">
            <div>
              <label className="block text-[11px] font-bold text-stone-500 mb-1">Ward</label>
              <select
                value={selectedWard}
                onChange={(e) => {
                  setSelectedWard(e.target.value);
                  hasFittedInitialBoundsRef.current = false;
                }}
                className="w-full min-h-[42px] px-2.5 rounded-xl border border-stone-300 bg-white font-medium text-stone-800 focus:ring-2 focus:ring-[#103C2E]"
              >
                <option value="All">All Wards ({wardsForSelectedLga.length})</option>
                {wardsForSelectedLga.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name} ({w.lgaName})
                  </option>
                ))}
              </select>
            </div>

            {isAdminMode && (
              <div>
                <label className="block text-[11px] font-bold text-stone-500 mb-1">
                  GPS Verification Status
                </label>
                <select
                  value={coordFilter}
                  onChange={(e) => {
                    setCoordFilter(e.target.value as 'all' | 'verified' | 'pending' | 'missing');
                    hasFittedInitialBoundsRef.current = false;
                  }}
                  className="w-full min-h-[42px] px-2.5 rounded-xl border border-stone-300 bg-white font-medium text-stone-800 focus:ring-2 focus:ring-[#103C2E]"
                >
                  <option value="all">All GPS Statuses</option>
                  <option value="verified">Verified GPS Only</option>
                  <option value="pending">Agent GPS Pending Review</option>
                  <option value="missing">Missing Coordinates</option>
                </select>
              </div>
            )}

            <div>
              <label className="block text-[11px] font-bold text-stone-500 mb-1">
                Agent Activity
              </label>
              <select
                value={agentStatusFilter}
                onChange={(e) => setAgentStatusFilter(e.target.value)}
                className="w-full min-h-[42px] px-2.5 rounded-xl border border-stone-300 bg-white font-medium text-stone-800 focus:ring-2 focus:ring-[#103C2E]"
              >
                <option value="All">All Agent Statuses</option>
                <option value="ACTIVE">Active Agent</option>
                <option value="PENDING">Pending Approval</option>
                <option value="VERIFIED">Verified</option>
                <option value="SUSPENDED">Suspended</option>
                <option value="NONE">No Agent Assigned</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-stone-500 mb-1">
                Agent Assignment
              </label>
              <select
                value={assignmentStatusFilter}
                onChange={(e) => setAssignmentStatusFilter(e.target.value)}
                className="w-full min-h-[42px] px-2.5 rounded-xl border border-stone-300 bg-white font-medium text-stone-800 focus:ring-2 focus:ring-[#103C2E]"
              >
                <option value="All">All Assignments</option>
                <option value="ASSIGNED">Assigned</option>
                <option value="PENDING_ASSIGNMENT">Pending Assignment</option>
                <option value="UNASSIGNED">Unassigned</option>
                <option value="REASSIGNED">Reassigned</option>
                <option value="SUSPENDED">Suspended</option>
                <option value="REVOKED">Revoked</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-stone-500 mb-1">
                Election Report Status
              </label>
              <select
                value={reportStatusFilter}
                onChange={(e) => setReportStatusFilter(e.target.value)}
                className="w-full min-h-[42px] px-2.5 rounded-xl border border-stone-300 bg-white font-medium text-stone-800 focus:ring-2 focus:ring-[#103C2E]"
              >
                <option value="All">All Report Statuses</option>
                <option value="SUBMITTED">Submitted (Awaiting Review)</option>
                <option value="VERIFIED">Verified</option>
                <option value="REJECTED">Rejected</option>
                <option value="PENDING">Pending Submission</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-stone-500 mb-1">
                Incident Status
              </label>
              <select
                value={incidentFilter}
                onChange={(e) => setIncidentFilter(e.target.value)}
                className="w-full min-h-[42px] px-2.5 rounded-xl border border-stone-300 bg-white font-medium text-stone-800 focus:ring-2 focus:ring-[#103C2E]"
              >
                <option value="All">All Incidents</option>
                <option value="CRITICAL">Critical / High</option>
                <option value="OPEN">Open (Low / Medium)</option>
                <option value="RESOLVED">Resolved Only</option>
                <option value="NONE">No Incidents</option>
              </select>
            </div>
          </div>
        )}

        {/* Compact Status Legend & Match Count */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-2 border-t border-stone-100 text-[11px] font-semibold text-stone-700">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-600 shrink-0" />
            <span>Verified GPS ({verifiedMappedUnits.length})</span>
          </span>
          {isAdminMode && (
            <span className="inline-flex items-center gap-1.5 text-amber-800">
              <span className="w-2.5 h-2.5 rounded-full border-2 border-dashed border-amber-500 bg-amber-100 shrink-0" />
              <span>Agent GPS Pending ({pendingReviewUnits.length})</span>
            </span>
          )}
          <span className="inline-flex items-center gap-1.5 text-rose-700">
            <span className="w-2.5 h-2.5 rounded-full bg-rose-600 shrink-0" />
            <span>Critical Incident ({legendCounts.CRITICAL_INCIDENT})</span>
          </span>
          <span className="inline-flex items-center gap-1.5 text-stone-600">
            <MapPinOff className="w-3.5 h-3.5 text-rose-600 shrink-0" />
            <span>Missing GPS Unplotted ({missingCoordUnits.length})</span>
          </span>

          <span className="ml-auto font-mono text-stone-500 tabular-nums">
            Filtered: <strong className="text-[#103C2E]">{filteredUnits.length}</strong> · Plotted:{' '}
            <strong className="text-emerald-700">{mappedUnits.length}</strong>
          </span>
        </div>
      </div>

      {/* Optional Verified vs. Missing Coverage Breakdown Panel */}
      {showCoverageModal && data && (
        <GisCoverageAnalysisPanel
          pollingUnits={data.pollingUnits}
          isAdminMode={isAdminMode}
          onFocusLga={(lgaId) => {
            handleSelectLgaZoom(lgaId);
            handleFitBoundsForUnits(data.pollingUnits.filter((pu) => pu.lgaId === lgaId));
            setShowCoverageModal(false);
          }}
          onFocusWard={(lgaId, wardId) => {
            setSelectedLga(lgaId);
            setSelectedWard(wardId);
            hasFittedInitialBoundsRef.current = false;
            handleFitBoundsForUnits(data.pollingUnits.filter((pu) => pu.wardId === wardId));
            setShowCoverageModal(false);
          }}
          onClose={() => setShowCoverageModal(false)}
        />
      )}

      {/* 3. Main Workspace: Map Canvas + Inspector Sidebar / Fullscreen */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        <div
          ref={mapStageWrapperRef}
          className={`${
            isMapFullscreen
              ? 'fixed inset-0 z-[1100] bg-[#09291F] flex flex-col'
              : 'xl:col-span-8 bg-white rounded-2xl border border-stone-200 overflow-hidden'
          } min-w-0`}
        >
          {/* GIS Workspace Toolbar */}
          <div
            className={`px-3 sm:px-4 py-2.5 border-b flex flex-wrap items-center justify-between gap-2 shrink-0 ${
              isMapFullscreen
                ? 'bg-[#09291F] text-white border-emerald-700/50'
                : 'bg-[#FAF9F5] text-[#103C2E] border-stone-200'
            }`}
          >
            <div className="flex items-center gap-2 text-xs font-bold min-w-0">
              <MapIcon className="w-4 h-4 text-[#C6A15B] shrink-0" />
              <span className="truncate">
                {activeLayerOption.label}
              </span>
              {tilesLoading && (
                <span className="text-[11px] font-medium text-emerald-600 inline-flex items-center gap-1 shrink-0">
                  <RefreshCw className="w-3 h-3 animate-spin" /> Loading tiles
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <button
                type="button"
                onClick={() => setShowLayerPanel((v) => !v)}
                className={`min-h-[38px] px-2.5 rounded-lg border font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                  showLayerPanel
                    ? 'bg-[#103C2E] text-white border-[#103C2E]'
                    : isMapFullscreen
                      ? 'bg-emerald-900/70 text-white border-emerald-600/50 hover:bg-emerald-800'
                      : 'bg-white text-[#103C2E] border-stone-300 hover:bg-stone-50'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                <span>Layers (7)</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMeasureMode((v) => !v);
                  setCoordInspectMode(false);
                }}
                className={`min-h-[38px] px-2.5 rounded-lg border font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                  measureMode
                    ? 'bg-amber-600 text-white border-amber-700'
                    : isMapFullscreen
                      ? 'bg-emerald-900/70 text-white border-emerald-600/50 hover:bg-emerald-800'
                      : 'bg-white text-stone-700 border-stone-300 hover:bg-stone-50'
                }`}
                title="Measure geodesic distance between polling units"
              >
                <Ruler className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Measure</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setCoordInspectMode((v) => !v);
                  setMeasureMode(false);
                }}
                className={`min-h-[38px] px-2.5 rounded-lg border font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                  coordInspectMode
                    ? 'bg-sky-700 text-white border-sky-800'
                    : isMapFullscreen
                      ? 'bg-emerald-900/70 text-white border-emerald-600/50 hover:bg-emerald-800'
                      : 'bg-white text-stone-700 border-stone-300 hover:bg-stone-50'
                }`}
                title="Click anywhere on map to inspect coordinates & nearest polling unit"
              >
                <Navigation className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Inspect</span>
              </button>

              {isAdminMode && mappedUnits.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={handleExportGeoJson}
                    className={`min-h-[38px] px-2.5 rounded-lg border font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap ${
                      isMapFullscreen
                        ? 'bg-emerald-900/70 text-white border-emerald-600/50 hover:bg-emerald-800'
                        : 'bg-white text-stone-700 border-stone-300 hover:bg-stone-50'
                    }`}
                    title="Download mapped polling units as GeoJSON"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span className="hidden md:inline">GeoJSON</span>
                  </button>
                  <button
                    type="button"
                    disabled={exportingSnapshot}
                    onClick={() => void handleExportSnapshot()}
                    className={`min-h-[38px] px-2.5 rounded-lg border font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap disabled:opacity-50 ${
                      isMapFullscreen
                        ? 'bg-emerald-900/70 text-white border-emerald-600/50 hover:bg-emerald-800'
                        : 'bg-white text-stone-700 border-stone-300 hover:bg-stone-50'
                    }`}
                    title="Export map briefing PNG snapshot"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    <span className="hidden md:inline">Snapshot</span>
                  </button>
                </>
              )}

              <button
                type="button"
                onClick={() => void handleToggleFullscreen()}
                className={`min-h-[38px] px-2.5 rounded-lg border font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap ${
                  isMapFullscreen
                    ? 'bg-[#C6A15B] text-[#09291F] border-[#C6A15B]'
                    : 'bg-white text-[#103C2E] border-stone-300 hover:bg-stone-50'
                }`}
              >
                {isMapFullscreen ? (
                  <Minimize2 className="w-3.5 h-3.5" />
                ) : (
                  <Maximize2 className="w-3.5 h-3.5" />
                )}
                <span>{isMapFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}</span>
              </button>
            </div>
          </div>

          {/* Interactive Map Canvas */}
          <div
            className={`relative w-full bg-stone-100 ${
              isMapFullscreen
                ? 'flex-1 min-h-0'
                : 'h-[62dvh] min-h-[380px] max-h-[700px] sm:h-[580px] lg:h-[620px]'
            }`}
          >
            <div ref={mapContainerRef} className="w-full h-full z-10" />

            {/* Floating Layer & Overlay Popover */}
            {showLayerPanel && (
              <div className="absolute top-3 left-3 z-[500]">
                <MapLayerSelector
                  baseLayer={baseLayer}
                  onSelectBaseLayer={(id) => {
                    setBaseLayer(id);
                  }}
                  overlays={overlays}
                  onToggleOverlay={(key) =>
                    setOverlays((prev) => ({ ...prev, [key]: !prev[key] }))
                  }
                  onClose={() => setShowLayerPanel(false)}
                />
              </div>
            )}

            {/* Floating North Compass Indicator + Reset Orientation */}
            {overlays.showCompass && !mapInitError && (
              <button
                type="button"
                onClick={handleResetOrientation}
                title="True North · Tap to reset orientation & fit constituency"
                className="absolute top-3 right-3 z-[400] min-w-[44px] min-h-[44px] px-2.5 py-2 rounded-xl bg-white/90 backdrop-blur-md border border-stone-200/90 shadow-lg flex items-center gap-1.5 text-[11px] font-bold text-[#103C2E] hover:bg-white cursor-pointer"
              >
                <Compass className="w-4 h-4 text-[#103C2E]" />
                <span className="font-mono">N 0°</span>
              </button>
            )}

            {/* Floating Quick Navigation Controls (Thumb-Friendly Vertical Rail) */}
            {!mapInitError && (
              <div className="absolute right-3 bottom-12 sm:bottom-10 z-[400] flex flex-col gap-1.5">
                <div className="bg-white/92 backdrop-blur-md border border-stone-200/90 rounded-xl shadow-lg overflow-hidden flex flex-col divide-y divide-stone-200">
                  <button
                    type="button"
                    onClick={() => mapInstanceRef.current?.zoomIn()}
                    className="min-w-[44px] min-h-[44px] flex items-center justify-center text-[#103C2E] hover:bg-stone-100 cursor-pointer"
                    aria-label="Zoom in"
                    title="Zoom In"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => mapInstanceRef.current?.zoomOut()}
                    className="min-w-[44px] min-h-[44px] flex items-center justify-center text-[#103C2E] hover:bg-stone-100 cursor-pointer"
                    aria-label="Zoom out"
                    title="Zoom Out"
                  >
                    <Minus className="w-4 h-4" />
                  </button>
                </div>

                <div className="bg-white/92 backdrop-blur-md border border-stone-200/90 rounded-xl shadow-lg overflow-hidden flex flex-col divide-y divide-stone-200">
                  <button
                    type="button"
                    onClick={handleFitAllUnits}
                    className="min-w-[44px] min-h-[44px] px-2 flex items-center justify-center text-[#103C2E] hover:bg-stone-100 cursor-pointer text-[10px] font-bold"
                    title="Fit all polling units"
                    aria-label="Fit all polling units"
                  >
                    <Crosshair className="w-4 h-4" />
                  </button>
                  {selectedLga !== 'All' && (
                    <button
                      type="button"
                      onClick={handleFitSelectedLga}
                      className="min-w-[44px] min-h-[40px] px-1.5 flex items-center justify-center text-[#103C2E] hover:bg-stone-100 cursor-pointer text-[10px] font-extrabold"
                      title="Zoom to selected LGA"
                    >
                      LGA
                    </button>
                  )}
                  {selectedWard !== 'All' && (
                    <button
                      type="button"
                      onClick={handleFitSelectedWard}
                      className="min-w-[44px] min-h-[40px] px-1.5 flex items-center justify-center text-emerald-800 hover:bg-stone-100 cursor-pointer text-[10px] font-extrabold"
                      title="Zoom to selected Ward"
                    >
                      Ward
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleResetOrientation}
                    className="min-w-[44px] min-h-[44px] flex items-center justify-center text-stone-700 hover:bg-stone-100 cursor-pointer"
                    title="Reset map extent"
                    aria-label="Reset map extent"
                  >
                    <RotateCcw className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}

            {/* Floating Geodesic Distance Measurement HUD */}
            {measureMode && (
              <div className="absolute top-3 left-1/2 -translate-x-1/2 z-[450] max-w-[92%] bg-[#09291F]/95 backdrop-blur-md text-white border border-[#C6A15B]/60 rounded-xl px-3.5 py-2 shadow-xl flex flex-wrap items-center gap-2.5 text-xs">
                <Ruler className="w-4 h-4 text-[#C6A15B] shrink-0" />
                {measureQueue.length === 0 ? (
                  <span>Tap 2 or more polling unit markers on map to measure distance.</span>
                ) : measureQueue.length === 1 ? (
                  <span>
                    Start: <strong className="font-mono">{measureQueue[0].code}</strong> · Select next polling unit
                  </span>
                ) : (
                  <span className="font-mono tabular-nums">
                    Total: <strong className="text-[#C6A15B]">{measureSummary?.totalDistance}</strong>{' '}
                    ({measureQueue.map((m) => m.code).join(' → ')})
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setMeasureQueue([]);
                    setMeasureMode(false);
                  }}
                  className="ml-auto px-2 py-1 rounded-md bg-white/15 hover:bg-white/25 text-[11px] font-bold cursor-pointer"
                >
                  Clear
                </button>
              </div>
            )}

            {/* Live Coordinate Readout + Zoom HUD */}
            {overlays.showCompass && !mapInitError && (
              <div className="pointer-events-none absolute bottom-2 left-28 sm:left-32 z-[400] hidden xs:flex sm:flex items-center gap-2 bg-[#09291F]/85 backdrop-blur-md text-white px-2.5 py-1 rounded-lg border border-emerald-500/30 font-mono text-[10px] tabular-nums">
                <span>Z{mapZoomLevel}</span>
                {displayHudCoords && (
                  <>
                    <span aria-hidden="true" className="text-emerald-400">·</span>
                    <span>
                      {displayHudCoords.lat.toFixed(5)}°N, {displayHudCoords.lng.toFixed(5)}°E
                    </span>
                  </>
                )}
              </div>
            )}

            {/* Slow/Blocked Tile Notice */}
            {tileWarning && !mapInitError && (
              <div className="pointer-events-auto absolute top-14 right-3 z-[400] max-w-xs bg-amber-50/95 border border-amber-300 rounded-xl px-3 py-2 shadow text-[11px] text-amber-900 font-medium">
                Map tile server slow or offline. Switch layer via Layers (7) — GPS markers remain active.
              </div>
            )}

            {/* Error State */}
            {mapInitError && (
              <div className="absolute inset-4 z-30 flex items-center justify-center">
                <div className="max-w-md w-full bg-white border border-rose-200 rounded-2xl p-5 shadow-lg text-center space-y-2">
                  <AlertTriangle className="w-7 h-7 text-rose-600 mx-auto" />
                  <div className="text-sm font-extrabold text-[#103C2E]">Map Canvas Unavailable</div>
                  <p className="text-xs text-stone-600">{mapInitError}</p>
                </div>
              </div>
            )}

            {/* Empty Plotted Units Notice */}
            {mappedUnits.length === 0 && !mapInitError && (
              <div className="pointer-events-none absolute inset-x-4 bottom-12 z-[400] flex justify-center">
                <div className="pointer-events-auto max-w-lg w-full bg-white/95 backdrop-blur border border-amber-300 rounded-2xl p-4 shadow-lg flex items-start gap-3">
                  <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                  <div className="text-xs space-y-1">
                    <div className="font-extrabold text-[#103C2E]">
                      {isAdminMode
                        ? 'No captured or verified polling unit coordinates for current filter'
                        : 'No verified coordinates available to plot for current filter'}
                    </div>
                    <p className="text-stone-600 leading-relaxed">
                      {missingCoordUnits.length} polling unit(s) currently have no verified coordinates
                      {!isAdminMode && unverifiedPublicHiddenCount > 0
                        ? ` (${unverifiedPublicHiddenCount} awaiting Admin approval)`
                        : ''}
                      . Coordinates are never fabricated.
                    </p>
                    <button
                      type="button"
                      onClick={() => setListMode('missing')}
                      className="text-[#103C2E] font-bold underline cursor-pointer pt-0.5"
                    >
                      Inspect unmapped polling units ({missingCoordUnits.length})
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Footer Attribution Summary */}
          <div className="px-4 py-2 border-t border-stone-200 bg-[#FAF9F5] text-[11px] text-stone-600 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <span>
              Plotted: <strong className="text-[#103C2E] font-mono tabular-nums">{mappedUnits.length}</strong>
              {isAdminMode ? (
                <>
                  {' '}· Verified:{' '}
                  <strong className="text-emerald-700 font-mono tabular-nums">
                    {verifiedMappedUnits.length}
                  </strong>{' '}
                  · Pending GPS:{' '}
                  <strong className="text-amber-700 font-mono tabular-nums">
                    {pendingReviewUnits.length}
                  </strong>
                </>
              ) : null}
            </span>
            <span className="text-stone-500">
              {coordInspectMode
                ? 'Coordinate Inspection active — tap anywhere on the map'
                : 'Green check = Verified GPS · Dashed amber ring = Agent GPS pending approval'}
            </span>
          </div>
        </div>

        {/* Desktop Right Inspector Column (Sticky) */}
        <div
          className={`${
            isMapFullscreen ? 'hidden' : 'hidden xl:block xl:col-span-4 xl:sticky xl:top-4'
          } min-w-0`}
        >
          {selectedUnit ? (
            <PollingUnitDetailPanel
              unit={selectedUnit}
              isAdminMode={isAdminMode}
              allowCoordEdit={allowCoordEdit}
              isUnitPlottable={isUnitPlottable}
              indicatorMeta={MARKER_META}
              copiedCoordId={copiedCoordId}
              onCopyCoords={handleCopyCoords}
              onClose={() => setSelectedUnitId(null)}
              isMeasureStart={measureQueue.some((m) => m.id === selectedUnit.id)}
              onMeasureFromUnit={handleToggleMeasureUnit}
              editingCoords={editingCoords}
              setEditingCoords={setEditingCoords}
              showRecaptureBox={showRecaptureBox}
              setShowRecaptureBox={setShowRecaptureBox}
              recaptureReason={recaptureReason}
              setRecaptureReason={setRecaptureReason}
              inputLat={inputLat}
              setInputLat={setInputLat}
              inputLng={inputLng}
              setInputLng={setInputLng}
              inputSource={inputSource}
              setInputSource={setInputSource}
              inputVerified={inputVerified}
              setInputVerified={setInputVerified}
              savingCoords={savingCoords}
              coordError={coordError}
              setCoordError={setCoordError}
              coordSuccess={coordSuccess}
              setCoordSuccess={setCoordSuccess}
              coordWarning={coordWarning}
              setCoordWarning={setCoordWarning}
              onQuickCoordinateAction={handleQuickCoordinateAction}
              onSaveCoordinates={handleSaveCoordinates}
              onClearCoordinates={handleClearCoordinates}
            />
          ) : (
            <div className="bg-white rounded-2xl p-8 border border-stone-200 text-center space-y-3 text-stone-500">
              <MapPin className="w-10 h-10 text-stone-300 mx-auto" />
              <h4 className="font-bold text-sm text-[#103C2E]">Select a Polling Unit</h4>
              <p className="text-xs leading-relaxed">
                Click any marker or cluster on the map — or pick a row in the directory below — to inspect live GPS status, agent assignment, reports, incidents, and submission history.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Mobile / Fullscreen Bottom Sheet Inspector */}
      {selectedUnit && (showMobileSheet || isMapFullscreen) && (
        <div
          className={`fixed inset-0 z-[1350] ${isMapFullscreen ? '' : 'xl:hidden'} flex items-end sm:items-center sm:justify-center bg-black/45 backdrop-blur-[1px]`}
          onClick={() => setShowMobileSheet(false)}
        >
          <div
            className="w-full sm:max-w-lg"
            onClick={(e) => e.stopPropagation()}
          >
            <PollingUnitDetailPanel
              unit={selectedUnit}
              isAdminMode={isAdminMode}
              allowCoordEdit={allowCoordEdit}
              isUnitPlottable={isUnitPlottable}
              indicatorMeta={MARKER_META}
              copiedCoordId={copiedCoordId}
              onCopyCoords={handleCopyCoords}
              onClose={() => setShowMobileSheet(false)}
              isMobileSheet={true}
              isMeasureStart={measureQueue.some((m) => m.id === selectedUnit.id)}
              onMeasureFromUnit={handleToggleMeasureUnit}
              editingCoords={editingCoords}
              setEditingCoords={setEditingCoords}
              showRecaptureBox={showRecaptureBox}
              setShowRecaptureBox={setShowRecaptureBox}
              recaptureReason={recaptureReason}
              setRecaptureReason={setRecaptureReason}
              inputLat={inputLat}
              setInputLat={setInputLat}
              inputLng={inputLng}
              setInputLng={setInputLng}
              inputSource={inputSource}
              setInputSource={setInputSource}
              inputVerified={inputVerified}
              setInputVerified={setInputVerified}
              savingCoords={savingCoords}
              coordError={coordError}
              setCoordError={setCoordError}
              coordSuccess={coordSuccess}
              setCoordSuccess={setCoordSuccess}
              coordWarning={coordWarning}
              setCoordWarning={setCoordWarning}
              onQuickCoordinateAction={handleQuickCoordinateAction}
              onSaveCoordinates={handleSaveCoordinates}
              onClearCoordinates={handleClearCoordinates}
            />
          </div>
        </div>
      )}

      {/* 4. Paginated Polling Unit Directory & Missing-GPS Audit Table */}
      <div className="bg-white rounded-2xl border border-stone-200 overflow-hidden">
        <div className="p-3.5 sm:p-4 border-b border-stone-200 bg-[#FAF9F5] flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2">
            <List className="w-4 h-4 text-[#103C2E]" />
            <h3 className="font-['Manrope'] font-extrabold text-xs sm:text-sm text-[#103C2E]">
              Polling Unit Directory ({activeList.length})
            </h3>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setListMode('all')}
              className={`min-h-[36px] px-3 rounded-lg text-[11px] font-bold cursor-pointer transition whitespace-nowrap ${
                listMode === 'all' ? 'bg-[#103C2E] text-white' : 'bg-white border border-stone-300 text-stone-700'
              }`}
            >
              All ({filteredUnits.length})
            </button>
            <button
              type="button"
              onClick={() => setListMode('mapped')}
              className={`min-h-[36px] px-3 rounded-lg text-[11px] font-bold cursor-pointer transition whitespace-nowrap ${
                listMode === 'mapped'
                  ? 'bg-emerald-700 text-white'
                  : 'bg-white border border-stone-300 text-stone-700'
              }`}
            >
              Plotted ({mappedUnits.length})
            </button>
            {isAdminMode && (
              <button
                type="button"
                onClick={() => setListMode('pending')}
                className={`min-h-[36px] px-3 rounded-lg text-[11px] font-bold cursor-pointer transition whitespace-nowrap ${
                  listMode === 'pending'
                    ? 'bg-amber-600 text-white'
                    : 'bg-white border border-stone-300 text-stone-700'
                }`}
              >
                Pending GPS ({pendingReviewUnits.length})
              </button>
            )}
            <button
              type="button"
              onClick={() => setListMode('missing')}
              className={`min-h-[36px] px-3 rounded-lg text-[11px] font-bold cursor-pointer transition whitespace-nowrap ${
                listMode === 'missing' ? 'bg-rose-700 text-white' : 'bg-white border border-stone-300 text-stone-700'
              }`}
            >
              Missing GPS ({missingCoordUnits.length})
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="bg-stone-50 border-b border-stone-200 text-[11px] font-bold text-stone-500">
              <tr>
                <th className="py-2.5 px-3">Code</th>
                <th className="py-2.5 px-3">Polling Unit</th>
                <th className="py-2.5 px-3">LGA / Ward</th>
                <th className="py-2.5 px-3">Status</th>
                {isAdminMode && <th className="py-2.5 px-3">Assigned Agent</th>}
                <th className="py-2.5 px-3">Report</th>
                <th className="py-2.5 px-3">GPS Coordinates</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {pagedUnits.length === 0 ? (
                <tr>
                  <td colSpan={isAdminMode ? 7 : 6} className="py-10 text-center text-stone-500">
                    No polling units match the current filters.
                  </td>
                </tr>
              ) : (
                pagedUnits.map((pu) => {
                  const isSelected = pu.id === selectedUnitId;
                  return (
                    <tr
                      key={pu.id}
                      onClick={() => handleSelectUnit(pu)}
                      className={`cursor-pointer transition ${
                        isSelected ? 'bg-emerald-50/70' : 'hover:bg-stone-50'
                      }`}
                    >
                      <td className="py-2.5 px-3 font-mono font-bold text-[#103C2E] whitespace-nowrap tabular-nums">
                        {pu.code}
                      </td>
                      <td className="py-2.5 px-3 font-bold text-[#103C2E] min-w-[200px]">
                        {pu.name}
                      </td>
                      <td className="py-2.5 px-3 text-stone-600 whitespace-nowrap">
                        {pu.lgaName} · {pu.wardName}
                      </td>
                      <td className="py-2.5 px-3">{renderIndicatorBadge(pu.indicatorStatus)}</td>
                      {isAdminMode && (
                        <td className="py-2.5 px-3 text-stone-700 whitespace-nowrap">
                          {pu.assignedAgent ? (
                            <span className="inline-flex items-center gap-1 font-semibold">
                              <UserCheck className="w-3.5 h-3.5 text-emerald-600" />
                              {pu.assignedAgent.fullName}
                            </span>
                          ) : (
                            <span className="text-stone-400 italic">Unassigned</span>
                          )}
                        </td>
                      )}
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span
                          className={`font-bold ${
                            pu.reportSubmissionStatus === 'VERIFIED' ||
                            pu.reportSubmissionStatus === 'SUBMITTED'
                              ? 'text-sky-700'
                              : pu.reportSubmissionStatus === 'REJECTED'
                                ? 'text-rose-700'
                                : 'text-orange-600'
                          }`}
                        >
                          {pu.reportSubmissionStatus}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 font-mono whitespace-nowrap tabular-nums">
                        {pu.hasCoordinates ? (
                          <span
                            className={
                              pu.coordinateVerified
                                ? 'text-emerald-700 font-bold'
                                : 'text-amber-700 font-semibold'
                            }
                          >
                            {pu.latitude?.toFixed(5)}, {pu.longitude?.toFixed(5)}
                            {pu.coordinateVerified ? ' · Verified' : ' · Pending'}
                          </span>
                        ) : (
                          <span className="font-sans text-rose-700 font-semibold">Missing</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Bar */}
        <div className="px-4 py-3 border-t border-stone-200 bg-[#FAF9F5] flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-stone-500 tabular-nums">
            Page <strong>{safePage}</strong> of <strong>{totalPages}</strong> · Showing{' '}
            <strong>{pagedUnits.length}</strong> of <strong>{activeList.length}</strong> polling units
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="min-h-[38px] inline-flex items-center gap-1 px-3 rounded-lg border border-stone-300 bg-white hover:bg-stone-100 disabled:opacity-40 font-bold cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" /> Prev
            </button>
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="min-h-[38px] inline-flex items-center gap-1 px-3 rounded-lg border border-stone-300 bg-white hover:bg-stone-100 disabled:opacity-40 font-bold cursor-pointer"
            >
              Next <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

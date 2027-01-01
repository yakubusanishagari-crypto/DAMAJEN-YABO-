import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  MapPin,
  Search,
  Shield,
  AlertTriangle,
  RefreshCw,
  Layers,
  Edit3,
  UserCheck,
  FileText,
  Clock,
  ChevronLeft,
  ChevronRight,
  Maximize2,
  Minimize2,
  Trash2,
  Check,
  CheckCircle2,
  Crosshair,
  List,
  Map as MapIcon,
  Lock,
  ExternalLink,
  Copy,
  RotateCcw,
  Download,
  Phone,
  Radio,
} from 'lucide-react';
import { adminFetch } from '../utils/adminAuth';
import {
  MAP_LAYER_OPTIONS,
  attachBaseTileLayers,
  buildGoogleMapsLink,
  extractAccuracyFromSource,
  type MapBaseLayerId,
} from '../utils/mapLayers';

export type MapIndicatorStatus =
  | 'ACTIVE_AGENT'
  | 'PENDING_AGENT'
  | 'SUBMITTED_REPORT'
  | 'MISSING_AGENT'
  | 'REPORT_PENDING'
  | 'CRITICAL_INCIDENT';

export interface PollingUnitMapItem {
  id: string;
  lgaId: string;
  wardId: string;
  lgaName: string;
  wardName: string;
  name: string;
  code: string;
  registeredVoters: number;
  hasCoordinates: boolean;
  latitude: number | null;
  longitude: number | null;
  coordinateVerified: boolean;
  coordinateVerifiedAt: string | null;
  coordinateSource: string | null;
  coordinateWorkflowStatus?: 'NO_COORDINATES' | 'COORDINATES_SUBMITTED' | 'VERIFIED';
  agentStatus: string | null;
  assignmentStatus: 'ASSIGNED' | 'PENDING_ASSIGNMENT' | 'UNASSIGNED' | 'REASSIGNED' | 'SUSPENDED' | 'REVOKED';
  reportSubmissionStatus: 'SUBMITTED' | 'VERIFIED' | 'REJECTED' | 'PENDING';
  incidentStatus: 'CRITICAL' | 'OPEN' | 'RESOLVED' | 'NONE';
  incidentCount: number;
  openIncidentCount: number;
  reportsSubmittedCount: number;
  assignedAgent: {
    id: string;
    fullName: string;
    phone: string;
    status: string;
    idVerificationStatus: string;
    cardNumber: string | null;
  } | null;
  latestReport: {
    id: string;
    totalValidVotes: number;
    totalAccreditedVoters: number;
    danmajeVotes: number;
    submittedAt: string;
    verificationStatus: string;
    evidenceVerifiedStatus: string;
  } | null;
  incidents: Array<{
    id: string;
    category: string;
    severity: string;
    status: string;
    description: string;
    submittedAt: string;
  }>;
  lastActivityTimestamp: string | null;
  indicatorStatus: MapIndicatorStatus;
}

interface MapStats {
  totalPollingUnits: number;
  assignedPollingUnits: number;
  unassignedPollingUnits: number;
  reportsSubmitted: number;
  reportsPending: number;
  pollingUnitsWithIncidents: number;
  criticalIncidentsCount: number;
  unitsWithCoordinates: number;
  unitsWithVerifiedCoordinates: number;
  pendingVerificationCount?: number;
  missingCoordinatesCount: number;
  coordinateCoveragePercent?: number;
  verificationCompletionPercent?: number;
}

interface MapDataResponse {
  pollingUnits: PollingUnitMapItem[];
  stats: MapStats;
  lgas: Array<{ id: string; name: string; code: string }>;
  wards: Array<{ id: string; lgaId: string; lgaName: string; name: string; code: string }>;
  coordinateSchemaNote?: string;
}

interface Props {
  mode?: 'admin' | 'public';
  canEditCoordinates?: boolean;
  onOpenGpsEnrollment?: () => void;
  currentLang?: string;
  translations?: Record<string, unknown>;
}

const DEFAULT_MAP_CENTER: [number, number] = [12.68, 4.97];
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
    label: 'Missing Agent',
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

function buildMarkerIcon(status: MapIndicatorStatus, isSelected: boolean, isVerified: boolean): L.DivIcon {
  const meta = MARKER_META[status];
  const size = isSelected ? 38 : 28;
  const pendingHalo = !isVerified
    ? `<circle cx="18" cy="18" r="16" fill="none" stroke="#F59E0B" stroke-width="2" stroke-dasharray="3 2.5" opacity="0.95"></circle>`
    : '';
  const pulseRing =
    status === 'CRITICAL_INCIDENT'
      ? `<circle cx="18" cy="18" r="16.5" fill="${meta.color}" opacity="0.25"></circle>`
      : '';
  const statusCornerBadge = isVerified
    ? `<circle cx="28" cy="8" r="4.5" fill="#059669" stroke="#ffffff" stroke-width="1.5"></circle><path d="M26.2 8l1.2 1.2 2.4-2.4" stroke="#fff" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`
    : `<circle cx="28" cy="8" r="4.5" fill="#D97706" stroke="#ffffff" stroke-width="1.5"></circle><circle cx="28" cy="8" r="1.5" fill="#fff"/>`;

  const innerSymbol =
    status === 'CRITICAL_INCIDENT'
      ? `<path d="M18 11v7M18 22h.01" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/>`
      : status === 'SUBMITTED_REPORT'
        ? `<path d="M13 18l3.2 3.2L23 14.5" stroke="#fff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`
        : status === 'ACTIVE_AGENT'
          ? `<circle cx="18" cy="18" r="4.5" fill="#fff"/>`
          : status === 'PENDING_AGENT'
            ? `<circle cx="18" cy="18" r="3.5" fill="none" stroke="#fff" stroke-width="2.2"/>`
            : status === 'REPORT_PENDING'
              ? `<rect x="14" y="14" width="8" height="8" rx="1.5" fill="none" stroke="#fff" stroke-width="2"/>`
              : `<path d="M14.5 14.5l7 7M21.5 14.5l-7 7" stroke="#fff" stroke-width="2" stroke-linecap="round"/>`;

  const html = `
    <div style="width:${size}px;height:${size}px;display:flex;align-items:center;justify-content:center;filter:drop-shadow(0 2px 6px rgba(9,41,31,0.55));">
      <svg width="${size}" height="${size}" viewBox="0 0 36 36" xmlns="http://www.w3.org/2000/svg">
        ${pulseRing}
        ${pendingHalo}
        <circle cx="18" cy="18" r="${isSelected ? 12.5 : 11}" fill="${meta.color}" stroke="${isSelected ? '#D4AF37' : '#ffffff'}" stroke-width="${isSelected ? 3.2 : 2.2}"></circle>
        ${innerSymbol}
        ${statusCornerBadge}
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

function formatTimestamp(ts: string | null | undefined): string {
  if (!ts) return 'No activity recorded';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString();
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

  // Base map & viewport controls
  const [baseLayer, setBaseLayer] = useState<MapBaseLayerId>(isAdminMode ? 'hybrid' : 'street');
  const [isMapExpanded, setIsMapExpanded] = useState(false);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedLga, setSelectedLga] = useState<string>('All');
  const [selectedWard, setSelectedWard] = useState<string>('All');
  const [agentStatusFilter, setAgentStatusFilter] = useState<string>('All');
  const [assignmentStatusFilter, setAssignmentStatusFilter] = useState<string>('All');
  const [reportStatusFilter, setReportStatusFilter] = useState<string>('All');
  const [incidentFilter, setIncidentFilter] = useState<string>('All');
  const [coordFilter, setCoordFilter] = useState<'all' | 'verified' | 'pending' | 'missing'>('all');

  // Navigation & Pagination
  const [listMode, setListMode] = useState<'all' | 'mapped' | 'pending' | 'missing'>('all');
  const [page, setPage] = useState(1);
  const [selectedUnitId, setSelectedUnitId] = useState<string | null>(null);
  const [copiedCoordId, setCopiedCoordId] = useState<string | null>(null);

  // Admin coordinate editor & quick actions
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

  const [mapInitError, setMapInitError] = useState<string | null>(null);
  const [tileWarning, setTileWarning] = useState(false);

  // Leaflet refs
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const baseTileLayerGroupRef = useRef<L.LayerGroup | null>(null);
  const markerLayerRef = useRef<L.LayerGroup | null>(null);
  const markerMapRef = useRef<Map<string, L.Marker>>(new Map());
  const hasFittedInitialBoundsRef = useRef(false);
  const mappedUnitsRef = useRef<PollingUnitMapItem[]>([]);
  const selectedUnitIdRef = useRef<string | null>(null);
  const popupTimerRef = useRef<number | null>(null);
  const renderClusteredMarkersRef = useRef<() => void>(() => undefined);

  const isUnitPlottable = useCallback(
    (pu: PollingUnitMapItem) => (isAdminMode ? isPlottableAnyUnit(pu) : isPlottableVerifiedUnit(pu)),
    [isAdminMode]
  );

  const fetchMapData = useCallback(async (silent = false) => {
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
        throw new Error('Server returned an unexpected non-JSON response for polling unit map data.');
      }
      setData({
        pollingUnits: Array.isArray(json.pollingUnits) ? json.pollingUnits : [],
        lgas: Array.isArray(json.lgas) ? json.lgas : [],
        wards: Array.isArray(json.wards) ? json.wards : [],
        stats: json.stats,
        coordinateSchemaNote: json.coordinateSchemaNote,
      });
      setLastSyncedAt(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
    } catch (err: unknown) {
      if (!silent) {
        setError(err instanceof Error ? err.message : 'Unable to load polling unit data from database.');
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, [isAdminMode]);

  useEffect(() => {
    void fetchMapData(false);
  }, [fetchMapData]);

  // Real-time background polling for Agent GPS captures in Admin mode (paused when editing)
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

  const filteredUnits = useMemo(() => {
    if (!data) return [];
    const q = searchQuery.trim().toLowerCase();
    return data.pollingUnits.filter((pu) => {
      if (q) {
        const hit =
          pu.name.toLowerCase().includes(q) ||
          pu.code.toLowerCase().includes(q) ||
          pu.wardName.toLowerCase().includes(q) ||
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

  const mappedUnits = useMemo(() => filteredUnits.filter(isUnitPlottable), [filteredUnits, isUnitPlottable]);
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

  // Keep refs fresh for Leaflet zoomend/moveend clustering callback
  mappedUnitsRef.current = mappedUnits;
  selectedUnitIdRef.current = selectedUnitId;

  const renderClusteredMarkers = useCallback(() => {
    const map = mapInstanceRef.current;
    const layer = markerLayerRef.current;
    if (!map || !layer) return;

    layer.clearLayers();
    markerMapRef.current.clear();

    const units = mappedUnitsRef.current;
    const activeId = selectedUnitIdRef.current;
    if (units.length === 0) return;

    const zoom = map.getZoom();
    const disableClustering = zoom >= 14;
    const clusterRadiusPx = 46;

    type ClusterBucket = {
      items: PollingUnitMapItem[];
      sumLat: number;
      sumLng: number;
      anchorX: number;
      anchorY: number;
      hasCritical: boolean;
      hasPendingCoords: boolean;
    };

    const buckets: ClusterBucket[] = [];

    for (const pu of units) {
      if (!isUnitPlottable(pu)) continue;
      const lat = pu.latitude as number;
      const lng = pu.longitude as number;
      const pt = map.latLngToLayerPoint([lat, lng]);

      if (!disableClustering && pu.id !== activeId) {
        let matched: ClusterBucket | null = null;
        for (const b of buckets) {
          const dx = b.anchorX - pt.x;
          const dy = b.anchorY - pt.y;
          if (dx * dx + dy * dy <= clusterRadiusPx * clusterRadiusPx) {
            matched = b;
            break;
          }
        }
        if (matched) {
          matched.items.push(pu);
          matched.sumLat += lat;
          matched.sumLng += lng;
          if (pu.indicatorStatus === 'CRITICAL_INCIDENT') matched.hasCritical = true;
          if (!pu.coordinateVerified) matched.hasPendingCoords = true;
          continue;
        }
      }

      buckets.push({
        items: [pu],
        sumLat: lat,
        sumLng: lng,
        anchorX: pt.x,
        anchorY: pt.y,
        hasCritical: pu.indicatorStatus === 'CRITICAL_INCIDENT',
        hasPendingCoords: !pu.coordinateVerified,
      });
    }

    for (const b of buckets) {
      if (b.items.length === 1) {
        const pu = b.items[0];
        const lat = pu.latitude as number;
        const lng = pu.longitude as number;
        const latLng: [number, number] = [lat, lng];
        const isSelected = pu.id === activeId;

        // Draw real GPS accuracy circle on map when selected or when agent GPS precision metadata exists
        const accuracyMeters = extractAccuracyFromSource(pu.coordinateSource);
        if (isSelected) {
          L.circle(latLng, {
            radius: accuracyMeters && accuracyMeters > 0 ? Math.max(accuracyMeters, 15) : 35,
            color: pu.coordinateVerified ? '#059669' : '#D97706',
            fillColor: pu.coordinateVerified ? '#10B981' : '#F59E0B',
            fillOpacity: 0.16,
            weight: 1.8,
            dashArray: pu.coordinateVerified ? undefined : '4 3',
          }).addTo(layer);
        }

        const marker = L.marker(latLng, {
          icon: buildMarkerIcon(pu.indicatorStatus, isSelected, pu.coordinateVerified),
          title: `${pu.name} (${pu.code})`,
          zIndexOffset: isSelected ? 600 : !pu.coordinateVerified ? 250 : 0,
        });

        const meta = MARKER_META[pu.indicatorStatus];
        const agentLine =
          isAdminMode && pu.assignedAgent
            ? `<div style="font-size:11px;color:#103C2E;margin-top:4px;"><strong>Agent:</strong> ${escapeHtml(pu.assignedAgent.fullName)}${pu.assignedAgent.phone ? ` (${escapeHtml(pu.assignedAgent.phone)})` : ''}</div>`
            : '';
        const accuracyBadge = accuracyMeters !== null ? ` &bull; &plusmn;${Math.round(accuracyMeters)}m GPS` : '';
        const coordStatusHtml = pu.coordinateVerified
          ? `<div style="margin-top:6px;font-size:10px;color:#059669;font-weight:700;">Verified Coordinates${accuracyBadge}</div>`
          : `<div style="margin-top:6px;font-size:10px;color:#B45309;font-weight:800;">Agent GPS Captured — Pending Admin Review${accuracyBadge}</div>`;

        const popupHtml = `
          <div style="min-width:225px;font-family:Plus Jakarta Sans,system-ui,sans-serif;color:#242824;">
            <div style="font-family:JetBrains Mono,monospace;font-size:10px;font-weight:700;color:#103C2E;margin-bottom:2px;">${escapeHtml(pu.code)}</div>
            <div style="font-weight:800;font-size:13px;line-height:1.25;color:#103C2E;">${escapeHtml(pu.name)}</div>
            <div style="font-size:11px;color:#6B716D;margin-top:2px;">${escapeHtml(pu.lgaName)} LGA &bull; ${escapeHtml(pu.wardName)}</div>
            ${agentLine}
            <div style="margin-top:7px;display:flex;flex-wrap:wrap;gap:4px;">
              <span style="padding:2px 7px;border-radius:4px;background:${meta.color};color:#fff;font-size:10px;font-weight:700;">${escapeHtml(meta.label)}</span>
              <span style="padding:2px 7px;border-radius:4px;background:#f5f5f4;color:#44403c;font-size:10px;font-weight:700;border:1px solid #d6d3d1;">Report: ${escapeHtml(pu.reportSubmissionStatus)}</span>
            </div>
            <div style="margin-top:5px;font-family:JetBrains Mono,monospace;font-size:10px;color:#334155;">${lat.toFixed(6)}, ${lng.toFixed(6)}</div>
            ${coordStatusHtml}
          </div>
        `;

        marker.bindPopup(popupHtml);
        marker.on('click', () => {
          setSelectedUnitId(pu.id);
          setEditingCoords(false);
          setShowRecaptureBox(false);
          setCoordError(null);
          setCoordSuccess(null);
          setCoordWarning(null);
        });

        layer.addLayer(marker);
        markerMapRef.current.set(pu.id, marker);
      } else {
        const count = b.items.length;
        const centerLat = b.sumLat / count;
        const centerLng = b.sumLng / count;
        const px = count >= 100 ? 48 : count >= 20 ? 42 : 36;
        const borderColor = b.hasCritical ? '#DC2626' : b.hasPendingCoords ? '#F59E0B' : '#C6A15B';

        const clusterMarker = L.marker([centerLat, centerLng], {
          icon: L.divIcon({
            html: `<div style="width:${px}px;height:${px}px;border-radius:9999px;background:#103C2E;color:#FAF9F5;border:3px solid ${borderColor};display:flex;align-items:center;justify-content:center;font-family:JetBrains Mono,monospace;font-weight:700;font-size:12px;box-shadow:0 3px 10px rgba(9,41,31,0.45);">${count}</div>`,
            className: 'pu-cluster-icon',
            iconSize: [px, px],
            iconAnchor: [px / 2, px / 2],
          }),
          title: `${count} polling units — click to zoom in`,
        });

        clusterMarker.on('click', () => {
          const bounds = L.latLngBounds(
            b.items.map((it) => [it.latitude as number, it.longitude as number])
          );
          map.fitBounds(bounds, { padding: [54, 54], maxZoom: 16 });
        });

        layer.addLayer(clusterMarker);
      }
    }
  }, [isUnitPlottable, isAdminMode]);

  renderClusteredMarkersRef.current = renderClusteredMarkers;

  const hasData = Boolean(data);

  // Initialize Leaflet Map once container mounts (never destroy on background refresh)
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
        zoomControl: true,
        scrollWheelZoom: true,
        preferCanvas: true,
      });

      const baseTileGroup = L.layerGroup().addTo(map);
      attachBaseTileLayers(baseTileGroup, baseLayer, {
        onTileError: () => setTileWarning(true),
        onTileLoad: () => setTileWarning(false),
      });

      const markerGroup = L.layerGroup().addTo(map);
      baseTileLayerGroupRef.current = baseTileGroup;
      mapInstanceRef.current = map;
      markerLayerRef.current = markerGroup;
    } catch (err: unknown) {
      setMapInitError(
        err instanceof Error
          ? `Map viewer could not initialize: ${err.message}`
          : 'Interactive map viewer could not initialize in this browser context.'
      );
      return;
    }

    const handleViewportChange = () => {
      if (mapInstanceRef.current === map) {
        renderClusteredMarkersRef.current();
      }
    };
    map.on('zoomend', handleViewportChange);

    // ResizeObserver ensures map tiles always render sharply after deploy, tab switch, or fullscreen resize
    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        if (mapInstanceRef.current === map) {
          try {
            map.invalidateSize({ pan: false });
            renderClusteredMarkersRef.current();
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
        renderClusteredMarkersRef.current();
      } catch {
        // Ignore resize race
      }
    }, 180);

    return () => {
      window.clearTimeout(resizeTimer);
      resizeObserver?.disconnect();
      if (popupTimerRef.current !== null) {
        window.clearTimeout(popupTimerRef.current);
        popupTimerRef.current = null;
      }
      map.off('zoomend', handleViewportChange);
      try {
        map.remove();
      } catch {
        // Ignore cleanup errors
      }
      mapInstanceRef.current = null;
      baseTileLayerGroupRef.current = null;
      markerLayerRef.current = null;
      markerMapRef.current.clear();
      hasFittedInitialBoundsRef.current = false;
    };
  }, [hasData]);

  // Swap base tile layer cleanly when user toggles Hybrid / Satellite / Street / Topo
  useEffect(() => {
    const baseGroup = baseTileLayerGroupRef.current;
    if (!baseGroup) return;
    setTileWarning(false);
    attachBaseTileLayers(baseGroup, baseLayer, {
      onTileError: () => setTileWarning(true),
      onTileLoad: () => setTileWarning(false),
    });
  }, [baseLayer]);

  // Invalidate size whenever map container expands/collapses
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;
    const t = window.setTimeout(() => {
      try {
        map.invalidateSize();
        renderClusteredMarkersRef.current();
      } catch {
        // ignore
      }
    }, 160);
    return () => window.clearTimeout(t);
  }, [isMapExpanded]);

  // Sync markers whenever filtered mapped units or selected unit changes
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    renderClusteredMarkers();

    const boundsCoords: Array<[number, number]> = mappedUnits
      .filter(isUnitPlottable)
      .map((pu) => [pu.latitude as number, pu.longitude as number]);

    if (boundsCoords.length > 0 && !hasFittedInitialBoundsRef.current) {
      map.fitBounds(L.latLngBounds(boundsCoords), { padding: [44, 44], maxZoom: 15 });
      hasFittedInitialBoundsRef.current = true;
    }
  }, [mappedUnits, selectedUnitId, renderClusteredMarkers, isUnitPlottable]);

  const handleFitBounds = () => {
    const map = mapInstanceRef.current;
    if (!map) return;
    if (mappedUnits.length === 0) {
      map.setView(DEFAULT_MAP_CENTER, DEFAULT_MAP_ZOOM);
      return;
    }
    const pts: Array<[number, number]> = mappedUnits
      .filter(isUnitPlottable)
      .map((pu) => [pu.latitude as number, pu.longitude as number]);
    if (pts.length > 0) {
      map.fitBounds(L.latLngBounds(pts), { padding: [44, 44], maxZoom: 16 });
    }
  };

  const handleSelectLgaZoom = (lgaId: string) => {
    setSelectedLga(lgaId);
    setSelectedWard('All');
    hasFittedInitialBoundsRef.current = false;
  };

  const handleSelectUnit = (pu: PollingUnitMapItem) => {
    setSelectedUnitId(pu.id);
    setEditingCoords(false);
    setShowRecaptureBox(false);
    setCoordError(null);
    setCoordSuccess(null);
    setCoordWarning(null);
    if (isUnitPlottable(pu)) {
      const map = mapInstanceRef.current;
      if (map) {
        map.flyTo([pu.latitude as number, pu.longitude as number], Math.max(map.getZoom(), 16), { duration: 0.55 });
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
        inputVerified ? 'Coordinates verified and saved to database.' : 'Coordinates saved as pending review.'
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
    const blob = new Blob([JSON.stringify(geoJson, null, 2)], { type: 'application/geo+json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `yabo-shagari-polling-units-${new Date().toISOString().slice(0, 10)}.geojson`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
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
      <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide whitespace-nowrap">
        <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: meta.color }} />
        <span className={meta.textClass}>{meta.label}</span>
      </span>
    );
  };

  if (loading && !data) {
    return (
      <div className="py-20 text-center space-y-3 bg-white rounded-3xl border border-stone-200">
        <RefreshCw className="w-8 h-8 animate-spin text-[#103C2E] mx-auto" />
        <p className="text-xs font-bold text-stone-600 uppercase tracking-wider">
          Loading Polling Unit Map from Database...
        </p>
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="py-16 px-6 text-center space-y-4 bg-white rounded-3xl border border-rose-200">
        <AlertTriangle className="w-10 h-10 text-rose-600 mx-auto" />
        <h2 className="text-base font-extrabold text-[#103C2E]">Unable to Load Polling Unit Data</h2>
        <p className="text-xs text-stone-600 max-w-md mx-auto">{error}</p>
        <button
          type="button"
          onClick={() => void fetchMapData(false)}
          className="px-5 py-2.5 rounded-xl bg-[#103C2E] hover:bg-[#09291F] text-white text-xs font-bold cursor-pointer inline-flex items-center gap-2"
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
  const gpsCoveragePct =
    stats.totalPollingUnits > 0
      ? Math.round((stats.unitsWithCoordinates / stats.totalPollingUnits) * 100)
      : 0;
  const verifiedPct =
    stats.totalPollingUnits > 0
      ? Math.round((stats.unitsWithVerifiedCoordinates / stats.totalPollingUnits) * 100)
      : 0;

  return (
    <div className={`${isAdminMode ? '' : 'portal-page'} space-y-5 pb-12`}>
      {/* Command Header */}
      <div className="bg-gradient-to-br from-[#09291F] via-[#103C2E] to-[#0A261E] text-white rounded-3xl p-5 sm:p-7 shadow-xl border border-emerald-500/30 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3 text-[11px] font-bold uppercase tracking-wider text-emerald-200">
            <span className="inline-flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-[#C6A15B]" />
              {isAdminMode
                ? 'Election Command GIS Monitor'
                : 'Public Polling Unit Coverage Map'}
            </span>
            {lastSyncedAt && (
              <>
                <span aria-hidden="true" className="text-emerald-500">·</span>
                <span className="font-mono text-emerald-100/90 tabular-nums">
                  Synced {lastSyncedAt}
                </span>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!isAdminMode && (
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-100 bg-emerald-950/60 border border-emerald-600/40 px-2.5 py-1 rounded-md">
                <Lock className="w-3 h-3 text-[#C6A15B]" /> Zero-PII Public Mode
              </span>
            )}
            {isAdminMode && (
              <button
                type="button"
                onClick={() => setAutoSyncEnabled((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold border cursor-pointer transition whitespace-nowrap ${
                  autoSyncEnabled
                    ? 'bg-emerald-900/90 border-emerald-400/50 text-emerald-100'
                    : 'bg-white/10 border-white/20 text-stone-300'
                }`}
                title="Automatically pull new agent GPS captures every 30 seconds"
              >
                <Radio className="w-3.5 h-3.5 text-emerald-300" />
                <span>Auto-Sync: {autoSyncEnabled ? 'Live (30s)' : 'Paused'}</span>
              </button>
            )}
            {isAdminMode && onOpenGpsEnrollment && (
              <button
                type="button"
                onClick={onOpenGpsEnrollment}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#C6A15B] hover:bg-[#b59049] text-[#09291F] text-xs font-extrabold cursor-pointer transition whitespace-nowrap"
              >
                <Crosshair className="w-3.5 h-3.5" />
                GPS Enrollment Desk
              </button>
            )}
            <button
              type="button"
              onClick={() => void fetchMapData(false)}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-800/80 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-bold border border-emerald-500/40 cursor-pointer transition whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh Now
            </button>
          </div>
        </div>

        <div>
          <h2 className="text-xl sm:text-3xl font-extrabold font-['Manrope'] text-white tracking-tight">
            Yabo &amp; Shagari Live Polling Unit GIS Monitor
          </h2>
          <p className="text-stone-200 text-xs sm:text-sm max-w-3xl mt-1 leading-relaxed">
            {isAdminMode
              ? 'Displays both Admin-verified units and live field GPS captures submitted by agents awaiting verification on real satellite terrain.'
              : 'Real-time geographic overview built strictly from verified database coordinates across Yabo and Shagari LGAs.'}
          </p>
        </div>

        {/* Live Database KPIs */}
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5 pt-1">
          {[
            { label: 'Total PUs', value: stats.totalPollingUnits, color: 'text-[#C6A15B]' },
            { label: 'With GPS', value: stats.unitsWithCoordinates, color: 'text-sky-300' },
            { label: 'Verified GPS', value: stats.unitsWithVerifiedCoordinates, color: 'text-emerald-300' },
            { label: 'Pending GPS', value: pendingGpsCountTotal, color: 'text-amber-300' },
            { label: 'With Agents', value: stats.assignedPollingUnits, color: 'text-emerald-200' },
            { label: 'Reports In', value: stats.reportsSubmitted, color: 'text-sky-200' },
            { label: 'Pending Rep.', value: stats.reportsPending, color: 'text-orange-300' },
            { label: 'Incidents', value: stats.pollingUnitsWithIncidents, color: 'text-rose-300' },
          ].map((kpi) => (
            <div
              key={kpi.label}
              className="bg-emerald-950/75 border border-emerald-500/30 rounded-2xl p-3 text-center"
            >
              <div className={`text-xl sm:text-2xl font-extrabold font-mono tabular-nums ${kpi.color}`}>
                {kpi.value}
              </div>
              <div className="text-[10px] font-bold text-emerald-100 uppercase tracking-wider mt-0.5">
                {kpi.label}
              </div>
            </div>
          ))}
        </div>

        {/* GIS Capture & Verification Progress Bar */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
          <div className="space-y-1">
            <div className="flex justify-between text-[11px] font-semibold text-emerald-100">
              <span>Agent / Field GPS Coverage</span>
              <span className="font-mono tabular-nums">
                {stats.unitsWithCoordinates} / {stats.totalPollingUnits} ({gpsCoveragePct}%)
              </span>
            </div>
            <div className="h-2 rounded-full bg-emerald-950 overflow-hidden border border-emerald-600/40">
              <div
                className="h-full bg-amber-400 transition-all"
                style={{ width: `${Math.min(100, gpsCoveragePct)}%` }}
              />
            </div>
          </div>
          <div className="space-y-1">
            <div className="flex justify-between text-[11px] font-semibold text-emerald-100">
              <span>Admin Verified on Public Map</span>
              <span className="font-mono tabular-nums">
                {stats.unitsWithVerifiedCoordinates} / {stats.totalPollingUnits} ({verifiedPct}%)
              </span>
            </div>
            <div className="h-2 rounded-full bg-emerald-950 overflow-hidden border border-emerald-600/40">
              <div
                className="h-full bg-emerald-400 transition-all"
                style={{ width: `${Math.min(100, verifiedPct)}%` }}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Filters Toolbar */}
      <div className="bg-white rounded-2xl p-4 sm:p-5 border border-stone-200 space-y-3.5">
        <div className="flex flex-col lg:flex-row gap-3 items-stretch lg:items-center justify-between">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={
                isAdminMode
                  ? 'Search polling unit name, code, ward, or agent name...'
                  : 'Search polling unit name, code, or ward...'
              }
              className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-stone-300 bg-stone-50 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-[#103C2E] focus:bg-white"
            />
          </div>

          <div className="flex flex-wrap gap-1.5 items-center">
            <button
              type="button"
              onClick={() => handleSelectLgaZoom('All')}
              className={`px-3 py-2 rounded-xl text-xs font-bold uppercase cursor-pointer transition whitespace-nowrap ${
                selectedLga === 'All'
                  ? 'bg-[#103C2E] text-white'
                  : 'bg-stone-100 hover:bg-stone-200 text-stone-700'
              }`}
            >
              All LGAs
            </button>
            {(data?.lgas || []).map((lga) => (
              <button
                key={lga.id}
                type="button"
                onClick={() => handleSelectLgaZoom(lga.id)}
                className={`px-3 py-2 rounded-xl text-xs font-bold uppercase cursor-pointer transition whitespace-nowrap ${
                  selectedLga === lga.id
                    ? 'bg-[#103C2E] text-white'
                    : 'bg-stone-100 hover:bg-stone-200 text-stone-700'
                }`}
              >
                {lga.name}
              </button>
            ))}
            <button
              type="button"
              onClick={resetFilters}
              className="px-3 py-2 rounded-xl text-xs font-semibold text-stone-600 hover:bg-stone-100 border border-stone-200 cursor-pointer whitespace-nowrap"
            >
              Reset
            </button>
          </div>
        </div>

        <div className={`grid grid-cols-2 sm:grid-cols-3 ${isAdminMode ? 'lg:grid-cols-6' : 'lg:grid-cols-5'} gap-2.5 pt-2 border-t border-stone-200 text-xs`}>
          <div>
            <label className="block text-[10px] font-bold text-stone-500 uppercase mb-1">Ward</label>
            <select
              value={selectedWard}
              onChange={(e) => {
                setSelectedWard(e.target.value);
                hasFittedInitialBoundsRef.current = false;
              }}
              className="w-full p-2 rounded-xl border border-stone-300 bg-white font-medium text-stone-800 focus:ring-2 focus:ring-[#103C2E]"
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
              <label className="block text-[10px] font-bold text-stone-500 uppercase mb-1">GPS Status</label>
              <select
                value={coordFilter}
                onChange={(e) => {
                  setCoordFilter(e.target.value as 'all' | 'verified' | 'pending' | 'missing');
                  hasFittedInitialBoundsRef.current = false;
                }}
                className="w-full p-2 rounded-xl border border-stone-300 bg-white font-medium text-stone-800 focus:ring-2 focus:ring-[#103C2E]"
              >
                <option value="all">All GPS States</option>
                <option value="verified">Verified GPS Only</option>
                <option value="pending">Pending Agent GPS</option>
                <option value="missing">Missing Coordinates</option>
              </select>
            </div>
          )}

          <div>
            <label className="block text-[10px] font-bold text-stone-500 uppercase mb-1">Agent Status</label>
            <select
              value={agentStatusFilter}
              onChange={(e) => setAgentStatusFilter(e.target.value)}
              className="w-full p-2 rounded-xl border border-stone-300 bg-white font-medium text-stone-800 focus:ring-2 focus:ring-[#103C2E]"
            >
              <option value="All">All Agent Statuses</option>
              <option value="ACTIVE">Active</option>
              <option value="PENDING">Pending Approval</option>
              <option value="VERIFIED">Verified</option>
              <option value="SUSPENDED">Suspended</option>
              <option value="NONE">No Agent Record</option>
            </select>
          </div>

          <div>
            <label className="block text-[10px] font-bold text-stone-500 uppercase mb-1">Assignment</label>
            <select
              value={assignmentStatusFilter}
              onChange={(e) => setAssignmentStatusFilter(e.target.value)}
              className="w-full p-2 rounded-xl border border-stone-300 bg-white font-medium text-stone-800 focus:ring-2 focus:ring-[#103C2E]"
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
            <label className="block text-[10px] font-bold text-stone-500 uppercase mb-1">Report Status</label>
            <select
              value={reportStatusFilter}
              onChange={(e) => setReportStatusFilter(e.target.value)}
              className="w-full p-2 rounded-xl border border-stone-300 bg-white font-medium text-stone-800 focus:ring-2 focus:ring-[#103C2E]"
            >
              <option value="All">All Report Statuses</option>
              <option value="SUBMITTED">Submitted (Awaiting Review)</option>
              <option value="VERIFIED">Verified</option>
              <option value="REJECTED">Rejected</option>
              <option value="PENDING">Pending Submission</option>
            </select>
          </div>

          <div>
            <label className="block text-[10px] font-bold text-stone-500 uppercase mb-1">Incident Status</label>
            <select
              value={incidentFilter}
              onChange={(e) => setIncidentFilter(e.target.value)}
              className="w-full p-2 rounded-xl border border-stone-300 bg-white font-medium text-stone-800 focus:ring-2 focus:ring-[#103C2E]"
            >
              <option value="All">All Incidents</option>
              <option value="CRITICAL">Critical / High</option>
              <option value="OPEN">Open (Low / Medium)</option>
              <option value="RESOLVED">Resolved Only</option>
              <option value="NONE">No Incidents</option>
            </select>
          </div>
        </div>

        {/* Status Legend */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-2 border-t border-stone-100 text-[11px] font-semibold text-stone-700">
          <span className="text-[10px] uppercase font-bold text-stone-400 tracking-wider">Legend:</span>
          {(Object.keys(MARKER_META) as MapIndicatorStatus[]).map((key) => {
            const meta = MARKER_META[key];
            return (
              <span key={key} className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: meta.color }} />
                <span>{meta.label}</span>
                <span className="font-mono text-[10px] text-stone-400 tabular-nums">({legendCounts[key]})</span>
              </span>
            );
          })}
          {isAdminMode && (
            <span className="inline-flex items-center gap-1.5 text-amber-800">
              <span className="w-2.5 h-2.5 rounded-full border-2 border-dashed border-amber-500 shrink-0" />
              <span>Dashed Ring = Pending Agent GPS ({pendingReviewUnits.length})</span>
            </span>
          )}
          <span className="ml-auto text-[11px] font-mono text-stone-500 tabular-nums">
            Plotted: <strong className="text-emerald-800">{mappedUnits.length}</strong> / Missing:{' '}
            <strong className="text-amber-700">{missingCoordUnits.length}</strong>
          </span>
        </div>
      </div>

      {/* Main Workspace: Interactive Leaflet Map + Detail Inspector */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <div className={`${isMapExpanded ? 'xl:col-span-12' : 'xl:col-span-8'} space-y-3 min-w-0`}>
          <div className="bg-white rounded-3xl border border-stone-200 overflow-hidden">
            {/* Map Control Bar */}
            <div className="px-4 py-3 border-b border-stone-200 bg-stone-50 flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-2 text-xs font-bold text-[#103C2E]">
                <MapIcon className="w-4 h-4 text-[#C6A15B]" />
                <span>Real Terrain &amp; GPS Command Map</span>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                {/* Base Layer Switcher */}
                <div className="inline-flex items-center gap-1 p-1 bg-stone-200/80 rounded-xl" role="group" aria-label="Base map style">
                  {MAP_LAYER_OPTIONS.map((layerOpt) => (
                    <button
                      key={layerOpt.id}
                      type="button"
                      onClick={() => setBaseLayer(layerOpt.id)}
                      title={layerOpt.description}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer whitespace-nowrap ${
                        baseLayer === layerOpt.id
                          ? 'bg-[#103C2E] text-white'
                          : 'text-stone-700 hover:text-stone-900'
                      }`}
                    >
                      {layerOpt.shortLabel}
                    </button>
                  ))}
                </div>

                {isAdminMode && mappedUnits.length > 0 && (
                  <button
                    type="button"
                    onClick={handleExportGeoJson}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-stone-300 bg-white hover:bg-stone-100 text-stone-700 font-bold cursor-pointer whitespace-nowrap"
                    title="Download mapped polling units as GeoJSON"
                  >
                    <Download className="w-3 h-3" /> GeoJSON
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleFitBounds}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-stone-300 bg-white hover:bg-stone-100 text-stone-700 font-bold cursor-pointer whitespace-nowrap"
                >
                  <Crosshair className="w-3 h-3" /> Fit PUs
                </button>

                <button
                  type="button"
                  onClick={() => setIsMapExpanded((v) => !v)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-stone-300 bg-white hover:bg-stone-100 text-stone-700 font-bold cursor-pointer whitespace-nowrap"
                >
                  {isMapExpanded ? <Minimize2 className="w-3 h-3" /> : <Maximize2 className="w-3 h-3" />}
                  {isMapExpanded ? 'Split View' : 'Expand'}
                </button>
              </div>
            </div>

            <div className={`relative ${isMapExpanded ? 'h-[640px]' : 'h-[450px] sm:h-[540px]'} w-full bg-stone-100`}>
              <div ref={mapContainerRef} className="w-full h-full z-10" />

              {mapInitError && (
                <div className="absolute inset-4 z-30 flex items-center justify-center">
                  <div className="max-w-md w-full bg-white border border-rose-200 rounded-2xl p-5 shadow-lg text-center space-y-2">
                    <AlertTriangle className="w-7 h-7 text-rose-600 mx-auto" />
                    <div className="text-sm font-extrabold text-[#103C2E]">Map Canvas Unavailable</div>
                    <p className="text-xs text-stone-600">{mapInitError}</p>
                    <p className="text-[11px] text-stone-500">
                      The full polling unit directory and status filters remain available below.
                    </p>
                  </div>
                </div>
              )}

              {tileWarning && !mapInitError && (
                <div className="pointer-events-auto absolute top-3 right-3 z-20 max-w-xs bg-amber-50/95 border border-amber-300 rounded-xl px-3 py-2 shadow text-[11px] text-amber-900 font-medium space-y-1">
                  <div>Map tile server temporarily slow or blocked. Switch layer to Street or Satellite, markers remain active.</div>
                </div>
              )}

              {mappedUnits.length === 0 && !mapInitError && (
                <div className="pointer-events-none absolute inset-x-4 bottom-4 z-20 flex justify-center">
                  <div className="pointer-events-auto max-w-lg w-full bg-white/95 backdrop-blur border border-amber-300 rounded-2xl p-4 shadow-lg flex items-start gap-3">
                    <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                    <div className="text-xs space-y-1">
                      <div className="font-extrabold text-[#103C2E]">
                        {isAdminMode
                          ? 'No captured or verified polling unit coordinates for the current filter'
                          : 'No verified coordinates available to plot for the current filter'}
                      </div>
                      <p className="text-stone-600 leading-relaxed">
                        {missingCoordUnits.length} polling unit(s) currently have no coordinates in{' '}
                        <span className="font-mono font-semibold">public.polling_units</span>
                        {!isAdminMode && unverifiedPublicHiddenCount > 0
                          ? ` (${unverifiedPublicHiddenCount} pending Admin review)`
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

            <div className="px-4 py-2 border-t border-stone-200 bg-stone-50 text-[11px] text-stone-600 flex flex-wrap items-center justify-between gap-2">
              <span>
                Layer: <strong>{MAP_LAYER_OPTIONS.find((o) => o.id === baseLayer)?.label}</strong>
                {isAdminMode ? ` · Verified: ${verifiedMappedUnits.length} · Agent GPS Pending: ${pendingReviewUnits.length}` : ''}
              </span>
              <span>Green check dot = Verified · Dashed amber ring = Agent GPS awaiting approval</span>
            </div>
          </div>
        </div>

        {/* Selected Polling Unit Inspector Drawer */}
        <div className={`${isMapExpanded ? 'xl:col-span-12' : 'xl:col-span-4 xl:sticky xl:top-20'} min-w-0`}>
          {selectedUnit ? (
            <div className="bg-white rounded-3xl p-5 border border-stone-200 space-y-4">
              <div className="flex items-start justify-between gap-2 border-b border-stone-200 pb-3">
                <div className="min-w-0">
                  <span className="font-mono font-bold text-[11px] bg-[#103C2E] text-white px-2 py-0.5 rounded">
                    {selectedUnit.code}
                  </span>
                  <h3 className="font-['Manrope'] font-extrabold text-base text-[#103C2E] mt-2 leading-snug">
                    {selectedUnit.name}
                  </h3>
                  <p className="text-[11px] font-semibold text-stone-500 uppercase mt-0.5">
                    {selectedUnit.lgaName} LGA &bull; {selectedUnit.wardName}
                  </p>
                </div>
                <div className="shrink-0">{renderIndicatorBadge(selectedUnit.indicatorStatus)}</div>
              </div>

              {/* Quick Separate Status Grid */}
              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <div className="bg-stone-50 border border-stone-200 rounded-xl p-2.5">
                  <span className="text-[9px] font-bold uppercase text-stone-400 block">Assignment</span>
                  <span className="font-bold text-[#103C2E]">{selectedUnit.assignmentStatus.replace(/_/g, ' ')}</span>
                </div>
                <div className="bg-stone-50 border border-stone-200 rounded-xl p-2.5">
                  <span className="text-[9px] font-bold uppercase text-stone-400 block">Report Status</span>
                  <span className="font-bold text-sky-800">{selectedUnit.reportSubmissionStatus}</span>
                </div>
                <div className="bg-stone-50 border border-stone-200 rounded-xl p-2.5">
                  <span className="text-[9px] font-bold uppercase text-stone-400 block">Agent Account</span>
                  <span className="font-bold text-emerald-800">{selectedUnit.agentStatus || 'NONE'}</span>
                </div>
                <div className="bg-stone-50 border border-stone-200 rounded-xl p-2.5">
                  <span className="text-[9px] font-bold uppercase text-stone-400 block">Incident Status</span>
                  <span className="font-bold text-rose-700">{selectedUnit.incidentStatus}</span>
                </div>
              </div>

              {/* Last Activity */}
              <div className="flex items-center gap-2 text-[11px] text-stone-600 bg-stone-50 px-3 py-2 rounded-xl border border-stone-200">
                <Clock className="w-3.5 h-3.5 text-[#103C2E] shrink-0" />
                <span>
                  Last activity: <strong className="tabular-nums">{formatTimestamp(selectedUnit.lastActivityTimestamp)}</strong>
                </span>
              </div>

              {/* Authorized Admin Sensitive Sections */}
              {isAdminMode ? (
                <>
                  {/* Assigned Agent */}
                  <div className="space-y-1.5">
                    <h4 className="text-[11px] font-extrabold uppercase tracking-wider text-stone-500 flex items-center gap-1.5">
                      <Shield className="w-3.5 h-3.5 text-[#103C2E]" /> Assigned Agent
                    </h4>
                    {selectedUnit.assignedAgent ? (
                      <div className="bg-stone-50 border border-stone-200 rounded-2xl p-3.5 text-xs space-y-1.5">
                        <div className="flex justify-between gap-2">
                          <span className="text-stone-500">Name:</span>
                          <span className="font-bold text-[#103C2E] text-right">
                            {selectedUnit.assignedAgent.fullName}
                          </span>
                        </div>
                        <div className="flex justify-between items-center gap-2">
                          <span className="text-stone-500">Phone:</span>
                          {selectedUnit.assignedAgent.phone ? (
                            <a
                              href={`tel:${selectedUnit.assignedAgent.phone}`}
                              className="font-mono font-bold text-[#103C2E] hover:underline inline-flex items-center gap-1"
                            >
                              <Phone className="w-3 h-3" />
                              {selectedUnit.assignedAgent.phone}
                            </a>
                          ) : (
                            <span className="font-mono text-stone-600">Not provided</span>
                          )}
                        </div>
                        <div className="flex justify-between gap-2">
                          <span className="text-stone-500">Registration Status:</span>
                          <span className="font-bold text-emerald-800">
                            {selectedUnit.assignedAgent.status}
                          </span>
                        </div>
                        <div className="flex justify-between gap-2">
                          <span className="text-stone-500">ID Verification:</span>
                          <span className="font-bold text-sky-800">
                            {selectedUnit.assignedAgent.idVerificationStatus}
                          </span>
                        </div>
                        {selectedUnit.assignedAgent.cardNumber && (
                          <div className="flex justify-between gap-2">
                            <span className="text-stone-500">Card Number:</span>
                            <span className="font-mono text-stone-700">
                              {selectedUnit.assignedAgent.cardNumber}
                            </span>
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="bg-amber-50 border border-amber-200 p-3 rounded-xl text-xs text-amber-900">
                        No active or pending agent assigned to this polling unit.
                      </div>
                    )}
                  </div>

                  {/* Latest Election Report */}
                  <div className="space-y-1.5">
                    <h4 className="text-[11px] font-extrabold uppercase tracking-wider text-stone-500 flex items-center gap-1.5">
                      <FileText className="w-3.5 h-3.5 text-[#103C2E]" /> Latest Election Report
                    </h4>
                    {selectedUnit.latestReport ? (
                      <div className="bg-sky-50/60 border border-sky-200 rounded-2xl p-3.5 text-xs space-y-1.5">
                        <div className="flex justify-between">
                          <span className="text-stone-600">Valid Votes:</span>
                          <span className="font-mono font-bold text-[#103C2E] tabular-nums">
                            {selectedUnit.latestReport.totalValidVotes.toLocaleString()}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-stone-600">Accredited Voters:</span>
                          <span className="font-mono font-bold text-stone-800 tabular-nums">
                            {selectedUnit.latestReport.totalAccreditedVoters.toLocaleString()}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-stone-600">Verification:</span>
                          <span className="font-bold text-sky-900">
                            {selectedUnit.latestReport.verificationStatus}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-stone-600">Submitted:</span>
                          <span className="text-stone-700 text-right tabular-nums">
                            {formatTimestamp(selectedUnit.latestReport.submittedAt)}
                          </span>
                        </div>
                      </div>
                    ) : (
                      <div className="bg-stone-50 border border-stone-200 p-3 rounded-xl text-xs text-stone-600">
                        No election report submitted yet.
                      </div>
                    )}
                  </div>

                  {/* Related Incidents */}
                  <div className="space-y-1.5">
                    <h4 className="text-[11px] font-extrabold uppercase tracking-wider text-stone-500 flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 text-rose-600" /> Incidents ({selectedUnit.incidents.length})
                    </h4>
                    {selectedUnit.incidents.length > 0 ? (
                      <div className="space-y-2 max-h-40 overflow-y-auto pr-1">
                        {selectedUnit.incidents.map((inc) => (
                          <div
                            key={inc.id}
                            className="bg-rose-50 border border-rose-200 rounded-xl p-2.5 text-xs space-y-1"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-bold text-rose-900">{inc.category}</span>
                              <span className="text-[10px] font-bold uppercase text-rose-700">
                                {inc.severity} &bull; {inc.status}
                              </span>
                            </div>
                            <p className="text-rose-900/90 leading-relaxed">{inc.description}</p>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="bg-stone-50 border border-stone-200 p-2.5 rounded-xl text-xs text-stone-600">
                        No incidents reported at this polling unit.
                      </div>
                    )}
                  </div>
                </>
              ) : (
                <div className="bg-stone-50 border border-stone-200 rounded-xl p-3 text-xs text-stone-600 flex items-start gap-2">
                  <Lock className="w-4 h-4 text-[#103C2E] shrink-0 mt-0.5" />
                  <span>
                    Agent identities, phone numbers, ID verification details, and incident narratives are restricted
                    to authenticated administrators in the Admin Election Portal.
                  </span>
                </div>
              )}

              {/* Coordinates & GIS Verification Section */}
              <div className="border-t border-stone-200 pt-3 space-y-2.5">
                <div className="flex items-center justify-between">
                  <h4 className="text-[11px] font-extrabold uppercase tracking-wider text-stone-500 flex items-center gap-1.5">
                    <Crosshair className="w-3.5 h-3.5 text-[#103C2E]" /> GIS Coordinates
                  </h4>
                  {allowCoordEdit && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingCoords((v) => !v);
                        setShowRecaptureBox(false);
                        setInputLat(selectedUnit.latitude !== null ? String(selectedUnit.latitude) : '');
                        setInputLng(selectedUnit.longitude !== null ? String(selectedUnit.longitude) : '');
                        setInputSource(selectedUnit.coordinateSource || 'Field GPS Verification');
                        setInputVerified(true);
                        setCoordError(null);
                        setCoordSuccess(null);
                        setCoordWarning(null);
                      }}
                      className="text-xs font-bold text-[#103C2E] hover:underline inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Edit3 className="w-3 h-3" /> {editingCoords ? 'Cancel' : 'Edit / Manual Entry'}
                    </button>
                  )}
                </div>

                {coordError && (
                  <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 font-semibold">
                    {coordError}
                  </div>
                )}
                {coordSuccess && (
                  <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 font-semibold flex items-center gap-1.5">
                    <Check className="w-3.5 h-3.5 shrink-0" /> {coordSuccess}
                  </div>
                )}
                {coordWarning && (
                  <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
                    {coordWarning}
                  </div>
                )}

                {editingCoords && allowCoordEdit ? (
                  <form onSubmit={handleSaveCoordinates} className="bg-stone-50 p-3.5 rounded-2xl border border-stone-200 space-y-2.5">
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[10px] font-bold text-stone-600 uppercase mb-1">
                          Latitude
                        </label>
                        <input
                          type="number"
                          step="any"
                          value={inputLat}
                          onChange={(e) => setInputLat(e.target.value)}
                          placeholder="12.681234"
                          required
                          className="w-full p-2 rounded-lg border border-stone-300 font-mono text-xs bg-white focus:ring-2 focus:ring-[#103C2E]"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-stone-600 uppercase mb-1">
                          Longitude
                        </label>
                        <input
                          type="number"
                          step="any"
                          value={inputLng}
                          onChange={(e) => setInputLng(e.target.value)}
                          placeholder="4.972345"
                          required
                          className="w-full p-2 rounded-lg border border-stone-300 font-mono text-xs bg-white focus:ring-2 focus:ring-[#103C2E]"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-stone-600 uppercase mb-1">
                        Verification Source
                      </label>
                      <input
                        type="text"
                        value={inputSource}
                        onChange={(e) => setInputSource(e.target.value)}
                        placeholder="Field GPS / INEC Gazetteer / Survey"
                        className="w-full p-2 rounded-lg border border-stone-300 text-xs bg-white focus:ring-2 focus:ring-[#103C2E]"
                      />
                    </div>
                    <label className="flex items-center gap-2 text-xs text-stone-700 font-medium cursor-pointer">
                      <input
                        type="checkbox"
                        checked={inputVerified}
                        onChange={(e) => setInputVerified(e.target.checked)}
                        className="rounded border-stone-300"
                      />
                      Mark coordinates as verified
                    </label>
                    <div className="flex gap-2">
                      <button
                        type="submit"
                        disabled={savingCoords}
                        className="flex-1 py-2 rounded-xl bg-[#103C2E] hover:bg-[#09291F] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                      >
                        {savingCoords ? 'Saving...' : 'Save Coordinates'}
                      </button>
                      {selectedUnit.hasCoordinates && (
                        <button
                          type="button"
                          disabled={savingCoords}
                          onClick={() => void handleClearCoordinates()}
                          title="Clear coordinates"
                          className="px-3 py-2 rounded-xl border border-rose-300 bg-white hover:bg-rose-50 text-rose-700 text-xs font-bold cursor-pointer disabled:opacity-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </form>
                ) : (
                  <div className="space-y-2.5">
                    <div className="bg-stone-50 p-3 rounded-xl border border-stone-200 text-xs space-y-1.5">
                      <div className="flex justify-between items-center font-mono tabular-nums">
                        <span className="text-stone-500 font-sans font-semibold">Lat / Lng:</span>
                        <span className={selectedUnit.hasCoordinates ? 'text-emerald-800 font-bold' : 'text-amber-700 italic font-sans'}>
                          {selectedUnit.hasCoordinates
                            ? `${selectedUnit.latitude}, ${selectedUnit.longitude}`
                            : 'Missing coordinates'}
                        </span>
                      </div>
                      {selectedUnit.hasCoordinates && (
                        <>
                          <div className="flex justify-between text-[11px] text-stone-600">
                            <span>Verification:</span>
                            <span className={selectedUnit.coordinateVerified ? 'text-emerald-700 font-bold' : 'text-amber-700 font-bold'}>
                              {selectedUnit.coordinateVerified ? 'Verified (Public & Admin)' : 'Pending Admin Review'}
                            </span>
                          </div>
                          {selectedUnit.coordinateSource && (
                            <div className="flex justify-between gap-2 text-[11px] text-stone-600">
                              <span className="shrink-0">Source:</span>
                              <span className="text-right font-medium text-stone-800">{selectedUnit.coordinateSource}</span>
                            </div>
                          )}
                          {(() => {
                            const acc = extractAccuracyFromSource(selectedUnit.coordinateSource);
                            return acc !== null ? (
                              <div className="flex justify-between text-[11px] text-stone-600">
                                <span>Device GPS Precision:</span>
                                <span className={`font-mono font-bold tabular-nums ${acc <= 15 ? 'text-emerald-700' : acc <= 50 ? 'text-amber-700' : 'text-rose-700'}`}>
                                  &plusmn;{Math.round(acc)}m
                                </span>
                              </div>
                            ) : null;
                          })()}
                        </>
                      )}
                    </div>

                    {/* External Map & Copy Utility Actions */}
                    {isUnitPlottable(selectedUnit) && (
                      <div className="flex flex-wrap gap-2">
                        <a
                          href={buildGoogleMapsLink(selectedUnit.latitude as number, selectedUnit.longitude as number)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex-1 py-2 px-3 rounded-xl border border-stone-300 bg-white hover:bg-stone-50 text-[#103C2E] text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                        >
                          <ExternalLink className="w-3.5 h-3.5" /> Open Google Maps
                        </a>
                        <button
                          type="button"
                          onClick={() => void handleCopyCoords(selectedUnit)}
                          className="py-2 px-3 rounded-xl border border-stone-300 bg-white hover:bg-stone-50 text-stone-700 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                        >
                          {copiedCoordId === selectedUnit.id ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
                          {copiedCoordId === selectedUnit.id ? 'Copied' : 'Copy'}
                        </button>
                      </div>
                    )}

                    {/* Direct 1-Click Admin Verification & Recapture Tools */}
                    {allowCoordEdit && selectedUnit.hasCoordinates && !selectedUnit.coordinateVerified && (
                      <div className="space-y-2 pt-1">
                        <div className="flex gap-2">
                          <button
                            type="button"
                            disabled={savingCoords}
                            onClick={() => void handleQuickCoordinateAction(selectedUnit, 'VERIFY')}
                            className="flex-1 py-2.5 px-3 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" /> Approve &amp; Verify GPS
                          </button>
                          <button
                            type="button"
                            disabled={savingCoords}
                            onClick={() => {
                              setShowRecaptureBox((v) => !v);
                              setCoordError(null);
                            }}
                            className="py-2.5 px-3 rounded-xl border border-amber-400 bg-amber-50 hover:bg-amber-100 disabled:opacity-50 text-amber-900 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                          >
                            <RotateCcw className="w-3.5 h-3.5" /> Recapture
                          </button>
                        </div>

                        {showRecaptureBox && (
                          <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 space-y-2">
                            <label className="block text-[10px] font-bold uppercase text-amber-950">
                              Reason sent to assigned agent
                            </label>
                            <textarea
                              rows={2}
                              value={recaptureReason}
                              onChange={(e) => setRecaptureReason(e.target.value)}
                              placeholder="e.g. Pin landed away from polling unit building, please stand at entrance and recapture."
                              className="w-full p-2 rounded-lg border border-amber-300 bg-white text-xs"
                            />
                            <div className="flex gap-2">
                              <button
                                type="button"
                                disabled={savingCoords}
                                onClick={() => void handleQuickCoordinateAction(selectedUnit, 'REQUEST_RECAPTURE')}
                                className="flex-1 py-2 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-xs font-bold cursor-pointer"
                              >
                                Send Recapture Request
                              </button>
                              <button
                                type="button"
                                onClick={() => setShowRecaptureBox(false)}
                                className="px-3 py-2 rounded-lg bg-white border border-stone-300 text-xs font-semibold cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {allowCoordEdit && selectedUnit.coordinateVerified && (
                      <button
                        type="button"
                        disabled={savingCoords}
                        onClick={() => void handleQuickCoordinateAction(selectedUnit, 'REVOKE_VERIFICATION')}
                        className="w-full py-2 px-3 rounded-xl border border-stone-300 bg-white hover:bg-stone-50 text-stone-700 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" /> Move Back to Pending Review
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="bg-white rounded-3xl p-8 border border-stone-200 text-center space-y-3 text-stone-500">
              <MapPin className="w-10 h-10 text-stone-300 mx-auto" />
              <h4 className="font-bold text-sm text-[#103C2E]">Select a Polling Unit</h4>
              <p className="text-xs leading-relaxed">
                Click any marker on the satellite map or select a row in the directory below to inspect live relationship
                statuses, agent GPS accuracy, reports, and verification controls.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Paginated Polling Unit Directory & Missing-Coordinates List */}
      <div className="bg-white rounded-3xl border border-stone-200 overflow-hidden">
        <div className="p-4 border-b border-stone-200 bg-stone-50 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <List className="w-4 h-4 text-[#103C2E]" />
            <h3 className="font-['Manrope'] font-extrabold text-xs sm:text-sm uppercase text-[#103C2E]">
              Polling Unit Directory ({activeList.length})
            </h3>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setListMode('all')}
              className={`px-3 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer transition whitespace-nowrap ${
                listMode === 'all' ? 'bg-[#103C2E] text-white' : 'bg-white border border-stone-300 text-stone-700'
              }`}
            >
              All ({filteredUnits.length})
            </button>
            <button
              type="button"
              onClick={() => setListMode('mapped')}
              className={`px-3 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer transition whitespace-nowrap ${
                listMode === 'mapped' ? 'bg-emerald-700 text-white' : 'bg-white border border-stone-300 text-stone-700'
              }`}
            >
              {isAdminMode ? `Plotted on Map (${mappedUnits.length})` : `Verified / Mapped (${mappedUnits.length})`}
            </button>
            {isAdminMode && (
              <button
                type="button"
                onClick={() => setListMode('pending')}
                className={`px-3 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer transition whitespace-nowrap ${
                  listMode === 'pending' ? 'bg-amber-600 text-white' : 'bg-white border border-stone-300 text-stone-700'
                }`}
              >
                Pending Agent GPS ({pendingReviewUnits.length})
              </button>
            )}
            <button
              type="button"
              onClick={() => setListMode('missing')}
              className={`px-3 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer transition whitespace-nowrap ${
                listMode === 'missing' ? 'bg-stone-700 text-white' : 'bg-white border border-stone-300 text-stone-700'
              }`}
            >
              Missing Coords ({missingCoordUnits.length})
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="bg-stone-50 border-b border-stone-200 text-[10px] font-bold uppercase tracking-wider text-stone-500">
              <tr>
                <th className="py-2.5 px-3">Code</th>
                <th className="py-2.5 px-3">Polling Unit</th>
                <th className="py-2.5 px-3">LGA / Ward</th>
                <th className="py-2.5 px-3">Status</th>
                {isAdminMode && <th className="py-2.5 px-3">Assigned Agent</th>}
                <th className="py-2.5 px-3">Report</th>
                <th className="py-2.5 px-3">Coordinates</th>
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
                      <td className="py-2.5 px-3 font-bold text-[#103C2E] min-w-[200px]">{pu.name}</td>
                      <td className="py-2.5 px-3 text-stone-600 whitespace-nowrap">
                        {pu.lgaName} &bull; {pu.wardName}
                      </td>
                      <td className="py-2.5 px-3">{renderIndicatorBadge(pu.indicatorStatus)}</td>
                      {isAdminMode && (
                        <td className="py-2.5 px-3 text-stone-700 whitespace-nowrap">
                          {pu.assignedAgent ? (
                            <span className="inline-flex items-center gap-1 font-semibold">
                              <UserCheck className="w-3 h-3 text-emerald-600" />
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
                            pu.reportSubmissionStatus === 'VERIFIED' || pu.reportSubmissionStatus === 'SUBMITTED'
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
                          <span className={pu.coordinateVerified ? 'text-emerald-700 font-bold' : 'text-amber-700 font-semibold'}>
                            {pu.latitude?.toFixed(5)}, {pu.longitude?.toFixed(5)}
                            {pu.coordinateVerified ? ' · Verified' : ' · Pending'}
                          </span>
                        ) : (
                          <span className="font-sans text-stone-500 font-semibold">Missing</span>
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
        <div className="px-4 py-3 border-t border-stone-200 bg-stone-50 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-stone-500 tabular-nums">
            Page <strong>{safePage}</strong> of <strong>{totalPages}</strong> &bull; Showing{' '}
            <strong>{pagedUnits.length}</strong> of <strong>{activeList.length}</strong> polling units
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-stone-300 bg-white hover:bg-stone-100 disabled:opacity-40 font-bold cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" /> Prev
            </button>
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-stone-300 bg-white hover:bg-stone-100 disabled:opacity-40 font-bold cursor-pointer"
            >
              Next <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

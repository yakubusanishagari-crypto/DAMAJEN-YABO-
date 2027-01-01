import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  MapPin,
  Crosshair,
  Shield,
  Check,
  AlertTriangle,
  RefreshCw,
  Upload,
  Download,
  RotateCcw,
  Trash2,
  Eye,
  Clock,
  FileSpreadsheet,
  History,
  Navigation,
} from 'lucide-react';
import { adminFetch } from '../utils/adminAuth';
import {
  captureDeviceGps,
  classifyCoordinateWorkflowStatus,
  computeGpsCoverageStats,
  isOutsideSokotoRegion,
  validateCoordinatePair,
  type CoordinateWorkflowStatus,
  type CsvImportPreviewResult,
  type GpsAccuracyLevel,
  type GpsCaptureReading,
} from '../utils/gpsCoordinates';
import {
  MAP_LAYER_OPTIONS,
  attachBaseTileLayers,
  type MapBaseLayerId,
} from '../utils/mapLayers';

interface EnrollmentUnit {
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
  coordinateWorkflowStatus?: CoordinateWorkflowStatus;
  lastActivityTimestamp: string | null;
}

interface EnrollmentMapData {
  pollingUnits: EnrollmentUnit[];
  lgas: Array<{ id: string; name: string; code: string }>;
  wards: Array<{ id: string; lgaId: string; lgaName: string; name: string; code: string }>;
}

interface CoordinateAuditLog {
  id: string;
  timestamp: string;
  actorEmail: string;
  actorRole: string;
  action: string;
  entityType: string;
  entityId: string;
  status: string;
  details: string;
}

interface Props {
  onBackToPublicMap?: () => void;
  canEdit?: boolean;
}

type ConfirmAction =
  | null
  | { type: 'VERIFY' }
  | { type: 'REVOKE_VERIFICATION' }
  | { type: 'OVERWRITE_VERIFIED_SAVE' }
  | { type: 'REJECT' }
  | { type: 'REQUEST_RECAPTURE' }
  | { type: 'CLEAR' };

const DEFAULT_CENTER: [number, number] = [12.68, 4.97];
const DEFAULT_ZOOM = 9;
const SOURCE_OPTIONS = [
  'Device GPS',
  'Field Survey Team',
  'Manual Admin Entry',
  'Official Gazetteer',
  'CSV Field Import',
];

function formatDateTime(ts: string | null | undefined): string {
  if (!ts) return '—';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString();
}

function escapeHtml(raw: string | number | null | undefined): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function workflowBadge(status: CoordinateWorkflowStatus) {
  if (status === 'VERIFIED') {
    return (
      <span className="px-2 py-0.5 rounded-md border text-[10px] font-bold uppercase tracking-wide bg-emerald-50 text-emerald-800 border-emerald-300">
        Verified
      </span>
    );
  }
  if (status === 'COORDINATES_SUBMITTED') {
    return (
      <span className="px-2 py-0.5 rounded-md border text-[10px] font-bold uppercase tracking-wide bg-amber-50 text-amber-800 border-amber-300">
        Pending Verification
      </span>
    );
  }
  return (
    <span className="px-2 py-0.5 rounded-md border text-[10px] font-bold uppercase tracking-wide bg-stone-100 text-stone-700 border-stone-300">
      No Coordinates
    </span>
  );
}

function buildReviewPinIcon(status: CoordinateWorkflowStatus, isSelected: boolean): L.DivIcon {
  const color = status === 'VERIFIED' ? '#059669' : '#D97706';
  const dash = status === 'VERIFIED' ? '' : 'stroke-dasharray="3 2"';
  const size = isSelected ? 32 : 24;
  return L.divIcon({
    html: `<div style="width:${size}px;height:${size}px;display:flex;align-items:center;justify-content:center;filter:drop-shadow(0 2px 4px rgba(0,0,0,0.35));">
      <svg width="${size}" height="${size}" viewBox="0 0 32 32" xmlns="http://www.w3.org/2000/svg">
        <circle cx="16" cy="16" r="${isSelected ? 12 : 10}" fill="${color}" stroke="${isSelected ? '#103C2E' : '#ffffff'}" stroke-width="${isSelected ? 3 : 2}" ${dash}></circle>
        ${status === 'VERIFIED'
          ? '<path d="M11 16l3.2 3.2L21 12.5" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" fill="none"/>'
          : '<circle cx="16" cy="16" r="3.5" fill="#fff"/>'}
      </svg>
    </div>`,
    className: 'gps-review-marker',
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    popupAnchor: [0, -size / 2],
  });
}

export const GpsCoordinateEnrollment: React.FC<Props> = ({ onBackToPublicMap, canEdit = true }) => {
  const [data, setData] = useState<EnrollmentMapData | null>(null);
  const [auditLogs, setAuditLogs] = useState<CoordinateAuditLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Dashboard / list filters
  const [lgaFilter, setLgaFilter] = useState('All');
  const [wardFilter, setWardFilter] = useState('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [coordStatusFilter, setCoordStatusFilter] = useState<'All' | CoordinateWorkflowStatus>('All');
  const [verificationFilter, setVerificationFilter] = useState<'All' | 'VERIFIED' | 'UNVERIFIED'>('All');

  // Dependent selection: LGA -> Ward -> Polling Unit
  const [selectLgaId, setSelectLgaId] = useState('');
  const [selectWardId, setSelectWardId] = useState('');
  const [selectedUnitId, setSelectedUnitId] = useState('');

  // Entry method state
  const [entryMethod, setEntryMethod] = useState<'device' | 'manual'>('device');
  const [draftLat, setDraftLat] = useState('');
  const [draftLng, setDraftLng] = useState('');
  const [draftSource, setDraftSource] = useState('Device GPS');
  const [capturingGps, setCapturingGps] = useState(false);
  const [lastReading, setLastReading] = useState<GpsCaptureReading | null>(null);
  const [accuracyLevel, setAccuracyLevel] = useState<GpsAccuracyLevel | null>(null);
  const [gpsWarning, setGpsWarning] = useState<string | null>(null);
  const [gpsError, setGpsError] = useState<string | null>(null);

  // Workflow mutation state
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [actionWarning, setActionWarning] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<ConfirmAction>(null);
  const [rejectReason, setRejectReason] = useState('');

  // Active workspace panel tab
  const [workspaceTab, setWorkspaceTab] = useState<'enroll' | 'review_map' | 'bulk_csv' | 'audit'>('enroll');

  // Bulk CSV state
  const [csvText, setCsvText] = useState('');
  const [csvDefaultSource, setCsvDefaultSource] = useState('CSV Field Import');
  const [csvPreview, setCsvPreview] = useState<CsvImportPreviewResult | null>(null);
  const [csvLoading, setCsvLoading] = useState(false);
  const [csvError, setCsvError] = useState<string | null>(null);
  const [csvSuccess, setCsvSuccess] = useState<string | null>(null);
  const [confirmOverwriteVerified, setConfirmOverwriteVerified] = useState(false);

  // Map refs (Preview Map + Admin Review Map)
  const [baseLayer, setBaseLayer] = useState<MapBaseLayerId>('hybrid');
  const previewContainerRef = useRef<HTMLDivElement | null>(null);
  const previewMapRef = useRef<L.Map | null>(null);
  const previewTileGroupRef = useRef<L.LayerGroup | null>(null);
  const previewLayerRef = useRef<L.LayerGroup | null>(null);
  const [previewTileWarn, setPreviewTileWarn] = useState(false);

  const reviewContainerRef = useRef<HTMLDivElement | null>(null);
  const reviewMapRef = useRef<L.Map | null>(null);
  const reviewTileGroupRef = useRef<L.LayerGroup | null>(null);
  const reviewLayerRef = useRef<L.LayerGroup | null>(null);
  const [reviewTileWarn, setReviewTileWarn] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [mapRes, auditRes] = await Promise.all([
        adminFetch('/api/admin/election/polling-units-map', { cache: 'no-store' }),
        adminFetch('/api/admin/election/polling-units/coordinates/audit', { cache: 'no-store' }),
      ]);

      const mapText = await mapRes.text();
      let mapJson: (EnrollmentMapData & { error?: string }) | null = null;
      try {
        mapJson = mapText ? (JSON.parse(mapText) as EnrollmentMapData & { error?: string }) : null;
      } catch {
        mapJson = null;
      }
      if (!mapRes.ok || !mapJson) {
        throw new Error(mapJson?.error || `Failed to load polling units (HTTP ${mapRes.status}).`);
      }

      setData({
        pollingUnits: Array.isArray(mapJson.pollingUnits) ? mapJson.pollingUnits : [],
        lgas: Array.isArray(mapJson.lgas) ? mapJson.lgas : [],
        wards: Array.isArray(mapJson.wards) ? mapJson.wards : [],
      });

      if (auditRes.ok) {
        const auditJson = (await auditRes.json()) as { auditLogs?: CoordinateAuditLog[] };
        setAuditLogs(Array.isArray(auditJson.auditLogs) ? auditJson.auditLogs : []);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to load GPS enrollment data from database.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const allUnits = useMemo(() => data?.pollingUnits || [], [data]);
  const lgas = useMemo(() => data?.lgas || [], [data]);
  const wards = useMemo(() => data?.wards || [], [data]);

  // Live stats calculated directly from database rows
  const globalStats = useMemo(() => computeGpsCoverageStats(allUnits), [allUnits]);

  const filterWards = useMemo(() => {
    if (lgaFilter === 'All') return wards;
    return wards.filter((w) => w.lgaId === lgaFilter || w.lgaName.toLowerCase() === lgaFilter.toLowerCase());
  }, [wards, lgaFilter]);

  const filteredUnits = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allUnits.filter((pu) => {
      const wfStatus = classifyCoordinateWorkflowStatus(pu.latitude, pu.longitude, pu.coordinateVerified);
      if (lgaFilter !== 'All' && pu.lgaId !== lgaFilter && pu.lgaName.toLowerCase() !== lgaFilter.toLowerCase()) {
        return false;
      }
      if (wardFilter !== 'All' && pu.wardId !== wardFilter && pu.wardName !== wardFilter) {
        return false;
      }
      if (coordStatusFilter !== 'All' && wfStatus !== coordStatusFilter) {
        return false;
      }
      if (verificationFilter === 'VERIFIED' && !pu.coordinateVerified) {
        return false;
      }
      if (verificationFilter === 'UNVERIFIED' && pu.coordinateVerified) {
        return false;
      }
      if (q) {
        const hit =
          pu.name.toLowerCase().includes(q) ||
          pu.code.toLowerCase().includes(q) ||
          pu.id.toLowerCase().includes(q) ||
          pu.wardName.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [allUnits, lgaFilter, wardFilter, coordStatusFilter, verificationFilter, searchQuery]);

  // Dependent dropdown options for LGA -> Ward -> Polling Unit
  const enrollWards = useMemo(() => {
    if (!selectLgaId) return [];
    return wards.filter((w) => w.lgaId === selectLgaId);
  }, [wards, selectLgaId]);

  const enrollUnits = useMemo(() => {
    if (!selectWardId) return [];
    return allUnits.filter((u) => u.wardId === selectWardId);
  }, [allUnits, selectWardId]);

  const selectedUnit = useMemo(() => {
    if (!selectedUnitId) return null;
    return allUnits.find((u) => u.id === selectedUnitId) || null;
  }, [allUnits, selectedUnitId]);

  const selectedUnitStatus: CoordinateWorkflowStatus = selectedUnit
    ? classifyCoordinateWorkflowStatus(
        selectedUnit.latitude,
        selectedUnit.longitude,
        selectedUnit.coordinateVerified
      )
    : 'NO_COORDINATES';

  const selectUnitForEnrollment = useCallback((pu: EnrollmentUnit) => {
    setSelectLgaId(pu.lgaId);
    setSelectWardId(pu.wardId);
    setSelectedUnitId(pu.id);
    setDraftLat(pu.latitude !== null ? String(pu.latitude) : '');
    setDraftLng(pu.longitude !== null ? String(pu.longitude) : '');
    setDraftSource(pu.coordinateSource || 'Device GPS');
    setLastReading(null);
    setAccuracyLevel(null);
    setGpsWarning(null);
    setGpsError(null);
    setActionError(null);
    setActionSuccess(null);
    setActionWarning(null);
    setConfirmAction(null);
    setRejectReason('');
  }, []);

  // Live validation of draft coordinates
  const draftValidation = useMemo(() => {
    if (draftLat.trim() === '' && draftLng.trim() === '') return null;
    return validateCoordinatePair(draftLat, draftLng);
  }, [draftLat, draftLng]);

  const draftRegionWarning = useMemo(() => {
    if (!draftValidation?.valid || draftValidation.latitude === null || draftValidation.longitude === null) {
      return null;
    }
    return isOutsideSokotoRegion(draftValidation.latitude, draftValidation.longitude)
      ? 'Coordinates appear outside the typical Sokoto State / Yabo-Shagari region. Confirm before verifying.'
      : null;
  }, [draftValidation]);

  // Initialize & sync Preview Map (Enrollment tab)
  useEffect(() => {
    if (workspaceTab !== 'enroll') return;
    const container = previewContainerRef.current;
    if (!container || previewMapRef.current) return;

    let map: L.Map;
    try {
      setPreviewTileWarn(false);
      map = L.map(container, {
        center: DEFAULT_CENTER,
        zoom: DEFAULT_ZOOM,
        zoomControl: true,
        scrollWheelZoom: true,
        preferCanvas: true,
      });
      const tileGroup = L.layerGroup().addTo(map);
      attachBaseTileLayers(tileGroup, baseLayer, {
        onTileError: () => setPreviewTileWarn(true),
        onTileLoad: () => setPreviewTileWarn(false),
      });
      previewTileGroupRef.current = tileGroup;
      previewLayerRef.current = L.layerGroup().addTo(map);
      previewMapRef.current = map;
    } catch {
      return;
    }

    let resizeObs: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObs = new ResizeObserver(() => {
        if (previewMapRef.current === map) {
          try {
            map.invalidateSize({ pan: false });
          } catch {
            // ignore
          }
        }
      });
      resizeObs.observe(container);
    }

    const timer = window.setTimeout(() => {
      if (previewMapRef.current === map) {
        try {
          map.invalidateSize();
        } catch {
          // ignore
        }
      }
    }, 180);

    return () => {
      window.clearTimeout(timer);
      resizeObs?.disconnect();
      try {
        map.remove();
      } catch {
        // ignore
      }
      previewMapRef.current = null;
      previewTileGroupRef.current = null;
      previewLayerRef.current = null;
    };
  }, [workspaceTab]);

  useEffect(() => {
    if (previewTileGroupRef.current) {
      setPreviewTileWarn(false);
      attachBaseTileLayers(previewTileGroupRef.current, baseLayer, {
        onTileError: () => setPreviewTileWarn(true),
        onTileLoad: () => setPreviewTileWarn(false),
      });
    }
    if (reviewTileGroupRef.current) {
      setReviewTileWarn(false);
      attachBaseTileLayers(reviewTileGroupRef.current, baseLayer, {
        onTileError: () => setReviewTileWarn(true),
        onTileLoad: () => setReviewTileWarn(false),
      });
    }
  }, [baseLayer]);

  useEffect(() => {
    const map = previewMapRef.current;
    const layer = previewLayerRef.current;
    if (!map || !layer) return;
    layer.clearLayers();

    if (draftValidation?.valid && draftValidation.latitude !== null && draftValidation.longitude !== null) {
      const latLng: [number, number] = [draftValidation.latitude, draftValidation.longitude];
      const isMatchesVerified =
        selectedUnit?.coordinateVerified === true &&
        selectedUnit.latitude === draftValidation.latitude &&
        selectedUnit.longitude === draftValidation.longitude;
      const pinStatus: CoordinateWorkflowStatus = isMatchesVerified ? 'VERIFIED' : 'COORDINATES_SUBMITTED';

      if (lastReading && Number.isFinite(lastReading.accuracy) && lastReading.accuracy > 0) {
        L.circle(latLng, {
          radius: lastReading.accuracy,
          color: accuracyLevel === 'good' ? '#059669' : '#D97706',
          fillColor: accuracyLevel === 'good' ? '#10B981' : '#F59E0B',
          fillOpacity: 0.14,
          weight: 1.5,
        }).addTo(layer);
      }

      const marker = L.marker(latLng, { icon: buildReviewPinIcon(pinStatus, true) });
      marker.bindPopup(
        `<div style="font-family:Plus Jakarta Sans,system-ui,sans-serif;font-size:12px;">
          <div style="font-weight:800;color:#103C2E;">${escapeHtml(selectedUnit?.name || 'Draft Location')}</div>
          <div style="font-family:JetBrains Mono,monospace;font-size:11px;color:#444;">${draftValidation.latitude}, ${draftValidation.longitude}</div>
          <div style="font-size:10px;font-weight:700;color:${pinStatus === 'VERIFIED' ? '#059669' : '#B45309'};margin-top:3px;">
            ${pinStatus === 'VERIFIED' ? 'Verified Coordinate' : 'Draft / Unverified Preview'}
          </div>
        </div>`
      );
      marker.addTo(layer);
      map.setView(latLng, Math.max(map.getZoom(), 15));
    }
  }, [draftValidation, lastReading, accuracyLevel, selectedUnit]);

  // Initialize & sync Admin-Only Review Map (includes unverified coordinates)
  const reviewableUnits = useMemo(() => {
    return filteredUnits.filter(
      (pu) =>
        typeof pu.latitude === 'number' &&
        typeof pu.longitude === 'number' &&
        Number.isFinite(pu.latitude) &&
        Number.isFinite(pu.longitude)
    );
  }, [filteredUnits]);

  useEffect(() => {
    if (workspaceTab !== 'review_map') return;
    const container = reviewContainerRef.current;
    if (!container || reviewMapRef.current) return;

    let map: L.Map;
    try {
      setReviewTileWarn(false);
      map = L.map(container, {
        center: DEFAULT_CENTER,
        zoom: DEFAULT_ZOOM,
        zoomControl: true,
        scrollWheelZoom: true,
        preferCanvas: true,
      });
      const tileGroup = L.layerGroup().addTo(map);
      attachBaseTileLayers(tileGroup, baseLayer, {
        onTileError: () => setReviewTileWarn(true),
        onTileLoad: () => setReviewTileWarn(false),
      });
      reviewTileGroupRef.current = tileGroup;
      reviewLayerRef.current = L.layerGroup().addTo(map);
      reviewMapRef.current = map;
    } catch {
      return;
    }

    let resizeObs: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObs = new ResizeObserver(() => {
        if (reviewMapRef.current === map) {
          try {
            map.invalidateSize({ pan: false });
          } catch {
            // ignore
          }
        }
      });
      resizeObs.observe(container);
    }

    const timer = window.setTimeout(() => {
      if (reviewMapRef.current === map) {
        try {
          map.invalidateSize();
        } catch {
          // ignore
        }
      }
    }, 180);

    return () => {
      window.clearTimeout(timer);
      resizeObs?.disconnect();
      try {
        map.remove();
      } catch {
        // ignore
      }
      reviewMapRef.current = null;
      reviewTileGroupRef.current = null;
      reviewLayerRef.current = null;
    };
  }, [workspaceTab]);

  useEffect(() => {
    const map = reviewMapRef.current;
    const layer = reviewLayerRef.current;
    if (!map || !layer || workspaceTab !== 'review_map') return;
    layer.clearLayers();

    const pts: Array<[number, number]> = [];
    for (const pu of reviewableUnits) {
      const lat = pu.latitude as number;
      const lng = pu.longitude as number;
      const wfStatus = classifyCoordinateWorkflowStatus(lat, lng, pu.coordinateVerified);
      const marker = L.marker([lat, lng], {
        icon: buildReviewPinIcon(wfStatus, pu.id === selectedUnitId),
        title: `${pu.name} (${pu.code})`,
      });
      marker.bindPopup(
        `<div style="font-family:Plus Jakarta Sans,system-ui,sans-serif;font-size:12px;min-width:190px;">
          <div style="font-family:JetBrains Mono,monospace;font-size:10px;color:#103C2E;font-weight:700;">${escapeHtml(pu.code)}</div>
          <div style="font-weight:800;color:#103C2E;margin-top:2px;">${escapeHtml(pu.name)}</div>
          <div style="font-size:11px;color:#6B716D;">${escapeHtml(pu.lgaName)} • ${escapeHtml(pu.wardName)}</div>
          <div style="margin-top:5px;font-family:JetBrains Mono,monospace;font-size:11px;">${lat}, ${lng}</div>
          <div style="margin-top:4px;font-size:10px;font-weight:700;color:${wfStatus === 'VERIFIED' ? '#059669' : '#B45309'};">
            ${wfStatus === 'VERIFIED' ? 'VERIFIED (Visible on public map)' : 'UNVERIFIED (Admin review only)'}
          </div>
        </div>`
      );
      marker.on('click', () => {
        selectUnitForEnrollment(pu);
      });
      marker.addTo(layer);
      pts.push([lat, lng]);
    }

    if (pts.length > 0) {
      map.fitBounds(L.latLngBounds(pts), { padding: [44, 44], maxZoom: 15 });
    } else {
      map.setView(DEFAULT_CENTER, DEFAULT_ZOOM);
    }
  }, [reviewableUnits, selectedUnitId, workspaceTab, selectUnitForEnrollment]);

  const handleCaptureDeviceGps = async () => {
    setCapturingGps(true);
    setGpsError(null);
    setGpsWarning(null);
    setActionError(null);
    setActionSuccess(null);
    try {
      const result = await captureDeviceGps();
      if (!result.ok) {
        setGpsError(result.error.message);
        return;
      }
      setLastReading(result.reading);
      setAccuracyLevel(result.accuracyLevel);
      setGpsWarning(result.warning);
      setDraftLat(String(result.reading.latitude));
      setDraftLng(String(result.reading.longitude));
      setDraftSource('Device GPS');
      setEntryMethod('device');
    } finally {
      setCapturingGps(false);
    }
  };

  const executeCoordinateAction = async (
    action: 'SAVE_UNVERIFIED' | 'VERIFY' | 'REVOKE_VERIFICATION' | 'CLEAR' | 'REJECT' | 'REQUEST_RECAPTURE'
  ) => {
    if (!selectedUnit || !canEdit) return;
    if (action === 'REJECT' || action === 'REQUEST_RECAPTURE') {
      if (!rejectReason.trim()) {
        setActionError('Please enter a clear reason for the assigned agent before confirming.');
        return;
      }
    }
    setSaving(true);
    setActionError(null);
    setActionSuccess(null);
    setActionWarning(null);
    setConfirmAction(null);
    try {
      let body: Record<string, unknown>;
      if (action === 'REJECT' || action === 'REQUEST_RECAPTURE') {
        body = { action, reason: rejectReason.trim() };
      } else if (action === 'CLEAR') {
        body = { action: 'CLEAR' };
      } else if (action === 'REVOKE_VERIFICATION') {
        body = { action: 'REVOKE_VERIFICATION' };
      } else if (action === 'VERIFY') {
        const useDraft = draftLat.trim() !== '' || draftLng.trim() !== '';
        body = useDraft
          ? {
              action: 'VERIFY',
              latitude: draftLat.trim(),
              longitude: draftLng.trim(),
              source: draftSource.trim() || 'Admin Verified Entry',
            }
          : { action: 'VERIFY' };
      } else {
        body = {
          action: 'SAVE_UNVERIFIED',
          latitude: draftLat.trim(),
          longitude: draftLng.trim(),
          source: draftSource.trim() || (entryMethod === 'device' ? 'Device GPS' : 'Manual Admin Entry'),
        };
      }

      const res = await adminFetch(
        `/api/admin/polling-units/${encodeURIComponent(selectedUnit.id)}/coordinates`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }
      );
      const json = (await res.json()) as {
        success?: boolean;
        error?: string;
        warning?: string;
        pollingUnit?: EnrollmentUnit;
      };
      if (!res.ok) {
        throw new Error(json.error || `Coordinate update failed (HTTP ${res.status}).`);
      }

      const messages: Record<typeof action, string> = {
        SAVE_UNVERIFIED: 'Coordinates saved as unverified and queued for admin review.',
        VERIFY: 'Coordinates verified. This polling unit is now eligible for the public map.',
        REVOKE_VERIFICATION: 'Verification revoked. Coordinates were preserved for admin review and removed from the public map.',
        REJECT: 'GPS submission rejected and assigned agent notified with your reason.',
        REQUEST_RECAPTURE: 'Recapture requested. Unverified coordinates were cleared and the assigned agent notified.',
        CLEAR: 'Coordinates cleared back to NO_COORDINATES.',
      };
      setActionSuccess(messages[action]);
      if (action === 'REJECT' || action === 'REQUEST_RECAPTURE') {
        setRejectReason('');
      }
      if (json.warning) setActionWarning(json.warning);

      await loadData();
      if (json.pollingUnit) {
        setDraftLat(json.pollingUnit.latitude !== null ? String(json.pollingUnit.latitude) : '');
        setDraftLng(json.pollingUnit.longitude !== null ? String(json.pollingUnit.longitude) : '');
        setDraftSource(json.pollingUnit.coordinateSource || 'Device GPS');
      }
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : 'Unable to update coordinates.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveUnverifiedClick = () => {
    if (!selectedUnit) return;
    const check = validateCoordinatePair(draftLat, draftLng);
    if (!check.valid) {
      setActionError(check.error || 'Valid latitude and longitude are required.');
      return;
    }
    if (selectedUnit.coordinateVerified) {
      setConfirmAction({ type: 'OVERWRITE_VERIFIED_SAVE' });
      return;
    }
    void executeCoordinateAction('SAVE_UNVERIFIED');
  };

  const handleExportCsv = async () => {
    setCsvError(null);
    setCsvSuccess(null);
    try {
      const params = new URLSearchParams();
      if (lgaFilter !== 'All') params.set('lgaId', lgaFilter);
      if (wardFilter !== 'All') params.set('wardId', wardFilter);
      if (coordStatusFilter !== 'All') params.set('status', coordStatusFilter);
      const res = await adminFetch(
        `/api/admin/election/polling-units/coordinates/export-csv?${params.toString()}`,
        { cache: 'no-store' }
      );
      if (!res.ok) {
        const errJson = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(errJson?.error || `CSV export failed (HTTP ${res.status}).`);
      }
      const csv = await res.text();
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `danmaje-polling-units-gps-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setCsvSuccess('Polling units CSV exported for field GPS collection.');
    } catch (err: unknown) {
      setCsvError(err instanceof Error ? err.message : 'Unable to export CSV.');
    }
  };

  const handleCsvFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setCsvError(null);
    setCsvSuccess(null);
    setCsvPreview(null);
    setConfirmOverwriteVerified(false);
    const reader = new FileReader();
    reader.onload = () => {
      setCsvText(String(reader.result || ''));
    };
    reader.onerror = () => {
      setCsvError('Failed to read the selected CSV file.');
    };
    reader.readAsText(file);
  };

  const handlePreviewCsv = async () => {
    if (!csvText.trim()) {
      setCsvError('Upload or paste CSV content before previewing.');
      return;
    }
    setCsvLoading(true);
    setCsvError(null);
    setCsvSuccess(null);
    setConfirmOverwriteVerified(false);
    try {
      const res = await adminFetch('/api/admin/election/polling-units/coordinates/import-preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          csv: csvText,
          defaultSource: csvDefaultSource.trim() || 'CSV Field Import',
        }),
      });
      const json = (await res.json()) as CsvImportPreviewResult & { error?: string };
      if (!res.ok) {
        throw new Error(json.error || `CSV preview failed (HTTP ${res.status}).`);
      }
      setCsvPreview(json);
    } catch (err: unknown) {
      setCsvError(err instanceof Error ? err.message : 'Unable to validate CSV.');
    } finally {
      setCsvLoading(false);
    }
  };

  const handleConfirmCsvImport = async () => {
    if (!csvPreview || csvPreview.validRows.length === 0) return;
    if (csvPreview.overwriteVerifiedCount > 0 && !confirmOverwriteVerified) {
      setCsvError('Confirm overwriting existing verified coordinates before importing.');
      return;
    }
    setCsvLoading(true);
    setCsvError(null);
    setCsvSuccess(null);
    try {
      const res = await adminFetch('/api/admin/election/polling-units/coordinates/import-confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          csv: csvText,
          defaultSource: csvDefaultSource.trim() || 'CSV Field Import',
          confirmOverwriteVerified,
        }),
      });
      const json = (await res.json()) as {
        success?: boolean;
        importedCount?: number;
        rejectedCount?: number;
        failedRows?: Array<{ code: string; reason: string }>;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(json.error || `CSV import failed (HTTP ${res.status}).`);
      }
      setCsvSuccess(
        `Imported ${json.importedCount || 0} row(s) as UNVERIFIED (${json.rejectedCount || 0} rejected, ${json.failedRows?.length || 0} failed).`
      );
      setCsvPreview(null);
      setConfirmOverwriteVerified(false);
      await loadData();
    } catch (err: unknown) {
      setCsvError(err instanceof Error ? err.message : 'Unable to commit CSV import.');
    } finally {
      setCsvLoading(false);
    }
  };

  if (loading && !data) {
    return (
      <div className="py-16 text-center bg-white rounded-3xl border border-stone-200 space-y-3">
        <RefreshCw className="w-7 h-7 animate-spin text-[#103C2E] mx-auto" />
        <p className="text-xs font-bold text-stone-600 uppercase tracking-wider">
          Loading Polling Unit GPS Enrollment Workspace...
        </p>
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="py-14 px-6 text-center bg-white rounded-3xl border border-rose-200 space-y-4">
        <AlertTriangle className="w-9 h-9 text-rose-600 mx-auto" />
        <h3 className="text-base font-extrabold text-[#103C2E]">Unable to Load GPS Enrollment Data</h3>
        <p className="text-xs text-stone-600 max-w-md mx-auto">{error}</p>
        <button
          type="button"
          onClick={() => void loadData()}
          className="px-4 py-2 rounded-xl bg-[#103C2E] text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" /> Retry
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-5 pb-10">
      {/* Header & Live Supabase Coverage KPIs */}
      <div className="bg-gradient-to-br from-[#09291F] via-[#103C2E] to-[#0A261E] text-white rounded-3xl p-5 sm:p-6 shadow-xl border border-emerald-500/30 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-emerald-200 bg-emerald-950/70 px-3 py-1 rounded-md border border-emerald-500/30">
              <Navigation className="w-3.5 h-3.5 text-[#C6A15B]" />
              GPS Coordinate Enrollment &amp; Verification
            </div>
            <h2 className="text-xl sm:text-2xl font-extrabold font-['Manrope'] text-white">
              Yabo &amp; Shagari Polling Unit GIS Control
            </h2>
            <p className="text-xs text-stone-200 max-w-2xl">
              Workflow: <span className="font-mono font-bold text-[#C6A15B]">NO_COORDINATES</span> &rarr;{' '}
              <span className="font-mono font-bold text-amber-300">COORDINATES_SUBMITTED</span> &rarr;{' '}
              <span className="font-mono font-bold text-emerald-300">VERIFIED</span>. Only verified coordinates appear on
              the public map.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {onBackToPublicMap && (
              <button
                type="button"
                onClick={onBackToPublicMap}
                className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold border border-white/20 cursor-pointer"
              >
                Verified Map View
              </button>
            )}
            <button
              type="button"
              onClick={() => void loadData()}
              disabled={loading}
              className="px-3 py-2 rounded-xl bg-emerald-800/80 hover:bg-emerald-700 text-white text-xs font-bold border border-emerald-500/40 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-2.5">
          {[
            { label: 'Total PUs', value: globalStats.totalPollingUnits, color: 'text-[#C6A15B]' },
            { label: 'With Coords', value: globalStats.unitsWithCoordinates, color: 'text-sky-300' },
            { label: 'Verified', value: globalStats.verifiedUnits, color: 'text-emerald-300' },
            { label: 'Pending Review', value: globalStats.pendingVerification, color: 'text-amber-300' },
            { label: 'No Coords', value: globalStats.unitsWithoutCoordinates, color: 'text-stone-200' },
            { label: 'Coverage %', value: `${globalStats.coordinateCoveragePercent}%`, color: 'text-sky-200' },
            { label: 'Verified %', value: `${globalStats.verificationCompletionPercent}%`, color: 'text-emerald-200' },
          ].map((item) => (
            <div
              key={item.label}
              className="bg-emerald-950/75 border border-emerald-500/30 rounded-2xl p-3 text-center"
            >
              <div className={`text-xl font-extrabold font-mono tabular-nums ${item.color}`}>{item.value}</div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-100 mt-0.5">
                {item.label}
              </div>
            </div>
          ))}
        </div>

        {/* Progress Bars */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
          <div className="space-y-1">
            <div className="flex justify-between text-[11px] font-semibold text-emerald-100">
              <span>Coordinate Coverage</span>
              <span className="font-mono">
                {globalStats.unitsWithCoordinates} / {globalStats.totalPollingUnits} ({globalStats.coordinateCoveragePercent}%)
              </span>
            </div>
            <div className="h-2 rounded-full bg-emerald-950 overflow-hidden border border-emerald-600/40">
              <div
                className="h-full bg-sky-400 transition-all"
                style={{ width: `${Math.min(100, globalStats.coordinateCoveragePercent)}%` }}
              />
            </div>
          </div>
          <div className="space-y-1">
            <div className="flex justify-between text-[11px] font-semibold text-emerald-100">
              <span>Verification Completion</span>
              <span className="font-mono">
                {globalStats.verifiedUnits} / {globalStats.totalPollingUnits} ({globalStats.verificationCompletionPercent}%)
              </span>
            </div>
            <div className="h-2 rounded-full bg-emerald-950 overflow-hidden border border-emerald-600/40">
              <div
                className="h-full bg-emerald-400 transition-all"
                style={{ width: `${Math.min(100, globalStats.verificationCompletionPercent)}%` }}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Workspace Navigation Tabs */}
      <div className="flex flex-wrap gap-2 bg-white p-2 rounded-2xl border border-stone-200 shadow-sm">
        {[
          { id: 'enroll' as const, label: 'Enroll & Verify', icon: Crosshair },
          { id: 'review_map' as const, label: `Admin Review Map (${reviewableUnits.length})`, icon: Eye },
          { id: 'bulk_csv' as const, label: 'Bulk CSV Import / Export', icon: FileSpreadsheet },
          { id: 'audit' as const, label: `Audit History (${auditLogs.length})`, icon: History },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = workspaceTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setWorkspaceTab(tab.id)}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold uppercase tracking-wide inline-flex items-center gap-1.5 cursor-pointer transition ${
                active ? 'bg-[#103C2E] text-white' : 'bg-stone-100 text-stone-700 hover:bg-stone-200'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Global Filters */}
      <div className="bg-white rounded-2xl p-4 border border-stone-200 shadow-sm grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
        <div>
          <label className="block text-[10px] font-bold text-stone-500 uppercase mb-1">LGA Filter</label>
          <select
            value={lgaFilter}
            onChange={(e) => {
              setLgaFilter(e.target.value);
              setWardFilter('All');
            }}
            className="w-full p-2 rounded-xl border border-stone-300 bg-white font-medium"
          >
            <option value="All">All LGAs ({lgas.length})</option>
            {lgas.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name} ({l.code})
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-[10px] font-bold text-stone-500 uppercase mb-1">Ward Filter</label>
          <select
            value={wardFilter}
            onChange={(e) => setWardFilter(e.target.value)}
            className="w-full p-2 rounded-xl border border-stone-300 bg-white font-medium"
          >
            <option value="All">All Wards ({filterWards.length})</option>
            {filterWards.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name} ({w.lgaName})
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-[10px] font-bold text-stone-500 uppercase mb-1">Search PU / Code</label>
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Name, code, or ID..."
            className="w-full p-2 rounded-xl border border-stone-300 bg-stone-50 focus:bg-white focus:ring-2 focus:ring-[#103C2E]"
          />
        </div>

        <div>
          <label className="block text-[10px] font-bold text-stone-500 uppercase mb-1">Coordinate Status</label>
          <select
            value={coordStatusFilter}
            onChange={(e) => setCoordStatusFilter(e.target.value as 'All' | CoordinateWorkflowStatus)}
            className="w-full p-2 rounded-xl border border-stone-300 bg-white font-medium"
          >
            <option value="All">All Statuses</option>
            <option value="NO_COORDINATES">No Coordinates</option>
            <option value="COORDINATES_SUBMITTED">Pending Verification</option>
            <option value="VERIFIED">Verified</option>
          </select>
        </div>

        <div>
          <label className="block text-[10px] font-bold text-stone-500 uppercase mb-1">Verification Filter</label>
          <select
            value={verificationFilter}
            onChange={(e) => setVerificationFilter(e.target.value as 'All' | 'VERIFIED' | 'UNVERIFIED')}
            className="w-full p-2 rounded-xl border border-stone-300 bg-white font-medium"
          >
            <option value="All">All Records</option>
            <option value="VERIFIED">Verified Only</option>
            <option value="UNVERIFIED">Unverified / Missing</option>
          </select>
        </div>
      </div>

      {/* ENROLL & VERIFY TAB */}
      {workspaceTab === 'enroll' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          {/* Dependent Selection & Entry Form */}
          <div className="xl:col-span-6 space-y-4">
            <div className="bg-white rounded-3xl p-5 border border-stone-200 shadow-sm space-y-4">
              <h3 className="font-['Manrope'] font-extrabold text-sm uppercase text-[#103C2E] flex items-center gap-2">
                <MapPin className="w-4 h-4 text-[#C6A15B]" />
                1. Select Polling Unit (LGA &rarr; Ward &rarr; Polling Unit)
              </h3>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="block text-[10px] font-bold text-stone-500 uppercase mb-1">LGA</label>
                  <select
                    value={selectLgaId}
                    onChange={(e) => {
                      setSelectLgaId(e.target.value);
                      setSelectWardId('');
                      setSelectedUnitId('');
                    }}
                    className="w-full p-2.5 rounded-xl border border-stone-300 bg-white font-medium"
                  >
                    <option value="">Select LGA...</option>
                    {lgas.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name} ({l.code})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-stone-500 uppercase mb-1">Ward</label>
                  <select
                    value={selectWardId}
                    disabled={!selectLgaId}
                    onChange={(e) => {
                      setSelectWardId(e.target.value);
                      setSelectedUnitId('');
                    }}
                    className="w-full p-2.5 rounded-xl border border-stone-300 bg-white font-medium disabled:bg-stone-100"
                  >
                    <option value="">Select Ward...</option>
                    {enrollWards.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name} ({w.code})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="text-xs">
                <label className="block text-[10px] font-bold text-stone-500 uppercase mb-1">
                  Polling Unit ({enrollUnits.length})
                </label>
                <select
                  value={selectedUnitId}
                  disabled={!selectWardId}
                  onChange={(e) => {
                    const pu = allUnits.find((u) => u.id === e.target.value);
                    if (pu) selectUnitForEnrollment(pu);
                  }}
                  className="w-full p-2.5 rounded-xl border border-stone-300 bg-white font-medium disabled:bg-stone-100"
                >
                  <option value="">Select Polling Unit...</option>
                  {enrollUnits.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.code} — {u.name}
                    </option>
                  ))}
                </select>
              </div>

              {selectedUnit && (
                <div className="bg-stone-50 border border-stone-200 rounded-2xl p-3.5 text-xs space-y-2">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="font-mono font-bold text-[11px] text-[#103C2E]">{selectedUnit.code}</div>
                      <div className="font-extrabold text-sm text-[#103C2E]">{selectedUnit.name}</div>
                      <div className="text-[11px] text-stone-500">
                        {selectedUnit.lgaName} LGA &bull; {selectedUnit.wardName} &bull; ID:{' '}
                        <span className="font-mono">{selectedUnit.id}</span>
                      </div>
                    </div>
                    {workflowBadge(selectedUnitStatus)}
                  </div>
                  <div className="grid grid-cols-2 gap-2 pt-1 border-t border-stone-200 text-[11px]">
                    <div>
                      <span className="text-stone-500 block">Stored Coordinates</span>
                      <span className="font-mono font-bold text-stone-800">
                        {selectedUnit.latitude !== null && selectedUnit.longitude !== null
                          ? `${selectedUnit.latitude}, ${selectedUnit.longitude}`
                          : 'None'}
                      </span>
                    </div>
                    <div>
                      <span className="text-stone-500 block">Verified Timestamp</span>
                      <span className="font-medium text-stone-800">
                        {formatDateTime(selectedUnit.coordinateVerifiedAt)}
                      </span>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Coordinate Entry */}
            <div className="bg-white rounded-3xl p-5 border border-stone-200 shadow-sm space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-['Manrope'] font-extrabold text-sm uppercase text-[#103C2E] flex items-center gap-2">
                  <Crosshair className="w-4 h-4 text-[#C6A15B]" />
                  2. Capture or Enter GPS Coordinates
                </h3>
                <div className="flex gap-1 bg-stone-100 p-1 rounded-xl">
                  <button
                    type="button"
                    onClick={() => setEntryMethod('device')}
                    className={`px-3 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                      entryMethod === 'device' ? 'bg-[#103C2E] text-white' : 'text-stone-600'
                    }`}
                  >
                    Device GPS
                  </button>
                  <button
                    type="button"
                    onClick={() => setEntryMethod('manual')}
                    className={`px-3 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                      entryMethod === 'manual' ? 'bg-[#103C2E] text-white' : 'text-stone-600'
                    }`}
                  >
                    Manual Entry
                  </button>
                </div>
              </div>

              {entryMethod === 'device' && (
                <div className="bg-stone-50 border border-stone-200 rounded-2xl p-4 space-y-3">
                  <p className="text-xs text-stone-600 leading-relaxed">
                    Capture the device&apos;s current GPS reading directly at the polling unit. Permission is requested
                    explicitly; captured readings are never automatically marked verified.
                  </p>
                  <button
                    type="button"
                    disabled={!selectedUnit || !canEdit || capturingGps}
                    onClick={() => void handleCaptureDeviceGps()}
                    className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-[#103C2E] hover:bg-[#09291F] disabled:opacity-50 text-white text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Navigation className={`w-3.5 h-3.5 ${capturingGps ? 'animate-pulse' : ''}`} />
                    {capturingGps
                      ? 'Acquiring GPS Signal...'
                      : lastReading
                        ? 'Recapture Device GPS'
                        : 'Capture Device GPS'}
                  </button>

                  {gpsError && (
                    <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 font-semibold">
                      {gpsError}
                    </div>
                  )}

                  {lastReading && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px] bg-white border border-stone-200 rounded-xl p-3">
                      <div>
                        <span className="text-stone-500 block">Captured Lat / Lng</span>
                        <span className="font-mono font-bold text-[#103C2E]">
                          {lastReading.latitude}, {lastReading.longitude}
                        </span>
                      </div>
                      <div>
                        <span className="text-stone-500 block">Accuracy</span>
                        <span
                          className={`font-mono font-bold ${
                            accuracyLevel === 'good'
                              ? 'text-emerald-700'
                              : accuracyLevel === 'fair'
                                ? 'text-amber-700'
                                : 'text-rose-700'
                          }`}
                        >
                          ±{lastReading.accuracy}m ({accuracyLevel})
                        </span>
                      </div>
                      <div>
                        <span className="text-stone-500 block">Captured At</span>
                        <span className="font-medium text-stone-700">{formatDateTime(lastReading.timestamp)}</span>
                      </div>
                    </div>
                  )}

                  {gpsWarning && (
                    <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-xs text-amber-900 font-medium flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                      <span>{gpsWarning}</span>
                    </div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="block text-[10px] font-bold text-stone-600 uppercase mb-1">
                    Latitude (-90 to 90)
                  </label>
                  <input
                    type="number"
                    step="any"
                    value={draftLat}
                    disabled={!selectedUnit || !canEdit}
                    onChange={(e) => setDraftLat(e.target.value)}
                    placeholder="e.g. 12.712345"
                    className="w-full p-2.5 rounded-xl border border-stone-300 font-mono bg-white disabled:bg-stone-100 focus:ring-2 focus:ring-[#103C2E]"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-stone-600 uppercase mb-1">
                    Longitude (-180 to 180)
                  </label>
                  <input
                    type="number"
                    step="any"
                    value={draftLng}
                    disabled={!selectedUnit || !canEdit}
                    onChange={(e) => setDraftLng(e.target.value)}
                    placeholder="e.g. 5.012345"
                    className="w-full p-2.5 rounded-xl border border-stone-300 font-mono bg-white disabled:bg-stone-100 focus:ring-2 focus:ring-[#103C2E]"
                  />
                </div>
              </div>

              <div className="text-xs">
                <label className="block text-[10px] font-bold text-stone-600 uppercase mb-1">
                  Coordinate Source
                </label>
                <input
                  list="gps-source-suggestions"
                  type="text"
                  value={draftSource}
                  disabled={!selectedUnit || !canEdit}
                  onChange={(e) => setDraftSource(e.target.value)}
                  maxLength={120}
                  placeholder="Device GPS / Field Survey Team / Manual Admin Entry"
                  className="w-full p-2.5 rounded-xl border border-stone-300 bg-white disabled:bg-stone-100 focus:ring-2 focus:ring-[#103C2E]"
                />
                <datalist id="gps-source-suggestions">
                  {SOURCE_OPTIONS.map((opt) => (
                    <option key={opt} value={opt} />
                  ))}
                </datalist>
              </div>

              {draftValidation && !draftValidation.valid && (
                <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 font-semibold">
                  {draftValidation.error}
                </div>
              )}

              {draftRegionWarning && (
                <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-300 text-xs text-amber-900">
                  {draftRegionWarning}
                </div>
              )}

              {actionError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 font-semibold">
                  {actionError}
                </div>
              )}
              {actionSuccess && (
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 font-semibold flex items-center gap-2">
                  <Check className="w-4 h-4 shrink-0" />
                  <span>{actionSuccess}</span>
                </div>
              )}
              {actionWarning && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-xs text-amber-900">
                  {actionWarning}
                </div>
              )}

              {/* Inline Sensitive Action Confirmation */}
              {confirmAction && selectedUnit && (
                <div className="p-4 rounded-2xl bg-amber-50 border-2 border-amber-400 space-y-3 text-xs">
                  <div className="font-extrabold text-[#103C2E]">
                    {confirmAction.type === 'VERIFY' && 'Confirm Coordinate Verification'}
                    {confirmAction.type === 'REVOKE_VERIFICATION' && 'Confirm Verification Revocation'}
                    {confirmAction.type === 'OVERWRITE_VERIFIED_SAVE' && 'Confirm Overwriting Verified Coordinates'}
                    {confirmAction.type === 'REJECT' && 'Reject Agent GPS Submission'}
                    {confirmAction.type === 'REQUEST_RECAPTURE' && 'Request GPS Recapture from Agent'}
                    {confirmAction.type === 'CLEAR' && 'Confirm Clearing Coordinates'}
                  </div>
                  <p className="text-stone-700 leading-relaxed">
                    {confirmAction.type === 'VERIFY' &&
                      `Publish ${draftLat || selectedUnit.latitude}, ${draftLng || selectedUnit.longitude} for ${selectedUnit.name} (${selectedUnit.code}) to the public polling unit map?`}
                    {confirmAction.type === 'REVOKE_VERIFICATION' &&
                      `Remove ${selectedUnit.name} (${selectedUnit.code}) from the public map? Its coordinates will be retained for admin review.`}
                    {confirmAction.type === 'OVERWRITE_VERIFIED_SAVE' &&
                      `This unit already has verified coordinates. Saving new unverified coordinates will unpublish it from the public map until re-verified.`}
                    {confirmAction.type === 'REJECT' &&
                      `Reject the submitted coordinates for ${selectedUnit.name} (${selectedUnit.code})? The unverified coordinates will be cleared and the assigned agent will see your reason in their dashboard.`}
                    {confirmAction.type === 'REQUEST_RECAPTURE' &&
                      `Require the assigned agent at ${selectedUnit.name} (${selectedUnit.code}) to recapture GPS on-site? Current unverified coordinates will be cleared until resubmitted.`}
                    {confirmAction.type === 'CLEAR' &&
                      `Clear all coordinates for ${selectedUnit.name} (${selectedUnit.code}) and reset it to NO_COORDINATES?`}
                  </p>
                  {(confirmAction.type === 'REJECT' || confirmAction.type === 'REQUEST_RECAPTURE') && (
                    <div className="space-y-1">
                      <label
                        htmlFor="admin-gps-reject-reason"
                        className="block text-[10px] font-bold uppercase tracking-wider text-stone-700"
                      >
                        Reason for Agent *
                      </label>
                      <textarea
                        id="admin-gps-reject-reason"
                        rows={2}
                        value={rejectReason}
                        onChange={(e) => setRejectReason(e.target.value)}
                        placeholder="e.g. Captured 300m away from polling unit entrance or low GPS accuracy; please recapture at the polling booth."
                        className="w-full px-3 py-2 rounded-xl border border-amber-300 bg-white text-xs text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-500"
                      />
                    </div>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => {
                        if (confirmAction.type === 'OVERWRITE_VERIFIED_SAVE') {
                          void executeCoordinateAction('SAVE_UNVERIFIED');
                        } else {
                          void executeCoordinateAction(confirmAction.type);
                        }
                      }}
                      className={`px-4 py-2 rounded-xl text-white font-bold cursor-pointer disabled:opacity-50 ${
                        confirmAction.type === 'REJECT'
                          ? 'bg-rose-700 hover:bg-rose-800'
                          : 'bg-[#103C2E] hover:bg-[#09291F]'
                      }`}
                    >
                      {saving ? 'Processing...' : 'Confirm'}
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => {
                        setConfirmAction(null);
                        setActionError(null);
                      }}
                      className="px-4 py-2 rounded-xl bg-white border border-stone-300 text-stone-700 font-bold cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {/* Controlled Workflow Action Buttons */}
              <div className="flex flex-wrap gap-2 pt-2 border-t border-stone-200">
                <button
                  type="button"
                  disabled={!selectedUnit || !canEdit || saving || !draftValidation?.valid}
                  onClick={handleSaveUnverifiedClick}
                  className="px-4 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-45 text-white text-xs font-bold cursor-pointer"
                >
                  Save as Unverified
                </button>
                <button
                  type="button"
                  disabled={
                    !selectedUnit ||
                    !canEdit ||
                    saving ||
                    !(draftValidation?.valid || (selectedUnit.latitude !== null && selectedUnit.longitude !== null))
                  }
                  onClick={() => setConfirmAction({ type: 'VERIFY' })}
                  className="px-4 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-45 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Shield className="w-3.5 h-3.5" /> Verify Coordinates
                </button>
                {selectedUnitStatus === 'COORDINATES_SUBMITTED' && (
                  <>
                    <button
                      type="button"
                      disabled={!canEdit || saving}
                      onClick={() => {
                        setActionError(null);
                        setConfirmAction({ type: 'REQUEST_RECAPTURE' });
                      }}
                      className="px-3.5 py-2.5 rounded-xl bg-white border border-amber-400 text-amber-900 hover:bg-amber-50 disabled:opacity-45 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" /> Request Recapture
                    </button>
                    <button
                      type="button"
                      disabled={!canEdit || saving}
                      onClick={() => {
                        setActionError(null);
                        setConfirmAction({ type: 'REJECT' });
                      }}
                      className="px-3.5 py-2.5 rounded-xl bg-white border border-rose-400 text-rose-800 hover:bg-rose-50 disabled:opacity-45 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <AlertTriangle className="w-3.5 h-3.5" /> Reject GPS
                    </button>
                  </>
                )}
                {selectedUnit?.coordinateVerified && (
                  <button
                    type="button"
                    disabled={!canEdit || saving}
                    onClick={() => setConfirmAction({ type: 'REVOKE_VERIFICATION' })}
                    className="px-4 py-2.5 rounded-xl bg-white border border-amber-400 text-amber-800 hover:bg-amber-50 disabled:opacity-45 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" /> Revoke Verification
                  </button>
                )}
                {selectedUnit && selectedUnit.latitude !== null && selectedUnit.longitude !== null && (
                  <button
                    type="button"
                    disabled={!canEdit || saving}
                    onClick={() => setConfirmAction({ type: 'CLEAR' })}
                    className="px-3.5 py-2.5 rounded-xl bg-white border border-rose-300 text-rose-700 hover:bg-rose-50 disabled:opacity-45 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Clear
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Interactive Map Preview */}
          <div className="xl:col-span-6 space-y-4">
            <div className="bg-white rounded-3xl border border-stone-200 shadow-sm overflow-hidden">
              <div className="px-4 py-3 border-b border-stone-200 bg-stone-50 flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-bold text-[#103C2E] flex items-center gap-2">
                  <Eye className="w-4 h-4 text-[#C6A15B]" />
                  Interactive Coordinate Preview (Admin Only)
                </div>
                <div className="inline-flex items-center gap-1 p-1 bg-stone-200/80 rounded-lg">
                  {MAP_LAYER_OPTIONS.slice(0, 3).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setBaseLayer(opt.id)}
                      className={`px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer ${
                        baseLayer === opt.id ? 'bg-[#103C2E] text-white' : 'text-stone-700'
                      }`}
                    >
                      {opt.shortLabel}
                    </button>
                  ))}
                </div>
              </div>
              <div className="relative h-[360px] w-full bg-stone-100">
                <div ref={previewContainerRef} className="w-full h-full z-10" />
                {previewTileWarn && (
                  <div className="pointer-events-none absolute top-3 right-3 z-20 bg-amber-50/95 border border-amber-300 rounded-xl px-3 py-1.5 text-[11px] text-amber-900">
                    Tile server unavailable; pin preview remains active.
                  </div>
                )}
                {!draftValidation?.valid && (
                  <div className="pointer-events-none absolute inset-x-4 bottom-4 z-20 flex justify-center">
                    <div className="bg-white/95 border border-stone-300 rounded-xl px-3.5 py-2 text-xs text-stone-700 shadow">
                      Select a polling unit and capture or enter valid coordinates to preview the pin.
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Compact Queue Table */}
            <div className="bg-white rounded-3xl border border-stone-200 shadow-sm overflow-hidden">
              <div className="px-4 py-3 border-b border-stone-200 bg-stone-50 text-xs font-extrabold uppercase text-[#103C2E]">
                Filtered Polling Units ({filteredUnits.length})
              </div>
              <div className="max-h-72 overflow-y-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="sticky top-0 bg-stone-50 border-b border-stone-200 text-[10px] font-bold uppercase text-stone-500">
                    <tr>
                      <th className="py-2 px-3">Code</th>
                      <th className="py-2 px-3">Polling Unit</th>
                      <th className="py-2 px-3">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100">
                    {filteredUnits.slice(0, 100).map((pu) => {
                      const st = classifyCoordinateWorkflowStatus(
                        pu.latitude,
                        pu.longitude,
                        pu.coordinateVerified
                      );
                      return (
                        <tr
                          key={pu.id}
                          onClick={() => selectUnitForEnrollment(pu)}
                          className={`cursor-pointer ${
                            pu.id === selectedUnitId ? 'bg-emerald-50' : 'hover:bg-stone-50'
                          }`}
                        >
                          <td className="py-2 px-3 font-mono font-bold text-[#103C2E] whitespace-nowrap">
                            {pu.code}
                          </td>
                          <td className="py-2 px-3">
                            <div className="font-bold text-[#103C2E]">{pu.name}</div>
                            <div className="text-[10px] text-stone-500">
                              {pu.lgaName} &bull; {pu.wardName}
                            </div>
                          </td>
                          <td className="py-2 px-3 whitespace-nowrap">{workflowBadge(st)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ADMIN-ONLY REVIEW MAP TAB */}
      {workspaceTab === 'review_map' && (
        <div className="bg-white rounded-3xl border border-stone-200 shadow-sm overflow-hidden">
          <div className="px-4 py-3 border-b border-amber-300 bg-amber-50 flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-extrabold text-amber-950 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600" />
              Admin-Only Review Map — Includes Unverified Coordinates ({reviewableUnits.length} pins)
            </div>
            <div className="flex flex-wrap items-center gap-3 text-[11px] font-bold">
              <div className="inline-flex items-center gap-1 p-1 bg-white/80 border border-amber-300 rounded-lg">
                {MAP_LAYER_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setBaseLayer(opt.id)}
                    className={`px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer ${
                      baseLayer === opt.id ? 'bg-[#103C2E] text-white' : 'text-stone-700'
                    }`}
                  >
                    {opt.shortLabel}
                  </button>
                ))}
              </div>
              <span className="inline-flex items-center gap-1.5 text-amber-800">
                <span className="w-2.5 h-2.5 rounded-full bg-amber-500" /> Unverified (Admin Only)
              </span>
              <span className="inline-flex items-center gap-1.5 text-emerald-800">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-600" /> Verified (Public Map)
              </span>
            </div>
          </div>
          <div className="relative h-[500px] w-full bg-stone-100">
            <div ref={reviewContainerRef} className="w-full h-full z-10" />
            {reviewTileWarn && (
              <div className="pointer-events-none absolute top-3 right-3 z-20 bg-amber-50/95 border border-amber-300 rounded-xl px-3 py-1.5 text-[11px] text-amber-900">
                Tile server unavailable; markers remain active.
              </div>
            )}
            {reviewableUnits.length === 0 && (
              <div className="pointer-events-none absolute inset-x-4 bottom-4 z-20 flex justify-center">
                <div className="bg-white/95 border border-stone-300 rounded-2xl p-4 shadow max-w-md text-xs text-stone-700 text-center">
                  No polling units currently have submitted or verified coordinates for the selected filter.
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* BULK CSV IMPORT / EXPORT TAB */}
      {workspaceTab === 'bulk_csv' && (
        <div className="bg-white rounded-3xl p-5 sm:p-6 border border-stone-200 shadow-sm space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-stone-200 pb-4">
            <div>
              <h3 className="font-['Manrope'] font-extrabold text-base text-[#103C2E]">
                Bulk Coordinate Management (CSV)
              </h3>
              <p className="text-xs text-stone-600 mt-0.5 max-w-2xl">
                Export polling units for field GPS collection, then import collected coordinates with full row-level
                validation. All imported coordinates are saved as <strong>UNVERIFIED</strong> and never auto-verified.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleExportCsv()}
              className="px-4 py-2.5 rounded-xl bg-[#103C2E] hover:bg-[#09291F] text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" /> Export Filtered CSV ({filteredUnits.length})
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
            <div className="space-y-2">
              <label className="block text-[10px] font-bold uppercase text-stone-500">
                Upload CSV File (id or code, latitude, longitude, coordinate_source)
              </label>
              <input
                type="file"
                accept=".csv,text/csv"
                disabled={!canEdit}
                onChange={handleCsvFileUpload}
                className="w-full p-2 rounded-xl border border-stone-300 bg-stone-50 text-xs"
              />
            </div>
            <div className="space-y-2">
              <label className="block text-[10px] font-bold uppercase text-stone-500">Default Source Label</label>
              <input
                type="text"
                value={csvDefaultSource}
                onChange={(e) => setCsvDefaultSource(e.target.value)}
                maxLength={120}
                className="w-full p-2.5 rounded-xl border border-stone-300 bg-white text-xs"
              />
            </div>
          </div>

          <div className="space-y-2">
            <label className="block text-[10px] font-bold uppercase text-stone-500">CSV Content Preview / Paste</label>
            <textarea
              rows={6}
              value={csvText}
              onChange={(e) => {
                setCsvText(e.target.value);
                setCsvPreview(null);
              }}
              placeholder="id,code,latitude,longitude,coordinate_source"
              className="w-full p-3 rounded-2xl border border-stone-300 font-mono text-xs bg-stone-50 focus:bg-white focus:ring-2 focus:ring-[#103C2E]"
            />
          </div>

          {csvError && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 font-semibold">
              {csvError}
            </div>
          )}
          {csvSuccess && (
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 font-semibold flex items-center gap-2">
              <Check className="w-4 h-4 shrink-0" />
              <span>{csvSuccess}</span>
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={!canEdit || csvLoading || !csvText.trim()}
              onClick={() => void handlePreviewCsv()}
              className="px-4 py-2.5 rounded-xl bg-sky-700 hover:bg-sky-800 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              {csvLoading ? 'Validating...' : 'Preview & Validate CSV'}
            </button>
          </div>

          {csvPreview && (
            <div className="space-y-4 pt-3 border-t border-stone-200">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-center text-xs">
                <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-2.5">
                  <div className="font-mono font-extrabold text-lg text-emerald-800">{csvPreview.validRows.length}</div>
                  <div className="text-[10px] font-bold uppercase text-emerald-700">Valid (Will Import Unverified)</div>
                </div>
                <div className="bg-rose-50 border border-rose-200 rounded-xl p-2.5">
                  <div className="font-mono font-extrabold text-lg text-rose-800">{csvPreview.errors.length}</div>
                  <div className="text-[10px] font-bold uppercase text-rose-700">Rejected Rows</div>
                </div>
                <div className="bg-amber-50 border border-amber-200 rounded-xl p-2.5">
                  <div className="font-mono font-extrabold text-lg text-amber-800">{csvPreview.overwriteVerifiedCount}</div>
                  <div className="text-[10px] font-bold uppercase text-amber-700">Overwrites Verified</div>
                </div>
                <div className="bg-stone-50 border border-stone-200 rounded-xl p-2.5">
                  <div className="font-mono font-extrabold text-lg text-stone-800">
                    {csvPreview.duplicateCount + csvPreview.unknownIdCount}
                  </div>
                  <div className="text-[10px] font-bold uppercase text-stone-600">Duplicates / Unknown IDs</div>
                </div>
              </div>

              {csvPreview.validRows.length > 0 && (
                <div className="overflow-x-auto border border-stone-200 rounded-2xl">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-stone-50 border-b border-stone-200 text-[10px] font-bold uppercase text-stone-500">
                      <tr>
                        <th className="py-2 px-3">Row</th>
                        <th className="py-2 px-3">Polling Unit</th>
                        <th className="py-2 px-3">Previous</th>
                        <th className="py-2 px-3">New (Unverified)</th>
                        <th className="py-2 px-3">Source / Flags</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100">
                      {csvPreview.validRows.map((r) => (
                        <tr key={`${r.rowNumber}-${r.pollingUnitId}`} className={r.overwritesVerified ? 'bg-amber-50/60' : ''}>
                          <td className="py-2 px-3 font-mono">{r.rowNumber}</td>
                          <td className="py-2 px-3">
                            <div className="font-bold text-[#103C2E]">{r.name}</div>
                            <div className="font-mono text-[10px] text-stone-500">{r.code}</div>
                          </td>
                          <td className="py-2 px-3 font-mono text-stone-600">
                            {r.previousLatitude !== null && r.previousLongitude !== null
                              ? `${r.previousLatitude}, ${r.previousLongitude}`
                              : 'None'}
                          </td>
                          <td className="py-2 px-3 font-mono font-bold text-[#103C2E]">
                            {r.newLatitude}, {r.newLongitude}
                          </td>
                          <td className="py-2 px-3">
                            <div>{r.coordinateSource}</div>
                            {r.overwritesVerified && (
                              <div className="text-[10px] font-bold text-amber-800">
                                Overwrites verified coordinate
                              </div>
                            )}
                            {r.regionWarning && (
                              <div className="text-[10px] font-bold text-rose-700">{r.regionWarning}</div>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {csvPreview.errors.length > 0 && (
                <div className="bg-rose-50 border border-rose-200 rounded-2xl p-3 space-y-1.5 text-xs">
                  <div className="font-bold text-rose-900">Rejected Rows ({csvPreview.errors.length})</div>
                  <div className="max-h-40 overflow-y-auto space-y-1">
                    {csvPreview.errors.map((err, idx) => (
                      <div key={`${err.rowNumber}-${idx}`} className="text-rose-800">
                        <span className="font-mono font-bold">Row {err.rowNumber}</span> ({err.identifier}): {err.reason}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {csvPreview.overwriteVerifiedCount > 0 && (
                <label className="flex items-start gap-2.5 p-3 rounded-xl bg-amber-50 border border-amber-300 text-xs text-amber-950 font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={confirmOverwriteVerified}
                    onChange={(e) => setConfirmOverwriteVerified(e.target.checked)}
                    className="mt-0.5 rounded border-amber-400"
                  />
                  <span>
                    I explicitly confirm overwriting {csvPreview.overwriteVerifiedCount} existing verified polling unit
                    coordinate(s). They will be reset to UNVERIFIED until reviewed again.
                  </span>
                </label>
              )}

              <button
                type="button"
                disabled={
                  !canEdit ||
                  csvLoading ||
                  csvPreview.validRows.length === 0 ||
                  (csvPreview.overwriteVerifiedCount > 0 && !confirmOverwriteVerified)
                }
                onClick={() => void handleConfirmCsvImport()}
                className="px-5 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-45 text-white text-xs font-bold cursor-pointer"
              >
                {csvLoading
                  ? 'Importing...'
                  : `Confirm Import (${csvPreview.validRows.length} rows as UNVERIFIED)`}
              </button>
            </div>
          )}
        </div>
      )}

      {/* AUDIT HISTORY TAB */}
      {workspaceTab === 'audit' && (
        <div className="bg-white rounded-3xl border border-stone-200 shadow-sm overflow-hidden">
          <div className="px-4 py-3 border-b border-stone-200 bg-stone-50 flex items-center justify-between gap-2">
            <div className="text-xs font-extrabold uppercase text-[#103C2E] flex items-center gap-2">
              <Clock className="w-4 h-4 text-[#C6A15B]" />
              Coordinate Audit Trail (Admin Only)
            </div>
            <span className="text-[11px] text-stone-500">
              Admin identity stored strictly in server-side audit logs
            </span>
          </div>
          {auditLogs.length === 0 ? (
            <div className="p-10 text-center text-xs text-stone-500">
              No coordinate enrollment or verification events recorded yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-stone-50 border-b border-stone-200 text-[10px] font-bold uppercase text-stone-500">
                  <tr>
                    <th className="py-2.5 px-3">Timestamp</th>
                    <th className="py-2.5 px-3">Action</th>
                    <th className="py-2.5 px-3">Admin</th>
                    <th className="py-2.5 px-3">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {auditLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-stone-50">
                      <td className="py-2.5 px-3 whitespace-nowrap text-stone-600">{formatDateTime(log.timestamp)}</td>
                      <td className="py-2.5 px-3 font-bold text-[#103C2E]">{log.action}</td>
                      <td className="py-2.5 px-3 font-mono text-[11px] text-stone-700">{log.actorEmail}</td>
                      <td className="py-2.5 px-3 font-mono text-[11px] text-stone-700">{log.details}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

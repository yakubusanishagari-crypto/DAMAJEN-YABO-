import React, { useState, useEffect, useRef, useMemo } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  Navigation,
  Crosshair,
  Shield,
  Check,
  AlertTriangle,
  MapPin,
  Clock,
  CheckCircle2,
  XCircle,
  RefreshCw,
} from 'lucide-react';
import {
  fetchAgentAssignedGpsApi,
  submitAgentGpsApi,
  type AgentGpsWorkflowStatus,
  type AssignedPollingUnitGpsItem,
} from '../../utils/electionApi';
import {
  captureDeviceGps,
  isOutsideSokotoRegion,
  type GpsAccuracyLevel,
  type GpsCaptureReading,
} from '../../utils/gpsCoordinates';
import {
  MAP_LAYER_OPTIONS,
  attachBaseTileLayers,
  type MapBaseLayerId,
} from '../../utils/mapLayers';

interface AgentPollingUnitGpsProps {
  agent: {
    id: string;
    fullName?: string;
    agentName?: string;
    pollingUnitCode?: string;
    pollingUnitName?: string;
    ward?: string;
    wardName?: string;
    localGovernment?: string;
    status: string;
    isActive?: boolean;
  };
  assignedUnits: AssignedPollingUnitGpsItem[];
  onRefreshSession: (showFeedback?: boolean) => Promise<void>;
}

type UiGpsStatus = AgentGpsWorkflowStatus | 'GPS_CAPTURED';

interface CaptureDraft {
  reading: GpsCaptureReading;
  accuracyLevel: GpsAccuracyLevel;
  accuracyWarning: string | null;
  regionWarning: string | null;
  captureSource: string;
}

const DEFAULT_CENTER: [number, number] = [12.68, 4.97];

function escapeHtml(raw: string | number | null | undefined): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDateTime(ts: string | null | undefined): string {
  if (!ts) return '—';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return ts;
  return d.toLocaleString();
}

function getStatusMeta(status: UiGpsStatus): {
  label: string;
  textClass: string;
  surfaceClass: string;
  icon: 'verified' | 'pending' | 'captured' | 'rejected' | 'recapture' | 'none';
} {
  switch (status) {
    case 'VERIFIED':
      return {
        label: 'VERIFIED',
        textClass: 'text-emerald-800',
        surfaceClass: 'bg-emerald-50 border-emerald-300',
        icon: 'verified',
      };
    case 'GPS_CAPTURED':
      return {
        label: 'GPS CAPTURED',
        textClass: 'text-sky-900',
        surfaceClass: 'bg-sky-50 border-sky-300',
        icon: 'captured',
      };
    case 'PENDING_ADMIN_REVIEW':
      return {
        label: 'PENDING ADMIN REVIEW',
        textClass: 'text-amber-900',
        surfaceClass: 'bg-amber-50 border-amber-300',
        icon: 'pending',
      };
    case 'REJECTED':
      return {
        label: 'REJECTED',
        textClass: 'text-rose-800',
        surfaceClass: 'bg-rose-50 border-rose-300',
        icon: 'rejected',
      };
    case 'RECAPTURE_REQUIRED':
      return {
        label: 'RECAPTURE REQUIRED',
        textClass: 'text-rose-900',
        surfaceClass: 'bg-rose-50 border-rose-300',
        icon: 'recapture',
      };
    default:
      return {
        label: 'NOT SUBMITTED',
        textClass: 'text-stone-700',
        surfaceClass: 'bg-stone-100 border-stone-300',
        icon: 'none',
      };
  }
}

export const AgentPollingUnitGpsView: React.FC<AgentPollingUnitGpsProps> = ({
  agent,
  assignedUnits: initialAssignedUnits,
  onRefreshSession,
}) => {
  const [liveAssignedUnits, setLiveAssignedUnits] = useState<AssignedPollingUnitGpsItem[]>(initialAssignedUnits);
  const [loadingUnits, setLoadingUnits] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedUnitId, setSelectedUnitId] = useState<string>(() => initialAssignedUnits[0]?.pollingUnitId || '');

  // Per-unit captured GPS readings (keyed strictly by pollingUnitId so multi-unit captures stay isolated)
  const [draftsByUnit, setDraftsByUnit] = useState<Record<string, CaptureDraft | undefined>>({});
  const [capturingUnitId, setCapturingUnitId] = useState<string | null>(null);
  const [gpsErrorsByUnit, setGpsErrorsByUnit] = useState<Record<string, string | undefined>>({});

  const [submittingUnitId, setSubmittingUnitId] = useState<string | null>(null);
  const [submitErrorsByUnit, setSubmitErrorsByUnit] = useState<Record<string, string | undefined>>({});
  const [submitSuccessByUnit, setSubmitSuccessByUnit] = useState<Record<string, string | undefined>>({});

  // Leaflet map preview ref
  const [baseLayer, setBaseLayer] = useState<MapBaseLayerId>('hybrid');
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const baseTileGroupRef = useRef<L.LayerGroup | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);
  const [tileWarn, setTileWarn] = useState(false);

  const isAuthorizedAgent =
    agent.isActive !== false &&
    (agent.status === 'ACTIVE' || agent.status === 'VERIFIED' || agent.status === 'SUBMITTED');

  useEffect(() => {
    setLiveAssignedUnits(initialAssignedUnits);
  }, [initialAssignedUnits]);

  const refreshAssignedGps = async () => {
    setLoadingUnits(true);
    setLoadError(null);
    try {
      const data = await fetchAgentAssignedGpsApi();
      setLiveAssignedUnits(Array.isArray(data.assignedPollingUnits) ? data.assignedPollingUnits : []);
    } catch (err: unknown) {
      setLoadError(err instanceof Error ? err.message : 'Unable to refresh assigned polling unit GPS status.');
    } finally {
      setLoadingUnits(false);
    }
  };

  useEffect(() => {
    void refreshAssignedGps();
  }, [agent.id]);

  const assignedUnits = liveAssignedUnits;

  useEffect(() => {
    if (assignedUnits.length === 0) {
      if (selectedUnitId) setSelectedUnitId('');
      return;
    }
    if (!selectedUnitId || !assignedUnits.some((u) => u.pollingUnitId === selectedUnitId)) {
      setSelectedUnitId(assignedUnits[0].pollingUnitId);
    }
  }, [assignedUnits, selectedUnitId]);

  const selectedUnit = useMemo(() => {
    if (assignedUnits.length === 0) return null;
    return assignedUnits.find((u) => u.pollingUnitId === selectedUnitId) || assignedUnits[0];
  }, [assignedUnits, selectedUnitId]);

  const selectedDraft = selectedUnit ? draftsByUnit[selectedUnit.pollingUnitId] : undefined;

  // Initialize Leaflet Map cleanly when an assigned unit exists
  useEffect(() => {
    const container = mapContainerRef.current;
    if (!container || !selectedUnit || mapInstanceRef.current) return;

    let map: L.Map;
    try {
      map = L.map(container, {
        center: DEFAULT_CENTER,
        zoom: 13,
        zoomControl: true,
        scrollWheelZoom: true,
        preferCanvas: true,
      });
      const tileGroup = L.layerGroup().addTo(map);
      attachBaseTileLayers(tileGroup, baseLayer, {
        onTileError: () => setTileWarn(true),
        onTileLoad: () => setTileWarn(false),
      });
      baseTileGroupRef.current = tileGroup;
      layerGroupRef.current = L.layerGroup().addTo(map);
      mapInstanceRef.current = map;
    } catch {
      return;
    }

    let resizeObs: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObs = new ResizeObserver(() => {
        if (mapInstanceRef.current === map) {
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
      if (mapInstanceRef.current === map) {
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
      mapInstanceRef.current = null;
      baseTileGroupRef.current = null;
      layerGroupRef.current = null;
    };
  }, [selectedUnit?.pollingUnitId]);

  useEffect(() => {
    if (!baseTileGroupRef.current) return;
    setTileWarn(false);
    attachBaseTileLayers(baseTileGroupRef.current, baseLayer, {
      onTileError: () => setTileWarn(true),
      onTileLoad: () => setTileWarn(false),
    });
  }, [baseLayer]);

  // Sync map marker whenever selected unit or captured reading updates
  useEffect(() => {
    const map = mapInstanceRef.current;
    const layer = layerGroupRef.current;
    if (!map || !layer || !selectedUnit) return;
    layer.clearLayers();

    const lat = selectedDraft ? selectedDraft.reading.latitude : selectedUnit.latitude;
    const lng = selectedDraft ? selectedDraft.reading.longitude : selectedUnit.longitude;

    if (
      lat !== null &&
      lat !== undefined &&
      lng !== null &&
      lng !== undefined &&
      Number.isFinite(lat) &&
      Number.isFinite(lng)
    ) {
      const latLng: [number, number] = [lat, lng];
      const isVerified = !selectedDraft && selectedUnit.coordinateVerified;

      if (selectedDraft && Number.isFinite(selectedDraft.reading.accuracy) && selectedDraft.reading.accuracy > 0) {
        L.circle(latLng, {
          radius: selectedDraft.reading.accuracy,
          color: selectedDraft.accuracyLevel === 'good' ? '#059669' : '#D97706',
          fillColor: selectedDraft.accuracyLevel === 'good' ? '#10B981' : '#F59E0B',
          fillOpacity: 0.18,
          weight: 2,
        }).addTo(layer);
      }

      const markerColor = isVerified ? '#059669' : selectedDraft ? '#0284C7' : '#D97706';
      const marker = L.marker(latLng, {
        icon: L.divIcon({
          html: `<div style="width:30px;height:30px;display:flex;align-items:center;justify-content:center;filter:drop-shadow(0 2px 4px rgba(0,0,0,0.35));">
            <svg width="30" height="30" viewBox="0 0 32 32" xmlns="http://www.w3.org/2000/svg">
              <circle cx="16" cy="16" r="12" fill="${markerColor}" stroke="#ffffff" stroke-width="2.5"></circle>
              <circle cx="16" cy="16" r="4" fill="#fff"/>
            </svg>
          </div>`,
          className: 'agent-gps-marker',
          iconSize: [30, 30],
          iconAnchor: [15, 15],
        }),
      });
      marker.bindPopup(
        `<div style="font-family:Plus Jakarta Sans,system-ui,sans-serif;font-size:12px;min-width:170px;">
          <div style="font-family:JetBrains Mono,monospace;font-size:10px;font-weight:700;color:#103C2E;">${escapeHtml(selectedUnit.code)}</div>
          <div style="font-weight:800;color:#103C2E;">${escapeHtml(selectedUnit.name)}</div>
          <div style="font-family:JetBrains Mono,monospace;font-size:11px;margin-top:3px;">${lat}, ${lng}</div>
        </div>`
      );
      marker.addTo(layer);
      map.setView(latLng, 16);
    } else {
      map.setView(DEFAULT_CENTER, 10);
    }
    try {
      map.invalidateSize();
    } catch {
      // ignore
    }
  }, [selectedUnit, selectedDraft]);

  const handleCaptureGps = async (unit: AssignedPollingUnitGpsItem) => {
    const unitId = unit.pollingUnitId;
    setSelectedUnitId(unitId);
    setCapturingUnitId(unitId);
    setGpsErrorsByUnit((prev) => ({ ...prev, [unitId]: undefined }));
    setSubmitErrorsByUnit((prev) => ({ ...prev, [unitId]: undefined }));
    setSubmitSuccessByUnit((prev) => ({ ...prev, [unitId]: undefined }));

    try {
      const result = await captureDeviceGps();
      if (!result.ok) {
        setGpsErrorsByUnit((prev) => ({ ...prev, [unitId]: result.error.message }));
        return;
      }

      const regionWarn = isOutsideSokotoRegion(result.reading.latitude, result.reading.longitude)
        ? 'Captured location appears outside the Sokoto State / Yabo-Shagari bounds. Confirm you are standing at the polling unit before submitting.'
        : null;

      setDraftsByUnit((prev) => ({
        ...prev,
        [unitId]: {
          reading: result.reading,
          accuracyLevel: result.accuracyLevel,
          accuracyWarning: result.warning,
          regionWarning: regionWarn,
          captureSource: 'Browser Geolocation (High Accuracy)',
        },
      }));
    } finally {
      setCapturingUnitId(null);
    }
  };

  const handleSubmitGps = async (unit: AssignedPollingUnitGpsItem) => {
    const unitId = unit.pollingUnitId;
    const draft = draftsByUnit[unitId];
    if (!draft) return;

    setSubmittingUnitId(unitId);
    setSubmitErrorsByUnit((prev) => ({ ...prev, [unitId]: undefined }));
    setSubmitSuccessByUnit((prev) => ({ ...prev, [unitId]: undefined }));

    try {
      const agentDisplay = agent.fullName || agent.agentName || 'Assigned Agent';
      const json = await submitAgentGpsApi(unitId, {
        latitude: draft.reading.latitude,
        longitude: draft.reading.longitude,
        accuracyMeters: draft.reading.accuracy,
        capturedAt: draft.reading.timestamp,
        source: `Device GPS - Agent (${agentDisplay}, ±${Math.round(draft.reading.accuracy)}m)`.slice(0, 120),
      });

      setDraftsByUnit((prev) => {
        const copy = { ...prev };
        delete copy[unitId];
        return copy;
      });
      setSubmitSuccessByUnit((prev) => ({
        ...prev,
        [unitId]: json.message || 'GPS coordinates submitted for Admin verification.',
      }));
      await refreshAssignedGps();
      await onRefreshSession(false);
    } catch (err: unknown) {
      setSubmitErrorsByUnit((prev) => ({
        ...prev,
        [unitId]: err instanceof Error ? err.message : 'Failed to submit GPS coordinates.',
      }));
    } finally {
      setSubmittingUnitId(null);
    }
  };

  const mapLat = selectedDraft ? selectedDraft.reading.latitude : selectedUnit?.latitude ?? null;
  const mapLng = selectedDraft ? selectedDraft.reading.longitude : selectedUnit?.longitude ?? null;
  const hasPreviewPoint =
    mapLat !== null && mapLng !== null && Number.isFinite(mapLat) && Number.isFinite(mapLng);

  return (
    <div className="space-y-5 max-w-5xl mx-auto pb-8">
      {/* Module Header */}
      <div className="bg-[#103C2E] text-white rounded-3xl p-5 sm:p-6 shadow-md border border-[#C6A15B]/40 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#D4AF37]">
            <Navigation className="w-4 h-4 shrink-0" />
            <span>Field GIS Verification Module</span>
          </div>
          <h2 className="text-xl sm:text-2xl font-extrabold font-['Manrope'] text-white">
            My Assigned Polling Unit GPS
          </h2>
          <p className="text-xs text-emerald-100 leading-relaxed max-w-2xl">
            Visit your assigned polling unit physically, click capture to obtain your device&apos;s high-accuracy GPS coordinates, inspect the map pin, and submit to Central Admin for review.
          </p>
        </div>
        <button
          type="button"
          disabled={loadingUnits}
          onClick={() => void refreshAssignedGps()}
          className="bg-white/10 hover:bg-white/20 disabled:opacity-50 text-white border border-white/25 px-4 py-2.5 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap shrink-0 min-h-[44px]"
        >
          <RefreshCw className={`w-4 h-4 ${loadingUnits ? 'animate-spin' : ''}`} />
          <span>Refresh Status</span>
        </button>
      </div>

      {loadError && (
        <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-xs text-rose-800 font-semibold flex items-center justify-between gap-3">
          <span>{loadError}</span>
          <button
            type="button"
            onClick={() => void refreshAssignedGps()}
            className="px-3 py-1.5 rounded-lg bg-rose-700 text-white font-bold cursor-pointer whitespace-nowrap"
          >
            Retry
          </button>
        </div>
      )}

      {!isAuthorizedAgent ? (
        <div className="bg-amber-50 rounded-3xl p-6 sm:p-8 border border-amber-300 text-center space-y-3">
          <AlertTriangle className="w-9 h-9 text-amber-700 mx-auto" />
          <h3 className="font-['Manrope'] font-extrabold text-base text-[#103C2E]">
            Active Agent Accreditation Required for GPS Submission
          </h3>
          <p className="text-xs text-amber-950 max-w-lg mx-auto leading-relaxed">
            Your agent account status is currently <strong>{agent.status}</strong>. Once Central Command approves your accreditation and assigns your polling unit, your GPS capture controls will unlock automatically.
          </p>
        </div>
      ) : assignedUnits.length === 0 ? (
        <div className="bg-white rounded-3xl p-8 border border-stone-200 text-center space-y-3 shadow-xs">
          <AlertTriangle className="w-9 h-9 text-amber-600 mx-auto" />
          <h3 className="font-['Manrope'] font-extrabold text-base text-[#103C2E]">
            No Assigned Polling Unit Linked
          </h3>
          <p className="text-xs text-stone-600 max-w-md mx-auto leading-relaxed">
            No active polling unit assignment was found for your account in the database. Agents cannot select or submit unassigned polling units. Contact Central Command if you need an assignment update.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left Column: Every Assigned Polling Unit Rendered Separately */}
          <div className="lg:col-span-6 space-y-4">
            {assignedUnits.length > 1 && (
              <div className="bg-emerald-50/70 border border-emerald-200 rounded-2xl px-4 py-3 text-xs text-[#103C2E] flex items-center justify-between gap-2">
                <span className="font-bold">Assigned Polling Units: {assignedUnits.length}</span>
                <span className="text-[11px] text-stone-600">Select a card to preview on map</span>
              </div>
            )}

            {assignedUnits.map((unit) => {
              const unitId = unit.pollingUnitId;
              const draft = draftsByUnit[unitId];
              const gpsError = gpsErrorsByUnit[unitId];
              const submitError = submitErrorsByUnit[unitId];
              const submitSuccess = submitSuccessByUnit[unitId];
              const isSelected = selectedUnit?.pollingUnitId === unitId;

              const effectiveStatus: UiGpsStatus = draft ? 'GPS_CAPTURED' : unit.gpsStatus;
              const statusMeta = getStatusMeta(effectiveStatus);
              const canCaptureNow = !unit.coordinateVerified;

              return (
                <div
                  key={unitId}
                  onClick={() => setSelectedUnitId(unitId)}
                  className={`bg-white rounded-3xl p-5 border shadow-xs space-y-4 transition cursor-pointer ${
                    isSelected ? 'border-[#103C2E] ring-1 ring-[#103C2E]/20' : 'border-stone-200 hover:border-stone-300'
                  }`}
                >
                  {/* Polling Unit Header + Clean Metadata */}
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-stone-200 pb-3.5">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-stone-600">
                        <span className="font-mono font-bold text-[#103C2E] tabular-nums">{unit.code}</span>
                        <span aria-hidden="true">·</span>
                        <span>{unit.lgaName} LGA</span>
                        <span aria-hidden="true">·</span>
                        <span>{unit.wardName} Ward</span>
                      </div>
                      <h3 className="font-['Manrope'] font-extrabold text-base text-[#103C2E]">
                        {unit.name}
                      </h3>
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-stone-600">
                        <span>Assignment: <strong className="text-emerald-800">{unit.assignmentStatus}</strong></span>
                      </div>
                    </div>

                    <div
                      className={`px-3 py-1.5 rounded-lg border text-[11px] font-extrabold uppercase tracking-wide inline-flex items-center gap-1.5 shrink-0 ${statusMeta.surfaceClass} ${statusMeta.textClass}`}
                    >
                      {statusMeta.icon === 'verified' && <CheckCircle2 className="w-3.5 h-3.5" />}
                      {statusMeta.icon === 'rejected' && <XCircle className="w-3.5 h-3.5" />}
                      {statusMeta.icon === 'recapture' && <AlertTriangle className="w-3.5 h-3.5" />}
                      {statusMeta.icon === 'pending' && <Clock className="w-3.5 h-3.5" />}
                      {statusMeta.icon === 'captured' && <Crosshair className="w-3.5 h-3.5" />}
                      <span>{statusMeta.label}</span>
                    </div>
                  </div>

                  {/* Rejection / Recapture Banner */}
                  {(unit.gpsStatus === 'REJECTED' || unit.gpsStatus === 'RECAPTURE_REQUIRED') && (
                    <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-xs text-rose-900 space-y-1">
                      <div className="font-extrabold flex items-center gap-1.5">
                        <AlertTriangle className="w-4 h-4 text-rose-700 shrink-0" />
                        <span>
                          {unit.gpsStatus === 'RECAPTURE_REQUIRED'
                            ? 'Admin Requested GPS Recapture'
                            : 'Admin Rejected Previous GPS Submission'}
                        </span>
                      </div>
                      <p className="leading-relaxed">
                        <strong>Reason:</strong> {unit.rejectionReason || 'Please stand directly at the polling unit and capture a new GPS reading.'}
                      </p>
                      {unit.reviewedAt && (
                        <div className="text-[11px] text-rose-700">Reviewed: {formatDateTime(unit.reviewedAt)}</div>
                      )}
                    </div>
                  )}

                  {/* Database Record Summary */}
                  <div className="bg-stone-50 rounded-2xl p-3.5 text-xs space-y-1.5 border border-stone-200">
                    <div className="flex justify-between gap-2">
                      <span className="text-stone-500">Submitted Coordinates:</span>
                      <span className={`font-mono font-bold tabular-nums ${unit.latitude !== null ? 'text-[#103C2E]' : 'text-stone-500'}`}>
                        {unit.latitude !== null && unit.longitude !== null
                          ? `${unit.latitude}, ${unit.longitude}`
                          : 'Not yet recorded'}
                      </span>
                    </div>
                    {unit.coordinateSource && (
                      <div className="flex justify-between gap-2 text-[11px]">
                        <span className="text-stone-500">Capture Source:</span>
                        <span className="font-medium text-stone-700 text-right">{unit.coordinateSource}</span>
                      </div>
                    )}
                    {unit.accuracyMeters !== null && (
                      <div className="flex justify-between gap-2 text-[11px]">
                        <span className="text-stone-500">Recorded Accuracy:</span>
                        <span className="font-mono font-bold text-stone-700 tabular-nums">±{unit.accuracyMeters}m</span>
                      </div>
                    )}
                    {unit.lastSubmittedAt && (
                      <div className="flex justify-between gap-2 text-[11px]">
                        <span className="text-stone-500">Submitted At:</span>
                        <span className="font-medium text-stone-700 tabular-nums">{formatDateTime(unit.lastSubmittedAt)}</span>
                      </div>
                    )}
                    {unit.coordinateVerifiedAt && (
                      <div className="flex justify-between gap-2 text-[11px]">
                        <span className="text-stone-500">Verified At:</span>
                        <span className="font-medium text-emerald-800 tabular-nums">{formatDateTime(unit.coordinateVerifiedAt)}</span>
                      </div>
                    )}
                  </div>

                  {/* Verified State vs Capture Actions */}
                  {unit.coordinateVerified ? (
                    <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 font-semibold flex items-center gap-2">
                      <Shield className="w-4 h-4 text-emerald-700 shrink-0" />
                      <span>Coordinates for this polling unit have been verified by Admin and are locked on the map.</span>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {unit.gpsStatus === 'PENDING_ADMIN_REVIEW' && !draft && (
                        <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-950">
                          Coordinates are already submitted and awaiting Admin verification. Only recapture if you need to replace an inaccurate reading.
                        </div>
                      )}

                      <button
                        type="button"
                        disabled={!canCaptureNow || capturingUnitId === unitId || submittingUnitId === unitId}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleCaptureGps(unit);
                        }}
                        className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-[#103C2E] hover:bg-[#09291F] disabled:opacity-50 text-white text-xs font-extrabold uppercase tracking-wider inline-flex items-center justify-center gap-2 cursor-pointer shadow transition"
                      >
                        <Crosshair className={`w-4 h-4 shrink-0 ${capturingUnitId === unitId ? 'animate-spin' : ''}`} />
                        <span className="whitespace-nowrap">
                          {capturingUnitId === unitId
                            ? 'Acquiring High-Accuracy GPS...'
                            : draft || unit.gpsStatus === 'PENDING_ADMIN_REVIEW'
                              ? 'Recapture Current GPS Location'
                              : 'Capture Current GPS Location'}
                        </span>
                      </button>

                      {gpsError && (
                        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 font-semibold">
                          {gpsError}
                        </div>
                      )}

                      {draft && (
                        <div
                          onClick={(e) => e.stopPropagation()}
                          className="bg-sky-50/70 border border-sky-300 rounded-2xl p-4 text-xs space-y-3"
                        >
                          <div className="font-extrabold text-[#103C2E] flex items-center gap-1.5 uppercase tracking-wide">
                            <Check className="w-4 h-4 text-sky-700 shrink-0" />
                            <span>Review and Submit GPS Coordinates</span>
                          </div>

                          <div className="text-[11px] text-stone-700 space-y-0.5 bg-white p-3 rounded-xl border border-sky-200">
                            <div className="font-bold text-[#103C2E]">
                              {unit.name} ({unit.code})
                            </div>
                            <div className="text-stone-500">
                              {unit.lgaName} LGA · {unit.wardName} Ward
                            </div>
                          </div>

                          <div className="grid grid-cols-2 gap-2 text-xs font-mono bg-white p-3 rounded-xl border border-sky-200 tabular-nums">
                            <div>
                              <span className="text-stone-400 text-[10px] uppercase block font-sans">Latitude</span>
                              <span className="font-bold text-[#103C2E]">{draft.reading.latitude}</span>
                            </div>
                            <div>
                              <span className="text-stone-400 text-[10px] uppercase block font-sans">Longitude</span>
                              <span className="font-bold text-[#103C2E]">{draft.reading.longitude}</span>
                            </div>
                          </div>

                          <div className="space-y-1.5 text-[11px] bg-white p-3 rounded-xl border border-sky-200">
                            <div className="flex justify-between gap-2">
                              <span className="text-stone-500">GPS Accuracy:</span>
                              <span
                                className={`font-mono font-bold tabular-nums ${
                                  draft.accuracyLevel === 'good'
                                    ? 'text-emerald-700'
                                    : draft.accuracyLevel === 'fair'
                                      ? 'text-amber-700'
                                      : 'text-rose-700'
                                }`}
                              >
                                ±{draft.reading.accuracy} metres ({draft.accuracyLevel.toUpperCase()})
                              </span>
                            </div>
                            <div className="flex justify-between gap-2">
                              <span className="text-stone-500">Capture Timestamp:</span>
                              <span className="font-medium text-stone-700 tabular-nums">
                                {formatDateTime(draft.reading.timestamp)}
                              </span>
                            </div>
                            <div className="flex justify-between gap-2">
                              <span className="text-stone-500">Capture Source:</span>
                              <span className="font-medium text-stone-700">{draft.captureSource}</span>
                            </div>
                          </div>

                          {(draft.accuracyWarning || draft.regionWarning) && (
                            <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-[11px] space-y-1">
                              {draft.accuracyWarning && <div>{draft.accuracyWarning}</div>}
                              {draft.regionWarning && <div>{draft.regionWarning}</div>}
                            </div>
                          )}

                          <div className="flex flex-col sm:flex-row gap-2">
                            <button
                              type="button"
                              disabled={submittingUnitId === unitId}
                              onClick={() => void handleSubmitGps(unit)}
                              className="flex-1 min-h-[44px] py-2.5 px-4 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs font-extrabold uppercase tracking-wider cursor-pointer shadow transition"
                            >
                              {submittingUnitId === unitId ? 'Submitting to Admin...' : 'Submit GPS for Review'}
                            </button>
                            <button
                              type="button"
                              disabled={capturingUnitId === unitId || submittingUnitId === unitId}
                              onClick={() => void handleCaptureGps(unit)}
                              className="min-h-[44px] py-2.5 px-4 rounded-xl bg-white border border-stone-300 hover:bg-stone-100 text-[#103C2E] text-xs font-bold uppercase cursor-pointer whitespace-nowrap"
                            >
                              Retry Capture
                            </button>
                          </div>
                        </div>
                      )}

                      {submitError && (
                        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 font-semibold">
                          {submitError}
                        </div>
                      )}
                      {submitSuccess && (
                        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 font-semibold flex items-center gap-2">
                          <CheckCircle2 className="w-4 h-4 shrink-0" />
                          <span>{submitSuccess}</span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Right Column: Interactive Map Preview for Selected Polling Unit */}
          <div className="lg:col-span-6 space-y-4 lg:sticky lg:top-4">
            <div className="bg-white rounded-3xl border border-stone-200 shadow-xs overflow-hidden">
              <div className="px-4 py-3 border-b border-stone-200 bg-stone-50 flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-[#103C2E]">
                <div className="flex items-center gap-2 min-w-0">
                  <MapPin className="w-4 h-4 text-[#C6A15B] shrink-0" />
                  <span className="truncate">
                    {selectedUnit ? `${selectedUnit.name} (${selectedUnit.code})` : 'GPS Map Preview'}
                  </span>
                </div>
                <div className="inline-flex items-center gap-1 p-1 bg-stone-200/80 rounded-lg shrink-0">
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
              <div className="relative h-[400px] w-full bg-stone-100">
                <div ref={mapContainerRef} className="w-full h-full z-10" />
                {tileWarn && (
                  <div className="pointer-events-none absolute top-3 right-3 z-20 bg-amber-50/95 border border-amber-300 rounded-xl px-3 py-1.5 text-[11px] text-amber-900">
                    Map tiles temporarily unavailable; GPS pin remains active.
                  </div>
                )}
                {!hasPreviewPoint && (
                  <div className="pointer-events-none absolute inset-x-4 bottom-4 z-20 flex justify-center">
                    <div className="bg-white/95 border border-stone-300 rounded-2xl px-4 py-2.5 text-xs text-stone-700 text-center shadow">
                      Click <strong>Capture Current GPS Location</strong> at this polling unit to preview its exact pin on the map.
                    </div>
                  </div>
                )}
              </div>
              <div className="px-4 py-2.5 bg-stone-50 border-t border-stone-200 text-[11px] text-stone-500 flex flex-wrap justify-between gap-2">
                <span>On-click Geolocation only (no background tracking)</span>
                <span className="font-mono tabular-nums">
                  {hasPreviewPoint ? `${mapLat}, ${mapLng}` : 'Awaiting GPS capture'}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

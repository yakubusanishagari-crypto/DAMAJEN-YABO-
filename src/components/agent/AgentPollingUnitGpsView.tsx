import React, { useState, useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  Navigation,
  Crosshair,
  Shield,
  Check,
  AlertTriangle,
  RefreshCw,
  MapPin,
  X,
  Clock,
  CheckCircle2,
} from 'lucide-react';
import { agentFetch } from '../../utils/electionApi';
import {
  captureDeviceGps,
  classifyCoordinateWorkflowStatus,
  isOutsideSokotoRegion,
  type CoordinateWorkflowStatus,
  type GpsAccuracyLevel,
  type GpsCaptureReading,
} from '../../utils/gpsCoordinates';

interface AgentPollingUnitGpsProps {
  agent: {
    id: string;
    fullName?: string;
    agentName?: string;
    pollingUnitCode?: string;
    pollingUnitName?: string;
    ward?: string;
    localGovernment?: string;
    status: string;
  };
  assignment: {
    pollingUnitId?: string;
    lgaId?: string;
    wardId?: string;
  } | null;
  pollingUnits: Array<{
    id: string;
    code: string;
    name: string;
    lgaName: string;
    wardName: string;
    latitude: number | null;
    longitude: number | null;
    coordinateVerified: boolean;
    coordinateVerifiedAt: string | null;
    coordinateSource: string | null;
  }>;
  onRefreshSession: () => Promise<void>;
}

const DEFAULT_CENTER: [number, number] = [12.68, 4.97];

export const AgentPollingUnitGpsView: React.FC<AgentPollingUnitGpsProps> = ({
  agent,
  assignment,
  pollingUnits,
  onRefreshSession,
}) => {
  // Find assigned polling unit record from database cache
  const assignedUnit = pollingUnits.find((pu) => {
    if (assignment?.pollingUnitId && pu.id === assignment.pollingUnitId) return true;
    if (agent.pollingUnitCode && pu.code === agent.pollingUnitCode) return true;
    if (agent.pollingUnitName && pu.name.toLowerCase() === agent.pollingUnitName.toLowerCase()) return true;
    return false;
  }) || pollingUnits[0] || null;

  const [capturing, setCapturing] = useState(false);
  const [reading, setReading] = useState<GpsCaptureReading | null>(null);
  const [accuracyLevel, setAccuracyLevel] = useState<GpsAccuracyLevel | null>(null);
  const [gpsWarning, setGpsWarning] = useState<string | null>(null);
  const [gpsError, setGpsError] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitSuccess, setSubmitSuccess] = useState<string | null>(null);

  // Leaflet map preview ref
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);
  const [tileWarn, setTileWarn] = useState(false);

  const tileUrl =
    (import.meta.env.VITE_MAP_TILE_URL as string | undefined)?.trim() ||
    'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
  const tileAttribution =
    (import.meta.env.VITE_MAP_TILE_ATTRIBUTION as string | undefined)?.trim() ||
    '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors';

  // Compute status
  const currentWorkflowStatus: CoordinateWorkflowStatus = assignedUnit
    ? classifyCoordinateWorkflowStatus(
        assignedUnit.latitude,
        assignedUnit.longitude,
        assignedUnit.coordinateVerified
      )
    : 'NO_COORDINATES';

  // Initialize Map
  useEffect(() => {
    const container = mapContainerRef.current;
    if (!container || mapInstanceRef.current) return;

    let map: L.Map;
    try {
      map = L.map(container, {
        center: DEFAULT_CENTER,
        zoom: 13,
        zoomControl: true,
        scrollWheelZoom: true,
      });
      const tl = L.tileLayer(tileUrl, { attribution: tileAttribution, maxZoom: 19, minZoom: 6 });
      tl.on('tileerror', () => setTileWarn(true));
      tl.addTo(map);
      layerGroupRef.current = L.layerGroup().addTo(map);
      mapInstanceRef.current = map;
    } catch {
      return;
    }

    const timer = window.setTimeout(() => {
      if (mapInstanceRef.current === map) {
        try {
          map.invalidateSize();
        } catch {
          // ignore
        }
      }
    }, 150);

    return () => {
      window.clearTimeout(timer);
      try {
        map.remove();
      } catch {
        // ignore
      }
      mapInstanceRef.current = null;
      layerGroupRef.current = null;
    };
  }, [tileUrl, tileAttribution]);

  // Update map marker when reading or assigned unit coordinates change
  useEffect(() => {
    const map = mapInstanceRef.current;
    const layer = layerGroupRef.current;
    if (!map || !layer) return;
    layer.clearLayers();

    const lat = reading ? reading.latitude : assignedUnit?.latitude;
    const lng = reading ? reading.longitude : assignedUnit?.longitude;

    if (lat !== null && lat !== undefined && lng !== null && lng !== undefined && Number.isFinite(lat) && Number.isFinite(lng)) {
      const latLng: [number, number] = [lat, lng];
      const isVerified = assignedUnit?.coordinateVerified === true;

      if (reading && Number.isFinite(reading.accuracy) && reading.accuracy > 0) {
        L.circle(latLng, {
          radius: reading.accuracy,
          color: accuracyLevel === 'good' ? '#059669' : '#D97706',
          fillColor: accuracyLevel === 'good' ? '#10B981' : '#F59E0B',
          fillOpacity: 0.18,
          weight: 2,
        }).addTo(layer);
      }

      const markerColor = isVerified ? '#059669' : reading ? '#D97706' : '#103C2E';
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
      marker.addTo(layer);
      map.setView(latLng, 16);
    }
  }, [reading, accuracyLevel, assignedUnit]);

  const handleCaptureGps = async () => {
    setCapturing(true);
    setGpsError(null);
    setGpsWarning(null);
    setSubmitError(null);
    setSubmitSuccess(null);
    try {
      const result = await captureDeviceGps();
      if (!result.ok) {
        setGpsError(result.error.message);
        return;
      }
      setReading(result.reading);
      setAccuracyLevel(result.accuracyLevel);
      setGpsWarning(result.warning);
    } finally {
      setCapturing(false);
    }
  };

  const handleSubmitGps = async () => {
    if (!assignedUnit || !reading) return;
    setSubmitting(true);
    setSubmitError(null);
    setSubmitSuccess(null);
    try {
      const res = await agentFetch(`/api/agents/polling-units/${encodeURIComponent(assignedUnit.id)}/gps`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          latitude: reading.latitude,
          longitude: reading.longitude,
          accuracyMeters: reading.accuracy,
          source: `Device GPS (${agent.fullName || agent.agentName || 'Agent'})`,
        }),
      });
      const json = (await res.json()) as { success?: boolean; error?: string; warning?: string };
      if (!res.ok) {
        throw new Error(json.error || `GPS submission failed (HTTP ${res.status}).`);
      }
      setSubmitSuccess('GPS coordinates submitted successfully! Queued for Admin review.');
      if (json.warning) setGpsWarning(json.warning);
      await onRefreshSession();
    } catch (err: unknown) {
      setSubmitError(err instanceof Error ? err.message : 'Failed to submit GPS coordinates.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4 max-w-4xl mx-auto pb-10">
      {/* Header Banner */}
      <div className="bg-gradient-to-br from-[#09291F] via-[#103C2E] to-[#0A261E] text-white rounded-3xl p-5 sm:p-6 shadow-lg border border-emerald-500/30 space-y-3">
        <div className="inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-emerald-200 bg-emerald-950/70 px-3 py-1 rounded-md border border-emerald-500/30">
          <Navigation className="w-3.5 h-3.5 text-[#C6A15B]" />
          Agent Field GPS Module
        </div>
        <h2 className="text-xl sm:text-2xl font-extrabold font-['Manrope'] text-white">
          Assigned Polling Unit GPS Capture
        </h2>
        <p className="text-xs text-stone-200 leading-relaxed max-w-2xl">
          Visit your assigned polling unit physically, stand at the entrance, and capture your precise device GPS coordinates
          to submit to Central Admin for review and verification.
        </p>
      </div>

      {!assignedUnit ? (
        <div className="bg-white rounded-3xl p-8 border border-stone-200 text-center space-y-3">
          <AlertTriangle className="w-9 h-9 text-amber-600 mx-auto" />
          <h3 className="font-bold text-sm text-[#103C2E]">No Polling Unit Assignment Found</h3>
          <p className="text-xs text-stone-600">
            You do not currently have an active polling unit assignment linked to your agent account. Please contact your LGA coordinator.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left Column: Assignment Details & GPS Capture Controls */}
          <div className="lg:col-span-6 space-y-4">
            <div className="bg-white rounded-3xl p-5 border border-stone-200 shadow-sm space-y-3.5">
              <div className="flex items-start justify-between gap-2 border-b border-stone-200 pb-3">
                <div>
                  <span className="font-mono font-bold text-[11px] bg-[#103C2E] text-white px-2 py-0.5 rounded">
                    {assignedUnit.code}
                  </span>
                  <h3 className="font-['Manrope'] font-extrabold text-base text-[#103C2E] mt-2">
                    {assignedUnit.name}
                  </h3>
                  <p className="text-xs font-semibold text-stone-500 uppercase mt-0.5">
                    {assignedUnit.lgaName} LGA &bull; {assignedUnit.wardName}
                  </p>
                </div>
                <div>
                  {currentWorkflowStatus === 'VERIFIED' ? (
                    <span className="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-300 text-emerald-800 text-[10px] font-bold uppercase inline-flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5" /> Verified
                    </span>
                  ) : currentWorkflowStatus === 'COORDINATES_SUBMITTED' ? (
                    <span className="px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-300 text-amber-800 text-[10px] font-bold uppercase">
                      Pending Admin Review
                    </span>
                  ) : (
                    <span className="px-2.5 py-1 rounded-lg bg-stone-100 border border-stone-300 text-stone-700 text-[10px] font-bold uppercase">
                      Not Submitted
                    </span>
                  )}
                </div>
              </div>

              {/* Stored / Current Status Info */}
              <div className="bg-stone-50 rounded-2xl p-3 text-xs space-y-1.5 border border-stone-200">
                <div className="flex justify-between font-mono">
                  <span className="text-stone-500 font-sans">Current Coordinates:</span>
                  <span className={assignedUnit.latitude !== null ? 'text-emerald-800 font-bold' : 'text-stone-600'}>
                    {assignedUnit.latitude !== null && assignedUnit.longitude !== null
                      ? `${assignedUnit.latitude}, ${assignedUnit.longitude}`
                      : 'None stored yet'}
                  </span>
                </div>
                {assignedUnit.coordinateSource && (
                  <div className="flex justify-between text-[11px] text-stone-500">
                    <span>Source:</span>
                    <span className="font-medium text-stone-700">{assignedUnit.coordinateSource}</span>
                  </div>
                )}
                {assignedUnit.coordinateVerifiedAt && (
                  <div className="flex justify-between text-[11px] text-stone-500">
                    <span>Verified At:</span>
                    <span className="font-medium text-stone-700">
                      {new Date(assignedUnit.coordinateVerifiedAt).toLocaleString()}
                    </span>
                  </div>
                )}
              </div>

              {/* Capture Action */}
              <div className="space-y-3 pt-1">
                {assignedUnit.coordinateVerified ? (
                  <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 font-semibold flex items-center gap-2">
                    <Shield className="w-4 h-4 text-emerald-700 shrink-0" />
                    <span>Coordinates for this polling unit have been officially verified by Admin.</span>
                  </div>
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={capturing || submitting}
                      onClick={() => void handleCaptureGps()}
                      className="w-full py-3 rounded-xl bg-[#103C2E] hover:bg-[#09291F] disabled:opacity-50 text-white text-xs font-extrabold uppercase tracking-wider inline-flex items-center justify-center gap-2 cursor-pointer shadow transition"
                    >
                      <Crosshair className={`w-4 h-4 ${capturing ? 'animate-spin' : ''}`} />
                      {capturing ? 'Acquiring GPS Signal...' : reading ? 'Recapture Current GPS Location' : 'Capture Current GPS Location'}
                    </button>

                    {gpsError && (
                      <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 font-semibold">
                        {gpsError}
                      </div>
                    )}

                    {reading && (
                      <div className="bg-amber-50/80 border border-amber-300 rounded-2xl p-3.5 text-xs space-y-2.5">
                        <div className="font-extrabold text-amber-950 flex items-center gap-1.5">
                          <Check className="w-4 h-4 text-amber-700" /> Captured GPS Reading Ready for Review
                        </div>
                        <div className="grid grid-cols-2 gap-2 text-[11px] font-mono bg-white p-2.5 rounded-xl border border-amber-200">
                          <div>
                            <span className="text-stone-400 block font-sans">Latitude</span>
                            <span className="font-bold text-[#103C2E]">{reading.latitude}</span>
                          </div>
                          <div>
                            <span className="text-stone-400 block font-sans">Longitude</span>
                            <span className="font-bold text-[#103C2E]">{reading.longitude}</span>
                          </div>
                        </div>
                        <div className="flex justify-between items-center text-[11px]">
                          <span className="text-stone-600">GPS Accuracy:</span>
                          <span
                            className={`font-mono font-bold ${
                              accuracyLevel === 'good'
                                ? 'text-emerald-700'
                                : accuracyLevel === 'fair'
                                  ? 'text-amber-700'
                                  : 'text-rose-700'
                            }`}
                          >
                            ±{reading.accuracy}m ({accuracyLevel})
                          </span>
                        </div>

                        {gpsWarning && (
                          <div className="p-2.5 rounded-xl bg-amber-100/80 text-amber-900 text-[11px] font-medium">
                            {gpsWarning}
                          </div>
                        )}

                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() => void handleSubmitGps()}
                          className="w-full py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs font-bold uppercase tracking-wider cursor-pointer shadow transition"
                        >
                          {submitting ? 'Submitting to Admin...' : 'Review & Submit GPS Coordinates'}
                        </button>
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
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Right Column: Live Map Preview */}
          <div className="lg:col-span-6 space-y-4">
            <div className="bg-white rounded-3xl border border-stone-200 shadow-sm overflow-hidden">
              <div className="px-4 py-3 border-b border-stone-200 bg-stone-50 text-xs font-bold text-[#103C2E] flex items-center gap-2">
                <MapPin className="w-4 h-4 text-[#C6A15B]" />
                Live GPS Location Preview
              </div>
              <div className="relative h-[380px] w-full bg-stone-100">
                <div ref={mapContainerRef} className="w-full h-full z-10" />
                {tileWarn && (
                  <div className="pointer-events-none absolute top-3 right-3 z-20 bg-amber-50/95 border border-amber-300 rounded-xl px-3 py-1.5 text-[11px] text-amber-900">
                    Tile server unavailable; pin preview active.
                  </div>
                )}
              </div>
              <div className="px-4 py-2.5 bg-stone-50 border-t border-stone-200 text-[11px] text-stone-500 flex justify-between">
                <span>Accuracy circle indicates device GPS tolerance</span>
                <span className="font-mono">High Accuracy Mode</span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

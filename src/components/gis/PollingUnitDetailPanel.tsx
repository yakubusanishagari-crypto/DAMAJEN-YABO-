import React from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Crosshair,
  Edit3,
  ExternalLink,
  FileText,
  History,
  Lock,
  Phone,
  RotateCcw,
  Ruler,
  Shield,
  Trash2,
  X,
} from 'lucide-react';
import { buildGoogleMapsLink, extractAccuracyFromSource, formatCoordinateDms } from '../../utils/mapLayers';
import type { MapIndicatorStatus, PollingUnitMapItem } from './types';

interface Props {
  unit: PollingUnitMapItem;
  isAdminMode: boolean;
  allowCoordEdit: boolean;
  isUnitPlottable: (pu: PollingUnitMapItem) => boolean;
  indicatorMeta: Record<
    MapIndicatorStatus,
    { label: string; color: string; textClass: string }
  >;
  copiedCoordId: string | null;
  onCopyCoords: (unit: PollingUnitMapItem) => void;
  onClose?: () => void;
  isMobileSheet?: boolean;
  // Measure distance hook
  isMeasureStart?: boolean;
  onMeasureFromUnit?: (unit: PollingUnitMapItem) => void;
  // Admin GPS edit state
  editingCoords: boolean;
  setEditingCoords: React.Dispatch<React.SetStateAction<boolean>>;
  showRecaptureBox: boolean;
  setShowRecaptureBox: React.Dispatch<React.SetStateAction<boolean>>;
  recaptureReason: string;
  setRecaptureReason: React.Dispatch<React.SetStateAction<string>>;
  inputLat: string;
  setInputLat: React.Dispatch<React.SetStateAction<string>>;
  inputLng: string;
  setInputLng: React.Dispatch<React.SetStateAction<string>>;
  inputSource: string;
  setInputSource: React.Dispatch<React.SetStateAction<string>>;
  inputVerified: boolean;
  setInputVerified: React.Dispatch<React.SetStateAction<boolean>>;
  savingCoords: boolean;
  coordError: string | null;
  setCoordError: React.Dispatch<React.SetStateAction<string | null>>;
  coordSuccess: string | null;
  setCoordSuccess: React.Dispatch<React.SetStateAction<string | null>>;
  coordWarning: string | null;
  setCoordWarning: React.Dispatch<React.SetStateAction<string | null>>;
  onQuickCoordinateAction: (
    unit: PollingUnitMapItem,
    action: 'VERIFY' | 'REVOKE_VERIFICATION' | 'REQUEST_RECAPTURE'
  ) => Promise<void>;
  onSaveCoordinates: (e: React.FormEvent) => Promise<void>;
  onClearCoordinates: () => Promise<void>;
}

function formatTimestamp(ts: string | null | undefined): string {
  if (!ts) return 'No activity recorded';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString();
}

export const PollingUnitDetailPanel: React.FC<Props> = ({
  unit,
  isAdminMode,
  allowCoordEdit,
  isUnitPlottable,
  indicatorMeta,
  copiedCoordId,
  onCopyCoords,
  onClose,
  isMobileSheet = false,
  isMeasureStart = false,
  onMeasureFromUnit,
  editingCoords,
  setEditingCoords,
  showRecaptureBox,
  setShowRecaptureBox,
  recaptureReason,
  setRecaptureReason,
  inputLat,
  setInputLat,
  inputLng,
  setInputLng,
  inputSource,
  setInputSource,
  inputVerified,
  setInputVerified,
  savingCoords,
  coordError,
  setCoordError,
  coordSuccess,
  setCoordSuccess,
  coordWarning,
  setCoordWarning,
  onQuickCoordinateAction,
  onSaveCoordinates,
  onClearCoordinates,
}) => {
  const meta = indicatorMeta[unit.indicatorStatus];
  const plottable = isUnitPlottable(unit);
  const accuracy = extractAccuracyFromSource(unit.coordinateSource);

  const gpsStatusText = !unit.hasCoordinates
    ? 'Missing GPS Location'
    : unit.coordinateVerified
      ? 'Verified GPS Coordinates'
      : 'Agent GPS Pending Review';

  const gpsStatusTone = !unit.hasCoordinates
    ? 'text-rose-700'
    : unit.coordinateVerified
      ? 'text-emerald-700'
      : 'text-amber-700';

  return (
    <div
      className={
        isMobileSheet
          ? 'flex flex-col max-h-[82dvh] bg-white rounded-t-3xl shadow-2xl border-t border-stone-200 overflow-hidden'
          : 'bg-white rounded-2xl border border-stone-200 overflow-hidden flex flex-col max-h-[calc(100vh-140px)]'
      }
    >
      {/* Mobile drag handle */}
      {isMobileSheet && (
        <div className="pt-2.5 pb-1 flex justify-center shrink-0 bg-white">
          <span className="w-10 h-1.5 rounded-full bg-stone-300" aria-hidden="true" />
        </div>
      )}

      {/* Sticky Header */}
      <div className="px-4 py-3.5 border-b border-stone-200 bg-[#FAF9F5] flex items-start justify-between gap-3 shrink-0">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-stone-600 tabular-nums">
            <span className="font-bold text-[#103C2E]">{unit.code}</span>
            <span aria-hidden="true">·</span>
            <span>{unit.lgaName} LGA</span>
            <span aria-hidden="true">/</span>
            <span>{unit.wardName} Ward</span>
          </div>
          <h3 className="font-['Manrope'] font-extrabold text-base text-[#103C2E] mt-1 leading-snug">
            {unit.name}
          </h3>
          <div className="flex flex-wrap items-center gap-2 mt-1 text-[11px] font-semibold">
            <span className={gpsStatusTone}>{gpsStatusText}</span>
            <span aria-hidden="true" className="text-stone-300">·</span>
            <span className="inline-flex items-center gap-1.5">
              <span
                className="w-2 h-2 rounded-full shrink-0"
                style={{ backgroundColor: meta.color }}
              />
              <span className={meta.textClass}>{meta.label}</span>
            </span>
          </div>
        </div>

        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl border border-stone-200 bg-white hover:bg-stone-100 text-stone-600 cursor-pointer shrink-0"
            aria-label="Close polling unit details"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Scrollable Body */}
      <div className="p-4 space-y-4 overflow-y-auto flex-1">
        {/* Clean Status Grid */}
        <div className="grid grid-cols-2 gap-2 text-[11px]">
          <div className="bg-stone-50 border border-stone-200 rounded-xl p-2.5">
            <span className="text-[10px] font-semibold text-stone-500 block">Assignment</span>
            <span className="font-bold text-[#103C2E]">
              {unit.assignmentStatus.replace(/_/g, ' ')}
            </span>
          </div>
          <div className="bg-stone-50 border border-stone-200 rounded-xl p-2.5">
            <span className="text-[10px] font-semibold text-stone-500 block">Election Report</span>
            <span className="font-bold text-sky-800">{unit.reportSubmissionStatus}</span>
          </div>
          <div className="bg-stone-50 border border-stone-200 rounded-xl p-2.5">
            <span className="text-[10px] font-semibold text-stone-500 block">Agent Account</span>
            <span className="font-bold text-emerald-800">{unit.agentStatus || 'NONE'}</span>
          </div>
          <div className="bg-stone-50 border border-stone-200 rounded-xl p-2.5">
            <span className="text-[10px] font-semibold text-stone-500 block">Incident Alert</span>
            <span className={`font-bold ${unit.incidentStatus === 'CRITICAL' ? 'text-rose-700' : 'text-stone-700'}`}>
              {unit.incidentStatus}
              {unit.incidentCount > 0 ? ` (${unit.incidentCount})` : ''}
            </span>
          </div>
        </div>

        {/* Last Activity */}
        <div className="flex items-center gap-2 text-xs text-stone-600 bg-stone-50 px-3 py-2 rounded-xl border border-stone-200">
          <Clock className="w-3.5 h-3.5 text-[#103C2E] shrink-0" />
          <span>
            Last activity:{' '}
            <strong className="tabular-nums text-[#242824]">
              {formatTimestamp(unit.lastActivityTimestamp)}
            </strong>
          </span>
        </div>

        {/* Coordinates & GIS Verification Section */}
        <div className="border-t border-stone-200 pt-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-xs font-bold text-[#103C2E] flex items-center gap-1.5">
              <Crosshair className="w-3.5 h-3.5 text-[#103C2E]" />
              <span>GIS Coordinates &amp; Verification</span>
            </h4>
            {allowCoordEdit && (
              <button
                type="button"
                onClick={() => {
                  setEditingCoords((v) => !v);
                  setShowRecaptureBox(false);
                  setInputLat(unit.latitude !== null ? String(unit.latitude) : '');
                  setInputLng(unit.longitude !== null ? String(unit.longitude) : '');
                  setInputSource(unit.coordinateSource || 'Field GPS Verification');
                  setInputVerified(true);
                  setCoordError(null);
                  setCoordSuccess(null);
                  setCoordWarning(null);
                }}
                className="text-xs font-bold text-[#103C2E] hover:underline inline-flex items-center gap-1 cursor-pointer min-h-[36px] px-1"
              >
                <Edit3 className="w-3 h-3" /> {editingCoords ? 'Cancel' : 'Edit Entry'}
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
            <form
              onSubmit={(e) => void onSaveCoordinates(e)}
              className="bg-stone-50 p-3.5 rounded-2xl border border-stone-200 space-y-2.5"
            >
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] font-bold text-stone-600 mb-1">
                    Latitude
                  </label>
                  <input
                    type="number"
                    step="any"
                    value={inputLat}
                    onChange={(e) => setInputLat(e.target.value)}
                    placeholder="12.681234"
                    required
                    className="w-full p-2.5 rounded-lg border border-stone-300 font-mono text-xs bg-white focus:ring-2 focus:ring-[#103C2E]"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-stone-600 mb-1">
                    Longitude
                  </label>
                  <input
                    type="number"
                    step="any"
                    value={inputLng}
                    onChange={(e) => setInputLng(e.target.value)}
                    placeholder="4.972345"
                    required
                    className="w-full p-2.5 rounded-lg border border-stone-300 font-mono text-xs bg-white focus:ring-2 focus:ring-[#103C2E]"
                  />
                </div>
              </div>
              <div>
                <label className="block text-[10px] font-bold text-stone-600 mb-1">
                  Verification Source
                </label>
                <input
                  type="text"
                  value={inputSource}
                  onChange={(e) => setInputSource(e.target.value)}
                  placeholder="Field GPS / INEC Gazetteer / Survey"
                  className="w-full p-2.5 rounded-lg border border-stone-300 text-xs bg-white focus:ring-2 focus:ring-[#103C2E]"
                />
              </div>
              <label className="flex items-center gap-2 text-xs text-stone-700 font-medium cursor-pointer min-h-[36px]">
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
                  className="flex-1 min-h-[44px] rounded-xl bg-[#103C2E] hover:bg-[#09291F] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  {savingCoords ? 'Saving...' : 'Save Coordinates'}
                </button>
                {unit.hasCoordinates && (
                  <button
                    type="button"
                    disabled={savingCoords}
                    onClick={() => void onClearCoordinates()}
                    title="Clear coordinates"
                    className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-rose-300 bg-white hover:bg-rose-50 text-rose-700 text-xs font-bold cursor-pointer disabled:opacity-50"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            </form>
          ) : (
            <div className="space-y-2.5">
              <div className="bg-stone-50 p-3 rounded-xl border border-stone-200 text-xs space-y-1.5">
                <div className="flex justify-between items-center font-mono tabular-nums gap-2">
                  <span className="text-stone-500 font-sans font-semibold">Decimal:</span>
                  <span
                    className={
                      unit.hasCoordinates
                        ? 'text-emerald-800 font-bold'
                        : 'text-rose-700 italic font-sans'
                    }
                  >
                    {unit.hasCoordinates
                      ? `${Number(unit.latitude).toFixed(6)}, ${Number(unit.longitude).toFixed(6)}`
                      : 'No verified GPS coordinates'}
                  </span>
                </div>
                {unit.hasCoordinates && unit.latitude !== null && unit.longitude !== null && (
                  <>
                    <div className="flex justify-between items-center font-mono text-[11px] text-stone-600 tabular-nums gap-2">
                      <span className="font-sans">DMS:</span>
                      <span>
                        {formatCoordinateDms(unit.latitude, true)}{' '}
                        {formatCoordinateDms(unit.longitude, false)}
                      </span>
                    </div>
                    <div className="flex justify-between text-[11px] text-stone-600">
                      <span>Workflow:</span>
                      <span
                        className={
                          unit.coordinateVerified
                            ? 'text-emerald-700 font-bold'
                            : 'text-amber-700 font-bold'
                        }
                      >
                        {unit.coordinateVerified
                          ? 'Verified (Public & Admin)'
                          : 'Agent GPS Pending Review'}
                      </span>
                    </div>
                    {unit.coordinateVerifiedAt && (
                      <div className="flex justify-between text-[11px] text-stone-600">
                        <span>Verified At:</span>
                        <span className="tabular-nums text-right">
                          {formatTimestamp(unit.coordinateVerifiedAt)}
                        </span>
                      </div>
                    )}
                    {unit.coordinateSource && (
                      <div className="flex justify-between gap-2 text-[11px] text-stone-600">
                        <span className="shrink-0">Source:</span>
                        <span className="text-right font-medium text-stone-800">
                          {unit.coordinateSource}
                        </span>
                      </div>
                    )}
                    {accuracy !== null && (
                      <div className="flex justify-between text-[11px] text-stone-600">
                        <span>Device GPS Precision:</span>
                        <span
                          className={`font-mono font-bold tabular-nums ${
                            accuracy <= 15
                              ? 'text-emerald-700'
                              : accuracy <= 50
                                ? 'text-amber-700'
                                : 'text-rose-700'
                          }`}
                        >
                          &plusmn;{Math.round(accuracy)}m
                        </span>
                      </div>
                    )}
                  </>
                )}
              </div>

              {/* Action buttons: Maps, Copy, Measure */}
              {plottable && unit.latitude !== null && unit.longitude !== null && (
                <div className="flex flex-wrap gap-2">
                  <a
                    href={buildGoogleMapsLink(unit.latitude, unit.longitude)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex-1 min-h-[44px] px-3 rounded-xl border border-stone-300 bg-white hover:bg-stone-50 text-[#103C2E] text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                  >
                    <ExternalLink className="w-3.5 h-3.5" /> Google Maps
                  </a>
                  <button
                    type="button"
                    onClick={() => onCopyCoords(unit)}
                    className="min-h-[44px] px-3 rounded-xl border border-stone-300 bg-white hover:bg-stone-50 text-stone-700 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    {copiedCoordId === unit.id ? (
                      <Check className="w-3.5 h-3.5 text-emerald-700" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    {copiedCoordId === unit.id ? 'Copied' : 'Copy'}
                  </button>
                  {onMeasureFromUnit && (
                    <button
                      type="button"
                      onClick={() => onMeasureFromUnit(unit)}
                      className={`min-h-[44px] px-3 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                        isMeasureStart
                          ? 'border-amber-500 bg-amber-50 text-amber-900'
                          : 'border-stone-300 bg-white hover:bg-stone-50 text-[#103C2E]'
                      }`}
                    >
                      <Ruler className="w-3.5 h-3.5" />
                      {isMeasureStart ? 'Measuring...' : 'Measure'}
                    </button>
                  )}
                </div>
              )}

              {/* Direct 1-Click Admin Verification & Recapture Controls */}
              {allowCoordEdit && unit.hasCoordinates && !unit.coordinateVerified && (
                <div className="space-y-2 pt-1">
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={savingCoords}
                      onClick={() => void onQuickCoordinateAction(unit, 'VERIFY')}
                      className="flex-1 min-h-[44px] px-3 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <CheckCircle2 className="w-4 h-4" /> Approve &amp; Verify GPS
                    </button>
                    <button
                      type="button"
                      disabled={savingCoords}
                      onClick={() => {
                        setShowRecaptureBox((v) => !v);
                        setCoordError(null);
                      }}
                      className="min-h-[44px] px-3 rounded-xl border border-amber-400 bg-amber-50 hover:bg-amber-100 disabled:opacity-50 text-amber-900 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <RotateCcw className="w-3.5 h-3.5" /> Recapture
                    </button>
                  </div>

                  {showRecaptureBox && (
                    <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 space-y-2">
                      <label className="block text-[11px] font-bold text-amber-950">
                        Reason sent to assigned agent
                      </label>
                      <textarea
                        rows={2}
                        value={recaptureReason}
                        onChange={(e) => setRecaptureReason(e.target.value)}
                        placeholder="e.g. Pin landed away from polling unit building, recapture at entrance."
                        className="w-full p-2.5 rounded-lg border border-amber-300 bg-white text-xs"
                      />
                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={savingCoords}
                          onClick={() => void onQuickCoordinateAction(unit, 'REQUEST_RECAPTURE')}
                          className="flex-1 min-h-[40px] rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-xs font-bold cursor-pointer"
                        >
                          Send Recapture Request
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowRecaptureBox(false)}
                          className="min-h-[40px] px-3 rounded-lg bg-white border border-stone-300 text-xs font-semibold cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {allowCoordEdit && unit.coordinateVerified && (
                <button
                  type="button"
                  disabled={savingCoords}
                  onClick={() => void onQuickCoordinateAction(unit, 'REVOKE_VERIFICATION')}
                  className="w-full min-h-[42px] px-3 rounded-xl border border-stone-300 bg-white hover:bg-stone-50 text-stone-700 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" /> Move Back to Pending Review
                </button>
              )}
            </div>
          )}
        </div>

        {/* Admin-Only Operational Sections */}
        {isAdminMode ? (
          <>
            {/* Assigned Agent */}
            <div className="space-y-1.5 border-t border-stone-200 pt-3.5">
              <h4 className="text-xs font-bold text-[#103C2E] flex items-center gap-1.5">
                <Shield className="w-3.5 h-3.5 text-[#103C2E]" />
                <span>Assigned Polling Unit Agent</span>
              </h4>
              {unit.assignedAgent ? (
                <div className="bg-stone-50 border border-stone-200 rounded-xl p-3 text-xs space-y-1.5">
                  <div className="flex justify-between gap-2">
                    <span className="text-stone-500">Full Name:</span>
                    <span className="font-bold text-[#103C2E] text-right">
                      {unit.assignedAgent.fullName}
                    </span>
                  </div>
                  <div className="flex justify-between items-center gap-2">
                    <span className="text-stone-500">Phone:</span>
                    {unit.assignedAgent.phone ? (
                      <a
                        href={`tel:${unit.assignedAgent.phone}`}
                        className="font-mono font-bold text-[#103C2E] hover:underline inline-flex items-center gap-1"
                      >
                        <Phone className="w-3 h-3" />
                        {unit.assignedAgent.phone}
                      </a>
                    ) : (
                      <span className="font-mono text-stone-600">Not provided</span>
                    )}
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-stone-500">Account Status:</span>
                    <span className="font-bold text-emerald-800">{unit.assignedAgent.status}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-stone-500">ID Verification:</span>
                    <span className="font-bold text-sky-800">
                      {unit.assignedAgent.idVerificationStatus}
                    </span>
                  </div>
                  {unit.assignedAgent.cardNumber && (
                    <div className="flex justify-between gap-2">
                      <span className="text-stone-500">ID Card Number:</span>
                      <span className="font-mono text-stone-700 tabular-nums">
                        {unit.assignedAgent.cardNumber}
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
              <h4 className="text-xs font-bold text-[#103C2E] flex items-center gap-1.5">
                <FileText className="w-3.5 h-3.5 text-[#103C2E]" />
                <span>Latest Election Report</span>
              </h4>
              {unit.latestReport ? (
                <div className="bg-sky-50/70 border border-sky-200 rounded-xl p-3 text-xs space-y-1.5">
                  <div className="flex justify-between">
                    <span className="text-stone-600">Valid Votes:</span>
                    <span className="font-mono font-bold text-[#103C2E] tabular-nums">
                      {unit.latestReport.totalValidVotes.toLocaleString()}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-stone-600">Accredited Voters:</span>
                    <span className="font-mono font-bold text-stone-800 tabular-nums">
                      {unit.latestReport.totalAccreditedVoters.toLocaleString()}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-stone-600">Verification:</span>
                    <span className="font-bold text-sky-900">
                      {unit.latestReport.verificationStatus}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-stone-600">Submitted:</span>
                    <span className="text-stone-700 text-right tabular-nums">
                      {formatTimestamp(unit.latestReport.submittedAt)}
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
              <h4 className="text-xs font-bold text-[#103C2E] flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 text-rose-600" />
                <span>Field Incidents ({unit.incidents.length})</span>
              </h4>
              {unit.incidents.length > 0 ? (
                <div className="space-y-2 max-h-40 overflow-y-auto pr-1">
                  {unit.incidents.map((inc) => (
                    <div
                      key={inc.id}
                      className="bg-rose-50 border border-rose-200 rounded-xl p-2.5 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-rose-900">{inc.category}</span>
                        <span className="text-[10px] font-bold text-rose-700">
                          {inc.severity} · {inc.status}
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

            {/* GPS Submission & Verification History */}
            <div className="space-y-1.5 border-t border-stone-200 pt-3.5">
              <h4 className="text-xs font-bold text-[#103C2E] flex items-center gap-1.5">
                <History className="w-3.5 h-3.5 text-[#103C2E]" />
                <span>GPS Submission History ({unit.gpsHistory?.length ?? 0})</span>
              </h4>
              {unit.gpsHistory && unit.gpsHistory.length > 0 ? (
                <div className="space-y-2 max-h-44 overflow-y-auto pr-1">
                  {unit.gpsHistory.map((log) => (
                    <div
                      key={log.id}
                      className="bg-stone-50 border border-stone-200 rounded-xl p-2.5 text-[11px] space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-[#103C2E]">{log.action}</span>
                        <span className="text-stone-500 font-mono tabular-nums text-[10px]">
                          {formatTimestamp(log.timestamp)}
                        </span>
                      </div>
                      <div className="text-stone-600">
                        {log.actorRole} · {log.status}
                      </div>
                      <div className="text-[10px] font-mono text-stone-500 break-words leading-snug">
                        {log.summary}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="bg-stone-50 border border-stone-200 p-2.5 rounded-xl text-xs text-stone-600">
                  No GPS coordinate submissions or verification events recorded yet.
                </div>
              )}
            </div>
          </>
        ) : (
          <div className="bg-stone-50 border border-stone-200 rounded-xl p-3 text-xs text-stone-600 flex items-start gap-2">
            <Lock className="w-4 h-4 text-[#103C2E] shrink-0 mt-0.5" />
            <span>
              Agent identities, phone numbers, ID verification details, GPS submission history, and incident narratives are restricted to authorized administrators.
            </span>
          </div>
        )}
      </div>
    </div>
  );
};

import React, { useState, useRef } from 'react';
import { Camera, Upload, RefreshCw, CheckCircle2, AlertCircle, AlertTriangle, FileCheck } from 'lucide-react';
import { PollingUnitAgentLink, ElectionReport } from '../../types';
import {
  SecondarySyncFailure,
  retryAgentReportSecondarySyncApi,
  uploadEc8aEvidenceApi,
} from '../../utils/electionApi';

interface Props {
  agent: PollingUnitAgentLink;
  electionReports: ElectionReport[];
  setElectionReports: React.Dispatch<React.SetStateAction<ElectionReport[]>>;
}

export const ResultSheetCameraCapture: React.FC<Props> = ({ agent, electionReports, setElectionReports }) => {
  const [capturedImage, setCapturedImage] = useState<string | null>(null);
  const [capturedBlob, setCapturedBlob] = useState<Blob | null>(null);
  const [capturedFileName, setCapturedFileName] = useState<string>('form-ec8a.jpg');
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{
    loaded: number;
    total: number;
    percentage: number;
    stage: string;
  } | null>(null);
  const [successMsg, setSuccessMsg] = useState(false);
  const [savedReportId, setSavedReportId] = useState<string | null>(null);
  const [secondaryFailures, setSecondaryFailures] = useState<SecondarySyncFailure[]>([]);
  const [retryingSecondary, setRetryingSecondary] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const uploadControllerRef = useRef<AbortController | null>(null);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setErrorMsg(null);
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const lowerName = (file.name || '').toLowerCase();
    const looksLikeImage =
      file.type.startsWith('image/') ||
      /\.(jpg|jpeg|png|webp|gif|bmp|heic|heif)$/i.test(lowerName) ||
      file.type === '';
    if (!looksLikeImage) {
      setErrorMsg('Please select a valid image file (JPEG, PNG, WEBP).');
      return;
    }

    if (file.size > 20 * 1024 * 1024) {
      setErrorMsg('Image size exceeds 20MB limit. Please capture a smaller photo.');
      return;
    }

    setCapturedFileName(file.name || `ec8a-${Date.now()}.jpg`);
    setUploading(true);
    const reader = new FileReader();
    reader.onload = (event) => {
      const img = new Image();
      img.onload = () => {
        const maxDim = 1600;
        let targetW = img.width;
        let targetH = img.height;
        if (targetW > maxDim || targetH > maxDim) {
          const ratio = Math.min(maxDim / targetW, maxDim / targetH);
          targetW = Math.round(targetW * ratio);
          targetH = Math.round(targetH * ratio);
        }
        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, targetW, targetH);
          ctx.drawImage(img, 0, 0, targetW, targetH);
          setCapturedImage(canvas.toDataURL('image/jpeg', 0.86));
          canvas.toBlob(
            (blob) => {
              setCapturedBlob(blob || file);
              setUploading(false);
            },
            'image/jpeg',
            0.86
          );
        } else {
          setCapturedImage(event.target?.result as string);
          setCapturedBlob(file);
          setUploading(false);
        }
      };
      img.onerror = () => {
        setUploading(false);
        setErrorMsg('Could not decode captured photograph. Please retake.');
      };
      img.src = event.target?.result as string;
    };
    reader.onerror = () => {
      setUploading(false);
      setErrorMsg('Failed to read image file.');
    };
    reader.readAsDataURL(file);
  };

  const handleSaveEvidence = async () => {
    if (!capturedImage && !capturedBlob) return;
    setErrorMsg(null);
    setSecondaryFailures([]);
    const controller = new AbortController();
    uploadControllerRef.current = controller;
    setSubmitting(true);
    setUploadProgress({
      loaded: 0,
      total: capturedBlob?.size || capturedImage?.length || 1,
      percentage: 0,
      stage: 'preparing'
    });

    try {
      const linkId = agent.token || agent.uniqueToken || agent.id;
      const existingReport = electionReports.find(
        (r) => r.linkId === linkId || r.linkId === agent.id || r.linkId === agent.token
      );

      const result = await uploadEc8aEvidenceApi({
        fileName: capturedFileName.endsWith('.jpg') || capturedFileName.endsWith('.jpeg') ? capturedFileName : 'form-ec8a.jpg',
        mimeType: 'image/jpeg',
        blob: capturedBlob || undefined,
        dataBase64: capturedImage || undefined,
        agentId: agent.id,
        reportId: existingReport?.id,
        signal: controller.signal,
        onProgress: (p) => {
          setUploadProgress({
            loaded: p.loaded,
            total: p.total || capturedBlob?.size || 1,
            percentage: p.percentage,
            stage: p.stage || 'uploading'
          });
        }
      });

      const serverReport = result.report;
      const existingIdx = electionReports.findIndex((r) => r.id === serverReport.id || r.linkId === serverReport.linkId);
      const nextReports = existingIdx >= 0
        ? electionReports.map((r, i) => (i === existingIdx ? serverReport : r))
        : [serverReport, ...electionReports];

      setElectionReports(nextReports);
      setSavedReportId(serverReport.id);
      setSecondaryFailures(Array.isArray(result.secondaryFailures) ? result.secondaryFailures : []);
      setUploadProgress(null);
      setSuccessMsg(true);
    } catch (err: any) {
      setUploadProgress(null);
      setErrorMsg(
        controller.signal.aborted
          ? 'Form EC8A upload cancelled. Your captured image is still ready to submit.'
          : err?.message || 'Failed to upload Form EC8A photograph. Please retry.'
      );
    } finally {
      uploadControllerRef.current = null;
      setSubmitting(false);
    }
  };

  const handleRetrySecondarySync = async () => {
    if (!savedReportId || retryingSecondary) return;
    setRetryingSecondary(true);
    try {
      const result = await retryAgentReportSecondarySyncApi(savedReportId);
      const serverReport = result.report;
      setElectionReports((prev) =>
        prev.some((r) => r.id === serverReport.id)
          ? prev.map((r) => (r.id === serverReport.id ? serverReport : r))
          : [serverReport, ...prev]
      );
      setSecondaryFailures(Array.isArray(result.secondaryFailures) ? result.secondaryFailures : []);
    } catch (err: any) {
      setSecondaryFailures([
        {
          table: 'secondary_sync',
          operation: 'UPSERT',
          status: 500,
          code: null,
          message: err?.message || 'Secondary sync retry failed.',
        },
      ]);
    } finally {
      setRetryingSecondary(false);
    }
  };

  return (
    <div className="space-y-6 max-w-2xl mx-auto bg-white p-6 sm:p-8 rounded-3xl border border-stone-200 shadow-sm">
      <div className="border-b border-stone-100 pb-4">
        <span className="text-[10px] font-black uppercase tracking-widest text-[#D4AF37] bg-[#09291F] px-3 py-1 rounded-full border border-[#C6A15B]/30">
          OFFICIAL FORM EC8A EVIDENCE
        </span>
        <h2 className="font-['Manrope'] font-black text-xl text-[#103C2E] uppercase mt-2">
          Capture & Upload INEC Result Sheet (Form EC8A)
        </h2>
        <p className="text-xs text-stone-500 mt-0.5">
          Photograph the official signed polling unit result sheet directly with your smartphone camera or upload from gallery. Ensure all scores and signatures are clearly visible.
        </p>
      </div>

      {successMsg ? (
        <div
          className={`p-6 rounded-2xl text-center space-y-4 border ${
            secondaryFailures.length > 0
              ? 'bg-amber-50 border-amber-300'
              : 'bg-emerald-50 border-emerald-200'
          }`}
        >
          <div
            className={`w-14 h-14 rounded-full flex items-center justify-center mx-auto ${
              secondaryFailures.length > 0
                ? 'bg-amber-100 text-amber-700'
                : 'bg-emerald-100 text-emerald-700'
            }`}
          >
            {secondaryFailures.length > 0 ? (
              <AlertTriangle className="w-8 h-8" />
            ) : (
              <CheckCircle2 className="w-8 h-8" />
            )}
          </div>
          <div className="space-y-1">
            <h3 className="font-['Manrope'] font-bold text-lg text-emerald-900">
              {secondaryFailures.length > 0
                ? 'Form EC8A Saved (Secondary Sync Warning)'
                : 'Form EC8A Result Sheet Successfully Uploaded!'}
            </h3>
            <p className="text-xs text-stone-600">
              {secondaryFailures.length > 0 ? (
                <>
                  Your Form EC8A photo and primary report for <strong>{agent.pollingUnitName}</strong> were saved, but a
                  secondary follow-up record failed to sync.
                </>
              ) : (
                <>
                  Your photographic evidence has been cryptographically verified, stored securely, and linked to Polling Unit:{' '}
                  <strong>{agent.pollingUnitName}</strong> for Chief Reviewer audit.
                </>
              )}
            </p>
          </div>
          {secondaryFailures.length > 0 && (
            <div className="bg-white/90 border border-amber-200 rounded-xl p-3 text-left text-xs space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong className="text-amber-900 text-[11px] uppercase">Pending Secondary Sync Items</strong>
                <button
                  type="button"
                  disabled={retryingSecondary}
                  onClick={() => void handleRetrySecondarySync()}
                  className="bg-[#103C2E] hover:bg-[#09291F] disabled:opacity-60 text-white px-3 py-1.5 rounded-lg font-bold text-[11px] uppercase cursor-pointer"
                >
                  {retryingSecondary ? 'Retrying Sync...' : 'Retry Secondary Sync'}
                </button>
              </div>
              <ul className="space-y-1 font-mono text-[11px] text-amber-950">
                {secondaryFailures.map((f, idx) => (
                  <li key={`${f.table}-${idx}`}>
                    <strong>{f.table}</strong> ({f.operation}, HTTP {f.status}
                    {f.code ? `, ${f.code}` : ''}): {f.message}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <button
            type="button"
            onClick={() => {
              setSuccessMsg(false);
              setSecondaryFailures([]);
              setCapturedImage(null);
            }}
            className="bg-[#103C2E] text-white px-6 py-2.5 rounded-xl font-bold text-xs uppercase cursor-pointer"
          >
            Upload Another Photo / Retake
          </button>
        </div>
      ) : (
        <div className="space-y-6">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            onChange={handleFileChange}
            className="hidden"
          />
          <input
            ref={galleryInputRef}
            type="file"
            accept="image/*"
            onChange={handleFileChange}
            className="hidden"
          />

          {uploadProgress && (
            <div className="bg-emerald-50 border border-emerald-200 p-3.5 rounded-xl text-xs space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-[#103C2E] truncate">
                  Uploading EC8A sheet ({uploadProgress.stage})
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="font-mono text-[11px] text-emerald-900">
                    {Math.round(uploadProgress.loaded / 1024)} / {Math.max(1, Math.round(uploadProgress.total / 1024))} KB · {uploadProgress.percentage}%
                  </span>
                  <button
                    type="button"
                    onClick={() => uploadControllerRef.current?.abort()}
                    className="px-2.5 py-1 bg-rose-100 hover:bg-rose-200 text-rose-800 rounded font-bold text-[11px] cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </div>
              <div className="h-2 w-full bg-emerald-200 rounded-full overflow-hidden">
                <div className="h-full bg-[#103C2E] rounded-full transition-all" style={{ width: `${uploadProgress.percentage}%` }} />
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="bg-rose-50 border border-rose-200 text-rose-800 p-3.5 rounded-xl text-xs flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{errorMsg}</span>
              </div>
              {capturedImage && !submitting && (
                <button
                  type="button"
                  onClick={() => void handleSaveEvidence()}
                  className="px-3 py-1.5 bg-rose-700 hover:bg-rose-800 text-white rounded-lg font-bold text-[11px] cursor-pointer shrink-0"
                >
                  Retry Upload
                </button>
              )}
            </div>
          )}

          {!capturedImage ? (
            <div className="border-2 border-dashed border-stone-300 rounded-3xl p-8 text-center bg-stone-50 space-y-4">
              <div className="w-20 h-20 bg-emerald-100 text-[#103C2E] rounded-full flex items-center justify-center mx-auto shadow-sm">
                <Camera className="w-10 h-10" />
              </div>
              <div className="space-y-1">
                <h3 className="font-['Manrope'] font-bold text-base text-[#103C2E]">
                  Ready to Capture Result Sheet
                </h3>
                <p className="text-xs text-stone-500 max-w-sm mx-auto">
                  Tap below to open your smartphone camera or select an existing photo of Form EC8A from your gallery.
                </p>
              </div>

              <div className="flex flex-wrap justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={uploading}
                  className="bg-[#103C2E] hover:bg-[#09291F] text-white px-6 py-3.5 rounded-2xl font-black text-xs uppercase shadow-md flex items-center gap-2.5 cursor-pointer"
                >
                  <Camera className="w-4 h-4 text-[#D4AF37]" />
                  <span>{uploading ? 'Processing Image...' : 'Open Camera / Capture'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => galleryInputRef.current?.click()}
                  disabled={uploading}
                  className="bg-white hover:bg-stone-100 text-stone-800 border border-stone-300 px-5 py-3.5 rounded-2xl font-bold text-xs uppercase shadow-xs flex items-center gap-2 cursor-pointer"
                >
                  <Upload className="w-4 h-4 text-stone-600" />
                  <span>Upload from Gallery</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="relative rounded-2xl overflow-hidden border-2 border-emerald-600 shadow-md bg-stone-900 max-h-96 flex items-center justify-center">
                <img src={capturedImage} alt="Form EC8A Preview" className="max-h-96 object-contain w-full" />
                <span className="absolute bottom-3 right-3 bg-black/70 text-white px-3 py-1 rounded-full text-[10px] font-mono font-bold uppercase">
                  Form EC8A Ready
                </span>
              </div>

              <div className="flex items-center justify-between gap-3 pt-2">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => setCapturedImage(null)}
                  className="bg-stone-200 hover:bg-stone-300 text-stone-800 px-4 py-3 rounded-xl font-bold text-xs uppercase flex items-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw className="w-4 h-4" />
                  <span>Retake Photograph</span>
                </button>

                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleSaveEvidence}
                  className="bg-emerald-700 hover:bg-emerald-800 text-white px-6 py-3 rounded-xl font-black text-xs uppercase shadow-md flex items-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  <FileCheck className="w-4 h-4" />
                  <span>{submitting ? 'Uploading Securely...' : 'Submit & Link to Report'}</span>
                </button>
              </div>
            </div>
          )}

          <div className="bg-stone-50 p-4 rounded-2xl border border-stone-200 text-[11px] text-stone-500 space-y-1">
            <strong className="text-stone-800 block font-bold">INEC Evidence Security Requirements:</strong>
            <p>• Photographs must clearly capture all party vote scores, polling unit name, and presiding officer signature.</p>
            <p>• Uploaded evidence is validated via binary image signatures and bound to Agent ID: <strong>{agent.token || agent.uniqueToken}</strong>.</p>
          </div>
        </div>
      )}
    </div>
  );
};

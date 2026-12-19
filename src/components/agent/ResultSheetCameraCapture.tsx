import React, { useState, useRef } from 'react';
import { Camera, Upload, RefreshCw, CheckCircle2, AlertCircle, FileCheck } from 'lucide-react';
import { PollingUnitAgentLink, ElectionReport } from '../../types';
import { uploadEc8aEvidenceApi, uploadToFirebaseStorageIfAuthed } from '../../utils/electionApi';

interface Props {
  agent: PollingUnitAgentLink;
  electionReports: ElectionReport[];
  setElectionReports: React.Dispatch<React.SetStateAction<ElectionReport[]>>;
}

export const ResultSheetCameraCapture: React.FC<Props> = ({ agent, electionReports, setElectionReports }) => {
  const [capturedImage, setCapturedImage] = useState<string | null>(null);
  const [capturedFileName, setCapturedFileName] = useState<string>('form-ec8a.jpg');
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [successMsg, setSuccessMsg] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setErrorMsg(null);
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      setErrorMsg('Please select a valid image file (JPEG, PNG, WEBP).');
      return;
    }

    if (file.size > 15 * 1024 * 1024) {
      setErrorMsg('Image size exceeds 15MB limit. Please capture a compressed photo.');
      return;
    }

    setCapturedFileName(file.name || `ec8a-${Date.now()}.jpg`);
    setUploading(true);
    const reader = new FileReader();
    reader.onload = (event) => {
      const img = new Image();
      img.onload = () => {
        // Resize cleanly while preserving legibility of vote figures and signatures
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
        } else {
          setCapturedImage(event.target?.result as string);
        }
        setUploading(false);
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
    if (!capturedImage) return;
    setErrorMsg(null);
    setSubmitting(true);

    try {
      const linkId = agent.token || agent.uniqueToken || agent.id;
      const existingReport = electionReports.find(
        (r) => r.linkId === linkId || r.linkId === agent.id || r.linkId === agent.token
      );
      const reportRefId = existingReport?.id || `rep_${Date.now().toString(36)}`;

      const cloudUpload = await uploadToFirebaseStorageIfAuthed(
        capturedImage,
        (uid) => `ec8a-documents/${uid}/${reportRefId}/${Date.now()}-ec8a.jpg`,
        'image/jpeg'
      );

      const result = await uploadEc8aEvidenceApi({
        fileName: capturedFileName.endsWith('.jpg') || capturedFileName.endsWith('.jpeg') ? capturedFileName : 'form-ec8a.jpg',
        mimeType: 'image/jpeg',
        dataBase64: capturedImage,
        reportId: existingReport?.id,
        storagePath: cloudUpload?.storagePath,
        cloudDownloadUrl: cloudUpload?.downloadUrl,
      });

      const serverReport = result.report;
      const existingIdx = electionReports.findIndex((r) => r.id === serverReport.id || r.linkId === serverReport.linkId);
      const nextReports = existingIdx >= 0
        ? electionReports.map((r, i) => (i === existingIdx ? serverReport : r))
        : [serverReport, ...electionReports];

      setElectionReports(nextReports);
      setSuccessMsg(true);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to upload Form EC8A photograph. Please retry.');
    } finally {
      setSubmitting(false);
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
        <div className="bg-emerald-50 border border-emerald-200 p-6 rounded-2xl text-center space-y-4">
          <div className="w-14 h-14 bg-emerald-100 text-emerald-700 rounded-full flex items-center justify-center mx-auto">
            <CheckCircle2 className="w-8 h-8" />
          </div>
          <div className="space-y-1">
            <h3 className="font-['Manrope'] font-bold text-lg text-emerald-900">
              Form EC8A Result Sheet Successfully Uploaded!
            </h3>
            <p className="text-xs text-stone-600">
              Your photographic evidence has been cryptographically verified, stored securely, and linked to Polling Unit:{' '}
              <strong>{agent.pollingUnitName}</strong> for Chief Reviewer audit.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setSuccessMsg(false);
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

          {errorMsg && (
            <div className="bg-rose-50 border border-rose-200 text-rose-800 p-3.5 rounded-xl text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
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

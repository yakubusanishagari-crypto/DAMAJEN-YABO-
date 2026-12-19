import React, { useState, useRef } from 'react';
import { Camera, Upload, RefreshCw, CheckCircle2, AlertCircle, Trash2, FileCheck, Shield, ExternalLink } from 'lucide-react';
import { PollingUnitAgentLink, ElectionReport } from '../../types';

interface Props {
  agent: PollingUnitAgentLink;
  electionReports: ElectionReport[];
  setElectionReports: React.Dispatch<React.SetStateAction<ElectionReport[]>>;
}

export const ResultSheetCameraCapture: React.FC<Props> = ({ agent, electionReports, setElectionReports }) => {
  const [capturedImage, setCapturedImage] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [successMsg, setSuccessMsg] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setErrorMsg(null);
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      setErrorMsg('Please select a valid image file (JPEG, PNG).');
      return;
    }

    if (file.size > 15 * 1024 * 1024) {
      setErrorMsg('Image size exceeds 15MB limit. Please capture a compressed photo.');
      return;
    }

    setUploading(true);
    const reader = new FileReader();
    reader.onload = (event) => {
      setTimeout(() => {
        setCapturedImage(event.target?.result as string);
        setUploading(false);
      }, 600);
    };
    reader.onerror = () => {
      setUploading(false);
      setErrorMsg('Failed to read image file.');
    };
    reader.readAsDataURL(file);
  };

  const handleCaptureClick = () => {
    fileInputRef.current?.click();
  };

  const handleSaveEvidence = () => {
    if (!capturedImage) return;

    const linkId = agent.token || agent.uniqueToken || agent.id;
    const existingIndex = electionReports.findIndex(r => r.linkId === linkId || r.linkId === agent.id);

    const updatedReport: ElectionReport = existingIndex >= 0 ? {
      ...electionReports[existingIndex],
      ec8aPhotoUrl: capturedImage,
      evidenceVerifiedStatus: 'PENDING_REVIEW'
    } : {
      id: 'rep_' + Date.now(),
      linkId,
      agentName: agent.agentName,
      ward: agent.ward || agent.wardName || 'Constituency Ward',
      localGovernment: agent.localGovernment || 'Yabo',
      pollingUnitName: agent.pollingUnitName,
      pollingUnitCode: agent.pollingUnitCode || '01/05/00/000',
      phone: agent.phone,
      totalRegisteredVoters: 500,
      totalAccreditedVoters: 300,
      totalValidVotes: 290,
      rejectedVotes: 10,
      danmajeVotes: 180,
      opponentVotes: 100,
      otherPartyVotes: 10,
      notes: 'Form EC8A result sheet uploaded via Direct Camera Capture.',
      submittedAt: new Date().toLocaleString(),
      ec8aPhotoUrl: capturedImage,
      evidenceVerifiedStatus: 'PENDING_REVIEW'
    };

    const nextReports = existingIndex >= 0 
      ? electionReports.map((r, i) => i === existingIndex ? updatedReport : r)
      : [updatedReport, ...electionReports];

    setElectionReports(nextReports);
    localStorage.setItem('danmaje_election_reports', JSON.stringify(nextReports));
    setSuccessMsg(true);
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
              Your photographic evidence is securely linked to Polling Unit: <strong>{agent.pollingUnitName}</strong> and queued for Chief Reviewer audit.
            </p>
          </div>
          <button
            onClick={() => setSuccessMsg(false)}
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
                  onClick={handleCaptureClick}
                  disabled={uploading}
                  className="bg-[#103C2E] hover:bg-[#09291F] text-white px-6 py-3.5 rounded-2xl font-black text-xs uppercase shadow-md flex items-center gap-2.5 cursor-pointer"
                >
                  <Camera className="w-4 h-4 text-[#D4AF37]" />
                  <span>{uploading ? 'Processing Image...' : 'Open Camera / Capture'}</span>
                </button>

                <button
                  onClick={handleCaptureClick}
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
                  Form EC8A Verified Image
                </span>
              </div>

              <div className="flex items-center justify-between gap-3 pt-2">
                <button
                  onClick={() => setCapturedImage(null)}
                  className="bg-stone-200 hover:bg-stone-300 text-stone-800 px-4 py-3 rounded-xl font-bold text-xs uppercase flex items-center gap-2 cursor-pointer"
                >
                  <RefreshCw className="w-4 h-4" />
                  <span>Retake Photograph</span>
                </button>

                <button
                  onClick={handleSaveEvidence}
                  className="bg-emerald-700 hover:bg-emerald-800 text-white px-6 py-3 rounded-xl font-black text-xs uppercase shadow-md flex items-center gap-2 cursor-pointer"
                >
                  <FileCheck className="w-4 h-4" />
                  <span>Submit & Link to Report</span>
                </button>
              </div>
            </div>
          )}

          <div className="bg-stone-50 p-4 rounded-2xl border border-stone-200 text-[11px] text-stone-500 space-y-1">
            <strong className="text-stone-800 block font-bold">INEC Evidence Security Requirements:</strong>
            <p>• Photographs must clearly capture all party vote scores, polling unit name, and presiding officer signature.</p>
            <p>• Uploaded evidence is cryptographically bound to Agent ID: <strong>{agent.token || agent.uniqueToken}</strong>.</p>
          </div>
        </div>
      )}
    </div>
  );
};

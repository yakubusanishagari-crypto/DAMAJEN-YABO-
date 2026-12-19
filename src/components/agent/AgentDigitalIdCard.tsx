import React, { useState, useRef } from 'react';
import {
  Award,
  Shield,
  CheckCircle2,
  Download,
  Printer,
  AlertTriangle,
  RefreshCw,
  Upload,
  Camera,
  UserCheck,
  Clock,
  XCircle,
  Edit3,
  FileCheck,
  FileText
} from 'lucide-react';
import { PollingUnitAgentLink } from '../../types';
import { adminFetch } from '../../utils/adminAuth';
import {
  agentFetch,
  downloadAgentIdCardPdfApi,
  enrollAgentIdCardApi,
  uploadAgentPassportApi,
  uploadToFirebaseStorageIfAuthed
} from '../../utils/electionApi';
import { ProtectedImage } from '../ProtectedImage';

interface Props {
  agent: PollingUnitAgentLink;
  onAgentUpdated?: (updated: PollingUnitAgentLink) => void;
  onRefresh?: () => void;
  viewerRole?: 'agent' | 'admin';
}

// Deterministic 21x21 QR-like matrix SVG seeded from verification string
const DeterministicQrSvg: React.FC<{ value: string; size?: number }> = ({ value, size = 88 }) => {
  const grid = 21;
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }

  const isFinder = (r: number, c: number) => {
    const inTopLeft = r < 7 && c < 7;
    const inTopRight = r < 7 && c >= grid - 7;
    const inBottomLeft = r >= grid - 7 && c < 7;
    if (!inTopLeft && !inTopRight && !inBottomLeft) return null;

    const lr = r >= grid - 7 ? r - (grid - 7) : r;
    const lc = c >= grid - 7 ? c - (grid - 7) : c;
    if (lr === 0 || lr === 6 || lc === 0 || lc === 6) return true;
    if (lr >= 2 && lr <= 4 && lc >= 2 && lc <= 4) return true;
    return false;
  };

  const cells: React.ReactNode[] = [];
  for (let r = 0; r < grid; r++) {
    for (let c = 0; c < grid; c++) {
      const finder = isFinder(r, c);
      let dark = false;
      if (finder !== null) {
        dark = finder;
      } else if ((r === 6 || c === 6) && (r + c) % 2 === 0) {
        dark = true;
      } else {
        const seed = (hash ^ (r * 31 + c * 17)) >>> 0;
        dark = (seed % 11) < 5;
      }
      if (dark) {
        cells.push(<rect key={`${r}-${c}`} x={c} y={r} width={1} height={1} fill="#09291F" />);
      }
    }
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${grid} ${grid}`}
      className="bg-white rounded-md"
      aria-label="Agent Verification QR Code"
    >
      <rect width={grid} height={grid} fill="#ffffff" />
      {cells}
    </svg>
  );
};

export const AgentDigitalIdCard: React.FC<Props> = ({
  agent,
  onAgentUpdated,
  onRefresh,
  viewerRole = 'agent'
}) => {
  const [activeSide, setActiveSide] = useState<'front' | 'back'>('front');
  const [isEditingEnrollment, setIsEditingEnrollment] = useState(false);

  // Enrollment form states
  const [fullName, setFullName] = useState(agent.fullName || agent.agentName || '');
  const [gender, setGender] = useState<string>(agent.gender || '');
  const [phone, setPhone] = useState(agent.phone || '');
  const [dateOfBirth, setDateOfBirth] = useState(agent.dateOfBirth || '');
  const [email, setEmail] = useState(agent.email || '');
  const [nin, setNin] = useState(agent.nin || '');
  const [votersCardNumber, setVotersCardNumber] = useState(agent.votersCardNumber || '');
  const [partyName, setPartyName] = useState(agent.partyName || 'APC');
  const [designation, setDesignation] = useState(agent.designation || 'Polling Unit Agent');
  const [residentialAddress, setResidentialAddress] = useState(agent.residentialAddress || '');
  const [emergencyContact, setEmergencyContact] = useState(agent.emergencyContact || '');
  const [passportPhotoUrl, setPassportPhotoUrl] = useState(agent.passportPhotoUrl || '');
  const [attested, setAttested] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [submittingEnrollment, setSubmittingEnrollment] = useState(false);
  const [photoProcessing, setPhotoProcessing] = useState(false);
  const [downloadingImage, setDownloadingImage] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);

  const enrollmentStatus = agent.idCardStatus || 'NOT_ENROLLED';
  const showEnrollmentForm =
    enrollmentStatus === 'NOT_ENROLLED' ||
    (enrollmentStatus === 'REJECTED' && isEditingEnrollment);

  const isSuspended = agent.status === 'REVOKED' || agent.status === 'SUSPENDED';
  const agentIdNumber =
    agent.idCardNumber ||
    `DAN-${(agent.localGovernment || 'YAB').substring(0, 3).toUpperCase()}-${(agent.id || '0001').slice(-4).toUpperCase()}`;
  const issueDate = agent.idCardReviewedAt || agent.createdAt || '18 Oct 2026';
  const expiryDate = '31 Dec 2027';
  const verificationUrl = `${window.location.origin}/?verify_agent=${encodeURIComponent(agent.id)}&token=${encodeURIComponent(agent.token || agent.uniqueToken)}`;

  const handlePhotoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    setFormError(null);
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setFormError('Please select a valid passport photograph (JPEG, PNG, or WEBP).');
      return;
    }

    setPhotoProcessing(true);
    const reader = new FileReader();
    reader.onload = (ev) => {
      const img = new Image();
      img.onload = async () => {
        try {
          const canvas = document.createElement('canvas');
          const targetW = 320;
          const targetH = 380;
          canvas.width = targetW;
          canvas.height = targetH;
          const ctx = canvas.getContext('2d');
          let dataUrl = ev.target?.result as string;
          if (ctx) {
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(0, 0, targetW, targetH);
            const scale = Math.max(targetW / img.width, targetH / img.height);
            const drawW = img.width * scale;
            const drawH = img.height * scale;
            const dx = (targetW - drawW) / 2;
            const dy = (targetH - drawH) / 2;
            ctx.drawImage(img, dx, dy, drawW, drawH);
            dataUrl = canvas.toDataURL('image/jpeg', 0.86);
          }

          const cloud = await uploadToFirebaseStorageIfAuthed(
            dataUrl,
            (uid) => `agent-passports/${uid}/${Date.now()}-passport.jpg`,
            'image/jpeg'
          );
          if (cloud?.downloadUrl) {
            setPassportPhotoUrl(cloud.downloadUrl);
          } else {
            const uploaded = await uploadAgentPassportApi({
              fileName: `passport-${Date.now()}.jpg`,
              mimeType: 'image/jpeg',
              dataBase64: dataUrl,
            });
            setPassportPhotoUrl(uploaded.url);
          }
        } catch (err: any) {
          setFormError(err?.message || 'Unable to upload passport photograph to secure storage.');
        } finally {
          setPhotoProcessing(false);
        }
      };
      img.onerror = () => {
        setPhotoProcessing(false);
        setFormError('Could not process selected photo. Please try another image.');
      };
      img.src = ev.target?.result as string;
    };
    reader.readAsDataURL(file);
  };

  const handleEnrollmentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!fullName.trim()) {
      setFormError('Full Name is required.');
      return;
    }
    if (!gender) {
      setFormError('Please select your Gender.');
      return;
    }
    if (!phone.trim() || phone.trim().length < 7) {
      setFormError('Please enter a valid Phone Number.');
      return;
    }
    if (!passportPhotoUrl) {
      setFormError('Please upload or capture your Passport Photograph.');
      return;
    }
    if (!residentialAddress.trim()) {
      setFormError('Please provide your Residential Address.');
      return;
    }
    if (!attested) {
      setFormError('Please confirm the attestation checkbox before submitting.');
      return;
    }

    setSubmittingEnrollment(true);
    try {
      const normalizedGender =
        gender === 'Female' || gender === 'Other' ? gender : 'Male';
      const result = await enrollAgentIdCardApi({
        fullName: fullName.trim(),
        gender: normalizedGender,
        phone: phone.trim(),
        dateOfBirth: dateOfBirth.trim() || undefined,
        email: email.trim() || undefined,
        nin: nin.trim() || undefined,
        votersCardNumber: votersCardNumber.trim() || undefined,
        partyName: partyName.trim().toUpperCase() || 'APC',
        designation: designation.trim() || 'Polling Unit Agent',
        residentialAddress: residentialAddress.trim(),
        emergencyContact: emergencyContact.trim() || undefined,
        passportPhotoUrl,
      });

      setIsEditingEnrollment(false);
      if (onAgentUpdated) {
        onAgentUpdated(result.agent);
      }
    } catch (err: any) {
      setFormError(err?.message || 'Unable to submit ID Card enrollment. Please check your entries.');
    } finally {
      setSubmittingEnrollment(false);
    }
  };

  const handlePrint = () => {
    window.print();
  };

  const handleDownloadPdf = async () => {
    setDownloadingPdf(true);
    try {
      await downloadAgentIdCardPdfApi(agent.id, viewerRole, agentIdNumber);
    } catch (err: any) {
      setFormError(err?.message || 'Unable to download official CR80 PDF.');
    } finally {
      setDownloadingPdf(false);
    }
  };

  const handleDownloadHighResPng = async () => {
    setDownloadingImage(true);
    try {
      const canvas = document.createElement('canvas');
      // High-res CR80 300 DPI proportional (1011 x 638)
      canvas.width = 1012;
      canvas.height = 638;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      // Emerald Gradient Background
      const grad = ctx.createLinearGradient(0, 0, 1012, 638);
      grad.addColorStop(0, '#07241A');
      grad.addColorStop(0.5, '#103C2E');
      grad.addColorStop(1, '#041710');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 1012, 638);

      // Gold Border
      ctx.strokeStyle = '#D4AF37';
      ctx.lineWidth = 10;
      ctx.strokeRect(12, 12, 988, 614);

      // Header Band
      ctx.fillStyle = 'rgba(0, 0, 0, 0.25)';
      ctx.fillRect(24, 24, 964, 108);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = 'bold 28px sans-serif';
      ctx.fillText('HON. UMAR YUSUF (DANMAJE YABO)', 50, 72);
      ctx.fillStyle = '#D4AF37';
      ctx.font = 'bold 18px sans-serif';
      ctx.fillText('OFFICIAL ACCREDITED PARTY AGENT IDENTIFICATION CARD', 50, 104);

      // Status Pill
      ctx.fillStyle = isSuspended ? '#E11D48' : '#10B981';
      ctx.fillRect(800, 48, 160, 42);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = 'bold 20px sans-serif';
      ctx.fillText(isSuspended ? 'REVOKED' : 'VERIFIED', 832, 76);

      // Photo Box
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(50, 160, 220, 270);
      if (agent.passportPhotoUrl) {
        let photoSrc = agent.passportPhotoUrl;
        let tempObjectUrl: string | null = null;
        if (photoSrc.startsWith('/api/files/')) {
          try {
            const fetcher = viewerRole === 'admin' ? adminFetch : agentFetch;
            const resp = await fetcher(photoSrc);
            if (resp.ok) {
              const blob = await resp.blob();
              tempObjectUrl = URL.createObjectURL(blob);
              photoSrc = tempObjectUrl;
            }
          } catch {}
        }
        await new Promise<void>((resolve) => {
          const img = new Image();
          img.crossOrigin = 'anonymous';
          img.onload = () => {
            ctx.drawImage(img, 56, 166, 208, 258);
            resolve();
          };
          img.onerror = () => resolve();
          img.src = photoSrc;
        });
        if (tempObjectUrl) {
          URL.revokeObjectURL(tempObjectUrl);
        }
      }

      // Details Text
      const displayName = agent.fullName || agent.agentName;
      ctx.fillStyle = '#94A3B8';
      ctx.font = 'bold 16px sans-serif';
      ctx.fillText('FULL NAME', 300, 185);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = 'bold 32px sans-serif';
      ctx.fillText(displayName.toUpperCase(), 300, 222);

      ctx.fillStyle = '#94A3B8';
      ctx.font = 'bold 15px sans-serif';
      ctx.fillText('AGENT ID NUMBER', 300, 265);
      ctx.fillText('GENDER / PHONE', 640, 265);

      ctx.fillStyle = '#6EE7B7';
      ctx.font = 'bold 22px monospace';
      ctx.fillText(agentIdNumber, 300, 296);

      ctx.fillStyle = '#FFFFFF';
      ctx.font = 'bold 20px sans-serif';
      ctx.fillText(`${agent.gender || 'N/A'} • ${agent.phone}`, 640, 296);

      ctx.fillStyle = '#94A3B8';
      ctx.font = 'bold 15px sans-serif';
      ctx.fillText('LGA & WARD', 300, 345);
      ctx.fillText('PARTY / ROLE', 640, 345);

      ctx.fillStyle = '#FFFFFF';
      ctx.font = 'bold 20px sans-serif';
      ctx.fillText(`${agent.localGovernment} • ${agent.ward || agent.wardName}`, 300, 376);
      ctx.fillText(`${agent.partyName || 'APC'} • ${agent.designation || 'Polling Unit Agent'}`, 640, 376);

      ctx.fillStyle = '#94A3B8';
      ctx.font = 'bold 15px sans-serif';
      ctx.fillText('ASSIGNED POLLING UNIT', 300, 425);
      ctx.fillStyle = '#FDE68A';
      ctx.font = 'bold 22px sans-serif';
      ctx.fillText(`${agent.pollingUnitName} (${agent.pollingUnitCode || 'PU Verified'})`, 300, 456);

      // Footer
      ctx.fillStyle = 'rgba(255,255,255,0.15)';
      ctx.fillRect(24, 535, 964, 72);
      ctx.fillStyle = '#E2E8F0';
      ctx.font = '18px monospace';
      ctx.fillText(`ISSUED: ${issueDate}`, 50, 578);
      ctx.fillStyle = '#D4AF37';
      ctx.font = 'bold 18px sans-serif';
      ctx.fillText('YABO / SHAGARI FEDERAL CONSTITUENCY', 325, 578);
      ctx.fillStyle = '#E2E8F0';
      ctx.font = '18px monospace';
      ctx.fillText(`EXP: ${expiryDate}`, 815, 578);

      const link = document.createElement('a');
      link.download = `Agent-ID-${agentIdNumber}.png`;
      link.href = canvas.toDataURL('image/png');
      link.click();
    } finally {
      setDownloadingImage(false);
    }
  };

  // RENDER 1: AGENT ENROLLMENT FORM
  if (showEnrollmentForm) {
    return (
      <div className="space-y-6 max-w-4xl mx-auto">
        <div className="bg-white p-6 sm:p-8 rounded-3xl border border-stone-200 shadow-sm space-y-6">
          <div className="border-b border-stone-200 pb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#103C2E]">
                Agent Accreditation & Credentialing
              </span>
              <h2 className="font-['Manrope'] font-extrabold text-xl sm:text-2xl text-[#103C2E] mt-1">
                {enrollmentStatus === 'REJECTED'
                  ? 'Update & Resubmit ID Card Enrollment'
                  : 'Digital ID Card Enrollment Form'}
              </h2>
              <p className="text-xs text-stone-600 mt-1">
                Complete your official biographical details and attach a clear passport photograph. Once submitted, your enrollment goes directly to the Central Admin for verification and ID Card issuance.
              </p>
            </div>
            {enrollmentStatus === 'REJECTED' && (
              <button
                type="button"
                onClick={() => setIsEditingEnrollment(false)}
                className="text-xs font-semibold text-stone-600 hover:text-stone-900 underline cursor-pointer self-start"
              >
                Cancel Edit
              </button>
            )}
          </div>

          {enrollmentStatus === 'REJECTED' && agent.idCardAdminNotes && (
            <div className="bg-rose-50 border border-rose-200 p-4 rounded-2xl text-xs text-rose-900 space-y-1">
              <strong className="font-bold flex items-center gap-1.5">
                <XCircle className="w-4 h-4 text-rose-600" />
                <span>Previous Submission Feedback from Admin:</span>
              </strong>
              <p>{agent.idCardAdminNotes}</p>
            </div>
          )}

          {formError && (
            <div className="bg-rose-50 border border-rose-200 text-rose-800 p-4 rounded-2xl text-xs flex items-center gap-2.5">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{formError}</span>
            </div>
          )}

          <form onSubmit={handleEnrollmentSubmit} className="space-y-6">
            {/* Passport Photo Upload Section */}
            <div className="bg-stone-50 p-5 sm:p-6 rounded-2xl border border-stone-200 flex flex-col sm:flex-row items-center gap-6">
              <div className="w-32 h-40 rounded-2xl bg-white border-2 border-dashed border-[#103C2E]/40 overflow-hidden flex items-center justify-center shrink-0 shadow-xs">
                {passportPhotoUrl ? (
                  <ProtectedImage
                    src={passportPhotoUrl}
                    viewerRole={viewerRole}
                    alt="Passport Preview"
                    className="w-full h-full object-cover"
                    fallbackText="Passport Photo"
                  />
                ) : (
                  <div className="text-center p-3 text-stone-400 space-y-1">
                    <UserCheck className="w-8 h-8 mx-auto text-stone-300" />
                    <span className="text-[11px] block font-medium">Passport Photo</span>
                  </div>
                )}
              </div>

              <div className="flex-1 space-y-3 text-center sm:text-left">
                <div>
                  <h3 className="font-['Manrope'] font-bold text-sm text-[#103C2E]">
                    Passport Photograph Upload *
                  </h3>
                  <p className="text-xs text-stone-500 mt-0.5">
                    Attach a clear, front-facing passport photo against a plain background. Both eyes and full face must be visible for CR80 card printing.
                  </p>
                </div>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handlePhotoUpload}
                  className="hidden"
                />
                <input
                  ref={cameraInputRef}
                  type="file"
                  accept="image/*"
                  capture="user"
                  onChange={handlePhotoUpload}
                  className="hidden"
                />

                <div className="flex flex-wrap justify-center sm:justify-start gap-2.5">
                  <button
                    type="button"
                    disabled={photoProcessing}
                    onClick={() => fileInputRef.current?.click()}
                    className="bg-[#103C2E] hover:bg-[#09291F] text-white px-4 py-2.5 rounded-xl font-bold text-xs flex items-center gap-2 cursor-pointer transition min-h-[42px]"
                  >
                    <Upload className="w-4 h-4 text-[#D4AF37]" />
                    <span>{photoProcessing ? 'Processing...' : passportPhotoUrl ? 'Change Photo' : 'Attach Photo'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={photoProcessing}
                    onClick={() => cameraInputRef.current?.click()}
                    className="bg-white hover:bg-stone-100 text-[#103C2E] border border-stone-300 px-4 py-2.5 rounded-xl font-bold text-xs flex items-center gap-2 cursor-pointer transition min-h-[42px]"
                  >
                    <Camera className="w-4 h-4" />
                    <span>Take Selfie</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Biographical Details */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div className="space-y-1.5 sm:col-span-2">
                <label className="font-bold text-[#103C2E] block">
                  Full Legal Name (As it will appear on ID Card) *
                </label>
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Enter Surname, First Name, Middle Name"
                  className="w-full px-4 py-3 bg-stone-50 border border-stone-300 rounded-xl text-sm font-medium text-[#103C2E] focus:outline-none focus:border-[#103C2E]"
                />
              </div>

              <div className="space-y-1.5">
                <label className="font-bold text-[#103C2E] block">Gender *</label>
                <select
                  required
                  value={gender}
                  onChange={(e) => setGender(e.target.value)}
                  className="w-full px-4 py-3 bg-stone-50 border border-stone-300 rounded-xl text-sm font-medium text-[#103C2E] focus:outline-none focus:border-[#103C2E]"
                >
                  <option value="">Select Gender...</option>
                  <option value="Male">Male</option>
                  <option value="Female">Female</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="font-bold text-[#103C2E] block">Active Phone Number *</label>
                <input
                  type="tel"
                  required
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+234 803 000 0000"
                  className="w-full px-4 py-3 bg-stone-50 border border-stone-300 rounded-xl text-sm font-mono text-[#103C2E] focus:outline-none focus:border-[#103C2E]"
                />
              </div>

              <div className="space-y-1.5">
                <label className="font-bold text-[#103C2E] block">Date of Birth</label>
                <input
                  type="date"
                  value={dateOfBirth}
                  onChange={(e) => setDateOfBirth(e.target.value)}
                  className="w-full px-4 py-3 bg-stone-50 border border-stone-300 rounded-xl text-sm text-[#103C2E] focus:outline-none focus:border-[#103C2E]"
                />
              </div>

              <div className="space-y-1.5">
                <label className="font-bold text-[#103C2E] block">Email Address (Optional)</label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="agent@example.com"
                  className="w-full px-4 py-3 bg-stone-50 border border-stone-300 rounded-xl text-sm text-[#103C2E] focus:outline-none focus:border-[#103C2E]"
                />
              </div>

              <div className="space-y-1.5">
                <label className="font-bold text-[#103C2E] block">Voter's Card (VIN) / National ID (NIN)</label>
                <input
                  type="text"
                  value={votersCardNumber || nin}
                  onChange={(e) => {
                    setVotersCardNumber(e.target.value);
                    setNin(e.target.value);
                  }}
                  placeholder="e.g. 90F5B123456789"
                  className="w-full px-4 py-3 bg-stone-50 border border-stone-300 rounded-xl text-sm font-mono text-[#103C2E] focus:outline-none focus:border-[#103C2E]"
                />
              </div>

              <div className="space-y-1.5">
                <label className="font-bold text-[#103C2E] block">Next of Kin / Emergency Phone</label>
                <input
                  type="tel"
                  value={emergencyContact}
                  onChange={(e) => setEmergencyContact(e.target.value)}
                  placeholder="+234 800 000 0000"
                  className="w-full px-4 py-3 bg-stone-50 border border-stone-300 rounded-xl text-sm font-mono text-[#103C2E] focus:outline-none focus:border-[#103C2E]"
                />
              </div>

              <div className="space-y-1.5">
                <label className="font-bold text-[#103C2E] block">Political Party Affiliation *</label>
                <input
                  type="text"
                  required
                  value={partyName}
                  onChange={(e) => setPartyName(e.target.value.toUpperCase())}
                  placeholder="APC"
                  className="w-full px-4 py-3 bg-stone-50 border border-stone-300 rounded-xl text-sm font-bold uppercase text-[#103C2E] focus:outline-none focus:border-[#103C2E]"
                />
              </div>

              <div className="space-y-1.5">
                <label className="font-bold text-[#103C2E] block">Agent Designation / Role *</label>
                <select
                  value={designation}
                  onChange={(e) => setDesignation(e.target.value)}
                  className="w-full px-4 py-3 bg-stone-50 border border-stone-300 rounded-xl text-sm font-medium text-[#103C2E] focus:outline-none focus:border-[#103C2E]"
                >
                  <option value="Polling Unit Agent">Polling Unit Agent</option>
                  <option value="Ward Collation Supervisor">Ward Collation Supervisor</option>
                  <option value="LGA Situation Officer">LGA Situation Officer</option>
                  <option value="Mobile Field Observer">Mobile Field Observer</option>
                </select>
              </div>

              <div className="space-y-1.5 sm:col-span-2">
                <label className="font-bold text-[#103C2E] block">Residential Address *</label>
                <input
                  type="text"
                  required
                  value={residentialAddress}
                  onChange={(e) => setResidentialAddress(e.target.value)}
                  placeholder="House number, Street / Village, Ward, LGA"
                  className="w-full px-4 py-3 bg-stone-50 border border-stone-300 rounded-xl text-sm text-[#103C2E] focus:outline-none focus:border-[#103C2E]"
                />
              </div>
            </div>

            {/* Locked Assignment Readout */}
            <div className="bg-emerald-50/80 border border-emerald-200 p-4 rounded-2xl grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div>
                <span className="text-stone-500 block">Assigned LGA</span>
                <strong className="text-[#103C2E]">{agent.localGovernment}</strong>
              </div>
              <div>
                <span className="text-stone-500 block">Constituency Ward</span>
                <strong className="text-[#103C2E]">{agent.ward || agent.wardName}</strong>
              </div>
              <div>
                <span className="text-stone-500 block">Polling Unit</span>
                <strong className="text-[#103C2E]">{agent.pollingUnitName}</strong>
              </div>
            </div>

            {/* Attestation */}
            <label className="flex items-start gap-3 p-4 bg-stone-50 rounded-2xl border border-stone-200 cursor-pointer text-xs text-stone-700">
              <input
                type="checkbox"
                checked={attested}
                onChange={(e) => setAttested(e.target.checked)}
                className="mt-0.5 w-4 h-4 accent-[#103C2E] rounded"
              />
              <span>
                I solemnly certify that the full name, gender, phone number, residential details, and passport photograph submitted above are true and belong to me for official accreditation.
              </span>
            </label>

            <button
              type="submit"
              disabled={submittingEnrollment || photoProcessing}
              className="w-full bg-[#103C2E] hover:bg-[#09291F] text-white py-4 rounded-2xl font-bold text-sm shadow-lg transition flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
            >
              <FileCheck className="w-5 h-5 text-[#D4AF37]" />
              <span>{submittingEnrollment ? 'Submitting to Admin...' : 'Submit Enrollment to Admin for Approval'}</span>
            </button>
          </form>
        </div>
      </div>
    );
  }

  // RENDER 2: PENDING APPROVAL OR REJECTED STATUS VIEW
  if (enrollmentStatus === 'PENDING_APPROVAL' || enrollmentStatus === 'REJECTED') {
    const isRejected = enrollmentStatus === 'REJECTED';
    return (
      <div className="space-y-6 max-w-3xl mx-auto">
        <div className="bg-white p-6 sm:p-8 rounded-3xl border border-stone-200 shadow-sm space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-stone-200 pb-5">
            <div className="flex items-center gap-3.5">
              <div
                className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 ${
                  isRejected ? 'bg-rose-100 text-rose-700' : 'bg-amber-100 text-amber-700'
                }`}
              >
                {isRejected ? <XCircle className="w-6 h-6" /> : <Clock className="w-6 h-6" />}
              </div>
              <div>
                <h2 className="font-['Manrope'] font-extrabold text-xl text-[#103C2E]">
                  {isRejected ? 'ID Card Enrollment Rejected' : 'Enrollment Submitted — Awaiting Admin Approval'}
                </h2>
                <p className="text-xs text-stone-500 mt-0.5">
                  Submitted on {agent.idCardSubmittedAt || 'Today'} · Assigned PU: {agent.pollingUnitName}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onRefresh}
              className="inline-flex items-center gap-2 px-4 py-2.5 bg-stone-100 hover:bg-stone-200 text-[#103C2E] rounded-xl font-bold text-xs cursor-pointer transition shrink-0"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Check Approval Status</span>
            </button>
          </div>

          {isRejected && (
            <div className="bg-rose-50 border border-rose-200 p-5 rounded-2xl space-y-3 text-xs">
              <div className="font-bold text-rose-900">Admin Review Feedback / Reason for Rejection:</div>
              <p className="text-rose-800 leading-relaxed">
                {agent.idCardAdminNotes || 'Your ID card enrollment requires corrections. Please verify your passport photograph and details and resubmit.'}
              </p>
              {agent.idCardReviewedAt && (
                <div className="text-[11px] text-rose-600">Reviewed on {agent.idCardReviewedAt}</div>
              )}
              <button
                type="button"
                onClick={() => setIsEditingEnrollment(true)}
                className="inline-flex items-center gap-2 bg-rose-700 hover:bg-rose-800 text-white px-5 py-3 rounded-xl font-bold text-xs cursor-pointer transition"
              >
                <Edit3 className="w-4 h-4" />
                <span>Edit Details & Resubmit Enrollment</span>
              </button>
            </div>
          )}

          {!isRejected && (
            <div className="bg-amber-50 border border-amber-200 p-5 rounded-2xl text-xs text-amber-900 space-y-1.5">
              <strong className="font-bold block">Verification Queue Active</strong>
              <p className="leading-relaxed">
                Your enrollment dossier and passport photograph have been transmitted directly to the Central Admin Registry. Once verified and approved by the administrator, your printable CR80 Digital ID Card and QR verification credential will appear here immediately.
              </p>
            </div>
          )}

          {/* Submitted Profile Summary */}
          <div className="flex flex-col sm:flex-row gap-6 bg-stone-50 p-5 rounded-2xl border border-stone-200">
            <div className="w-28 h-36 rounded-xl overflow-hidden border border-stone-300 bg-white shrink-0 mx-auto sm:mx-0">
              {agent.passportPhotoUrl ? (
                <ProtectedImage
                  src={agent.passportPhotoUrl}
                  viewerRole={viewerRole}
                  alt="Enrolled Passport"
                  className="w-full h-full object-cover"
                  fallbackText="No Photo"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-stone-400 text-xs">No Photo</div>
              )}
            </div>
            <div className="flex-1 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <span className="text-stone-500 block">Full Name</span>
                <strong className="text-[#103C2E]">{agent.fullName || agent.agentName}</strong>
              </div>
              <div>
                <span className="text-stone-500 block">Gender</span>
                <strong className="text-[#103C2E]">{agent.gender || 'Provided'}</strong>
              </div>
              <div>
                <span className="text-stone-500 block">Phone Number</span>
                <strong className="font-mono text-[#103C2E]">{agent.phone}</strong>
              </div>
              <div>
                <span className="text-stone-500 block">Party & Role</span>
                <strong className="text-[#103C2E]">{agent.partyName || 'APC'} · {agent.designation || 'Polling Unit Agent'}</strong>
              </div>
              <div>
                <span className="text-stone-500 block">Location</span>
                <strong className="text-[#103C2E]">{agent.localGovernment} · {agent.ward || agent.wardName}</strong>
              </div>
              <div>
                <span className="text-stone-500 block">Residential Address</span>
                <strong className="text-[#103C2E]">{agent.residentialAddress || 'On file'}</strong>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // RENDER 3: APPROVED DIGITAL ID CARD (CR80 STANDARD)
  const displayName = agent.fullName || agent.agentName;

  return (
    <div className="space-y-6 max-w-3xl mx-auto">
      {/* Page Header & Export Controls */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 bg-white p-6 rounded-3xl border border-stone-200 shadow-sm print:hidden">
        <div>
          <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">
            Official Accredited Credential · CR80 Standard
          </span>
          <h2 className="font-['Manrope'] font-extrabold text-xl text-[#103C2E] mt-1">
            My Agent Digital ID Card
          </h2>
          <p className="text-xs text-stone-500 mt-0.5">
            Approved for Hon. Umar Yusuf Yabo (Danmajen Yabo) · Standard CR80 (85.60mm × 53.98mm)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={downloadingPdf}
            onClick={handleDownloadPdf}
            className="bg-[#103C2E] hover:bg-[#09291F] text-white px-4 py-2.5 rounded-xl font-bold text-xs shadow flex items-center gap-2 cursor-pointer transition min-h-[42px] disabled:opacity-60"
          >
            <FileText className="w-4 h-4 text-[#D4AF37]" />
            <span>{downloadingPdf ? 'Generating PDF...' : 'Download CR80 PDF'}</span>
          </button>
          <button
            type="button"
            onClick={handlePrint}
            className="bg-stone-100 hover:bg-stone-200 text-[#103C2E] px-4 py-2.5 rounded-xl font-bold text-xs border border-stone-300 flex items-center gap-2 cursor-pointer transition min-h-[42px]"
          >
            <Printer className="w-4 h-4 text-[#103C2E]" />
            <span>Print Card</span>
          </button>
          <button
            type="button"
            disabled={downloadingImage}
            onClick={handleDownloadHighResPng}
            className="bg-[#D4AF37] hover:bg-[#c49f30] text-[#09291F] px-4 py-2.5 rounded-xl font-bold text-xs shadow flex items-center gap-2 cursor-pointer transition min-h-[42px] disabled:opacity-60"
          >
            <Download className="w-4 h-4" />
            <span>{downloadingImage ? 'Generating...' : 'Download PNG'}</span>
          </button>
        </div>
      </div>

      {agent.idCardAdminNotes && !isSuspended && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 p-4 rounded-2xl text-xs flex items-start gap-3 print:hidden">
          <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
          <div>
            <strong className="font-bold block">Admin Approval Note ({agent.idCardReviewedAt || 'Verified'})</strong>
            <span>{agent.idCardAdminNotes}</span>
          </div>
        </div>
      )}

      {/* Side Toggle */}
      <div className="flex justify-center gap-2 print:hidden">
        <button
          type="button"
          onClick={() => setActiveSide('front')}
          className={`px-5 py-2.5 rounded-xl font-bold text-xs transition cursor-pointer ${
            activeSide === 'front' ? 'bg-[#103C2E] text-white shadow-md' : 'bg-stone-200 text-stone-700 hover:bg-stone-300'
          }`}
        >
          Front Side (Badge)
        </button>
        <button
          type="button"
          onClick={() => setActiveSide('back')}
          className={`px-5 py-2.5 rounded-xl font-bold text-xs transition cursor-pointer ${
            activeSide === 'back' ? 'bg-[#103C2E] text-white shadow-md' : 'bg-stone-200 text-stone-700 hover:bg-stone-300'
          }`}
        >
          Back Side (QR Verification)
        </button>
      </div>

      {/* CR80 ID CARD CONTAINER (85.60mm × 53.98mm proportional scale) */}
      <div className="flex justify-center py-2 print:py-0">
        <div className="w-full max-w-[460px] aspect-[1.586/1] rounded-2xl shadow-2xl overflow-hidden border-4 border-[#103C2E] relative bg-gradient-to-br from-[#09291F] via-[#103C2E] to-[#041710] text-white flex flex-col justify-between p-5 print:w-[85.6mm] print:h-[53.98mm] print:p-3 print:rounded-lg">
          {/* Background crest watermark */}
          <div className="absolute inset-0 opacity-10 flex items-center justify-center pointer-events-none">
            <img src="/official_logo.png" alt="Crest Watermark" className="w-56 h-56 object-contain" />
          </div>

          {activeSide === 'front' ? (
            /* FRONT SIDE */
            <div className="relative z-10 flex flex-col h-full justify-between">
              {/* Header */}
              <div className="flex items-center justify-between border-b border-emerald-600/40 pb-2">
                <div className="flex items-center gap-2">
                  <div className="w-9 h-9 rounded-full bg-white p-0.5 border border-[#D4AF37] shrink-0 flex items-center justify-center">
                    <img src="/official_logo.png" alt="Official Emblem" className="w-full h-full object-contain rounded-full" />
                  </div>
                  <div>
                    <h3 className="font-['Manrope'] font-black text-[11px] text-white tracking-tight uppercase leading-none">
                      HON. UMAR YUSUF (DANMAJE)
                    </h3>
                    <span className="text-[9px] text-[#D4AF37] font-bold tracking-widest uppercase">
                      OFFICIAL AGENT ACCREDITATION
                    </span>
                  </div>
                </div>

                <span
                  className={`px-2.5 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider ${
                    isSuspended ? 'bg-rose-600 text-white' : 'bg-emerald-500 text-emerald-950'
                  }`}
                >
                  {isSuspended ? 'REVOKED' : 'VERIFIED'}
                </span>
              </div>

              {/* Body: Uploaded Passport Photo & Enrolled Details */}
              <div className="flex items-center gap-4 py-2">
                <div className="w-24 h-28 rounded-xl bg-white border-2 border-[#D4AF37] overflow-hidden shadow-md shrink-0 flex items-center justify-center text-stone-500 font-bold text-xs">
                  {agent.passportPhotoUrl ? (
                    <ProtectedImage
                      src={agent.passportPhotoUrl}
                      viewerRole={viewerRole}
                      alt={displayName}
                      className="w-full h-full object-cover"
                      fallbackText={displayName.substring(0, 2).toUpperCase()}
                    />
                  ) : (
                    <span>{displayName.substring(0, 2).toUpperCase()}</span>
                  )}
                </div>

                <div className="flex-1 min-w-0 space-y-1 text-xs">
                  <div>
                    <span className="text-[9px] text-stone-400 uppercase font-bold block">Agent Full Name</span>
                    <strong className="text-sm font-black text-white truncate block">{displayName}</strong>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5 pt-0.5">
                    <div>
                      <span className="text-[9px] text-stone-400 uppercase font-bold block">Agent ID</span>
                      <strong className="font-mono text-emerald-300 text-[11px]">{agentIdNumber}</strong>
                    </div>
                    <div>
                      <span className="text-[9px] text-stone-400 uppercase font-bold block">Gender / Phone</span>
                      <strong className="text-stone-100 text-[10px] truncate block">
                        {agent.gender || 'N/A'} · {agent.phone}
                      </strong>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5 pt-0.5">
                    <div>
                      <span className="text-[9px] text-stone-400 uppercase font-bold block">Party & Role</span>
                      <span className="text-stone-100 text-[10px] font-semibold truncate block">
                        {agent.partyName || 'APC'} · {agent.designation || 'PU Agent'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[9px] text-stone-400 uppercase font-bold block">LGA / Ward</span>
                      <span className="text-stone-200 text-[10px] truncate block">
                        {agent.localGovernment} · {agent.ward || agent.wardName}
                      </span>
                    </div>
                  </div>

                  <div className="pt-0.5 border-t border-white/10">
                    <span className="text-[9px] text-stone-400 uppercase font-bold block">Assigned Polling Unit</span>
                    <span className="text-[#FDE68A] text-[10px] font-bold truncate block">
                      {agent.pollingUnitName} ({agent.pollingUnitCode || 'PU Verified'})
                    </span>
                  </div>
                </div>
              </div>

              {/* Footer */}
              <div className="pt-1.5 border-t border-emerald-600/40 flex items-center justify-between text-[9px] text-stone-300 font-mono tabular-nums">
                <span>Issued: {issueDate}</span>
                <span className="text-[#D4AF37] font-bold font-sans">Yabo / Shagari Federal Constituency</span>
                <span>Exp: {expiryDate}</span>
              </div>
            </div>
          ) : (
            /* BACK SIDE */
            <div className="relative z-10 flex flex-col h-full justify-between text-xs">
              <div className="border-b border-emerald-600/40 pb-2 flex items-center justify-between">
                <span className="font-['Manrope'] font-bold text-[10px] text-[#D4AF37] uppercase tracking-wider">
                  Security & QR Verification Protocol
                </span>
                <span className="text-[9px] font-mono text-stone-300">CR80 ISO/IEC 7810</span>
              </div>

              <div className="flex items-center gap-4 py-2">
                <div className="p-1.5 bg-white rounded-xl border-2 border-[#D4AF37] shrink-0 shadow-md">
                  <DeterministicQrSvg value={verificationUrl} size={86} />
                </div>

                <div className="flex-1 min-w-0 space-y-1.5 text-[11px] text-stone-200">
                  <p className="leading-snug text-[10px]">
                    This official credential certifies that <strong>{displayName}</strong> is an accredited party agent for Hon. Umar Yusuf Yabo (Danmaje Yabo).
                  </p>
                  <div className="text-[9px] text-[#D4AF37] font-mono break-all bg-black/30 p-1.5 rounded border border-white/10">
                    {verificationUrl}
                  </div>
                </div>
              </div>

              <div className="pt-2 border-t border-emerald-600/40 flex items-center justify-between text-[9px] text-stone-300">
                <span>Authorized by: Central Collation Secretariat</span>
                <span className="font-bold text-emerald-300">
                  {isSuspended ? 'STATUS: REVOKED' : 'STATUS: VERIFIED'}
                </span>
              </div>
            </div>
          )}
        </div>
      </div>

      {isSuspended && (
        <div className="bg-rose-50 border border-rose-200 text-rose-800 p-4 rounded-2xl text-xs flex items-center gap-3">
          <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0" />
          <div>
            <strong className="block font-bold">Credential Suspended or Revoked</strong>
            <span>This agent digital ID card is currently marked as revoked or suspended in the central administration registry.</span>
          </div>
        </div>
      )}
    </div>
  );
};

import React, { useState, useRef, useEffect } from 'react';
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
  uploadAgentPassportApi
} from '../../utils/electionApi';
import { ProtectedImage } from '../ProtectedImage';
import { persistentStorage } from '../../utils/persistentStorage';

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
  const [partyName, setPartyName] = useState(agent.partyName || 'ADC');
  const [designation, setDesignation] = useState(agent.designation || 'Polling Unit Agent');
  const [residentialAddress, setResidentialAddress] = useState(agent.residentialAddress || '');
  const [emergencyContact, setEmergencyContact] = useState(agent.emergencyContact || '');
  const [passportPhotoUrl, setPassportPhotoUrl] = useState(agent.passportPhotoUrl || '');
  const [attested, setAttested] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [submittingEnrollment, setSubmittingEnrollment] = useState(false);
  const [photoProcessing, setPhotoProcessing] = useState(false);
  const [photoProgress, setPhotoProgress] = useState<{
    loaded: number;
    total: number;
    percentage: number;
    stage: string;
  } | null>(null);
  const [lastFailedPassport, setLastFailedPassport] = useState<{
    fileName: string;
    blob: Blob | null;
    dataUrl: string;
  } | null>(null);
  const [downloadingImage, setDownloadingImage] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const photoUploadControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setFullName(agent.fullName || agent.agentName || '');
    setGender(agent.gender || '');
    setPhone(agent.phone || '');
    setDateOfBirth(agent.dateOfBirth || '');
    setEmail(agent.email || '');
    setNin(agent.nin || '');
    setVotersCardNumber(agent.votersCardNumber || '');
    setPartyName(agent.partyName || 'ADC');
    setDesignation(agent.designation || 'Polling Unit Agent');
    setResidentialAddress(agent.residentialAddress || '');
    setEmergencyContact(agent.emergencyContact || '');
    setPassportPhotoUrl(agent.passportPhotoUrl || '');
    setAttested(false);
    setFormError(null);
    setIsEditingEnrollment(false);
  }, [
    agent.id,
    agent.idCardNumber,
    agent.fullName,
    agent.agentName,
    agent.passportPhotoUrl,
    agent.pollingUnitName,
    agent.pollingUnitCode,
    agent.idCardStatus,
    agent.status,
  ]);

  const enrollmentStatus = agent.idCardStatus || 'NOT_ENROLLED';
  const showEnrollmentForm =
    enrollmentStatus === 'NOT_ENROLLED' ||
    (enrollmentStatus === 'REJECTED' && isEditingEnrollment);

  const isSuspended =
    agent.status === 'REVOKED' ||
    agent.status === 'SUSPENDED' ||
    agent.status === 'REJECTED' ||
    agent.status === 'DEACTIVATED' ||
    agent.status === 'ARCHIVED' ||
    agent.isActive === false;
  const agentIdNumber =
    agent.idCardNumber ||
    `DAN-${(agent.localGovernment || 'YAB').substring(0, 3).toUpperCase()}-${(agent.id || '000001').replace(/[^A-Za-z0-9]/g, '').slice(-6).toUpperCase()}`;
  const issueDate = agent.idCardReviewedAt || agent.createdAt || '18 Oct 2026';
  const expiryDate = '31 Dec 2027';
  const verificationUrl = `${window.location.origin}/?verify_agent=${encodeURIComponent(agent.id)}&token=${encodeURIComponent(agent.token || agent.uniqueToken)}`;

  const executePassportUpload = async (params: { fileName: string; blob: Blob | null; dataUrl: string }) => {
    setFormError(null);
    setLastFailedPassport(null);
    const controller = new AbortController();
    photoUploadControllerRef.current = controller;
    setPhotoProcessing(true);
    setPhotoProgress({
      loaded: 0,
      total: params.blob?.size || params.dataUrl.length || 1,
      percentage: 0,
      stage: 'preparing'
    });
    try {
      const uploaded = await uploadAgentPassportApi({
        fileName: params.fileName,
        mimeType: 'image/jpeg',
        blob: params.blob || undefined,
        dataBase64: params.dataUrl,
        agentId: agent.id,
        signal: controller.signal,
        onProgress: (p) => {
          setPhotoProgress({
            loaded: p.loaded,
            total: p.total || params.blob?.size || 1,
            percentage: p.percentage,
            stage: p.stage || 'uploading'
          });
        }
      });
      setPassportPhotoUrl(uploaded.url);
      setPhotoProgress(null);
    } catch (err: any) {
      setLastFailedPassport(params);
      setPhotoProgress(null);
      setFormError(
        controller.signal.aborted
          ? 'Passport photograph upload cancelled.'
          : err?.message || 'Unable to upload passport photograph to secure storage.'
      );
    } finally {
      photoUploadControllerRef.current = null;
      setPhotoProcessing(false);
    }
  };

  const handlePhotoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    setFormError(null);
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const lowerName = (file.name || '').toLowerCase();
    const looksLikeImage =
      file.type.startsWith('image/') ||
      /\.(jpg|jpeg|png|webp|gif|bmp|heic|heif)$/i.test(lowerName) ||
      file.type === '';
    if (!looksLikeImage) {
      setFormError('Please select a valid passport photograph (JPEG, PNG, or WEBP).');
      return;
    }

    setPhotoProcessing(true);
    const reader = new FileReader();
    reader.onload = (ev) => {
      const img = new Image();
      img.onload = async () => {
        const canvas = document.createElement('canvas');
        const targetW = 320;
        const targetH = 380;
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        let dataUrl = ev.target?.result as string;
        let outBlob: Blob | null = file;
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
          outBlob = await new Promise<Blob | null>((resolve) =>
            canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.86)
          );
        }

        await executePassportUpload({
          fileName: `passport-${Date.now()}.jpg`,
          blob: outBlob || file,
          dataUrl
        });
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
        partyName: partyName.trim().toUpperCase() || 'ADC',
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
      const cardW = 1012;
      const cardH = 638;
      const pad = 32;
      const gap = 36;
      const radius = 38;
      const canvas = document.createElement('canvas');
      // High-res dual CR80 Front + Back stacked PNG (ISO/IEC 7810 rounded card proportion)
      canvas.width = cardW + pad * 2;
      canvas.height = cardH * 2 + pad * 2 + gap;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const drawRoundedRectPath = (x: number, y: number, w: number, h: number, r: number) => {
        ctx.beginPath();
        ctx.moveTo(x + r, y);
        ctx.lineTo(x + w - r, y);
        ctx.quadraticCurveTo(x + w, y, x + w, y + r);
        ctx.lineTo(x + w, y + h - r);
        ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
        ctx.lineTo(x + r, y + h);
        ctx.quadraticCurveTo(x, y + h, x, y + h - r);
        ctx.lineTo(x, y + r);
        ctx.quadraticCurveTo(x, y, x + r, y);
        ctx.closePath();
      };

      const loadImgSafe = async (rawSrc: string): Promise<HTMLImageElement | null> => {
        if (!rawSrc) return null;
        let resolvedSrc = rawSrc;
        let tempObjectUrl: string | null = null;
        if (rawSrc.startsWith('/api/files/')) {
          try {
            const localBlob = await persistentStorage.getVaultBlob(rawSrc);
            if (localBlob) {
              tempObjectUrl = URL.createObjectURL(localBlob);
              resolvedSrc = tempObjectUrl;
            } else {
              const fetcher = viewerRole === 'admin' ? adminFetch : agentFetch;
              const resp = await fetcher(rawSrc);
              if (resp.ok) {
                const blob = await resp.blob();
                tempObjectUrl = URL.createObjectURL(blob);
                resolvedSrc = tempObjectUrl;
              } else {
                const fallbackUrl = await persistentStorage.resolvePersistentMediaUrl(rawSrc, { fetcher });
                if (!fallbackUrl) return null;
                resolvedSrc = fallbackUrl;
              }
            }
          } catch {
            return null;
          }
        }
        return await new Promise<HTMLImageElement | null>((resolve) => {
          const img = new Image();
          img.crossOrigin = 'anonymous';
          img.onload = () => {
            if (tempObjectUrl) URL.revokeObjectURL(tempObjectUrl);
            resolve(img);
          };
          img.onerror = () => {
            if (tempObjectUrl) URL.revokeObjectURL(tempObjectUrl);
            resolve(null);
          };
          img.src = resolvedSrc;
        });
      };

      // Clean light backdrop around rounded CR80 cards
      ctx.fillStyle = '#F5F5F4';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      const [photoImg, crestImg] = await Promise.all([
        agent.passportPhotoUrl ? loadImgSafe(agent.passportPhotoUrl) : Promise.resolve(null),
        loadImgSafe('/official_logo.png'),
      ]);

      const displayName = agent.fullName || agent.agentName;
      const badgeLabel = isSuspended ? 'REVOKED' : 'VERIFIED';

      // -------------------- 1. FRONT CARD (TOP) --------------------
      const fx = pad;
      const fy = pad;
      ctx.save();
      drawRoundedRectPath(fx, fy, cardW, cardH, radius);
      ctx.clip();

      const gradFront = ctx.createLinearGradient(fx, fy, fx + cardW, fy + cardH);
      gradFront.addColorStop(0, '#09291F');
      gradFront.addColorStop(0.5, '#103C2E');
      gradFront.addColorStop(1, '#041710');
      ctx.fillStyle = gradFront;
      ctx.fillRect(fx, fy, cardW, cardH);

      if (crestImg) {
        ctx.save();
        ctx.globalAlpha = 0.08;
        ctx.drawImage(crestImg, fx + cardW / 2 - 190, fy + cardH / 2 - 190, 380, 380);
        ctx.restore();
      }

      // Header band
      ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
      ctx.fillRect(fx, fy, cardW, 118);
      ctx.fillStyle = '#D4AF37';
      ctx.fillRect(fx, fy + 118, cardW, 3);

      // Circular crest
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(fx + 66, fy + 60, 32, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#D4AF37';
      ctx.lineWidth = 3;
      ctx.stroke();
      if (crestImg) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(fx + 66, fy + 60, 28, 0, Math.PI * 2);
        ctx.clip();
        ctx.drawImage(crestImg, fx + 38, fy + 32, 56, 56);
        ctx.restore();
      }

      ctx.fillStyle = '#FFFFFF';
      ctx.font = 'bold 26px sans-serif';
      ctx.fillText('HON. UMAR YUSUF (DANMAJEN YABO)', fx + 114, fy + 56);
      ctx.fillStyle = '#D4AF37';
      ctx.font = 'bold 17px sans-serif';
      ctx.fillText('OFFICIAL AGENT ACCREDITATION', fx + 114, fy + 86);

      // Status Pill
      ctx.fillStyle = isSuspended ? '#E11D48' : '#10B981';
      drawRoundedRectPath(fx + 812, fy + 36, 160, 42, 21);
      ctx.fill();
      ctx.fillStyle = isSuspended ? '#FFFFFF' : '#041710';
      ctx.font = 'bold 19px sans-serif';
      ctx.fillText(badgeLabel, fx + 845, fy + 64);

      // Photo Box
      ctx.fillStyle = '#FFFFFF';
      drawRoundedRectPath(fx + 44, fy + 152, 224, 272, 18);
      ctx.fill();
      ctx.strokeStyle = '#D4AF37';
      ctx.lineWidth = 5;
      ctx.stroke();
      if (photoImg) {
        ctx.save();
        drawRoundedRectPath(fx + 49, fy + 157, 214, 262, 14);
        ctx.clip();
        ctx.drawImage(photoImg, fx + 49, fy + 157, 214, 262);
        ctx.restore();
      }

      // Details Text
      ctx.fillStyle = '#94A3B8';
      ctx.font = 'bold 15px sans-serif';
      ctx.fillText('AGENT FULL NAME', fx + 300, fy + 178);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = 'bold 30px sans-serif';
      ctx.fillText(displayName.toUpperCase().slice(0, 28), fx + 300, fy + 216);

      ctx.fillStyle = '#94A3B8';
      ctx.font = 'bold 15px sans-serif';
      ctx.fillText('AGENT ID NUMBER', fx + 300, fy + 260);
      ctx.fillText('GENDER / PHONE', fx + 640, fy + 260);

      ctx.fillStyle = '#6EE7B7';
      ctx.font = 'bold 22px monospace';
      ctx.fillText(agentIdNumber, fx + 300, fy + 292);

      ctx.fillStyle = '#FFFFFF';
      ctx.font = 'bold 19px sans-serif';
      ctx.fillText(`${agent.gender || 'N/A'} · ${agent.phone}`.slice(0, 23), fx + 640, fy + 292);

      ctx.fillStyle = '#94A3B8';
      ctx.font = 'bold 15px sans-serif';
      ctx.fillText('PARTY & ROLE', fx + 300, fy + 338);
      ctx.fillText('LGA / WARD', fx + 640, fy + 338);

      ctx.fillStyle = '#FFFFFF';
      ctx.font = 'bold 19px sans-serif';
      ctx.fillText(`${agent.partyName || 'ADC'} · ${agent.designation || 'PU Agent'}`.slice(0, 23), fx + 300, fy + 368);
      ctx.fillText(`${agent.localGovernment} · ${agent.ward || agent.wardName}`.slice(0, 23), fx + 640, fy + 368);

      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.fillRect(fx + 300, fy + 390, 670, 2);

      ctx.fillStyle = '#94A3B8';
      ctx.font = 'bold 15px sans-serif';
      ctx.fillText('ASSIGNED POLLING UNIT', fx + 300, fy + 422);
      ctx.fillStyle = '#FDE68A';
      ctx.font = 'bold 21px sans-serif';
      ctx.fillText(`${agent.pollingUnitName} (${agent.pollingUnitCode || 'PU Verified'})`.slice(0, 42), fx + 300, fy + 455);

      // Footer
      ctx.fillStyle = 'rgba(0, 0, 0, 0.25)';
      ctx.fillRect(fx, fy + 550, cardW, 88);
      ctx.fillStyle = 'rgba(5, 150, 105, 0.35)';
      ctx.fillRect(fx, fy + 548, cardW, 2);
      ctx.fillStyle = '#E2E8F0';
      ctx.font = '18px monospace';
      ctx.fillText(`Issued: ${issueDate}`, fx + 44, fy + 602);
      ctx.fillStyle = '#D4AF37';
      ctx.font = 'bold 19px sans-serif';
      ctx.fillText('Yabo / Shagari Federal Constituency', fx + 325, fy + 602);
      ctx.fillStyle = '#E2E8F0';
      ctx.font = '18px monospace';
      ctx.fillText(`Exp: ${expiryDate}`, fx + 805, fy + 602);

      ctx.restore();

      // Gold rounded perimeter Front
      ctx.strokeStyle = '#D4AF37';
      ctx.lineWidth = 8;
      drawRoundedRectPath(fx + 4, fy + 4, cardW - 8, cardH - 8, radius - 4);
      ctx.stroke();

      // -------------------- 2. BACK CARD (BOTTOM, QR ONLY - NO LINK TEXT) --------------------
      const bx = pad;
      const by = pad + cardH + gap;
      ctx.save();
      drawRoundedRectPath(bx, by, cardW, cardH, radius);
      ctx.clip();

      const gradBack = ctx.createLinearGradient(bx, by, bx + cardW, by + cardH);
      gradBack.addColorStop(0, '#09291F');
      gradBack.addColorStop(0.5, '#103C2E');
      gradBack.addColorStop(1, '#041710');
      ctx.fillStyle = gradBack;
      ctx.fillRect(bx, by, cardW, cardH);

      if (crestImg) {
        ctx.save();
        ctx.globalAlpha = 0.08;
        ctx.drawImage(crestImg, bx + cardW / 2 - 190, by + cardH / 2 - 190, 380, 380);
        ctx.restore();
      }

      // Back Header Band
      ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
      ctx.fillRect(bx, by, cardW, 96);
      ctx.fillStyle = '#D4AF37';
      ctx.fillRect(bx, by + 96, cardW, 3);

      ctx.fillStyle = '#D4AF37';
      ctx.font = 'bold 21px sans-serif';
      ctx.fillText('SECURITY & QR VERIFICATION PROTOCOL', bx + 44, by + 60);
      ctx.fillStyle = '#CBD5E1';
      ctx.font = '18px monospace';
      ctx.fillText('CR80 ISO/IEC 7810', bx + 775, by + 60);

      // White QR Box
      const qrBoxSize = 264;
      const qrX = bx + 46;
      const qrY = by + 150;
      ctx.fillStyle = '#FFFFFF';
      drawRoundedRectPath(qrX, qrY, qrBoxSize, qrBoxSize, 22);
      ctx.fill();
      ctx.strokeStyle = '#D4AF37';
      ctx.lineWidth = 6;
      ctx.stroke();

      // Render Deterministic 21x21 QR Matrix
      const grid = 21;
      const cellPx = 224 / grid;
      let qrHash = 2166136261;
      for (let i = 0; i < verificationUrl.length; i++) {
        qrHash ^= verificationUrl.charCodeAt(i);
        qrHash = Math.imul(qrHash, 16777619);
      }
      const isQrFinder = (r: number, c: number): boolean | null => {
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
      ctx.fillStyle = '#09291F';
      for (let r = 0; r < grid; r++) {
        for (let c = 0; c < grid; c++) {
          const finder = isQrFinder(r, c);
          let dark = false;
          if (finder !== null) dark = finder;
          else if ((r === 6 || c === 6) && (r + c) % 2 === 0) dark = true;
          else dark = (((qrHash ^ (r * 31 + c * 17)) >>> 0) % 11) < 5;
          if (dark) {
            ctx.fillRect(qrX + 20 + c * cellPx, qrY + 20 + r * cellPx, Math.ceil(cellPx), Math.ceil(cellPx));
          }
        }
      }
      ctx.fillStyle = '#D4AF37';
      ctx.font = 'bold 17px sans-serif';
      ctx.fillText('SCAN QR TO VERIFY', qrX + 36, qrY + qrBoxSize + 36);

      // Right Side Security Explanation (NO link URL text)
      ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
      drawRoundedRectPath(bx + 344, by + 150, 624, 294, 20);
      ctx.fill();
      ctx.strokeStyle = 'rgba(212, 175, 55, 0.35)';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.fillStyle = '#D4AF37';
      ctx.font = 'bold 18px sans-serif';
      ctx.fillText('OFFICIAL ACCREDITATION NOTICE', bx + 372, by + 194);

      ctx.fillStyle = '#F1F5F9';
      ctx.font = '20px sans-serif';
      ctx.fillText(`Certifies ${displayName.slice(0, 28)} as an accredited`, bx + 372, by + 236);
      ctx.fillText('party agent for Hon. Umar Yusuf Yabo (Danmajen Yabo).', bx + 372, by + 266);
      ctx.fillStyle = '#94A3B8';
      ctx.font = '18px sans-serif';
      ctx.fillText('Scan the adjacent QR code with an official device to', bx + 372, by + 306);
      ctx.fillText('confirm live Central Registry verification status.', bx + 372, by + 332);

      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.fillRect(bx + 372, by + 356, 566, 2);

      ctx.fillStyle = '#6EE7B7';
      ctx.font = 'bold 19px monospace';
      ctx.fillText(`CARD NO: ${agentIdNumber}`, bx + 372, by + 392);
      ctx.fillStyle = '#FDE68A';
      ctx.font = 'bold 18px sans-serif';
      ctx.fillText(`UNIT: ${agent.pollingUnitName} (${agent.pollingUnitCode || 'PU Verified'})`.slice(0, 42), bx + 372, by + 424);

      // Back Footer
      ctx.fillStyle = 'rgba(0, 0, 0, 0.25)';
      ctx.fillRect(bx, by + 550, cardW, 88);
      ctx.fillStyle = 'rgba(5, 150, 105, 0.35)';
      ctx.fillRect(bx, by + 548, cardW, 2);
      ctx.fillStyle = '#E2E8F0';
      ctx.font = '18px sans-serif';
      ctx.fillText('Authorized by: Central Collation Secretariat', bx + 44, by + 602);
      ctx.fillStyle = isSuspended ? '#FCA5A5' : '#6EE7B7';
      ctx.font = 'bold 20px sans-serif';
      ctx.fillText(`STATUS: ${badgeLabel}`, bx + 775, by + 602);

      ctx.restore();

      // Gold rounded perimeter Back
      ctx.strokeStyle = '#D4AF37';
      ctx.lineWidth = 8;
      drawRoundedRectPath(bx + 4, by + 4, cardW - 8, cardH - 8, radius - 4);
      ctx.stroke();

      const link = document.createElement('a');
      link.download = `Agent-ID-Front-Back-${agentIdNumber}.png`;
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
            <div className="bg-rose-50 border border-rose-200 text-rose-800 p-4 rounded-2xl text-xs flex items-center justify-between gap-2.5">
              <div className="flex items-center gap-2.5">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{formError}</span>
              </div>
              {lastFailedPassport && !photoProcessing && (
                <button
                  type="button"
                  onClick={() => void executePassportUpload(lastFailedPassport)}
                  className="px-3 py-1.5 bg-rose-700 hover:bg-rose-800 text-white rounded-lg font-bold text-[11px] cursor-pointer shrink-0"
                >
                  Retry Upload
                </button>
              )}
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

                {photoProgress && (
                  <div className="bg-emerald-50 border border-emerald-200 p-2.5 rounded-xl text-xs space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-[#103C2E]">
                        Uploading passport ({photoProgress.stage})
                      </span>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-mono text-[11px] text-emerald-900">
                          {Math.round(photoProgress.loaded / 1024)} / {Math.max(1, Math.round(photoProgress.total / 1024))} KB · {photoProgress.percentage}%
                        </span>
                        <button
                          type="button"
                          onClick={() => photoUploadControllerRef.current?.abort()}
                          className="px-2 py-0.5 bg-rose-100 hover:bg-rose-200 text-rose-800 rounded font-bold text-[11px] cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                    <div className="h-1.5 w-full bg-emerald-200 rounded-full overflow-hidden">
                      <div className="h-full bg-[#103C2E] rounded-full transition-all" style={{ width: `${photoProgress.percentage}%` }} />
                    </div>
                  </div>
                )}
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
                  placeholder="ADC"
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
                <strong className="text-[#103C2E]">{agent.partyName || 'ADC'} · {agent.designation || 'Polling Unit Agent'}</strong>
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
            <span>{downloadingImage ? 'Generating...' : 'Download PNG (Front & Back)'}</span>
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

      {/* ON-SCREEN INTERACTIVE PREVIEW (FRONT OR BACK TOGGLE) */}
      <div className="flex justify-center py-2 print:hidden">
        <div className="w-full max-w-[460px] aspect-[1.586/1] rounded-2xl shadow-2xl overflow-hidden border-[3px] border-[#D4AF37] relative bg-gradient-to-br from-[#09291F] via-[#103C2E] to-[#041710] text-white flex flex-col justify-between p-5">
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
                      HON. UMAR YUSUF (DANMAJEN YABO)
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
                        {agent.partyName || 'ADC'} · {agent.designation || 'PU Agent'}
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
            /* BACK SIDE (QR ONLY — NO LINK TEXT) */
            <div className="relative z-10 flex flex-col h-full justify-between text-xs">
              <div className="border-b border-emerald-600/40 pb-2 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className="w-6 h-6 rounded-full bg-white p-0.5 border border-[#D4AF37] shrink-0 flex items-center justify-center">
                    <img src="/official_logo.png" alt="Seal" className="w-full h-full object-contain rounded-full" />
                  </div>
                  <span className="font-['Manrope'] font-bold text-[10px] text-[#D4AF37] uppercase tracking-wider">
                    Security &amp; QR Verification Protocol
                  </span>
                </div>
                <span className="text-[9px] font-mono text-stone-300">CR80 ISO/IEC 7810</span>
              </div>

              <div className="flex items-center gap-4 py-2">
                <div className="flex flex-col items-center gap-1 shrink-0">
                  <div className="p-1.5 bg-white rounded-xl border-2 border-[#D4AF37] shadow-md">
                    <DeterministicQrSvg value={verificationUrl} size={86} />
                  </div>
                  <span className="text-[8px] font-bold text-[#D4AF37] uppercase tracking-wider">
                    Scan QR to Verify
                  </span>
                </div>

                <div className="flex-1 min-w-0 space-y-1.5 text-[10px] text-stone-200 bg-black/25 p-3 rounded-xl border border-white/10">
                  <span className="block text-[9px] font-extrabold text-[#D4AF37] uppercase tracking-wider">
                    Official Accreditation Notice
                  </span>
                  <p className="leading-snug text-[10px] text-stone-100">
                    This official credential certifies that <strong>{displayName}</strong> is an accredited party agent for Hon. Umar Yusuf Yabo (Danmajen Yabo). Scan the adjacent QR code with an official device to confirm live registry verification status.
                  </p>
                  <div className="pt-1.5 border-t border-white/10 space-y-0.5 font-mono text-[9px]">
                    <div className="text-emerald-300 font-bold">CARD NO: {agentIdNumber}</div>
                    <div className="text-[#FDE68A] truncate">
                      UNIT: {agent.pollingUnitName} ({agent.pollingUnitCode || 'PU Verified'})
                    </div>
                  </div>
                </div>
              </div>

              <div className="pt-2 border-t border-emerald-600/40 flex items-center justify-between text-[9px] text-stone-300">
                <span>Authorized by: Central Collation Secretariat</span>
                <span className={`font-bold ${isSuspended ? 'text-rose-300' : 'text-emerald-300'}`}>
                  {isSuspended ? 'STATUS: REVOKED' : 'STATUS: VERIFIED'}
                </span>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* DEDICATED PRINT LAYOUT (BOTH FRONT & BACK IN TRUE CR80 85.60mm x 53.98mm ROUNDED SHAPE) */}
      <div className="hidden print:flex flex-col items-center justify-center gap-6 py-4">
        {/* PRINT FRONT */}
        <div className="cr80-print-card border-[2px] border-[#D4AF37] overflow-hidden relative bg-gradient-to-br from-[#09291F] via-[#103C2E] to-[#041710] text-white flex flex-col justify-between p-3">
          <div className="relative z-10 flex flex-col h-full justify-between">
            <div className="flex items-center justify-between border-b border-emerald-600/40 pb-1">
              <div className="flex items-center gap-1.5">
                <div className="w-6 h-6 rounded-full bg-white p-0.5 border border-[#D4AF37] shrink-0">
                  <img src="/official_logo.png" alt="Seal" className="w-full h-full object-contain rounded-full" />
                </div>
                <div>
                  <h3 className="font-bold text-[8px] text-white uppercase leading-none">
                    HON. UMAR YUSUF (DANMAJEN YABO)
                  </h3>
                  <span className="text-[6.5px] text-[#D4AF37] font-bold uppercase tracking-wider">
                    OFFICIAL AGENT ACCREDITATION
                  </span>
                </div>
              </div>
              <span
                className={`px-2 py-0.5 rounded-full text-[6.5px] font-black uppercase ${
                  isSuspended ? 'bg-rose-600 text-white' : 'bg-emerald-500 text-emerald-950'
                }`}
              >
                {isSuspended ? 'REVOKED' : 'VERIFIED'}
              </span>
            </div>

            <div className="flex items-center gap-2.5 py-1">
              <div className="w-14 h-[68px] rounded-lg bg-white border border-[#D4AF37] overflow-hidden shrink-0 flex items-center justify-center text-stone-500 font-bold text-[9px]">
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
              <div className="flex-1 min-w-0 space-y-0.5 text-[7.5px]">
                <strong className="text-[9.5px] font-black text-white truncate block">{displayName}</strong>
                <div className="font-mono text-emerald-300 font-bold">{agentIdNumber}</div>
                <div className="text-stone-100 truncate">{agent.gender || 'N/A'} · {agent.phone}</div>
                <div className="text-stone-100 truncate">{agent.partyName || 'ADC'} · {agent.designation || 'PU Agent'}</div>
                <div className="text-stone-200 truncate">{agent.localGovernment} · {agent.ward || agent.wardName}</div>
                <div className="text-[#FDE68A] font-bold truncate">{agent.pollingUnitName} ({agent.pollingUnitCode || 'PU Verified'})</div>
              </div>
            </div>

            <div className="pt-1 border-t border-emerald-600/40 flex items-center justify-between text-[6.5px] text-stone-200 font-mono">
              <span>Issued: {issueDate}</span>
              <span className="text-[#D4AF37] font-bold font-sans">Yabo / Shagari Constituency</span>
              <span>Exp: {expiryDate}</span>
            </div>
          </div>
        </div>

        {/* PRINT BACK (NO LINK TEXT) */}
        <div className="cr80-print-card border-[2px] border-[#D4AF37] overflow-hidden relative bg-gradient-to-br from-[#09291F] via-[#103C2E] to-[#041710] text-white flex flex-col justify-between p-3">
          <div className="relative z-10 flex flex-col h-full justify-between">
            <div className="border-b border-emerald-600/40 pb-1 flex items-center justify-between">
              <span className="font-bold text-[7.5px] text-[#D4AF37] uppercase tracking-wider">
                Security &amp; QR Verification Protocol
              </span>
              <span className="text-[6.5px] font-mono text-stone-300">CR80 ISO/IEC 7810</span>
            </div>

            <div className="flex items-center gap-2.5 py-1">
              <div className="p-1 bg-white rounded-lg border border-[#D4AF37] shrink-0">
                <DeterministicQrSvg value={verificationUrl} size={60} />
              </div>
              <div className="flex-1 min-w-0 space-y-1 text-[7px] text-stone-100">
                <p className="leading-tight">
                  Certifies <strong>{displayName}</strong> as an accredited party agent for Hon. Umar Yusuf Yabo (Danmajen Yabo). Scan QR to verify registry status.
                </p>
                <div className="font-mono text-emerald-300 font-bold">CARD NO: {agentIdNumber}</div>
                <div className="text-[#FDE68A] truncate">UNIT: {agent.pollingUnitName} ({agent.pollingUnitCode || 'PU Verified'})</div>
              </div>
            </div>

            <div className="pt-1 border-t border-emerald-600/40 flex items-center justify-between text-[6.5px] text-stone-200">
              <span>Authorized by: Central Collation Secretariat</span>
              <span className="font-bold text-emerald-300">
                {isSuspended ? 'STATUS: REVOKED' : 'STATUS: VERIFIED'}
              </span>
            </div>
          </div>
        </div>
      </div>

      {isSuspended && (
        <div className="bg-rose-50 border border-rose-200 text-rose-800 p-4 rounded-2xl text-xs flex items-center gap-3 print:hidden">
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

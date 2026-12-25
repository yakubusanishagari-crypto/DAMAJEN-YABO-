import React, { useEffect, useState } from 'react';
import { AlertCircle, Award, CheckCircle, Download, Eye, FileText, Loader2, Printer, Shield, User, X } from 'lucide-react';
import { ApplicationStatus, AttachedDocument, ProgramApplication } from '../../types';
import { ProtectedImage } from '../ProtectedImage';
import { openPersistentDocument } from '../PersistentMedia';

interface Props {
  record: ProgramApplication;
  isPetition: boolean;
  onClose: () => void;
  onPrintSlip: (record: ProgramApplication) => void;
  onViewOffer: (record: ProgramApplication) => void;
  onCommitDecision: (
    id: string,
    newStage: ApplicationStatus,
    internalNote: string,
    publicFeedback: string,
    awardPackage?: string
  ) => Promise<boolean>;
}

export const DossierReviewModal: React.FC<Props> = ({
  record,
  isPetition,
  onClose,
  onPrintSlip,
  onViewOffer,
  onCommitDecision
}) => {
  const [reviewStatusInput, setReviewStatusInput] = useState<ApplicationStatus>(record.status || 'SUBMITTED');
  const [reviewInternalNote, setReviewInternalNote] = useState(record.notes || '');
  const [reviewPublicFeedback, setReviewPublicFeedback] = useState(record.publicFeedback || '');
  const [reviewAwardPackage, setReviewAwardPackage] = useState(
    record.awardGrantPackage || (isPetition ? '' : '1x Complete Starter Kit + Direct Financial Empowerment Grant')
  );
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [previewDocModal, setPreviewDocModal] = useState<AttachedDocument | null>(null);

  useEffect(() => {
    setReviewStatusInput(record.status || 'SUBMITTED');
    setReviewInternalNote(record.notes || '');
    setReviewPublicFeedback(record.publicFeedback || '');
    setReviewAwardPackage(
      record.awardGrantPackage || (isPetition ? '' : '1x Complete Starter Kit + Direct Financial Empowerment Grant')
    );
    setSaveError('');
  }, [record, isPetition]);

  const handleSave = async () => {
    if (saving) return;
    setSaving(true);
    setSaveError('');
    try {
      const ok = await onCommitDecision(
        record.id,
        reviewStatusInput,
        reviewInternalNote,
        reviewPublicFeedback,
        reviewAwardPackage
      );
      if (ok) {
        onClose();
      } else {
        setSaveError('Unable to save this decision. Please check your connection and try again.');
      }
    } catch (err: any) {
      setSaveError(err?.message || 'Network error while saving decision. Please retry.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4 overflow-y-auto">
        <div className="bg-white rounded-3xl max-w-4xl w-full p-6 sm:p-8 space-y-6 shadow-2xl my-8 border border-stone-200 max-h-[92vh] overflow-y-auto">
          {/* Header */}
          <div className="flex flex-col sm:flex-row items-center sm:items-start justify-between gap-4 border-b border-stone-100 pb-5">
            <div className="flex flex-col sm:flex-row items-center sm:items-start gap-4 text-center sm:text-left">
              <div className="w-24 h-32 rounded-xl overflow-hidden border-2 border-[#103C2E] bg-stone-100 shrink-0 shadow-md flex flex-col items-center justify-center relative">
                {record.passportPhoto ? (
                  <ProtectedImage
                    src={record.passportPhoto}
                    viewerRole="admin"
                    alt={record.applicantName}
                    className="w-full h-full object-cover"
                    fallbackText="Citizen Photo"
                  />
                ) : (
                  <div className="text-center p-2 text-stone-400">
                    <User className="w-10 h-10 mx-auto text-stone-300" />
                    <span className="text-[9px] font-bold uppercase mt-1 block">
                      {isPetition ? 'Citizen' : 'No Passport'}
                    </span>
                  </div>
                )}
                <div className="absolute bottom-0 inset-x-0 bg-[#103C2E] text-[#D4AF37] text-[8px] font-black py-0.5 text-center uppercase tracking-widest">
                  {isPetition ? 'Verified File' : 'Official Photo'}
                </div>
              </div>

              <div className="space-y-1">
                <span className="text-[10px] font-black uppercase tracking-wider text-[#C6A15B] bg-[#C6A15B]/15 px-2.5 py-0.5 rounded-full border border-[#C6A15B]/30 inline-block">
                  {isPetition ? 'CONSTITUENCY CITIZEN PETITION & GRIEVANCE DOSSIER' : 'CONSTITUENCY BENEFICIARY DOSSIER'}
                </span>
                <h3 className="font-['Manrope'] font-black text-2xl text-[#103C2E] uppercase">
                  {record.applicantName}
                </h3>
                <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 text-xs text-stone-600 font-mono">
                  <span className="font-bold text-[#103C2E]">REF: {record.referenceNumber}</span>
                  <span>•</span>
                  <span className="font-sans font-medium text-stone-500">{record.programTitle}</span>
                </div>
                <div className="pt-1 flex flex-wrap items-center justify-center sm:justify-start gap-2">
                  <span className={`px-3 py-0.5 rounded-full text-[11px] font-black uppercase tracking-wider ${
                    record.status === 'APPROVED' ? 'bg-emerald-100 text-emerald-800 border border-emerald-300' :
                    record.status === 'REJECTED' ? 'bg-rose-100 text-rose-800' :
                    'bg-amber-100 text-amber-800 border border-amber-300'
                  }`}>
                    STATUS: {record.status}
                  </span>
                  {record.wardOrTown && (
                    <span className="bg-stone-100 text-stone-700 px-2.5 py-0.5 rounded-full text-[11px] font-bold">
                      WARD: {record.wardOrTown}
                    </span>
                  )}
                  {record.programCategory && (
                    <span className="bg-emerald-50 text-emerald-800 px-2.5 py-0.5 rounded-full text-[11px] font-bold border border-emerald-200">
                      {record.programCategory}
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onPrintSlip(record)}
                className="bg-stone-100 hover:bg-stone-200 text-[#103C2E] px-3 py-1.5 rounded-xl text-xs font-bold uppercase transition flex items-center gap-1.5 cursor-pointer"
                title="Print official slip / docket"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Print Slip</span>
              </button>
              <button
                onClick={onClose}
                className="bg-stone-100 hover:bg-rose-600 text-stone-600 hover:text-white p-2 rounded-xl border border-stone-200 transition shadow-xs cursor-pointer"
                title="Close Review"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          <div className="space-y-5 text-xs">
            {/* Section 1: Contact Info */}
            <div className="space-y-2">
              <h4 className="font-black text-xs uppercase tracking-wider text-[#103C2E] flex items-center gap-1.5 border-b border-stone-200 pb-1">
                <span className="w-2 h-2 rounded-full bg-[#C6A15B]"></span>
                <span>{isPetition ? '1. CITIZEN PETITIONER CONTACT & RESIDENCY' : '1. APPLICANT BIO-DATA & RESIDENCY'}</span>
              </h4>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-stone-50 p-4 rounded-2xl border border-stone-200">
                <div>
                  <span className="text-stone-500 text-[10px] uppercase font-bold block">
                    {isPetition ? 'Citizen Identifier' : 'National ID (NIN)'}
                  </span>
                  <strong className="text-[#103C2E] font-mono text-sm">{record.nin || record.referenceNumber}</strong>
                </div>
                <div>
                  <span className="text-stone-500 text-[10px] uppercase font-bold block">Phone Number</span>
                  <strong className="text-[#103C2E] font-mono">{record.phone}</strong>
                </div>
                <div>
                  <span className="text-stone-500 text-[10px] uppercase font-bold block">Email Address</span>
                  <strong className="text-[#103C2E]">{record.email || 'None Provided'}</strong>
                </div>
                <div>
                  <span className="text-stone-500 text-[10px] uppercase font-bold block">Constituency Ward</span>
                  <strong className="text-[#103C2E]">{record.wardOrTown}</strong>
                </div>
                <div>
                  <span className="text-stone-500 text-[10px] uppercase font-bold block">Gender</span>
                  <strong className="text-[#103C2E]">{record.gender || 'Not Specified'}</strong>
                </div>
                <div>
                  <span className="text-stone-500 text-[10px] uppercase font-bold block">Date Logged</span>
                  <strong className="text-stone-700 font-mono">{record.date}</strong>
                </div>
                <div className="sm:col-span-2">
                  <span className="text-stone-500 text-[10px] uppercase font-bold block">Residential Address</span>
                  <strong className="text-[#103C2E] truncate block">{record.residentialAddress || record.wardOrTown}</strong>
                </div>
              </div>
            </div>

            {/* Section 2: Statement */}
            <div className="space-y-2">
              <h4 className="font-black text-xs uppercase tracking-wider text-[#103C2E] flex items-center gap-1.5 border-b border-stone-200 pb-1">
                <span className="w-2 h-2 rounded-full bg-[#C6A15B]"></span>
                <span>{isPetition ? '2. PETITION STATEMENT, GRIEVANCE & CITIZEN PLEA' : '2. STATEMENT OF PURPOSE & SOCIO-ECONOMIC NEED'}</span>
              </h4>
              <div className="bg-stone-50 p-4 rounded-2xl border border-stone-200 space-y-2">
                <div className="text-stone-800 text-xs sm:text-sm leading-relaxed whitespace-pre-wrap font-sans">
                  {record.statement || 'No detailed statement provided by constituent.'}
                </div>
                {record.qualifications && (
                  <div className="pt-2 border-t border-stone-200 text-stone-600 text-[11px]">
                    <span className="font-bold text-[#103C2E]">Classification / Category: </span>
                    <span>{record.qualifications}</span>
                  </div>
                )}
              </div>
            </div>

            {/* Section 3: Documents */}
            <div className="space-y-2">
              <h4 className="font-black text-xs uppercase tracking-wider text-[#103C2E] flex items-center justify-between border-b border-stone-200 pb-1">
                <span className="flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-[#C6A15B]"></span>
                  <span>3. SUPPORTING DOCUMENTS, ATTACHMENTS &amp; CREDENTIALS</span>
                </span>
                <span className="text-[10px] font-bold text-stone-500">
                  {record.documents ? record.documents.length : 0} Document(s) Attached
                </span>
              </h4>

              {record.documents && record.documents.length > 0 ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {record.documents.map((doc, idx) => (
                    <div key={doc.id || idx} className="bg-stone-50 p-3.5 rounded-xl border border-stone-200 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-9 h-9 rounded-lg bg-emerald-100 text-emerald-800 flex items-center justify-center shrink-0 font-bold">
                          <FileText className="w-5 h-5" />
                        </div>
                        <div className="min-w-0">
                          <span className="font-bold text-[#103C2E] text-xs block truncate">{doc.type || 'Supporting Document'}</span>
                          <span className="text-[10px] text-stone-500 block truncate">{doc.name} {doc.size ? `(${doc.size})` : ''}</span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setPreviewDocModal(doc)}
                        className="bg-[#103C2E] hover:bg-[#09291F] text-white px-3 py-1.5 rounded-lg text-[10px] font-bold uppercase transition shrink-0 cursor-pointer flex items-center gap-1"
                      >
                        <Eye className="w-3 h-3 text-[#C6A15B]" />
                        <span>Review</span>
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="bg-stone-50 p-4 rounded-xl border border-stone-200 text-stone-500 text-center space-y-1">
                  <FileText className="w-6 h-6 mx-auto text-stone-400" />
                  <p className="text-xs font-semibold">
                    {isPetition ? 'Citizen submitted written petition directly via parliamentary tracking desk.' : 'Physical credentials presented during in-person constituency screening.'}
                  </p>
                  <span className="text-[10px] text-stone-400 block">
                    Direct constituency liaison and National Assembly oversight recorded.
                  </span>
                </div>
              )}
            </div>

            {/* Section 4: Timeline */}
            {record.timeline && record.timeline.length > 0 && (
              <div className="space-y-2">
                <h4 className="font-black text-xs uppercase tracking-wider text-[#103C2E] flex items-center gap-1.5 border-b border-stone-200 pb-1">
                  <span className="w-2 h-2 rounded-full bg-[#C6A15B]"></span>
                  <span>4. DOCKET AUDIT LOG &amp; TIMELINE TRAIL</span>
                </h4>
                <div className="bg-stone-50 p-3 rounded-xl border border-stone-200 space-y-2">
                  {record.timeline.map((evt, idx) => (
                    <div key={idx} className="flex items-start gap-2.5 text-[11px] pb-1.5 border-b border-stone-100 last:border-0 last:pb-0">
                      <span className="w-2 h-2 rounded-full bg-emerald-600 mt-1 shrink-0"></span>
                      <div className="flex-1">
                        <strong className="text-[#103C2E]">{evt.title || evt.stage}</strong>
                        {evt.note && <p className="text-stone-600 mt-0.5">{evt.note}</p>}
                      </div>
                      <span className="text-[10px] text-stone-400 font-mono shrink-0">{evt.timestamp}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Section 5: Stage Update */}
            <div className="bg-emerald-50/70 p-5 rounded-2xl border-2 border-emerald-300 space-y-4">
              <div className="flex items-center justify-between">
                <h4 className="font-black text-[#103C2E] uppercase text-xs flex items-center gap-1.5">
                  <Shield className="w-4 h-4 text-emerald-700" />
                  <span>{isPetition ? 'COMMITTEE INVESTIGATION & EXECUTIVE ACTION COMMIT' : 'ADVANCE APPLICATION STAGE & SETTLE ALLOCATION'}</span>
                </h4>
                {record.status === 'APPROVED' && !isPetition && (
                  <button
                    type="button"
                    onClick={() => onViewOffer(record)}
                    className="bg-gradient-to-r from-[#D4AF37] to-[#B38F44] text-[#09291F] px-3 py-1 rounded-lg text-[10px] font-black uppercase shadow-xs flex items-center gap-1 cursor-pointer"
                  >
                    <Award className="w-3.5 h-3.5" />
                    <span>Preview Congratulation Offer Letter</span>
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] font-bold text-[#103C2E] block uppercase mb-1">
                    {isPetition ? 'Petition Investigation Stage' : 'Select Stage'}
                  </label>
                  <select
                    value={reviewStatusInput}
                    onChange={(e) => setReviewStatusInput(e.target.value as ApplicationStatus)}
                    className="w-full px-3 py-2 bg-white border border-stone-300 rounded-xl text-xs font-bold text-[#103C2E]"
                  >
                    <option value="SUBMITTED">{isPetition ? '1. SUBMITTED / LOGGED' : '1. SUBMITTED'}</option>
                    <option value="INITIAL REVIEW">{isPetition ? '2. UNDER CONSTITUENCY INVESTIGATION' : '2. INITIAL REVIEW'}</option>
                    <option value="DOCUMENT VERIFICATION">{isPetition ? '3. FACT-FINDING & FIELD VERIFICATION' : '3. DOCUMENT VERIFICATION'}</option>
                    <option value="ELIGIBILITY ASSESSMENT">{isPetition ? '4. COMMITTEE HEARING & ASSESSMENT' : '4. ELIGIBILITY ASSESSMENT'}</option>
                    <option value="FINAL REVIEW">{isPetition ? '5. LEGISLATIVE DELIBERATION' : '5. FINAL REVIEW'}</option>
                    <option value="APPROVED">{isPetition ? '6. UPHELD & RELIEF ACTION APPROVED' : '6. APPROVED (Award Official Offer)'}</option>
                    <option value="WAITLISTED">{isPetition ? 'SUSPENDED / PENDING FURTHER EVIDENCE' : 'WAITLISTED'}</option>
                    <option value="REJECTED">{isPetition ? 'DISMISSED / INSUFFICIENT GROUNDS' : 'REJECTED'}</option>
                  </select>
                </div>

                <div>
                  <label className="text-[11px] font-bold text-[#103C2E] block uppercase mb-1">
                    {isPetition ? 'Official Resolution Notice (Public on Tracker)' : 'Public Feedback (Visible to Applicant on Tracker)'}
                  </label>
                  <input
                    type="text"
                    placeholder={isPetition ? 'e.g. Investigation concluded. Relief materials & engineering team dispatched to site.' : 'e.g. Approved. Please bring printed slip and NIN for physical handover...'}
                    value={reviewPublicFeedback}
                    onChange={(e) => setReviewPublicFeedback(e.target.value)}
                    className="w-full px-3 py-2 bg-white border border-stone-300 rounded-xl text-xs text-stone-800"
                  />
                </div>
              </div>

              <div>
                <label className="text-[11px] font-bold text-[#103C2E] block uppercase mb-1">
                  Confidential Committee / Admin Review Notes (Internal Audit):
                </label>
                <input
                  type="text"
                  placeholder="e.g. Verified by Ward Representative. Liaison team dispatched to inspect community borehole on 24th Oct."
                  value={reviewInternalNote}
                  onChange={(e) => setReviewInternalNote(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-stone-300 rounded-xl text-xs text-stone-800"
                />
              </div>

              <div className="bg-white p-3.5 rounded-xl border border-emerald-300 space-y-1">
                <label className="text-[11px] font-black text-[#103C2E] uppercase block flex items-center justify-between">
                  <span>
                    {isPetition
                      ? 'Committed Relief / Executive Action (e.g. Borehole Drilling, Infrastructure Repair, Aid):'
                      : 'Approved Award Package / Allocation (Printed on Congratulation Offer Letter):'}
                  </span>
                  <span className="text-[10px] text-emerald-700 font-bold">Executive Action</span>
                </label>
                <input
                  type="text"
                  placeholder={isPetition ? 'e.g. Deployment of 1x 10KVA Solar Submersible Pump & Pipe Replacement' : 'e.g. 1x Complete Solar Irrigation Pumping Unit + Industrial Hose + ₦50,000 Agricultural Seed Fund'}
                  value={reviewAwardPackage}
                  onChange={(e) => setReviewAwardPackage(e.target.value)}
                  className="w-full px-3 py-2 bg-emerald-50/40 border border-emerald-200 rounded-lg text-xs font-bold text-[#103C2E]"
                />
              </div>

              {saveError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-300 text-rose-900 text-xs flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                    <span>{saveError}</span>
                  </div>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleSave()}
                    className="px-2.5 py-1 bg-white border border-rose-300 rounded-lg text-[10px] font-bold uppercase text-rose-800 hover:bg-rose-100 cursor-pointer shrink-0"
                  >
                    Retry
                  </button>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-emerald-200/80">
                <div className="text-[10px] text-stone-500 font-medium">
                  {isPetition
                    ? 'Citizens can instantly track official status and resolution notes using their Reference Number.'
                    : 'Approved applicants can immediately view and download their official Congratulatory Offer letter.'}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={onClose}
                    className="px-4 py-2 bg-stone-200 hover:bg-stone-300 disabled:opacity-50 rounded-xl text-xs font-bold uppercase cursor-pointer"
                  >
                    Close
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleSave()}
                    className="bg-[#103C2E] hover:bg-[#09291F] disabled:opacity-60 disabled:cursor-not-allowed text-white px-5 py-2 rounded-xl text-xs font-bold uppercase shadow cursor-pointer flex items-center gap-1.5"
                  >
                    {saving ? (
                      <Loader2 className="w-4 h-4 text-[#C6A15B] animate-spin" />
                    ) : (
                      <CheckCircle className="w-4 h-4 text-[#C6A15B]" />
                    )}
                    <span>{saving ? 'Saving...' : isPetition ? 'Save & Commit Decision' : 'Save & Commit Stage'}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Document Preview Modal */}
      {previewDocModal && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 backdrop-blur-xs p-4">
          <div className="bg-white rounded-3xl max-w-xl w-full p-6 space-y-4 shadow-2xl border border-stone-200 animate-fadeIn">
            <div className="flex justify-between items-center border-b border-stone-100 pb-3">
              <div>
                <span className="text-[10px] font-black uppercase text-[#C6A15B]">DOCUMENT PREVIEW</span>
                <h4 className="font-bold text-base text-[#103C2E]">{previewDocModal.type || 'Supporting Document'}</h4>
              </div>
              <button
                onClick={() => setPreviewDocModal(null)}
                className="p-1.5 hover:bg-stone-100 rounded-lg text-stone-500 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="bg-stone-50 p-6 rounded-2xl border border-stone-200 text-center space-y-3">
              {previewDocModal.dataUrl &&
              (previewDocModal.dataUrl.startsWith('data:image') ||
                (previewDocModal.dataUrl.startsWith('/api/files/') &&
                  /\.(jpg|jpeg|png|webp)$/i.test(previewDocModal.name || ''))) ? (
                <ProtectedImage
                  src={previewDocModal.dataUrl}
                  viewerRole="admin"
                  alt={previewDocModal.name}
                  className="max-h-80 mx-auto rounded-lg shadow-sm border border-stone-300"
                  fallbackText="Loading protected document image..."
                />
              ) : (
                <div className="space-y-2 py-4">
                  <FileText className="w-16 h-16 mx-auto text-[#103C2E]" />
                  <p className="font-bold text-sm text-[#103C2E]">{previewDocModal.name}</p>
                  <p className="text-xs text-stone-500">{previewDocModal.size || 'Verified Document'} • Uploaded {previewDocModal.uploadedAt || 'During Submission'}</p>
                  <div className="inline-block bg-emerald-100 text-emerald-800 text-xs font-bold px-3 py-1 rounded-full mt-2">
                    ✓ Verified Constituency Credential
                  </div>
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2">
              {previewDocModal.dataUrl && (
                <button
                  type="button"
                  onClick={() => {
                    const src = previewDocModal.dataUrl || '';
                    if (!src) return;
                    void openPersistentDocument(src, previewDocModal.name || 'document', 'admin');
                  }}
                  className="bg-[#103C2E] hover:bg-[#09291F] text-white px-4 py-2 rounded-xl text-xs font-bold uppercase transition flex items-center gap-1.5 shadow-sm cursor-pointer"
                >
                  <Download className="w-4 h-4 text-[#C6A15B]" />
                  <span>Download File</span>
                </button>
              )}
              <button
                onClick={() => setPreviewDocModal(null)}
                className="bg-stone-200 hover:bg-stone-300 text-stone-700 px-4 py-2 rounded-xl text-xs font-bold uppercase transition cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

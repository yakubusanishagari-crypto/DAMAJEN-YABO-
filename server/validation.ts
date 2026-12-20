import { z } from 'zod';

const cleanText = (max: number) =>
  z.string().trim().max(max, `Text exceeds maximum length of ${max} characters.`);

const phoneRegex = /^[+0-9()\-\s]{7,25}$/;
const optionalHoneypot = z.object({
  website: z.string().max(100).optional(),
  _hp: z.string().max(100).optional(),
});

export function hasTriggeredHoneypot(body: unknown): boolean {
  if (!body || typeof body !== 'object') return false;
  const obj = body as Record<string, unknown>;
  const w = typeof obj.website === 'string' ? obj.website.trim() : '';
  const hp = typeof obj._hp === 'string' ? obj._hp.trim() : '';
  return w.length > 0 || hp.length > 0;
}

export const contactSubmissionSchema = optionalHoneypot.extend({
  name: z.string().trim().min(2, 'Full name must be at least 2 characters.').max(120),
  email: z.string().trim().email('Please provide a valid email address.').max(120),
  phone: z
    .string()
    .trim()
    .regex(phoneRegex, 'Please enter a valid phone number (7–25 digits/symbols).'),
  category: z.enum([
    'General Inquiry',
    'Project Support',
    'Community Issue',
    'Empowerment Inquiry',
    'Media Request',
  ]),
  message: z
    .string()
    .trim()
    .min(10, 'Message must be at least 10 characters long.')
    .max(4000, 'Message must not exceed 4,000 characters.'),
});

const attachedDocSchema = z.object({
  id: z.string().trim().max(100),
  name: z.string().trim().min(1).max(160),
  type: z.string().trim().min(1).max(80),
  size: z.string().trim().max(40).optional(),
  dataUrl: z.string().max(5_500_000).optional(),
  uploadedAt: z.string().trim().max(40).optional(),
});

export const programApplicationSchema = optionalHoneypot.extend({
  id: z.string().trim().max(100).optional(),
  referenceNumber: z.string().trim().max(64).optional(),
  referenceCode: z.string().trim().max(64).optional(),
  programId: z.string().trim().min(1).max(100),
  programTitle: z.string().trim().min(2).max(200),
  programCategory: cleanText(100).optional(),
  applicantName: z.string().trim().min(2, 'Applicant full name is required.').max(120),
  gender: z.enum(['Male', 'Female', 'Other']).optional(),
  dob: cleanText(30).optional(),
  nin: z
    .string()
    .trim()
    .max(25)
    .refine((v) => !v || /^[a-zA-Z0-9*\-\s]{6,25}$/.test(v), 'Invalid NIN / ID format.')
    .optional(),
  email: z.string().trim().email('Please provide a valid applicant email address.').max(120).optional().or(z.literal('')),
  phone: z
    .string()
    .trim()
    .regex(phoneRegex, 'Please enter a valid contact phone number.'),
  altPhone: cleanText(25).optional(),
  lga: z.enum(['Yabo', 'Shagari', 'Other']).optional(),
  wardOrTown: z.string().trim().min(2, 'Ward or town is required.').max(120),
  residentialAddress: cleanText(300).optional(),
  passportPhoto: z.string().max(2_800_000).optional(),
  awardGrantPackage: cleanText(200).optional(),
  highestEducation: cleanText(120).optional(),
  institutionName: cleanText(180).optional(),
  courseOfStudy: cleanText(180).optional(),
  graduationYear: cleanText(20).optional(),
  employmentStatus: cleanText(80).optional(),
  monthlyIncome: cleanText(80).optional(),
  qualifications: cleanText(600).optional().default(''),
  statement: z
    .string()
    .trim()
    .min(10, 'Personal statement must be at least 10 characters.')
    .max(5000, 'Statement must not exceed 5,000 characters.'),
  targetGrantUse: cleanText(1000).optional(),
  hasReceivedPreviousSupport: z.enum(['Yes', 'No']).optional(),
  previousSupportDetails: cleanText(500).optional(),
  bankName: cleanText(120).optional(),
  accountNumber: cleanText(30).optional(),
  accountName: cleanText(120).optional(),
  documents: z.array(attachedDocSchema).max(8).optional(),
  date: cleanText(40).optional(),
  submissionTime: cleanText(40).optional(),
  status: z.string().trim().max(40).optional(),
  currentStage: cleanText(40).optional(),
  timeline: z.array(z.any()).max(25).optional(),
  publicFeedback: cleanText(2000).optional(),
  notes: cleanText(2000).optional(),
});

export const petitionSubmissionSchema = optionalHoneypot.extend({
  id: z.string().trim().max(100).optional(),
  referenceNumber: z.string().trim().max(64).optional(),
  programId: z.string().trim().max(100).optional(),
  programTitle: z.string().trim().min(3, 'Petition subject must be at least 3 characters.').max(200),
  programCategory: cleanText(100).optional(),
  applicantName: z.string().trim().min(2, 'Your full name is required.').max(120),
  email: z.string().trim().email().max(120).optional().or(z.literal('')),
  phone: z
    .string()
    .trim()
    .regex(phoneRegex, 'Please provide a valid phone number.'),
  wardOrTown: z.string().trim().min(2, 'Ward or LGA is required.').max(120),
  qualifications: cleanText(200).optional(),
  statement: z
    .string()
    .trim()
    .min(10, 'Please provide a detailed petition description (min 10 characters).')
    .max(5000),
  date: cleanText(40).optional(),
  status: z.string().trim().max(40).optional(),
  currentStage: cleanText(40).optional(),
  notes: cleanText(2000).optional(),
  timeline: z.array(z.any()).max(25).optional(),
});

export const analyticsTrackSchema = z.object({
  path: z.string().trim().max(80).optional(),
  title: z.string().trim().max(120).optional(),
  device: z.enum(['Desktop', 'Mobile', 'Tablet']).optional(),
  source: z.string().trim().max(60).optional(),
  visitorId: z.string().trim().max(64).optional(),
  isNewSession: z.boolean().optional(),
});

export const statsUpdateSchema = z.object({
  projectsCount: z.string().trim().min(1).max(32),
  billsCount: z.string().trim().min(1).max(32),
  citizensCount: z.string().trim().min(1).max(32),
  wardsCount: z.string().trim().min(1).max(32),
});

export const projectSchema = z.object({
  title: z.string().trim().min(2).max(200),
  category: z.enum([
    'Roads & Infrastructure',
    'Education',
    'Healthcare',
    'Water & Sanitation',
    'Youth Development',
    'Women Empowerment',
    'Agriculture',
    'Community Facilities',
  ]),
  location: z.string().trim().min(2).max(160),
  status: z.enum(['Proposed', 'Ongoing', 'Completed', 'Suspended']),
  description: z.string().trim().min(5).max(5000),
  startDate: z.string().trim().max(40).optional().default(''),
  completionDate: z.string().trim().max(40).optional(),
  budgetNotes: z.string().trim().max(500).optional(),
  expenditure: z.string().trim().max(100).optional(),
  year: z.string().trim().max(16).optional(),
  currency: z.string().trim().max(16).optional(),
  contractor: z.string().trim().max(160).optional(),
  images: z.array(z.string().max(1000)).max(20).optional().default([]),
  updates: z.array(z.any()).max(40).optional().default([]),
  date: z.string().trim().max(40).optional().default(() => new Date().toISOString().split('T')[0]),
  isFeatured: z.boolean().optional(),
});

export const newsSchema = z.object({
  title: z.string().trim().min(2).max(240),
  excerpt: z.string().trim().min(2).max(600),
  content: z.string().trim().min(5).max(20000),
  category: z.enum(['Press Release', 'Constituency News', 'Legislative Update', 'Speech', 'Event']),
  date: z.string().trim().min(4).max(40),
  imageUrl: z.string().trim().max(1000).optional().default('/official_logo.png'),
  videoUrl: z.string().trim().max(1000).optional(),
  showOnHomepage: z.boolean().optional(),
  author: z.string().trim().min(2).max(120),
  isFeatured: z.boolean().optional(),
  tags: z.array(z.string().trim().max(40)).max(20).optional().default([]),
});

export const ALLOWED_UPLOAD_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
] as const;

export type AllowedUploadMime = (typeof ALLOWED_UPLOAD_MIME_TYPES)[number];

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB decoded binary limit

const normalizedUploadMime = z.preprocess(
  (v) => (typeof v === 'string' && v.trim().toLowerCase() === 'image/jpg' ? 'image/jpeg' : typeof v === 'string' ? v.trim().toLowerCase() : v),
  z.enum(ALLOWED_UPLOAD_MIME_TYPES)
);

export const uploadRequestSchema = z.object({
  fileName: z.string().trim().min(1).max(160),
  mimeType: normalizedUploadMime,
  dataBase64: z.string().min(8).max(7_500_000),
  visibility: z.enum(['public', 'private']).optional().default('private'),
  category: z.string().trim().max(64).optional().default('general'),
});

export function verifyMagicBytes(buffer: Buffer, mimeType: AllowedUploadMime): boolean {
  if (!buffer || buffer.length < 4) return false;
  switch (mimeType) {
    case 'image/jpeg':
      return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    case 'image/png':
      return (
        buffer.length >= 8 &&
        buffer[0] === 0x89 &&
        buffer[1] === 0x50 &&
        buffer[2] === 0x4e &&
        buffer[3] === 0x47 &&
        buffer[4] === 0x0d &&
        buffer[5] === 0x0a &&
        buffer[6] === 0x1a &&
        buffer[7] === 0x0a
      );
    case 'image/webp':
      return (
        buffer.length >= 12 &&
        buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
        buffer.subarray(8, 12).toString('ascii') === 'WEBP'
      );
    case 'application/pdf': {
      const head = buffer.subarray(0, Math.min(16, buffer.length)).toString('ascii');
      return head.includes('%PDF-');
    }
    default:
      return false;
  }
}

export function sanitizeFileName(raw: string): string {
  const base = raw.split(/[\\/]/).pop() || 'upload';
  const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/\.{2,}/g, '.');
  return cleaned.slice(0, 120) || 'upload';
}

export function formatZodError(err: z.ZodError): string {
  return err.issues.map((issue) => issue.message).slice(0, 3).join(' ');
}

// ==================== ELECTION & AGENT VALIDATION SCHEMAS ====================

export const agentLoginSchema = z.object({
  identifier: z.string().trim().min(2, 'Agent token, PU code, or phone is required.').max(140),
  password: z.string().trim().min(3, 'Agent password is required.').max(128),
});

export const agentSelfRegisterSchema = z.object({
  fullName: z.string().trim().min(2, 'Full name is required.').max(120),
  gender: z.enum(['Male', 'Female', 'Other']).optional().default('Male'),
  phone: z.string().trim().regex(phoneRegex, 'Please enter a valid contact phone number.'),
  email: z.string().trim().email('Valid email required.').max(120).optional().or(z.literal('')),
  localGovernment: z.string().trim().min(2).max(120),
  ward: z.string().trim().min(2).max(120),
  pollingUnitName: z.string().trim().min(2).max(160),
  pollingUnitCode: z.string().trim().max(40).optional().default('01/05/00/000'),
  partyName: z.string().trim().max(40).optional().default('APC'),
  designation: z.string().trim().max(80).optional().default('Polling Unit Agent'),
  password: z.string().trim().min(6, 'Password must be at least 6 characters.').max(128),
  residentialAddress: cleanText(300).optional().default(''),
});

export const adminCreateAgentSchema = z.object({
  localGovernment: z.string().trim().min(2).max(120),
  ward: z.string().trim().min(2).max(120),
  pollingUnitName: z.string().trim().min(2).max(160),
  pollingUnitCode: z.string().trim().max(40).optional().default('01/05/00/000'),
  agentName: z.string().trim().min(2).max(120),
  phone: z.string().trim().max(32).optional().default('+234 803 000 0000'),
  password: z.string().trim().max(128).optional().default(''),
  partyName: z.string().trim().max(40).optional().default('APC'),
  designation: z.string().trim().max(80).optional().default('Polling Unit Agent'),
});

export const agentIdEnrollmentSchema = z.object({
  fullName: z.string().trim().min(2, 'Full name is required.').max(120),
  gender: z.enum(['Male', 'Female', 'Other']),
  phone: z.string().trim().regex(phoneRegex, 'Please provide a valid phone number.'),
  dateOfBirth: cleanText(40).optional().default(''),
  email: z.string().trim().email().max(120).optional().or(z.literal('')),
  nin: cleanText(32).optional().default(''),
  votersCardNumber: cleanText(40).optional().default(''),
  partyName: z.string().trim().min(1).max(40).default('APC'),
  designation: z.string().trim().min(2).max(80).default('Polling Unit Agent'),
  residentialAddress: z.string().trim().min(3, 'Residential address is required.').max(300),
  emergencyContact: cleanText(120).optional().default(''),
  passportPhotoUrl: z.string().trim().min(5, 'Passport photograph is required.').max(2_500_000),
});

export const electionReportSubmitSchema = z.object({
  electionId: z.string().trim().max(128).optional().default('elec-2026-yabo-shagari'),
  totalRegisteredVoters: z.coerce.number().int().min(1).max(50000),
  totalAccreditedVoters: z.coerce.number().int().min(0).max(50000),
  totalValidVotes: z.coerce.number().int().min(0).max(50000),
  rejectedVotes: z.coerce.number().int().min(0).max(50000).optional().default(0),
  danmajeVotes: z.coerce.number().int().min(0).max(50000),
  danmajePartyName: z.string().trim().max(40).optional().default('APC'),
  opponentVotes: z.coerce.number().int().min(0).max(50000),
  opponentPartyName: z.string().trim().max(40).optional().default('PDP'),
  otherPartyVotes: z.coerce.number().int().min(0).max(50000).optional().default(0),
  otherPartyName: z.string().trim().max(120).optional().default('Other Parties'),
  notes: cleanText(2000).optional().default(''),
  inquiryDetails: cleanText(2000).optional().default(''),
});

const normalizedImageMime = z.preprocess(
  (v) => (typeof v === 'string' && v.trim().toLowerCase() === 'image/jpg' ? 'image/jpeg' : typeof v === 'string' ? v.trim().toLowerCase() : v),
  z.enum(['image/jpeg', 'image/png', 'image/webp'])
);

export const ec8aUploadSchema = z.object({
  fileName: z.string().trim().min(1).max(160),
  mimeType: normalizedImageMime,
  dataBase64: z.string().min(16).max(7_500_000),
  reportId: z.string().trim().max(128).optional(),
  storagePath: cleanText(300).optional(),
  cloudDownloadUrl: cleanText(500).optional(),
});

export const agentIncidentSchema = z.object({
  category: z.string().trim().min(2).max(80),
  severity: z.enum(['Low', 'Medium', 'High', 'Critical']),
  description: z.string().trim().min(5, 'Incident description must be at least 5 characters.').max(4000),
});

export const adminReviewDecisionSchema = z.object({
  status: z.string().trim().min(2).max(40).optional(),
  notes: cleanText(2000).optional().default(''),
  response: cleanText(2000).optional().default(''),
});

// ==================== TOWN HALL, MEDIA & ADMIN CMS UPDATE SCHEMAS ====================

export const townHallTopicCreateSchema = optionalHoneypot.extend({
  title: z.string().trim().min(4, 'Proposal title must be at least 4 characters.').max(200),
  category: z.enum([
    'Water & Infrastructure',
    'Youth Empowerment',
    'Education',
    'Healthcare',
    'Agriculture',
    'Infrastructure',
  ]),
  description: z.string().trim().min(10, 'Description must be at least 10 characters.').max(3000),
  author: z.string().trim().min(2, 'Your full name is required.').max(120),
});

export const townHallCommentSchema = optionalHoneypot.extend({
  author: z.string().trim().min(2, 'Your name is required.').max(120),
  text: z.string().trim().min(2, 'Comment cannot be empty.').max(1500),
});

export const townHallStatusSchema = z.object({
  status: z.enum(['Open', 'Under Review', 'Scheduled for Debate']),
});

export const mediaLikeSchema = z.object({
  action: z.enum(['like', 'unlike']).default('like'),
});

export const mediaCommentSchema = optionalHoneypot.extend({
  author: z.string().trim().min(1).max(120).optional().default('Constituent Observer'),
  ward: cleanText(120).optional().default('Yabo / Shagari'),
  text: z.string().trim().min(2, 'Comment cannot be empty.').max(1500),
});

export const legislativeSchema = z.object({
  title: z.string().trim().min(2).max(240),
  category: z.enum(['Bill', 'Motion', 'Committee', 'Parliamentary Question', 'Petition']),
  status: z.enum(['Introduced', 'Pending', 'Passed', 'Assented', 'Withdrawn']),
  date: z.string().trim().min(4).max(40),
  description: z.string().trim().min(5).max(5000),
  documentUrl: cleanText(1000).optional(),
  source: cleanText(240).optional(),
  coSponsors: z.array(cleanText(120)).max(30).optional(),
});

export const programSchema = z.object({
  title: z.string().trim().min(2).max(240),
  category: z.enum([
    'Skills Acquisition',
    'Youth Development',
    'Women Empowerment',
    'Educational Support',
    'Small Business Grant',
    'Agricultural Support',
  ]),
  eligibility: z.string().trim().min(2).max(1000),
  targetBeneficiaries: z.string().trim().min(2).max(500),
  startDate: cleanText(40),
  deadline: cleanText(40),
  status: z.enum(['Active', 'Upcoming', 'Closed']),
  isPublished: z.boolean().optional(),
  imageUrl: cleanText(1000).optional(),
  description: z.string().trim().min(5).max(5000),
  requirements: z.array(cleanText(300)).max(25).optional().default([]),
  slotsAvailable: z.coerce.number().int().min(0).max(100000).optional(),
  requiredDocs: z.array(cleanText(200)).max(20).optional(),
  stages: z.array(cleanText(120)).max(20).optional(),
  grantPackage: cleanText(200).optional(),
  requirePassportPhoto: z.boolean().optional(),
  submissionInstructions: cleanText(2000).optional(),
});

export const gallerySchema = z.object({
  title: z.string().trim().min(2).max(240),
  type: z.enum(['photo', 'video']).optional(),
  category: z.enum([
    'Projects',
    'Constituency Visits',
    'National Assembly',
    'Empowerment',
    'Town Halls',
    'Interviews & Debates',
  ]),
  imageUrl: z.string().trim().min(1).max(1000),
  videoUrl: cleanText(1000).optional(),
  showOnHomepage: z.boolean().optional(),
  youtubeTitle: cleanText(240).optional(),
  date: cleanText(40),
  description: z.string().trim().min(2).max(3000),
});

export const projectUpdateSchema = projectSchema.partial();
export const legislativeUpdateSchema = legislativeSchema.partial();
export const programUpdateSchema = programSchema.partial();
export const newsUpdateSchema = newsSchema.partial();
export const galleryUpdateSchema = gallerySchema.partial();

export const contactUpdateSchema = z.object({
  status: z.enum(['Unread', 'In Progress', 'Resolved']).optional(),
  category: z
    .enum(['General Inquiry', 'Project Support', 'Community Issue', 'Empowerment Inquiry', 'Media Request'])
    .optional(),
  message: cleanText(4000).optional(),
});

export const applicationAdminUpdateSchema = z.object({
  status: z
    .enum([
      'SUBMITTED',
      'INITIAL REVIEW',
      'DOCUMENT VERIFICATION',
      'ELIGIBILITY ASSESSMENT',
      'FINAL REVIEW',
      'APPROVED',
      'REJECTED',
      'WAITLISTED',
      'Pending',
      'Reviewing',
      'Declined',
    ])
    .optional(),
  currentStage: cleanText(60).optional(),
  notes: cleanText(2000).optional(),
  publicFeedback: cleanText(2000).optional(),
  verifiedBy: cleanText(120).optional(),
  awardGrantPackage: cleanText(200).optional(),
  timeline: z.array(z.any()).max(30).optional(),
});

export const applicationDraftSchema = z.object({
  draftKey: z.string().trim().regex(/^[a-zA-Z0-9_-]{4,64}$/).optional(),
  programId: cleanText(100).optional().default(''),
  step: z.coerce.number().int().min(1).max(10).optional().default(1),
  data: z.record(z.string(), z.unknown()),
});


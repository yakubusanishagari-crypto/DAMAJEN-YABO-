import {
  SupabaseOperationError,
  assertSupabaseServiceRoleReady,
  getSupabaseEnvConfig,
  isSupabaseAdminConfigured,
  isSupabaseConfigured,
  isTransientSupabaseError,
  recordPersistenceError,
  runWithSupabaseReadLimit,
  supabaseAdminDeleteAuthUser,
  supabaseDeleteEq,
  supabaseDeleteIn,
  supabaseInsertIfMissing,
  supabaseInsertStrict,
  supabasePatchEq,
  supabaseRestRequest,
  supabaseRpc,
  supabaseRpcDetailed,
  supabaseSelectAll,
  supabaseUpsert,
} from './supabaseClient.ts';
import type {
  ContactSubmission,
  EmpowermentProgram,
  GalleryItem,
  LegislativeRecord,
  MediaEngagementItem,
  NewsArticle,
  ProgramApplication,
  Project,
  TownHallTopic,
} from '../src/types.ts';
import type { Translations } from '../src/utils/i18n.ts';
import type { AuthAuditLog, BlockedIpRecord, StoredAdminUser } from './auth.ts';
import type {
  AgentAssignmentRecord,
  AgentIdCardRecord,
  CandidateRecord,
  CandidateVoteScoreRecord,
  Ec8aDocumentRecord,
  ElectionAuditEntry,
  ElectionDatabaseState,
  ElectionRecord,
  LgaRecord,
  NotificationRecord,
  PoliticalPartyRecord,
  PollingUnitRecord,
  StoredAgentRecord,
  VerificationRecordEntry,
  WardRecord,
} from './election.ts';
import {
  normalizeAgentStatusStrict,
  normalizeCardVerificationStatusStrict,
  normalizeIdCardStatusStrict,
} from './validation.ts';

// ==================== SAFE DATE & CONSTRAINT COERCION ====================

export function coerceIsoTimestamp(val?: string | number | null, fallbackNow = false): string | null {
  if (typeof val === 'number' && Number.isFinite(val)) {
    return new Date(val).toISOString();
  }
  if (typeof val === 'string' && val.trim()) {
    const ms = Date.parse(val.trim());
    if (Number.isFinite(ms)) {
      return new Date(ms).toISOString();
    }
  }
  return fallbackNow ? new Date().toISOString() : null;
}

export function coerceIsoDate(val?: string | null, offsetDaysIfMissing = 0): string {
  if (typeof val === 'string' && val.trim()) {
    const trimmed = val.trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
      return trimmed.slice(0, 10);
    }
    const ms = Date.parse(trimmed);
    if (Number.isFinite(ms)) {
      return new Date(ms).toISOString().slice(0, 10);
    }
  }
  return new Date(Date.now() + offsetDaysIfMissing * 86400000).toISOString().slice(0, 10);
}

function cleanText(val: unknown, fallback = ''): string {
  return typeof val === 'string' ? val : val == null ? fallback : String(val);
}

function nullableText(val: unknown): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeDevice(val: unknown): 'Desktop' | 'Mobile' | 'Tablet' {
  if (val === 'Mobile' || val === 'Tablet') return val;
  return 'Desktop';
}

// ==================== DATABASE ROW SHAPES & MAPPERS ====================

export interface PortalStatsPayload {
  projectsCount: string;
  billsCount: string;
  citizensCount: string;
  wardsCount: string;
}

export interface AnalyticsStateShape {
  baselineDate: string;
  totalPageViews: number;
  totalVisits: number;
  uniqueVisitors: string[];
  topPages: Record<string, { path: string; title: string; views: number; lastVisited: string }>;
  deviceCategories: { desktop: number; mobile: number; tablet: number };
  trafficSources: Record<string, number>;
  dailyVisits: Record<string, { views: number; visits: number; date: string }>;
  recentActivity: Array<{
    id: string;
    path: string;
    title: string;
    timestamp: string;
    device: 'Desktop' | 'Mobile' | 'Tablet';
    source: string;
    visitorIdShort: string;
  }>;
}

export interface HydratedPortalState {
  seeded: boolean;
  stats?: PortalStatsPayload;
  translations?: Partial<Translations>;
  analytics?: AnalyticsStateShape;
  projects: Project[];
  legislative: LegislativeRecord[];
  programs: EmpowermentProgram[];
  news: NewsArticle[];
  gallery: GalleryItem[];
  contacts: ContactSubmission[];
  applications: ProgramApplication[];
  petitions: ProgramApplication[];
  applicationDrafts: Record<string, { draftKey: string; programId: string; step: number; data: Record<string, unknown>; savedAt: string }>;
  townHallTopics: TownHallTopic[];
  mediaEngagement: Record<string, MediaEngagementItem>;
  failedTables?: string[];
  failedDetails?: string[];
}

export interface HydratedAuthState {
  users: StoredAdminUser[];
  auditLogs: AuthAuditLog[];
  blockedIps: BlockedIpRecord[];
  bootstrapClaimed: boolean;
  emergencyLockdown: boolean;
  revokedSessionIds?: string[];
  failedTables?: string[];
  failedDetails?: string[];
}

export function isSupabaseDbReady(): boolean {
  return isSupabaseAdminConfigured();
}

export function mapProjectToRow(p: Project): Record<string, unknown> {
  return {
    id: p.id,
    title: cleanText(p.title, 'Untitled Project'),
    category: cleanText(p.category, 'Infrastructure'),
    location: cleanText(p.location, 'Yabo / Shagari'),
    status: (['Proposed', 'Ongoing', 'Completed', 'Suspended'] as const).includes(p.status as Project['status'])
      ? p.status
      : 'Ongoing',
    description: cleanText(p.description),
    start_date: cleanText(p.startDate),
    completion_date: nullableText(p.completionDate),
    budget_notes: nullableText(p.budgetNotes),
    expenditure: nullableText(p.expenditure),
    year: nullableText(p.year),
    currency: nullableText(p.currency) || 'NGN',
    contractor: nullableText(p.contractor),
    images: Array.isArray(p.images) ? p.images : [],
    updates: Array.isArray(p.updates) ? p.updates : [],
    published_date: cleanText(p.date || p.startDate),
    is_featured: Boolean(p.isFeatured),
  };
}

export function mapRowToProject(r: Record<string, unknown>): Project {
  return {
    id: cleanText(r.id),
    title: cleanText(r.title),
    category: cleanText(r.category, 'Roads & Infrastructure') as Project['category'],
    location: cleanText(r.location),
    status: (cleanText(r.status, 'Ongoing') as Project['status']),
    description: cleanText(r.description),
    startDate: cleanText(r.start_date),
    ...(r.completion_date ? { completionDate: cleanText(r.completion_date) } : {}),
    ...(r.budget_notes ? { budgetNotes: cleanText(r.budget_notes) } : {}),
    ...(r.expenditure ? { expenditure: cleanText(r.expenditure) } : {}),
    ...(r.year ? { year: cleanText(r.year) } : {}),
    ...(r.currency ? { currency: cleanText(r.currency) } : {}),
    ...(r.contractor ? { contractor: cleanText(r.contractor) } : {}),
    images: Array.isArray(r.images) ? (r.images as string[]) : [],
    updates: Array.isArray(r.updates) ? (r.updates as Project['updates']) : [],
    date: cleanText(r.published_date || r.start_date),
    isFeatured: Boolean(r.is_featured),
  };
}

export function mapLegislativeToRow(l: LegislativeRecord): Record<string, unknown> {
  const validCat = (['Bill', 'Motion', 'Committee', 'Parliamentary Question', 'Petition'] as const).includes(l.category as LegislativeRecord['category'])
    ? l.category
    : 'Bill';
  const validStatus = (['Introduced', 'Pending', 'Passed', 'Assented', 'Withdrawn'] as const).includes(l.status as LegislativeRecord['status'])
    ? l.status
    : 'Pending';
  return {
    id: l.id,
    title: cleanText(l.title, 'Legislative Record'),
    category: validCat,
    status: validStatus,
    published_date: cleanText(l.date),
    description: cleanText(l.description),
    document_url: nullableText(l.documentUrl),
    source: nullableText(l.source),
    co_sponsors: Array.isArray(l.coSponsors) ? l.coSponsors : [],
  };
}

export function mapRowToLegislative(r: Record<string, unknown>): LegislativeRecord {
  return {
    id: cleanText(r.id),
    title: cleanText(r.title),
    category: cleanText(r.category, 'Bill') as LegislativeRecord['category'],
    status: cleanText(r.status, 'Pending') as LegislativeRecord['status'],
    date: cleanText(r.published_date),
    description: cleanText(r.description),
    ...(r.document_url ? { documentUrl: cleanText(r.document_url) } : {}),
    ...(r.source ? { source: cleanText(r.source) } : {}),
    ...(Array.isArray(r.co_sponsors) ? { coSponsors: r.co_sponsors as string[] } : {}),
  };
}

export function mapProgramToRow(p: EmpowermentProgram): Record<string, unknown> {
  const validStatus = (['Active', 'Upcoming', 'Closed'] as const).includes(p.status) ? p.status : 'Active';
  return {
    id: p.id,
    title: cleanText(p.title, 'Empowerment Program'),
    category: cleanText(p.category, 'Grants'),
    eligibility: cleanText(p.eligibility),
    target_beneficiaries: cleanText(p.targetBeneficiaries),
    start_date: cleanText(p.startDate),
    deadline: cleanText(p.deadline),
    status: validStatus,
    is_published: p.isPublished !== false,
    image_url: nullableText(p.imageUrl),
    description: cleanText(p.description),
    requirements: Array.isArray(p.requirements) ? p.requirements : [],
    slots_available: typeof p.slotsAvailable === 'number' && p.slotsAvailable >= 0 ? p.slotsAvailable : null,
    required_docs: Array.isArray(p.requiredDocs) ? p.requiredDocs : [],
    stages: Array.isArray(p.stages) ? p.stages : [],
    grant_package: nullableText(p.grantPackage),
    require_passport_photo: Boolean(p.requirePassportPhoto),
    submission_instructions: nullableText(p.submissionInstructions),
  };
}

export function mapRowToProgram(r: Record<string, unknown>): EmpowermentProgram {
  return {
    id: cleanText(r.id),
    title: cleanText(r.title),
    category: cleanText(r.category, 'Skills Acquisition') as EmpowermentProgram['category'],
    eligibility: cleanText(r.eligibility),
    targetBeneficiaries: cleanText(r.target_beneficiaries),
    startDate: cleanText(r.start_date),
    deadline: cleanText(r.deadline),
    status: cleanText(r.status, 'Active') as EmpowermentProgram['status'],
    isPublished: r.is_published !== false,
    ...(r.image_url ? { imageUrl: cleanText(r.image_url) } : {}),
    description: cleanText(r.description),
    requirements: Array.isArray(r.requirements) ? (r.requirements as string[]) : [],
    ...(typeof r.slots_available === 'number' ? { slotsAvailable: r.slots_available } : {}),
    ...(Array.isArray(r.required_docs) ? { requiredDocs: r.required_docs as string[] } : {}),
    ...(Array.isArray(r.stages) ? { stages: r.stages as string[] } : {}),
    ...(r.grant_package ? { grantPackage: cleanText(r.grant_package) } : {}),
    ...(typeof r.require_passport_photo === 'boolean' ? { requirePassportPhoto: r.require_passport_photo } : {}),
    ...(r.submission_instructions ? { submissionInstructions: cleanText(r.submission_instructions) } : {}),
  };
}

export function mapNewsToRow(n: NewsArticle): Record<string, unknown> {
  return {
    id: n.id,
    title: cleanText(n.title, 'News Update'),
    excerpt: cleanText(n.excerpt),
    content: cleanText(n.content),
    category: cleanText(n.category, 'Constituency News'),
    published_date: cleanText(n.date),
    image_url: cleanText(n.imageUrl),
    video_url: nullableText(n.videoUrl),
    show_on_homepage: n.showOnHomepage !== false,
    author: cleanText(n.author, 'Media Office'),
    is_featured: Boolean(n.isFeatured),
    tags: Array.isArray(n.tags) ? n.tags : [],
  };
}

export function mapRowToNews(r: Record<string, unknown>): NewsArticle {
  return {
    id: cleanText(r.id),
    title: cleanText(r.title),
    excerpt: cleanText(r.excerpt),
    content: cleanText(r.content),
    category: cleanText(r.category, 'Constituency News') as NewsArticle['category'],
    date: cleanText(r.published_date),
    imageUrl: cleanText(r.image_url),
    ...(r.video_url ? { videoUrl: cleanText(r.video_url) } : {}),
    showOnHomepage: r.show_on_homepage !== false,
    author: cleanText(r.author, 'Media Office'),
    isFeatured: Boolean(r.is_featured),
    tags: Array.isArray(r.tags) ? (r.tags as string[]) : [],
  };
}

export function mapGalleryToRow(g: GalleryItem): Record<string, unknown> {
  return {
    id: g.id,
    title: cleanText(g.title, 'Media Item'),
    media_type: g.type === 'video' ? 'video' : 'photo',
    category: cleanText(g.category, 'Projects'),
    image_url: cleanText(g.imageUrl),
    video_url: nullableText(g.videoUrl),
    show_on_homepage: g.showOnHomepage !== false,
    youtube_title: nullableText(g.youtubeTitle),
    published_date: cleanText(g.date),
    description: cleanText(g.description),
  };
}

export function mapRowToGallery(r: Record<string, unknown>): GalleryItem {
  return {
    id: cleanText(r.id),
    title: cleanText(r.title),
    type: r.media_type === 'video' ? 'video' : 'photo',
    category: cleanText(r.category, 'Projects') as GalleryItem['category'],
    imageUrl: cleanText(r.image_url),
    ...(r.video_url ? { videoUrl: cleanText(r.video_url) } : {}),
    showOnHomepage: r.show_on_homepage !== false,
    ...(r.youtube_title ? { youtubeTitle: cleanText(r.youtube_title) } : {}),
    date: cleanText(r.published_date),
    description: cleanText(r.description),
  };
}

export function mapContactToRow(c: ContactSubmission): Record<string, unknown> {
  const validStatus = (['Unread', 'In Progress', 'Resolved'] as const).includes(c.status) ? c.status : 'Unread';
  return {
    id: c.id,
    name: cleanText(c.name, 'Constituent'),
    email: cleanText(c.email),
    phone: cleanText(c.phone),
    category: cleanText(c.category, 'General Inquiry'),
    message: cleanText(c.message, 'Constituent enquiry'),
    submitted_date: cleanText(c.date),
    status: validStatus,
  };
}

export function mapRowToContact(r: Record<string, unknown>): ContactSubmission {
  return {
    id: cleanText(r.id),
    name: cleanText(r.name),
    email: cleanText(r.email),
    phone: cleanText(r.phone),
    category: cleanText(r.category, 'General Inquiry') as ContactSubmission['category'],
    message: cleanText(r.message),
    date: cleanText(r.submitted_date),
    status: cleanText(r.status, 'Unread') as ContactSubmission['status'],
  };
}

export function mapApplicationToRow(
  a: ProgramApplication,
  knownProgramIds?: Set<string>
): Record<string, unknown> {
  const rawProgId = nullableText(a.programId);
  const safeProgId = rawProgId && (!knownProgramIds || knownProgramIds.has(rawProgId)) ? rawProgId : null;
  return {
    id: a.id,
    reference_number: cleanText(a.referenceNumber || `DAN-EMP-${a.id}`),
    program_id: safeProgId,
    program_title: cleanText(a.programTitle, 'Empowerment Program'),
    program_category: nullableText(a.programCategory),
    applicant_name: cleanText(a.applicantName, 'Applicant'),
    gender: nullableText(a.gender),
    dob: nullableText(a.dob),
    nin: nullableText(a.nin),
    email: cleanText(a.email),
    phone: cleanText(a.phone, 'N/A'),
    alt_phone: nullableText(a.altPhone),
    lga: nullableText(a.lga),
    ward_or_town: cleanText(a.wardOrTown),
    residential_address: nullableText(a.residentialAddress),
    passport_photo_url: nullableText(a.passportPhoto),
    award_grant_package: nullableText(a.awardGrantPackage),
    highest_education: nullableText(a.highestEducation),
    institution_name: nullableText(a.institutionName),
    course_of_study: nullableText(a.courseOfStudy),
    graduation_year: nullableText(a.graduationYear),
    employment_status: nullableText(a.employmentStatus),
    monthly_income: nullableText(a.monthlyIncome),
    qualifications: cleanText(a.qualifications),
    statement: cleanText(a.statement),
    target_grant_use: nullableText(a.targetGrantUse),
    has_received_previous_support: nullableText(a.hasReceivedPreviousSupport),
    previous_support_details: nullableText(a.previousSupportDetails),
    bank_name: nullableText(a.bankName),
    account_number: nullableText(a.accountNumber),
    account_name: nullableText(a.accountName),
    documents: Array.isArray(a.documents) ? a.documents : [],
    submitted_date: cleanText(a.date),
    submission_time: nullableText(a.submissionTime),
    status: cleanText(a.status, 'SUBMITTED'),
    current_stage: nullableText(a.currentStage) || cleanText(a.status, 'SUBMITTED'),
    timeline: Array.isArray(a.timeline) ? a.timeline : [],
    public_feedback: nullableText(a.publicFeedback),
    notes: nullableText(a.notes),
    verified_by: nullableText(a.verifiedBy),
  };
}

export function mapRowToApplication(r: Record<string, unknown>): ProgramApplication {
  return {
    id: cleanText(r.id),
    referenceNumber: cleanText(r.reference_number),
    programId: cleanText(r.program_id),
    programTitle: cleanText(r.program_title),
    ...(r.program_category ? { programCategory: cleanText(r.program_category) } : {}),
    applicantName: cleanText(r.applicant_name),
    ...(r.gender ? { gender: cleanText(r.gender) as ProgramApplication['gender'] } : {}),
    ...(r.dob ? { dob: cleanText(r.dob) } : {}),
    ...(r.nin ? { nin: cleanText(r.nin) } : {}),
    email: cleanText(r.email),
    phone: cleanText(r.phone),
    ...(r.alt_phone ? { altPhone: cleanText(r.alt_phone) } : {}),
    ...(r.lga ? { lga: cleanText(r.lga) as ProgramApplication['lga'] } : {}),
    wardOrTown: cleanText(r.ward_or_town),
    ...(r.residential_address ? { residentialAddress: cleanText(r.residential_address) } : {}),
    ...(r.passport_photo_url ? { passportPhoto: cleanText(r.passport_photo_url) } : {}),
    ...(r.award_grant_package ? { awardGrantPackage: cleanText(r.award_grant_package) } : {}),
    ...(r.highest_education ? { highestEducation: cleanText(r.highest_education) } : {}),
    ...(r.institution_name ? { institutionName: cleanText(r.institution_name) } : {}),
    ...(r.course_of_study ? { courseOfStudy: cleanText(r.course_of_study) } : {}),
    ...(r.graduation_year ? { graduationYear: cleanText(r.graduation_year) } : {}),
    ...(r.employment_status ? { employmentStatus: cleanText(r.employment_status) } : {}),
    ...(r.monthly_income ? { monthlyIncome: cleanText(r.monthly_income) } : {}),
    qualifications: cleanText(r.qualifications),
    statement: cleanText(r.statement),
    ...(r.target_grant_use ? { targetGrantUse: cleanText(r.target_grant_use) } : {}),
    ...(r.has_received_previous_support
      ? { hasReceivedPreviousSupport: cleanText(r.has_received_previous_support) as ProgramApplication['hasReceivedPreviousSupport'] }
      : {}),
    ...(r.previous_support_details ? { previousSupportDetails: cleanText(r.previous_support_details) } : {}),
    ...(r.bank_name ? { bankName: cleanText(r.bank_name) } : {}),
    ...(r.account_number ? { accountNumber: cleanText(r.account_number) } : {}),
    ...(r.account_name ? { accountName: cleanText(r.account_name) } : {}),
    ...(Array.isArray(r.documents) ? { documents: r.documents as ProgramApplication['documents'] } : {}),
    date: cleanText(r.submitted_date),
    ...(r.submission_time ? { submissionTime: cleanText(r.submission_time) } : {}),
    status: cleanText(r.status, 'SUBMITTED') as ProgramApplication['status'],
    ...(r.current_stage ? { currentStage: cleanText(r.current_stage) as ProgramApplication['currentStage'] } : {}),
    ...(Array.isArray(r.timeline) ? { timeline: r.timeline as ProgramApplication['timeline'] } : {}),
    ...(r.public_feedback ? { publicFeedback: cleanText(r.public_feedback) } : {}),
    ...(r.notes ? { notes: cleanText(r.notes) } : {}),
    ...(r.verified_by ? { verifiedBy: cleanText(r.verified_by) } : {}),
  };
}

export function mapPetitionToRow(p: ProgramApplication): Record<string, unknown> {
  return {
    id: p.id,
    reference_number: cleanText(p.referenceNumber || `DAN-PET-${p.id}`),
    program_title: cleanText(p.programTitle, 'Constituency Petition'),
    program_category: nullableText(p.programCategory) || 'Constituency Petition',
    applicant_name: cleanText(p.applicantName, 'Petitioner'),
    email: cleanText(p.email),
    phone: cleanText(p.phone, 'N/A'),
    lga: nullableText(p.lga),
    ward_or_town: cleanText(p.wardOrTown),
    qualifications: nullableText(p.qualifications) || 'Community Request',
    statement: cleanText(p.statement),
    submitted_date: cleanText(p.date),
    submission_time: nullableText(p.submissionTime),
    status: cleanText(p.status, 'SUBMITTED'),
    current_stage: nullableText(p.currentStage) || cleanText(p.status, 'SUBMITTED'),
    timeline: Array.isArray(p.timeline) ? p.timeline : [],
    public_feedback: nullableText(p.publicFeedback),
    notes: nullableText(p.notes),
    verified_by: nullableText(p.verifiedBy),
  };
}

export function mapRowToPetition(r: Record<string, unknown>): ProgramApplication {
  return {
    id: cleanText(r.id),
    referenceNumber: cleanText(r.reference_number),
    programId: 'prog-ticket-1',
    programTitle: cleanText(r.program_title),
    programCategory: cleanText(r.program_category, 'Constituency Petition'),
    applicantName: cleanText(r.applicant_name),
    email: cleanText(r.email),
    phone: cleanText(r.phone),
    ...(r.lga ? { lga: cleanText(r.lga) as ProgramApplication['lga'] } : {}),
    wardOrTown: cleanText(r.ward_or_town),
    qualifications: cleanText(r.qualifications, 'Community Request'),
    statement: cleanText(r.statement),
    date: cleanText(r.submitted_date),
    ...(r.submission_time ? { submissionTime: cleanText(r.submission_time) } : {}),
    status: cleanText(r.status, 'SUBMITTED') as ProgramApplication['status'],
    ...(r.current_stage ? { currentStage: cleanText(r.current_stage) as ProgramApplication['currentStage'] } : {}),
    ...(Array.isArray(r.timeline) ? { timeline: r.timeline as ProgramApplication['timeline'] } : {}),
    ...(r.public_feedback ? { publicFeedback: cleanText(r.public_feedback) } : {}),
    ...(r.notes ? { notes: cleanText(r.notes) } : {}),
    ...(r.verified_by ? { verifiedBy: cleanText(r.verified_by) } : {}),
  };
}

export function mapTopicToRow(t: TownHallTopic): Record<string, unknown> {
  const validStatus = (['Open', 'Under Review', 'Scheduled for Debate'] as const).includes(t.status) ? t.status : 'Open';
  return {
    id: t.id,
    title: cleanText(t.title, 'Community Topic'),
    category: cleanText(t.category, 'General'),
    description: cleanText(t.description),
    author: cleanText(t.author, 'Constituent'),
    topic_date: cleanText(t.date),
    votes: Math.max(0, Number(t.votes || 0)),
    comments_count: Math.max(0, Number(t.commentsCount ?? (Array.isArray(t.comments) ? t.comments.length : 0))),
    status: validStatus,
  };
}

export function mapAdminUserToRow(u: StoredAdminUser): Record<string, unknown> {
  return {
    id: u.id,
    email: u.email.trim().toLowerCase(),
    full_name: cleanText(u.name, u.email),
    admin_role: u.role,
    status: u.status === 'Inactive' ? 'Inactive' : 'Active',
    permissions: cleanText(u.permissions),
    must_change_password: Boolean(u.mustChangePassword),
    failed_attempts: Math.max(0, Number(u.failedAttempts || 0)),
    locked_until: coerceIsoTimestamp(u.lockedUntil, false),
    last_login_at: coerceIsoTimestamp(u.lastLoginAt, false),
    password_updated_at: coerceIsoTimestamp(u.passwordUpdatedAt, false),
    created_at: coerceIsoTimestamp(u.createdAt, true),
    password_hash: u.passwordHash || null,
    password_salt: u.salt || null,
    rotated_env_fingerprint: u.rotatedEnvFingerprint || null,
    recovery_code_hashes: Array.isArray(u.recoveryCodeHashes) ? u.recoveryCodeHashes : [],
    recovery_failed_attempts: Math.max(0, Number(u.recoveryFailedAttempts || 0)),
    recovery_locked_until: coerceIsoTimestamp(u.recoveryLockedUntil, false),
  };
}

export function mapRowToAdminUser(r: Record<string, unknown>): StoredAdminUser {
  return {
    id: cleanText(r.id),
    authUserId: r.auth_user_id ? cleanText(r.auth_user_id) : null,
    email: cleanText(r.email).toLowerCase(),
    name: cleanText(r.full_name, cleanText(r.email)),
    role: cleanText(r.admin_role, 'Content Manager') as StoredAdminUser['role'],
    status: r.status === 'Inactive' ? 'Inactive' : 'Active',
    permissions: cleanText(r.permissions),
    passwordHash: r.password_hash ? cleanText(r.password_hash) : null,
    salt: r.password_salt ? cleanText(r.password_salt) : null,
    mustChangePassword: Boolean(r.must_change_password),
    failedAttempts: Number(r.failed_attempts || 0),
    lockedUntil: r.locked_until ? Date.parse(String(r.locked_until)) || null : null,
    recoveryFailedAttempts: Number(r.recovery_failed_attempts || 0),
    recoveryLockedUntil: r.recovery_locked_until ? Date.parse(String(r.recovery_locked_until)) || null : null,
    lastLoginAt: r.last_login_at ? cleanText(r.last_login_at) : null,
    passwordUpdatedAt: r.password_updated_at ? cleanText(r.password_updated_at) : null,
    createdAt: cleanText(r.created_at, new Date().toISOString()),
    rotatedEnvFingerprint: r.rotated_env_fingerprint ? cleanText(r.rotated_env_fingerprint) : null,
    recoveryCodeHashes: Array.isArray(r.recovery_code_hashes)
      ? (r.recovery_code_hashes as StoredAdminUser['recoveryCodeHashes'])
      : [],
  };
}

export function mapAgentToRow(
  a: StoredAgentRecord,
  knownElectionIds?: Set<string>,
  knownTakenAuthEmails?: Set<string>
): Record<string, unknown> {
  const emailTrimmed = nullableText(a.email)?.toLowerCase() || null;
  const isDefaultAdminColliding = emailTrimmed === 'yakubusanishagari@gmail.com' && a.id !== 'ag-mxyk9nco';
  let authLoginEmail = a.authLoginEmail?.trim()?.toLowerCase() || '';
  if (!authLoginEmail) {
    if (emailTrimmed && !isDefaultAdminColliding && (!knownTakenAuthEmails || !knownTakenAuthEmails.has(emailTrimmed))) {
      authLoginEmail = emailTrimmed;
    } else {
      authLoginEmail = `${a.id}@agents.danmajeyabo.local`;
    }
  }
  const rawElecId = nullableText(a.electionId);
  const safeElecId = rawElecId && (!knownElectionIds || knownElectionIds.has(rawElecId)) ? rawElecId : null;

  const statusCheck = normalizeAgentStatusStrict(a.status);
  if (!statusCheck.ok) {
    throw new SupabaseOperationError({
      table: 'polling_unit_agents',
      operation: 'UPSERT',
      status: 400,
      code: 'INVALID_AGENT_STATUS',
      pgMessage: statusCheck.error,
    });
  }

  let validatedIdCardStatus = 'NOT_ENROLLED';
  if (a.idCardStatus !== undefined) {
    const idCardCheck = normalizeIdCardStatusStrict(a.idCardStatus);
    if (!idCardCheck.ok) {
      throw new SupabaseOperationError({
        table: 'polling_unit_agents',
        operation: 'UPSERT',
        status: 400,
        code: 'INVALID_ID_CARD_STATUS',
        pgMessage: idCardCheck.error,
      });
    }
    validatedIdCardStatus = idCardCheck.value;
  }

  const cleanLga = cleanText(a.localGovernment);
  const cleanWard = cleanText(a.ward || a.wardName);
  if (!cleanLga || !cleanWard) {
    throw new SupabaseOperationError({
      table: 'polling_unit_agents',
      operation: 'UPSERT',
      status: 400,
      code: 'INVALID_AGENT_LOCATION',
      pgMessage: `Agent "${a.id}" is missing required Local Government Area or Ward. Refusing to default location silently.`,
    });
  }

  const effectiveIsActive =
    a.isActive !== undefined
      ? Boolean(a.isActive)
      : !['DEACTIVATED', 'ARCHIVED', 'SUSPENDED', 'REVOKED', 'REJECTED'].includes(statusCheck.value);

  return {
    id: a.id,
    election_id: safeElecId,
    created_by_admin_id: null,
    agent_name: cleanText(a.agentName, 'Polling Unit Agent'),
    full_name: nullableText(a.fullName),
    username: nullableText(a.username)?.toLowerCase() || null,
    gender: a.gender === 'Male' || a.gender === 'Female' || a.gender === 'Other' ? a.gender : null,
    phone: cleanText(a.phone),
    email: emailTrimmed,
    auth_login_email: authLoginEmail,
    local_government: cleanLga,
    ward: cleanWard,
    polling_unit_name: cleanText(a.pollingUnitName, 'Polling Unit'),
    polling_unit_code: cleanText(a.pollingUnitCode),
    unique_token: cleanText(a.uniqueToken, a.id),
    party_name: cleanText(a.partyName, 'APC'),
    designation: cleanText(a.designation, 'Polling Unit Agent'),
    date_of_birth: nullableText(a.dateOfBirth),
    nin: nullableText(a.nin),
    voters_card_number: nullableText(a.votersCardNumber),
    residential_address: nullableText(a.residentialAddress),
    emergency_contact: nullableText(a.emergencyContact),
    passport_photo_url: nullableText(a.passportPhotoUrl),
    status: statusCheck.value,
    is_active: effectiveIsActive,
    deactivated_at: coerceIsoTimestamp(a.deactivatedAt, false),
    deactivated_by: nullableText(a.deactivatedBy),
    deactivation_reason: nullableText(a.deactivationReason),
    archived_at: coerceIsoTimestamp(a.archivedAt, false),
    archived_by: nullableText(a.archivedBy),
    archive_reason: nullableText(a.archiveReason),
    approval_notes: nullableText(a.approvalNotes),
    reviewed_by: nullableText(a.reviewedBy),
    reviewed_at: coerceIsoTimestamp(a.reviewedAt, false),
    id_card_status: validatedIdCardStatus,
    id_card_number: nullableText(a.idCardNumber),
    id_card_submitted_at: coerceIsoTimestamp(a.idCardSubmittedAt, false),
    id_card_reviewed_at: coerceIsoTimestamp(a.idCardReviewedAt, false),
    id_card_reviewed_by: nullableText(a.idCardReviewedBy),
    id_card_admin_notes: nullableText(a.idCardAdminNotes),
    is_used: Boolean(a.isUsed),
    activated_at: coerceIsoTimestamp(a.activatedAt, false),
    password_updated_at: coerceIsoTimestamp(a.passwordUpdatedAt, false),
    last_login_at: coerceIsoTimestamp(a.lastLoginAt, false),
    created_at: coerceIsoTimestamp(a.createdAt, true),
    password_hash: a.passwordHash || null,
    password_salt: a.passwordSalt || null,
    encrypted_password: a.encryptedPassword || null,
    auth_user_id: nullableText(a.ownerUid),
  };
}

export function mapRowToAgent(r: Record<string, unknown>): StoredAgentRecord {
  const tok = cleanText(r.unique_token);
  const wardStr = cleanText(r.ward);
  return {
    id: cleanText(r.id),
    ...(r.election_id ? { electionId: cleanText(r.election_id) } : {}),
    ...(r.auth_login_email ? { authLoginEmail: cleanText(r.auth_login_email) } : {}),
    agentName: cleanText(r.agent_name),
    ...(r.full_name ? { fullName: cleanText(r.full_name) } : {}),
    ...(r.username ? { username: cleanText(r.username).toLowerCase() } : {}),
    ...(r.gender ? { gender: cleanText(r.gender) as 'Male' | 'Female' | 'Other' } : {}),
    phone: cleanText(r.phone),
    ...(r.email ? { email: cleanText(r.email) } : {}),
    localGovernment: cleanText(r.local_government),
    ward: wardStr,
    wardName: wardStr,
    pollingUnitName: cleanText(r.polling_unit_name),
    pollingUnitCode: cleanText(r.polling_unit_code),
    uniqueToken: tok,
    token: tok,
    password: '',
    partyName: cleanText(r.party_name, 'APC'),
    designation: cleanText(r.designation, 'Polling Unit Agent'),
    ...(r.date_of_birth ? { dateOfBirth: cleanText(r.date_of_birth) } : {}),
    ...(r.nin ? { nin: cleanText(r.nin) } : {}),
    ...(r.voters_card_number ? { votersCardNumber: cleanText(r.voters_card_number) } : {}),
    ...(r.residential_address ? { residentialAddress: cleanText(r.residential_address) } : {}),
    ...(r.emergency_contact ? { emergencyContact: cleanText(r.emergency_contact) } : {}),
    ...(r.passport_photo_url ? { passportPhotoUrl: cleanText(r.passport_photo_url) } : {}),
    status: cleanText(r.status) as StoredAgentRecord['status'],
    ...(typeof r.is_active === 'boolean' ? { isActive: r.is_active } : {}),
    ...(r.deactivated_at ? { deactivatedAt: cleanText(r.deactivated_at) } : {}),
    ...(r.deactivated_by ? { deactivatedBy: cleanText(r.deactivated_by) } : {}),
    ...(r.deactivation_reason ? { deactivationReason: cleanText(r.deactivation_reason) } : {}),
    ...(r.archived_at ? { archivedAt: cleanText(r.archived_at) } : {}),
    ...(r.archived_by ? { archivedBy: cleanText(r.archived_by) } : {}),
    ...(r.archive_reason ? { archiveReason: cleanText(r.archive_reason) } : {}),
    ...(r.approval_notes ? { approvalNotes: cleanText(r.approval_notes) } : {}),
    ...(r.reviewed_by ? { reviewedBy: cleanText(r.reviewed_by) } : {}),
    ...(r.reviewed_at ? { reviewedAt: cleanText(r.reviewed_at) } : {}),
    idCardStatus: cleanText(r.id_card_status, 'NOT_ENROLLED') as StoredAgentRecord['idCardStatus'],
    ...(r.id_card_number ? { idCardNumber: cleanText(r.id_card_number) } : {}),
    ...(r.id_card_submitted_at ? { idCardSubmittedAt: cleanText(r.id_card_submitted_at) } : {}),
    ...(r.id_card_reviewed_at ? { idCardReviewedAt: cleanText(r.id_card_reviewed_at) } : {}),
    ...(r.id_card_reviewed_by ? { idCardReviewedBy: cleanText(r.id_card_reviewed_by) } : {}),
    ...(r.id_card_admin_notes ? { idCardAdminNotes: cleanText(r.id_card_admin_notes) } : {}),
    isUsed: Boolean(r.is_used),
    ...(r.activated_at ? { activatedAt: cleanText(r.activated_at) } : {}),
    ...(r.password_updated_at ? { passwordUpdatedAt: cleanText(r.password_updated_at) } : {}),
    ...(r.last_login_at ? { lastLoginAt: cleanText(r.last_login_at) } : {}),
    createdAt: cleanText(r.created_at, new Date().toISOString()),
    ...(r.updated_at ? { updatedAt: cleanText(r.updated_at) } : {}),
    ...(r.password_hash ? { passwordHash: cleanText(r.password_hash) } : {}),
    ...(r.password_salt ? { passwordSalt: cleanText(r.password_salt) } : {}),
    ...(r.encrypted_password ? { encryptedPassword: cleanText(r.encrypted_password) } : {}),
    ...(r.auth_user_id ? { ownerUid: cleanText(r.auth_user_id) } : {}),
  };
}

export function mapIdCardToRow(c: AgentIdCardRecord): Record<string, unknown> {
  const statusCheck = normalizeCardVerificationStatusStrict(c.verificationStatus);
  if (!statusCheck.ok) {
    throw new SupabaseOperationError({
      table: 'agent_id_cards',
      operation: 'UPSERT',
      status: 400,
      code: 'INVALID_ID_CARD_STATUS',
      pgMessage: statusCheck.error,
    });
  }
  const cleanLga = cleanText(c.localGovernment);
  const cleanWard = cleanText(c.ward);
  if (!cleanLga || !cleanWard) {
    throw new SupabaseOperationError({
      table: 'agent_id_cards',
      operation: 'UPSERT',
      status: 400,
      code: 'INVALID_ID_CARD_LOCATION',
      pgMessage: `ID Card "${c.id}" is missing required Local Government Area or Ward. Refusing to default location silently.`,
    });
  }
  return {
    id: c.id,
    agent_id: c.agentId,
    card_number: c.cardNumber,
    full_name: cleanText(c.fullName, 'Agent'),
    gender: cleanText(c.gender, 'Male'),
    phone: cleanText(c.phone),
    party_name: cleanText(c.partyName, 'APC'),
    designation: cleanText(c.designation, 'Polling Unit Agent'),
    local_government: cleanLga,
    ward: cleanWard,
    polling_unit_name: cleanText(c.pollingUnitName, 'Polling Unit'),
    polling_unit_code: cleanText(c.pollingUnitCode),
    passport_photo_url: cleanText(c.passportPhotoUrl),
    verification_status: statusCheck.value,
    issue_date: coerceIsoDate(c.issueDate, 0),
    expiry_date: coerceIsoDate(c.expiryDate, 730),
    qr_verification_token: c.qrVerificationToken,
    admin_notes: nullableText(c.adminNotes),
    history: Array.isArray(c.history) ? c.history : [],
    created_at: coerceIsoTimestamp(c.createdAt, true),
  };
}

export function mapIdCardToVerificationRow(c: AgentIdCardRecord): Record<string, unknown> {
  const statusCheck = normalizeCardVerificationStatusStrict(c.verificationStatus);
  if (!statusCheck.ok) {
    throw new SupabaseOperationError({
      table: 'agent_card_verifications',
      operation: 'UPSERT',
      status: 400,
      code: 'INVALID_ID_CARD_STATUS',
      pgMessage: statusCheck.error,
    });
  }
  const cleanLga = cleanText(c.localGovernment);
  const cleanWard = cleanText(c.ward);
  if (!cleanLga || !cleanWard) {
    throw new SupabaseOperationError({
      table: 'agent_card_verifications',
      operation: 'UPSERT',
      status: 400,
      code: 'INVALID_ID_CARD_LOCATION',
      pgMessage: `ID Card verification "${c.cardNumber}" is missing required Local Government Area or Ward.`,
    });
  }
  return {
    token: c.qrVerificationToken,
    agent_id: nullableText(c.agentId),
    card_number: c.cardNumber,
    agent_display_name: cleanText(c.fullName, 'Agent'),
    party_name: cleanText(c.partyName, 'APC'),
    designation: cleanText(c.designation, 'Polling Unit Agent'),
    local_government: cleanLga,
    ward: cleanWard,
    polling_unit_name: cleanText(c.pollingUnitName, 'Polling Unit'),
    polling_unit_code: nullableText(c.pollingUnitCode),
    passport_photo_url: nullableText(c.passportPhotoUrl),
    verification_status: statusCheck.value,
    issue_date: coerceIsoDate(c.issueDate, 0),
    expiry_date: coerceIsoDate(c.expiryDate, 730),
  };
}

export function mapRowToIdCard(r: Record<string, unknown>): AgentIdCardRecord {
  return {
    id: cleanText(r.id),
    agentId: cleanText(r.agent_id),
    cardNumber: cleanText(r.card_number),
    fullName: cleanText(r.full_name),
    gender: cleanText(r.gender, 'Male'),
    phone: cleanText(r.phone),
    partyName: cleanText(r.party_name, 'APC'),
    designation: cleanText(r.designation, 'Polling Unit Agent'),
    localGovernment: cleanText(r.local_government),
    ward: cleanText(r.ward),
    pollingUnitName: cleanText(r.polling_unit_name),
    pollingUnitCode: cleanText(r.polling_unit_code),
    passportPhotoUrl: cleanText(r.passport_photo_url),
    verificationStatus: cleanText(r.verification_status, 'PENDING_APPROVAL') as AgentIdCardRecord['verificationStatus'],
    issueDate: cleanText(r.issue_date),
    expiryDate: cleanText(r.expiry_date),
    qrVerificationToken: cleanText(r.qr_verification_token),
    ...(r.admin_notes ? { adminNotes: cleanText(r.admin_notes) } : {}),
    history: Array.isArray(r.history) ? (r.history as AgentIdCardRecord['history']) : [],
    createdAt: cleanText(r.created_at, new Date().toISOString()),
    updatedAt: cleanText(r.updated_at, new Date().toISOString()),
  };
}

export function mapElectionReportToRow(
  rep: Record<string, unknown>,
  knownAgentIds?: Set<string>,
  defaultElectionId = 'elec-2026-yabo-shagari',
  knownElectionIds?: Set<string>
): Record<string, unknown> {
  const rawAgentId = nullableText(rep.agentId);
  const safeAgentId = rawAgentId && (!knownAgentIds || knownAgentIds.has(rawAgentId)) ? rawAgentId : null;
  const rawElecId = cleanText(rep.electionId, defaultElectionId);
  const safeElecId = knownElectionIds && !knownElectionIds.has(rawElecId) ? defaultElectionId : rawElecId;
  const totalRegistered = Math.max(0, Number(rep.totalRegisteredVoters || 0));
  const totalAccredited = Math.min(totalRegistered, Math.max(0, Number(rep.totalAccreditedVoters || 0)));
  const rejectedVotes = Math.max(0, Number(rep.rejectedVotes || 0));
  const totalValid = Math.max(0, Number(rep.totalValidVotes || 0));

  return {
    id: cleanText(rep.id),
    election_id: safeElecId,
    agent_id: safeAgentId,
    link_token: cleanText(rep.linkId, cleanText(rep.linkToken, cleanText(rep.id))),
    agent_name: cleanText(rep.agentName, 'Agent'),
    ward: cleanText(rep.ward),
    local_government: cleanText(rep.localGovernment),
    polling_unit_name: cleanText(rep.pollingUnitName),
    polling_unit_code: cleanText(rep.pollingUnitCode),
    phone: cleanText(rep.phone),
    total_registered_voters: totalRegistered,
    total_accredited_voters: totalAccredited,
    total_valid_votes: totalValid,
    rejected_votes: rejectedVotes,
    danmaje_votes: Math.max(0, Number(rep.danmajeVotes || 0)),
    danmaje_party_name: cleanText(rep.danmajePartyName, 'APC'),
    opponent_votes: Math.max(0, Number(rep.opponentVotes || 0)),
    opponent_party_name: cleanText(rep.opponentPartyName, 'PDP'),
    other_party_votes: Math.max(0, Number(rep.otherPartyVotes || 0)),
    other_party_name: cleanText(rep.otherPartyName, 'Other Parties'),
    ec8a_photo_url: nullableText(rep.ec8aPhotoUrl),
    evidence_verified_status: cleanText(rep.evidenceVerifiedStatus, 'PENDING'),
    verification_status: cleanText(rep.verificationStatus, 'PENDING'),
    notes: nullableText(rep.notes),
    inquiry_details: nullableText(rep.inquiryDetails),
    incidents_reported: nullableText(rep.incidentsReported),
    audit_notes: nullableText(rep.auditNotes),
    admin_response: nullableText(rep.adminResponse),
    reviewed_by: nullableText((rep.adminRespondedBy || rep.reviewedBy) as string | undefined),
    reviewed_at: coerceIsoTimestamp((rep.adminRespondedAt || rep.reviewedAt) as string | undefined, false),
    submitted_at: coerceIsoTimestamp(rep.submittedAt as string | undefined, true),
  };
}

export function mapRowToElectionReport(r: Record<string, unknown>): Record<string, unknown> {
  const linkVal = cleanText(r.link_token);
  return {
    id: cleanText(r.id),
    electionId: cleanText(r.election_id),
    ...(r.agent_id ? { agentId: cleanText(r.agent_id) } : {}),
    linkId: linkVal,
    linkToken: linkVal,
    agentName: cleanText(r.agent_name),
    ward: cleanText(r.ward),
    localGovernment: cleanText(r.local_government),
    pollingUnitName: cleanText(r.polling_unit_name),
    pollingUnitCode: cleanText(r.polling_unit_code),
    phone: cleanText(r.phone),
    totalRegisteredVoters: Number(r.total_registered_voters || 0),
    totalAccreditedVoters: Number(r.total_accredited_voters || 0),
    totalValidVotes: Number(r.total_valid_votes || 0),
    rejectedVotes: Number(r.rejected_votes || 0),
    danmajeVotes: Number(r.danmaje_votes || 0),
    danmajePartyName: cleanText(r.danmaje_party_name, 'APC'),
    opponentVotes: Number(r.opponent_votes || 0),
    opponentPartyName: cleanText(r.opponent_party_name, 'PDP'),
    otherPartyVotes: Number(r.other_party_votes || 0),
    otherPartyName: cleanText(r.other_party_name, 'Other Parties'),
    ...(r.ec8a_photo_url ? { ec8aPhotoUrl: cleanText(r.ec8a_photo_url) } : {}),
    evidenceVerifiedStatus: cleanText(r.evidence_verified_status, 'PENDING'),
    verificationStatus: cleanText(r.verification_status, 'PENDING'),
    ...(r.notes ? { notes: cleanText(r.notes) } : {}),
    ...(r.inquiry_details ? { inquiryDetails: cleanText(r.inquiry_details) } : {}),
    ...(r.incidents_reported ? { incidentsReported: cleanText(r.incidents_reported) } : {}),
    ...(r.audit_notes ? { auditNotes: cleanText(r.audit_notes) } : {}),
    ...(r.admin_response ? { adminResponse: cleanText(r.admin_response) } : {}),
    ...(r.reviewed_by ? { adminRespondedBy: cleanText(r.reviewed_by), reviewedBy: cleanText(r.reviewed_by) } : {}),
    ...(r.reviewed_at ? { adminRespondedAt: cleanText(r.reviewed_at), reviewedAt: cleanText(r.reviewed_at) } : {}),
    submittedAt: cleanText(r.submitted_at, cleanText(r.created_at)),
  };
}

// ==================== HIGH-LEVEL SUPABASE WRITE OPERATIONS ====================

export async function syncPortalSettingToSupabase(
  key: string,
  payload: unknown,
  updatedBy = 'admin',
  onlyInsertMissing = false
): Promise<void> {
  if (!isSupabaseDbReady()) return;
  const writeFn = onlyInsertMissing ? supabaseInsertIfMissing : supabaseUpsert;
  await writeFn('portal_settings', {
    key,
    payload,
    updated_by: updatedBy,
  }, 'key');
}

export async function syncProjectToSupabase(project: Project): Promise<void> {
  if (!isSupabaseDbReady()) return;
  await supabaseUpsert('projects', mapProjectToRow(project));
}

export async function deleteProjectFromSupabase(id: string): Promise<void> {
  if (!isSupabaseDbReady()) return;
  await supabaseDeleteEq('projects', 'id', id);
}

export async function syncLegislativeToSupabase(item: LegislativeRecord): Promise<void> {
  if (!isSupabaseDbReady()) return;
  await supabaseUpsert('legislative_records', mapLegislativeToRow(item));
}

export async function deleteLegislativeFromSupabase(id: string): Promise<void> {
  if (!isSupabaseDbReady()) return;
  await supabaseDeleteEq('legislative_records', 'id', id);
}

export async function syncProgramToSupabase(item: EmpowermentProgram): Promise<void> {
  if (!isSupabaseDbReady()) return;
  await supabaseUpsert('empowerment_programs', mapProgramToRow(item));
}

export async function deleteProgramFromSupabase(id: string): Promise<void> {
  if (!isSupabaseDbReady()) return;
  await supabaseDeleteEq('application_drafts', 'program_id', id);
  await supabaseDeleteEq('empowerment_programs', 'id', id);
}

export async function deleteProgramDraftsFromSupabase(programId: string): Promise<void> {
  if (!isSupabaseDbReady() || !programId) return;
  await supabaseDeleteEq('application_drafts', 'program_id', programId);
}

export async function syncNewsToSupabase(item: NewsArticle): Promise<void> {
  if (!isSupabaseDbReady()) return;
  await supabaseUpsert('news_articles', mapNewsToRow(item));
}

export async function deleteNewsFromSupabase(id: string): Promise<void> {
  if (!isSupabaseDbReady()) return;
  await supabaseDeleteEq('news_articles', 'id', id);
}

export async function syncGalleryToSupabase(item: GalleryItem): Promise<void> {
  if (!isSupabaseDbReady()) return;
  await supabaseUpsert('gallery_items', mapGalleryToRow(item));
}

export async function deleteGalleryFromSupabase(id: string): Promise<void> {
  if (!isSupabaseDbReady()) return;
  await supabaseDeleteEq('gallery_items', 'id', id);
}

export async function syncContactToSupabase(item: ContactSubmission): Promise<void> {
  if (!isSupabaseDbReady()) return;
  await supabaseUpsert('contact_submissions', mapContactToRow(item));
}

export async function deleteContactFromSupabase(id: string): Promise<void> {
  if (!isSupabaseDbReady()) return;
  await supabaseDeleteEq('contact_submissions', 'id', id);
}

export async function syncApplicationToSupabase(item: ProgramApplication): Promise<void> {
  if (!isSupabaseDbReady()) return;
  await supabaseUpsert('program_applications', mapApplicationToRow(item));
}

export async function deleteApplicationFromSupabase(id: string): Promise<void> {
  if (!isSupabaseDbReady()) return;
  await supabaseDeleteEq('program_applications', 'id', id);
}

export async function syncPetitionToSupabase(item: ProgramApplication): Promise<void> {
  if (!isSupabaseDbReady()) return;
  await supabaseUpsert('citizen_petitions', mapPetitionToRow(item));
}

export async function deletePetitionFromSupabase(id: string): Promise<void> {
  if (!isSupabaseDbReady()) return;
  await supabaseDeleteEq('citizen_petitions', 'id', id);
}

export async function syncDraftToSupabase(draft: {
  draftKey: string;
  programId: string;
  step: number;
  data: Record<string, unknown>;
  savedAt: string;
}): Promise<void> {
  if (!isSupabaseDbReady()) return;
  await supabaseUpsert('application_drafts', {
    draft_key: draft.draftKey,
    program_id: nullableText(draft.programId),
    step: Math.max(1, Number(draft.step || 1)),
    data: draft.data || {},
  }, 'draft_key');
}

export async function deleteDraftFromSupabase(draftKey: string): Promise<void> {
  if (!isSupabaseDbReady()) return;
  await supabaseDeleteEq('application_drafts', 'draft_key', draftKey);
}

export async function syncTopicToSupabase(
  topic: TownHallTopic,
  onlyInsertMissing = false
): Promise<void> {
  if (!isSupabaseDbReady()) return;
  const writeFn = onlyInsertMissing ? supabaseInsertIfMissing : supabaseUpsert;
  await writeFn('town_hall_topics', mapTopicToRow(topic));
  if (Array.isArray(topic.comments) && topic.comments.length > 0) {
    await writeFn(
      'town_hall_comments',
      topic.comments.map((c) => ({
        id: c.id,
        topic_id: topic.id,
        author: cleanText(c.author, 'Constituent'),
        comment_text: cleanText(c.text, 'Comment'),
        comment_date: cleanText(c.date),
        is_verified_constituent: Boolean(c.isVerifiedConstituent),
      }))
    );
  }
}

export async function deleteTopicFromSupabase(id: string): Promise<void> {
  if (!isSupabaseDbReady()) return;
  await supabaseDeleteEq('town_hall_topics', 'id', id);
}

export async function syncMediaEngagementToSupabase(
  item: MediaEngagementItem,
  onlyInsertMissing = false
): Promise<void> {
  if (!isSupabaseDbReady()) return;
  const writeFn = onlyInsertMissing ? supabaseInsertIfMissing : supabaseUpsert;
  await writeFn('media_engagement', {
    media_id: item.mediaId,
    views: Math.max(0, Number(item.views || 0)),
    likes: Math.max(0, Number(item.likes || 0)),
    comments_count: Array.isArray(item.comments) ? item.comments.length : 0,
  }, 'media_id');

  if (Array.isArray(item.comments) && item.comments.length > 0) {
    await writeFn(
      'media_comments',
      item.comments.map((c) => ({
        id: c.id,
        media_id: item.mediaId,
        author: cleanText(c.author, 'Constituent'),
        ward: cleanText(c.ward),
        comment_text: cleanText(c.text, 'Comment'),
        display_date: cleanText(c.date),
        likes: Math.max(0, Number(c.likes || 0)),
      }))
    );
  }
}

export async function syncAnalyticsToSupabase(
  analytics: AnalyticsStateShape,
  onlyInsertMissing = false
): Promise<void> {
  if (!isSupabaseDbReady()) return;
  const writeFn = onlyInsertMissing ? supabaseInsertIfMissing : supabaseUpsert;
  await syncPortalSettingToSupabase('analytics_meta', {
    baselineDate: analytics.baselineDate,
    totalPageViews: analytics.totalPageViews,
    totalVisits: analytics.totalVisits,
    uniqueVisitors: (analytics.uniqueVisitors || []).slice(-500),
    topPages: analytics.topPages || {},
    deviceCategories: analytics.deviceCategories || { desktop: 0, mobile: 0, tablet: 0 },
    trafficSources: analytics.trafficSources || {},
    recentActivity: (analytics.recentActivity || []).slice(0, 50),
  }, 'analytics', onlyInsertMissing);

  const dailyRows = Object.entries(analytics.dailyVisits || {})
    .filter(([k]) => /^\d{4}-\d{2}-\d{2}$/.test(k))
    .slice(-90)
    .map(([dateKey, d]) => ({
      date_key: dateKey,
      views: Math.max(0, Number(d.views || 0)),
      visits: Math.max(0, Number(d.visits || 0)),
      device_desktop: Number(analytics.deviceCategories?.desktop || 0),
      device_mobile: Number(analytics.deviceCategories?.mobile || 0),
      device_tablet: Number(analytics.deviceCategories?.tablet || 0),
      top_pages: analytics.topPages || {},
      traffic_sources: analytics.trafficSources || {},
    }));
  if (dailyRows.length > 0) {
    await writeFn('site_analytics_daily', dailyRows, 'date_key');
  }

  const latestEvent = analytics.recentActivity?.[0];
  if (latestEvent) {
    await writeFn('site_analytics_events', {
      id: latestEvent.id,
      path: cleanText(latestEvent.path, '/'),
      title: cleanText(latestEvent.title),
      device: normalizeDevice(latestEvent.device),
      source: cleanText(latestEvent.source, 'Direct'),
      visitor_id_short: cleanText(latestEvent.visitorIdShort),
      created_at: coerceIsoTimestamp(latestEvent.timestamp, true),
    });
  }
}

export async function incrementDailyAnalyticsInSupabase(params: {
  dateKey: string;
  viewsInc: number;
  visitsInc: number;
  desktopInc: number;
  mobileInc: number;
  tabletInc: number;
  analytics: AnalyticsStateShape;
}): Promise<void> {
  if (!isSupabaseDbReady()) return;
  const rpcOk = await supabaseRpc('increment_daily_analytics', {
    p_date_key: params.dateKey,
    p_views_inc: params.viewsInc,
    p_visits_inc: params.visitsInc,
    p_desktop_inc: params.desktopInc,
    p_mobile_inc: params.mobileInc,
    p_tablet_inc: params.tabletInc,
  });
  await syncPortalSettingToSupabase(
    'analytics_meta',
    {
      baselineDate: params.analytics.baselineDate,
      totalPageViews: params.analytics.totalPageViews,
      totalVisits: params.analytics.totalVisits,
      uniqueVisitors: (params.analytics.uniqueVisitors || []).slice(-500),
      topPages: params.analytics.topPages || {},
      deviceCategories: params.analytics.deviceCategories || { desktop: 0, mobile: 0, tablet: 0 },
      trafficSources: params.analytics.trafficSources || {},
      recentActivity: (params.analytics.recentActivity || []).slice(0, 50),
    },
    'analytics',
    false
  );
  if (!rpcOk) {
    await syncAnalyticsToSupabase(params.analytics, false);
    return;
  }
  const latestEvent = params.analytics.recentActivity?.[0];
  if (latestEvent) {
    await supabaseUpsert('site_analytics_events', {
      id: latestEvent.id,
      path: cleanText(latestEvent.path, '/'),
      title: cleanText(latestEvent.title),
      device: normalizeDevice(latestEvent.device),
      source: cleanText(latestEvent.source, 'Direct'),
      visitor_id_short: cleanText(latestEvent.visitorIdShort),
      created_at: coerceIsoTimestamp(latestEvent.timestamp, true),
    });
  }
}

export async function persistRevokedSessionToSupabase(
  sessionId: string,
  subjectType: 'admin' | 'agent',
  expiresAtMs: number
): Promise<void> {
  if (!isSupabaseDbReady() || !sessionId) return;
  try {
    await supabaseUpsert(
      'revoked_sessions',
      {
        session_id: sessionId,
        subject_type: subjectType,
        expires_at: new Date(expiresAtMs).toISOString(),
        revoked_at: new Date().toISOString(),
      },
      'session_id'
    );
  } catch {
    // Non-fatal if migration 0008 has not been applied yet
  }
}

export async function isSessionRevokedInSupabase(sessionId: string): Promise<boolean> {
  if (!isSupabaseDbReady() || !sessionId) return false;
  try {
    const res = await supabaseRestRequest(
      `/rest/v1/revoked_sessions?select=session_id&session_id=eq.${encodeURIComponent(sessionId)}&limit=1`,
      { method: 'GET', useServiceRole: true }
    );
    if (!res.ok) return false;
    const rows = (await res.json().catch(() => [])) as Array<{ session_id?: string }>;
    return Array.isArray(rows) && rows.length > 0;
  } catch {
    return false;
  }
}

export async function loadActiveRevokedSessionsFromSupabase(
  subjectType?: 'admin' | 'agent'
): Promise<string[]> {
  if (!isSupabaseDbReady()) return [];
  try {
    const nowIso = encodeURIComponent(new Date().toISOString());
    const typeFilter = subjectType ? `&subject_type=eq.${encodeURIComponent(subjectType)}` : '';
    const res = await supabaseRestRequest(
      `/rest/v1/revoked_sessions?select=session_id&expires_at=gt.${nowIso}${typeFilter}&limit=500`,
      { method: 'GET', useServiceRole: true }
    );
    if (!res.ok) return [];
    const rows = (await res.json().catch(() => [])) as Array<{ session_id?: string }>;
    return Array.isArray(rows)
      ? rows.map((r) => cleanText(r.session_id)).filter(Boolean)
      : [];
  } catch {
    return [];
  }
}

export async function syncAdminUserToSupabase(u: StoredAdminUser): Promise<void> {
  if (!isSupabaseDbReady()) return;
  try {
    await supabaseUpsert('admin_users', mapAdminUserToRow(u));
  } catch (err) {
    const isMissingMigrationCol =
      err instanceof SupabaseOperationError &&
      (err.code === 'PGRST204' ||
        /Could not find the '(password_hash|password_salt|rotated_env_fingerprint|recovery_code_hashes|recovery_failed_attempts|recovery_locked_until)' column/i.test(
          err.message
        ));
    if (!isMissingMigrationCol) {
      throw err;
    }
    // Fallback for projects where migration 0003 columns have not been applied yet:
    // keep login metadata and lockout counters persisted on the existing admin row.
    await supabasePatchEq('admin_users', 'id', u.id, {
      full_name: cleanText(u.name, u.email),
      admin_role: u.role,
      status: u.status === 'Inactive' ? 'Inactive' : 'Active',
      permissions: cleanText(u.permissions),
      must_change_password: Boolean(u.mustChangePassword),
      failed_attempts: Math.max(0, Number(u.failedAttempts || 0)),
      locked_until: coerceIsoTimestamp(u.lockedUntil, false),
      last_login_at: coerceIsoTimestamp(u.lastLoginAt, false),
      password_updated_at: coerceIsoTimestamp(u.passwordUpdatedAt, false),
    });
  }
}

export async function deleteAdminUserFromSupabase(id: string): Promise<void> {
  if (!isSupabaseDbReady()) return;
  await supabaseDeleteEq('admin_users', 'id', id);
}

export async function syncAuthAuditLogToSupabase(entry: AuthAuditLog): Promise<void> {
  if (!isSupabaseDbReady()) return;
  await supabaseUpsert('auth_audit_logs', {
    id: entry.id,
    actor_email: cleanText(entry.email, 'system'),
    actor_role: cleanText(entry.role, 'System'),
    action: cleanText(entry.action),
    status: entry.status === 'WARNING' || entry.status === 'BLOCKED' ? entry.status : 'SUCCESS',
    ip_address: nullableText(entry.ip),
    details: cleanText(entry.details),
    created_at: coerceIsoTimestamp(entry.timestamp, true),
  });
}

export async function syncBlockedIpToSupabase(record: BlockedIpRecord): Promise<void> {
  if (!isSupabaseDbReady()) return;
  await supabaseUpsert('blocked_ips', {
    ip_address: record.ip,
    reason: cleanText(record.reason),
    blocked_by: cleanText(record.blockedBy, 'admin'),
    created_at: coerceIsoTimestamp(record.blockedAt, true),
  }, 'ip_address');
}

export async function deleteBlockedIpFromSupabase(ip: string): Promise<void> {
  if (!isSupabaseDbReady()) return;
  await supabaseDeleteEq('blocked_ips', 'ip_address', ip);
}

// ==================== ELECTION WRITES ====================

export async function syncElectionMasterToSupabase(
  state: ElectionDatabaseState,
  onlyInsertMissing = false
): Promise<void> {
  if (!isSupabaseDbReady()) return;
  const writeFn = onlyInsertMissing ? supabaseInsertIfMissing : supabaseUpsert;
  if (state.elections.length > 0) {
    await writeFn('elections', state.elections.map((e) => ({
      id: e.id,
      title: e.title,
      constituency: e.constituency,
      election_type: e.electionType,
      election_date: coerceIsoDate(e.electionDate, 0),
      status: e.status,
    })));
  }
  if (state.politicalParties.length > 0) {
    await writeFn('political_parties', state.politicalParties.map((p) => ({
      id: p.id,
      code: p.code,
      name: p.name,
      color_hex: p.colorHex || '#103C2E',
      logo_url: nullableText(p.logoUrl),
    })));
  }
  if (state.candidates.length > 0) {
    await writeFn('candidates', state.candidates.map((c) => ({
      id: c.id,
      election_id: c.electionId,
      party_id: c.partyId,
      party_code: c.partyCode,
      full_name: c.fullName,
      is_primary_candidate: Boolean(c.isPrimaryCandidate),
    })));
  }
  if (state.lgas.length > 0) {
    await writeFn('lgas', state.lgas.map((l) => ({
      id: l.id,
      name: l.name,
      state: l.state || 'Sokoto',
      code: l.code,
    })));
  }
  if (state.wards.length > 0) {
    await writeFn('wards', state.wards.map((w) => ({
      id: w.id,
      lga_id: w.lgaId,
      lga_name: w.lgaName,
      name: w.name,
      code: w.code,
    })));
  }
  if (state.pollingUnits.length > 0) {
    await writeFn('polling_units', state.pollingUnits.map((pu) => ({
      id: pu.id,
      lga_id: pu.lgaId,
      ward_id: pu.wardId,
      lga_name: pu.lgaName,
      ward_name: pu.wardName,
      name: pu.name,
      code: pu.code,
      registered_voters: Math.max(0, Number(pu.registeredVoters || 0)),
    })));
  }
}

function stripOptionalAgentMigrationCols(row: Record<string, unknown>): Record<string, unknown> {
  const {
    encrypted_password: _ep,
    password_hash: _ph,
    password_salt: _ps,
    username: _un,
    approval_notes: _an,
    reviewed_by: _rb,
    reviewed_at: _ra,
    is_active: _ia,
    deactivated_at: _da,
    deactivated_by: _db,
    deactivation_reason: _dr,
    archived_at: _aa,
    archived_by: _ab,
    archive_reason: _ar,
    ...coreRow
  } = row;
  return coreRow;
}

function isMissingOptionalAgentColError(err: unknown): boolean {
  return (
    err instanceof SupabaseOperationError &&
    (err.code === 'PGRST204' || err.code === '42703') &&
    /encrypted_password|password_hash|password_salt|username|approval_notes|reviewed_by|reviewed_at|is_active|deactivated_at|deactivated_by|deactivation_reason|archived_at|archived_by|archive_reason/i.test(
      `${err.pgMessage} ${err.message}`
    )
  );
}

async function upsertAgentRowWithFallbacks(
  row: Record<string, unknown>,
  _agent: StoredAgentRecord
): Promise<void> {
  try {
    await supabaseUpsert('polling_unit_agents', row);
  } catch (err) {
    if (isMissingOptionalAgentColError(err)) {
      await supabaseUpsert('polling_unit_agents', stripOptionalAgentMigrationCols(row));
      return;
    }
    throw err;
  }
}

export async function syncAgentAssignmentToSupabase(
  assignment: AgentAssignmentRecord
): Promise<void> {
  if (!isSupabaseDbReady()) return;

  const agentId = assignment.agentId?.trim();
  const electionId = assignment.electionId?.trim();
  const lgaId = assignment.lgaId?.trim();
  const wardId = assignment.wardId?.trim();
  const pollingUnitId = assignment.pollingUnitId?.trim();

  if (!agentId || !electionId || !lgaId || !wardId || !pollingUnitId) {
    throw new SupabaseOperationError({
      table: 'agent_assignments',
      operation: 'UPSERT',
      status: 400,
      code: 'INVALID_ASSIGNMENT_IDS',
      pgMessage:
        'A verified existing agent_id, election_id, lga_id, ward_id, and polling_unit_id are required to create or update an agent assignment.',
    });
  }

  try {
    await supabaseUpsert('agent_assignments', {
      id: assignment.id,
      agent_id: agentId,
      election_id: electionId,
      lga_id: lgaId,
      ward_id: wardId,
      polling_unit_id: pollingUnitId,
      status: assignment.status || 'ACTIVE',
    });
  } catch (err) {
    if (err instanceof SupabaseOperationError && err.code === '23503') {
      throw new SupabaseOperationError({
        table: 'agent_assignments',
        operation: 'UPSERT',
        status: 400,
        code: '23503',
        pgMessage:
          `Cannot assign agent: referenced election, LGA, ward, or polling unit record does not exist in Supabase (${err.details || err.pgMessage}). Select a real existing polling unit before approving.`,
        details: err.details,
        hint: err.hint,
        rawBody: err.rawBody,
      });
    }
    if (err instanceof SupabaseOperationError && err.code === '23505') {
      throw new SupabaseOperationError({
        table: 'agent_assignments',
        operation: 'UPSERT',
        status: 409,
        code: '23505',
        pgMessage:
          'This polling unit already has another active agent assignment for the selected election. Reassign or suspend the existing agent first.',
        details: err.details,
        hint: err.hint,
        rawBody: err.rawBody,
      });
    }
    throw err;
  }
}

export async function syncAgentToSupabase(
  agent: StoredAgentRecord,
  assignment?: AgentAssignmentRecord,
  knownElectionIds?: Set<string>
): Promise<void> {
  if (!isSupabaseDbReady()) return;
  const row = mapAgentToRow(agent, knownElectionIds);
  await upsertAgentRowWithFallbacks(row, agent);
  if (assignment) {
    await syncAgentAssignmentToSupabase(assignment);
  }
}

export async function patchAgentFieldsInSupabase(
  agentId: string,
  patch: Record<string, unknown>
): Promise<void> {
  if (!isSupabaseDbReady() || !agentId) return;
  const validatedPatch: Record<string, unknown> = { ...patch };
  if ('status' in validatedPatch) {
    const statusCheck = normalizeAgentStatusStrict(validatedPatch.status);
    if (!statusCheck.ok) {
      throw new SupabaseOperationError({
        table: 'polling_unit_agents',
        operation: 'UPDATE',
        status: 400,
        code: 'INVALID_AGENT_STATUS',
        pgMessage: statusCheck.error,
      });
    }
    validatedPatch.status = statusCheck.value;
  }
  if ('id_card_status' in validatedPatch) {
    const idCardCheck = normalizeIdCardStatusStrict(validatedPatch.id_card_status);
    if (!idCardCheck.ok) {
      throw new SupabaseOperationError({
        table: 'polling_unit_agents',
        operation: 'UPDATE',
        status: 400,
        code: 'INVALID_ID_CARD_STATUS',
        pgMessage: idCardCheck.error,
      });
    }
    validatedPatch.id_card_status = idCardCheck.value;
  }
  try {
    await supabasePatchEq('polling_unit_agents', 'id', agentId, validatedPatch);
  } catch (err) {
    if (isMissingOptionalAgentColError(err)) {
      const safePatch = stripOptionalAgentMigrationCols(validatedPatch);
      if (Object.keys(safePatch).length > 0) {
        await supabasePatchEq('polling_unit_agents', 'id', agentId, safePatch);
      }
      return;
    }
    throw err;
  }
}

export async function updateAgentSubmissionStatusInSupabase(
  agent: StoredAgentRecord,
  _knownElectionIds?: Set<string>
): Promise<void> {
  if (!isSupabaseDbReady() || !agent.id) return;
  const statusCheck = normalizeAgentStatusStrict(agent.status);
  if (!statusCheck.ok) {
    throw new SupabaseOperationError({
      table: 'polling_unit_agents',
      operation: 'UPDATE',
      status: 400,
      code: 'INVALID_AGENT_STATUS',
      pgMessage: statusCheck.error,
    });
  }
  // Strictly PATCH existing row by primary key — NEVER UPSERT polling_unit_agents during EC8A/report submission.
  await patchAgentFieldsInSupabase(agent.id, {
    is_used: Boolean(agent.isUsed),
    status: statusCheck.value,
    updated_at: new Date().toISOString(),
  });
}

export async function updateAgentLoginMetadataInSupabase(
  agent: StoredAgentRecord
): Promise<void> {
  if (!isSupabaseDbReady() || !agent.id) return;
  await patchAgentFieldsInSupabase(agent.id, {
    last_login_at: coerceIsoTimestamp(agent.lastLoginAt, true),
    activated_at: coerceIsoTimestamp(agent.activatedAt, false),
    ...(agent.ownerUid ? { auth_user_id: agent.ownerUid } : {}),
    updated_at: new Date().toISOString(),
  });
}

export async function deleteAgentFromSupabase(id: string): Promise<void> {
  if (!isSupabaseDbReady()) return;
  await supabaseDeleteEq('polling_unit_agents', 'id', id);
}

export interface AgentMediaAssetRef {
  id: string;
  storageBucket: string;
  storagePath: string;
  cloudUrl: string;
}

export interface AgentCascadeDiscoveryResult {
  reportIds: string[];
  reportUrls: string[];
  reportStatusCounts: {
    pending: number;
    approved: number;
    rejected: number;
    draft: number;
    other: number;
  };
  ec8aIds: string[];
  ec8aUrls: string[];
  incidentIds: string[];
  cardIds: string[];
  cardTokens: string[];
  cardPhotoUrls: string[];
  assignmentCount: number;
  notificationIds: string[];
  verificationRecordIds: string[];
  voteScoreCount: number;
  ownedMediaAssets: AgentMediaAssetRef[];
  agentPassportPhotoUrl: string | null;
}

function buildPostgrestInClause(values: string[]): string {
  return values
    .map((v) => `"${String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`)
    .join(',');
}

async function supabaseSelectSafe<T>(
  table: string,
  query: string
): Promise<T[]> {
  try {
    return await supabaseSelectAll<T>(table, query);
  } catch (err) {
    console.warn(
      `[supabaseSelectSafe] Query failed on ${table} (${query}):`,
      err instanceof Error ? err.message : String(err)
    );
    return [];
  }
}

export async function discoverAgentRecordsInSupabase(params: {
  agentId: string;
  tokens?: string[];
  knownCardTokens?: string[];
}): Promise<AgentCascadeDiscoveryResult> {
  const empty: AgentCascadeDiscoveryResult = {
    reportIds: [],
    reportUrls: [],
    reportStatusCounts: { pending: 0, approved: 0, rejected: 0, draft: 0, other: 0 },
    ec8aIds: [],
    ec8aUrls: [],
    incidentIds: [],
    cardIds: [],
    cardTokens: [],
    cardPhotoUrls: [],
    assignmentCount: 0,
    notificationIds: [],
    verificationRecordIds: [],
    voteScoreCount: 0,
    ownedMediaAssets: [],
    agentPassportPhotoUrl: null,
  };
  if (!params.agentId) return empty;
  if (!isSupabaseDbReady()) {
    if (isSupabaseConfigured() || Boolean(getSupabaseEnvConfig().serviceRoleKey)) {
      assertSupabaseServiceRoleReady('polling_unit_agents', 'SELECT');
    }
    return empty;
  }

  const agentId = String(params.agentId).trim();
  const tokenSet = new Set<string>(
    (params.tokens || []).map((t) => String(t || '').trim()).filter(Boolean)
  );
  const cardTokenSet = new Set<string>(
    (params.knownCardTokens || []).map((t) => String(t || '').trim()).filter(Boolean)
  );

  // 1. Fetch parent agent row directly from DB to capture unique_token/photo even on cold starts
  // Note: real schema column is `unique_token` (no `token` column on polling_unit_agents).
  const agentRows = await supabaseSelectSafe<Record<string, unknown>>(
    'polling_unit_agents',
    `select=id,unique_token,passport_photo_url&id=eq.${encodeURIComponent(agentId)}`
  );
  let agentPassportPhotoUrl: string | null = null;
  for (const row of agentRows) {
    if (typeof row.unique_token === 'string' && row.unique_token.trim()) tokenSet.add(row.unique_token.trim());
    if (typeof row.passport_photo_url === 'string' && row.passport_photo_url.trim()) {
      agentPassportPhotoUrl = row.passport_photo_url.trim();
    }
  }
  // Always include agentId itself because mapElectionReportToRow falls back link_token -> agent id
  tokenSet.add(agentId);
  const tokens = Array.from(tokenSet);

  // 2. Discover ALL election reports (by agent_id AND by link_token) across ALL statuses
  // Note: real schema column is `link_token` (NOT `link_id`).
  const reportMap = new Map<string, Record<string, unknown>>();
  const reportsByAgent = await supabaseSelectSafe<Record<string, unknown>>(
    'election_reports',
    `select=id,agent_id,link_token,verification_status,ec8a_photo_url&agent_id=eq.${encodeURIComponent(agentId)}`
  );
  for (const r of reportsByAgent) {
    if (r.id) reportMap.set(String(r.id), r);
  }
  if (tokens.length > 0) {
    const reportsByToken = await supabaseSelectSafe<Record<string, unknown>>(
      'election_reports',
      `select=id,agent_id,link_token,verification_status,ec8a_photo_url&link_token=in.(${encodeURIComponent(buildPostgrestInClause(tokens))})`
    );
    for (const r of reportsByToken) {
      if (r.id) reportMap.set(String(r.id), r);
    }
  }
  const reportIds = Array.from(reportMap.keys());
  const reportUrls: string[] = [];
  const reportStatusCounts = { pending: 0, approved: 0, rejected: 0, draft: 0, other: 0 };
  for (const r of reportMap.values()) {
    const url = typeof r.ec8a_photo_url === 'string' ? r.ec8a_photo_url.trim() : '';
    if (url) reportUrls.push(url);
    const st = String(r.verification_status || '').trim().toUpperCase();
    if (st === 'VERIFIED' || st === 'APPROVED') reportStatusCounts.approved += 1;
    else if (st === 'REJECTED') reportStatusCounts.rejected += 1;
    else if (st === 'DRAFT') reportStatusCounts.draft += 1;
    else if (st === 'PENDING' || st === 'SUBMITTED' || st === 'PENDING_REVIEW' || st === 'AWAITING_REVIEW') {
      reportStatusCounts.pending += 1;
    } else {
      reportStatusCounts.other += 1;
    }
  }

  // 3. Discover EC8A documents (by agent_id AND by report_id)
  const ec8aMap = new Map<string, Record<string, unknown>>();
  const ec8aByAgent = await supabaseSelectSafe<Record<string, unknown>>(
    'ec8a_documents',
    `select=id,agent_id,report_id,file_url&agent_id=eq.${encodeURIComponent(agentId)}`
  );
  for (const d of ec8aByAgent) {
    if (d.id) ec8aMap.set(String(d.id), d);
  }
  if (reportIds.length > 0) {
    const ec8aByReport = await supabaseSelectSafe<Record<string, unknown>>(
      'ec8a_documents',
      `select=id,agent_id,report_id,file_url&report_id=in.(${encodeURIComponent(buildPostgrestInClause(reportIds))})`
    );
    for (const d of ec8aByReport) {
      if (d.id) ec8aMap.set(String(d.id), d);
    }
  }
  const ec8aIds = Array.from(ec8aMap.keys());
  const ec8aUrls = Array.from(ec8aMap.values())
    .map((d) => (typeof d.file_url === 'string' ? d.file_url.trim() : ''))
    .filter(Boolean);

  // 4. Discover candidate vote scores under agent's reports
  let voteScoreCount = 0;
  if (reportIds.length > 0) {
    const scores = await supabaseSelectSafe<{ id: string }>(
      'candidate_vote_scores',
      `select=id&report_id=in.(${encodeURIComponent(buildPostgrestInClause(reportIds))})`
    );
    voteScoreCount = scores.length;
  }

  // 5. Discover field incidents (real schema has `agent_id` only, no link_id/link_token column)
  const incidentIdSet = new Set<string>();
  const incByAgent = await supabaseSelectSafe<{ id: string }>(
    'election_incidents',
    `select=id&agent_id=eq.${encodeURIComponent(agentId)}`
  );
  for (const i of incByAgent) if (i.id) incidentIdSet.add(String(i.id));

  // 6. Discover agent ID cards & QR verification tokens
  const cardRows = await supabaseSelectSafe<Record<string, unknown>>(
    'agent_id_cards',
    `select=id,qr_verification_token,passport_photo_url&agent_id=eq.${encodeURIComponent(agentId)}`
  );
  const cardIds: string[] = [];
  const cardPhotoUrls: string[] = [];
  for (const c of cardRows) {
    if (c.id) cardIds.push(String(c.id));
    if (typeof c.qr_verification_token === 'string' && c.qr_verification_token.trim()) {
      cardTokenSet.add(c.qr_verification_token.trim());
    }
    if (typeof c.passport_photo_url === 'string' && c.passport_photo_url.trim()) {
      cardPhotoUrls.push(c.passport_photo_url.trim());
    }
  }
  for (const t of tokens) cardTokenSet.add(t);

  // 7. Discover PU assignments
  const assignmentRows = await supabaseSelectSafe<{ id: string }>(
    'agent_assignments',
    `select=id&agent_id=eq.${encodeURIComponent(agentId)}`
  );

  // 8. Discover agent-targeted notifications
  const notifTargets = Array.from(new Set([agentId, ...tokens]));
  const notifRows = await supabaseSelectSafe<{ id: string }>(
    'notifications',
    `select=id&recipient_role=eq.AGENT&recipient_id=in.(${encodeURIComponent(buildPostgrestInClause(notifTargets))})`
  );

  // 9. Discover verification_records linked by agent_id OR target_id
  const verificationIdSet = new Set<string>();
  const verByAgent = await supabaseSelectSafe<{ id: string }>(
    'verification_records',
    `select=id&agent_id=eq.${encodeURIComponent(agentId)}`
  );
  for (const v of verByAgent) if (v.id) verificationIdSet.add(String(v.id));
  const targetIdsForVer = Array.from(
    new Set([agentId, ...cardIds, ...reportIds, ...ec8aIds, ...Array.from(incidentIdSet)])
  );
  if (targetIdsForVer.length > 0) {
    const verByTarget = await supabaseSelectSafe<{ id: string }>(
      'verification_records',
      `select=id&target_id=in.(${encodeURIComponent(buildPostgrestInClause(targetIdsForVer))})`
    );
    for (const v of verByTarget) if (v.id) verificationIdSet.add(String(v.id));
  }

  // 10. Discover media_vault_assets owned by this agent
  const mediaRows = await supabaseSelectSafe<Record<string, unknown>>(
    'media_vault_assets',
    `select=id,storage_bucket,storage_path,cloud_url&owner_agent_id=eq.${encodeURIComponent(agentId)}`
  );
  const ownedMediaAssets: AgentMediaAssetRef[] = mediaRows
    .filter((m) => m.id)
    .map((m) => ({
      id: String(m.id),
      storageBucket: typeof m.storage_bucket === 'string' && m.storage_bucket.trim() ? m.storage_bucket.trim() : 'media-vault',
      storagePath: typeof m.storage_path === 'string' ? m.storage_path.trim() : '',
      cloudUrl: typeof m.cloud_url === 'string' ? m.cloud_url.trim() : '',
    }));

  return {
    reportIds,
    reportUrls,
    reportStatusCounts,
    ec8aIds,
    ec8aUrls,
    incidentIds: Array.from(incidentIdSet),
    cardIds,
    cardTokens: Array.from(cardTokenSet),
    cardPhotoUrls,
    assignmentCount: assignmentRows.length,
    notificationIds: notifRows.map((n) => String(n.id)).filter(Boolean),
    verificationRecordIds: Array.from(verificationIdSet),
    voteScoreCount,
    ownedMediaAssets,
    agentPassportPhotoUrl,
  };
}

export async function deleteAgentCascadeFromSupabase(params: {
  agentId: string;
  ownerUid?: string | null;
  deleteAuthUser?: boolean;
  tokens?: string[];
  cardTokens: string[];
  cardIds?: string[];
  reportIds: string[];
  ec8aIds: string[];
  incidentIds: string[];
  notificationIds: string[];
  verificationRecordIds?: string[];
}): Promise<void> {
  if (!isSupabaseDbReady()) {
    if (isSupabaseConfigured() || Boolean(getSupabaseEnvConfig().serviceRoleKey)) {
      assertSupabaseServiceRoleReady('agent_card_verifications', 'DELETE');
    }
    return;
  }
  const {
    agentId,
    ownerUid,
    deleteAuthUser,
    tokens = [],
    cardTokens,
    cardIds = [],
    reportIds,
    ec8aIds,
    incidentIds,
    notificationIds,
    verificationRecordIds = [],
  } = params;

  const cleanTokens = Array.from(new Set([agentId, ...tokens].map((t) => String(t || '').trim()).filter(Boolean)));
  const cleanCardTokens = Array.from(
    new Set([...cardTokens, ...cleanTokens].map((t) => String(t || '').trim()).filter(Boolean))
  );

  // Prefer single-transaction atomic PostgreSQL RPC from migration 0014 (restricted to service_role).
  // Fall back to sequential PostgREST DELETEs ONLY if the RPC function is not yet deployed (404 / PGRST202 / 42883).
  let atomicHandled = false;
  try {
    const rpcResult = await supabaseRpcDetailed<{
      verified?: boolean;
      deletedCounts?: Record<string, number>;
      remainingCounts?: Record<string, number>;
    }>(
      'delete_agent_cascade_atomic',
      {
        p_agent_id: agentId,
        p_tokens: cleanTokens,
        p_card_tokens: cleanCardTokens,
        p_report_ids: reportIds,
      },
      { recordErrorOn404: false }
    );
    if (rpcResult && rpcResult.verified === true) {
      atomicHandled = true;
    }
  } catch (err) {
    if (err instanceof SupabaseOperationError) {
      const rpcMissing = err.status === 404 || err.code === 'PGRST202' || err.code === '42883';
      if (!rpcMissing) {
        throw err;
      }
    } else {
      throw err;
    }
  }

  if (!atomicHandled) {
    // 1. Leaf vote tallies and EC8A document evidence
    if (reportIds.length > 0) {
      await supabaseDeleteIn('candidate_vote_scores', 'report_id', reportIds);
      await supabaseDeleteIn('ec8a_documents', 'report_id', reportIds);
    }
    if (ec8aIds.length > 0) {
      await supabaseDeleteIn('ec8a_documents', 'id', ec8aIds);
    }
    await supabaseDeleteEq('ec8a_documents', 'agent_id', agentId);

    // 2. Agent-submitted incidents (real schema uses agent_id and id — NO link_id column)
    if (incidentIds.length > 0) {
      await supabaseDeleteIn('election_incidents', 'id', incidentIds);
    }
    await supabaseDeleteEq('election_incidents', 'agent_id', agentId);

    // 3. Agent ID card verification snapshots & ID cards
    if (cleanCardTokens.length > 0) {
      await supabaseDeleteIn('agent_card_verifications', 'token', cleanCardTokens);
    }
    await supabaseDeleteEq('agent_id_cards', 'agent_id', agentId);

    // 4. Agent PU assignments (never touches shared polling_units / wards / lgas)
    await supabaseDeleteEq('agent_assignments', 'agent_id', agentId);

    // 5. Agent election reports (real schema uses `link_token`, NOT `link_id`)
    if (reportIds.length > 0) {
      await supabaseDeleteIn('election_reports', 'id', reportIds);
    }
    await supabaseDeleteEq('election_reports', 'agent_id', agentId);
    if (cleanTokens.length > 0) {
      await supabaseDeleteIn('election_reports', 'link_token', cleanTokens);
    }

    // 6. Agent-targeted notifications (strictly scoped to recipient_role='AGENT')
    if (notificationIds.length > 0) {
      await supabaseDeleteIn('notifications', 'id', notificationIds);
    }
    if (cleanTokens.length > 0) {
      const res = await supabaseRestRequest(
        `/rest/v1/notifications?recipient_role=eq.AGENT&recipient_id=in.(${encodeURIComponent(
          buildPostgrestInClause(cleanTokens)
        )})`,
        {
          method: 'DELETE',
          headers: {
            Prefer: 'return=minimal',
          },
          useServiceRole: true,
        }
      );
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        let code: string | null = null;
        let pgMessage = errText || `Failed to delete agent notifications (HTTP ${res.status}).`;
        try {
          const parsed = JSON.parse(errText) as { code?: unknown; message?: unknown };
          if (parsed?.code) code = String(parsed.code);
          if (typeof parsed?.message === 'string' && parsed.message.trim()) pgMessage = parsed.message.trim();
        } catch {
          // ignore
        }
        throw new SupabaseOperationError({
          table: 'notifications',
          operation: 'DELETE',
          status: res.status,
          code,
          pgMessage,
          rawBody: errText,
        });
      }
    }

    // 7. Verification records (by explicit ID, agent_id, AND target_id for all agent-owned entities)
    if (verificationRecordIds.length > 0) {
      await supabaseDeleteIn('verification_records', 'id', verificationRecordIds);
    }
    await supabaseDeleteEq('verification_records', 'agent_id', agentId);
    const allTargetIds = Array.from(new Set([agentId, ...cardIds, ...reportIds, ...ec8aIds, ...incidentIds]));
    if (allTargetIds.length > 0) {
      await supabaseDeleteIn('verification_records', 'target_id', allTargetIds);
    }

    // 8. Parent agent row (audit logs remain strictly append-only for compliance)
    await supabaseDeleteEq('polling_unit_agents', 'id', agentId);
  }

  // 9. Optional linked Supabase Auth user when not shared by an admin or remaining agent
  if (deleteAuthUser && ownerUid) {
    await supabaseAdminDeleteAuthUser(ownerUid);
  }
}

export async function deleteOrphanedReportsFromSupabase(params: {
  reportIds: string[];
  ec8aIds: string[];
  incidentIds: string[];
}): Promise<void> {
  if (!isSupabaseDbReady()) return;
  const { reportIds, ec8aIds, incidentIds } = params;

  const targetIds = Array.from(new Set([...reportIds, ...ec8aIds, ...incidentIds]));
  if (targetIds.length > 0) {
    await supabaseDeleteIn('verification_records', 'target_id', targetIds);
  }
  if (reportIds.length > 0) {
    await supabaseDeleteIn('candidate_vote_scores', 'report_id', reportIds);
    await supabaseDeleteIn('ec8a_documents', 'report_id', reportIds);
  }
  if (ec8aIds.length > 0) {
    await supabaseDeleteIn('ec8a_documents', 'id', ec8aIds);
  }
  if (incidentIds.length > 0) {
    await supabaseDeleteIn('election_incidents', 'id', incidentIds);
  }
  if (reportIds.length > 0) {
    await supabaseDeleteIn('election_reports', 'id', reportIds);
  }
}

export async function verifyAgentDeletionInSupabase(params: {
  agentId: string;
  tokens?: string[];
  cardTokens?: string[];
  reportIds?: string[];
  deletedMediaIds?: string[];
}): Promise<{ verified: boolean; remaining: Record<string, number> }> {
  if (!isSupabaseDbReady()) {
    return { verified: true, remaining: {} };
  }
  const { agentId, tokens = [], cardTokens = [], reportIds = [], deletedMediaIds = [] } = params;
  const cleanTokens = Array.from(new Set([agentId, ...tokens].map((t) => String(t || '').trim()).filter(Boolean)));
  const cleanCardTokens = Array.from(
    new Set([...cardTokens, ...cleanTokens].map((t) => String(t || '').trim()).filter(Boolean))
  );

  const [
    remAgents,
    remAssignments,
    remCards,
    remCardVerif,
    remReportsByAgent,
    remReportsByToken,
    remEc8aByAgent,
    remEc8aByReport,
    remScores,
    remIncByAgent,
    remNotifs,
    remVerif,
    remMediaByOwner,
    remMediaById,
  ] = await Promise.all([
    supabaseSelectSafe<{ id: string }>('polling_unit_agents', `select=id&id=eq.${encodeURIComponent(agentId)}`),
    supabaseSelectSafe<{ id: string }>('agent_assignments', `select=id&agent_id=eq.${encodeURIComponent(agentId)}`),
    supabaseSelectSafe<{ id: string }>('agent_id_cards', `select=id&agent_id=eq.${encodeURIComponent(agentId)}`),
    cleanCardTokens.length > 0
      ? supabaseSelectSafe<{ token: string }>(
          'agent_card_verifications',
          `select=token&token=in.(${encodeURIComponent(buildPostgrestInClause(cleanCardTokens))})`
        )
      : Promise.resolve([]),
    supabaseSelectSafe<{ id: string }>('election_reports', `select=id&agent_id=eq.${encodeURIComponent(agentId)}`),
    cleanTokens.length > 0
      ? supabaseSelectSafe<{ id: string }>(
          'election_reports',
          `select=id&link_token=in.(${encodeURIComponent(buildPostgrestInClause(cleanTokens))})`
        )
      : Promise.resolve([]),
    supabaseSelectSafe<{ id: string }>('ec8a_documents', `select=id&agent_id=eq.${encodeURIComponent(agentId)}`),
    reportIds.length > 0
      ? supabaseSelectSafe<{ id: string }>(
          'ec8a_documents',
          `select=id&report_id=in.(${encodeURIComponent(buildPostgrestInClause(reportIds))})`
        )
      : Promise.resolve([]),
    reportIds.length > 0
      ? supabaseSelectSafe<{ id: string }>(
          'candidate_vote_scores',
          `select=id&report_id=in.(${encodeURIComponent(buildPostgrestInClause(reportIds))})`
        )
      : Promise.resolve([]),
    supabaseSelectSafe<{ id: string }>('election_incidents', `select=id&agent_id=eq.${encodeURIComponent(agentId)}`),
    supabaseSelectSafe<{ id: string }>(
      'notifications',
      `select=id&recipient_role=eq.AGENT&recipient_id=in.(${encodeURIComponent(buildPostgrestInClause(cleanTokens))})`
    ),
    supabaseSelectSafe<{ id: string }>('verification_records', `select=id&agent_id=eq.${encodeURIComponent(agentId)}`),
    supabaseSelectSafe<{ id: string }>('media_vault_assets', `select=id&owner_agent_id=eq.${encodeURIComponent(agentId)}`),
    deletedMediaIds.length > 0
      ? supabaseSelectSafe<{ id: string }>(
          'media_vault_assets',
          `select=id&id=in.(${encodeURIComponent(buildPostgrestInClause(deletedMediaIds))})`
        )
      : Promise.resolve([]),
  ]);

  const remReportIds = new Set([...remReportsByAgent, ...remReportsByToken].map((r) => String(r.id)));
  const remEc8aIds = new Set([...remEc8aByAgent, ...remEc8aByReport].map((d) => String(d.id)));
  const remIncIds = new Set(remIncByAgent.map((i) => String(i.id)));
  const remMediaIds = new Set([...remMediaByOwner, ...remMediaById].map((m) => String(m.id)));

  const remaining: Record<string, number> = {
    agents: remAgents.length,
    assignments: remAssignments.length,
    idCards: remCards.length,
    cardVerifications: remCardVerif.length,
    electionReports: remReportIds.size,
    candidateVoteScores: remScores.length,
    ec8aDocuments: remEc8aIds.size,
    incidents: remIncIds.size,
    notifications: remNotifs.length,
    verificationRecords: remVerif.length,
    mediaAssets: remMediaIds.size,
  };

  const totalRemaining = Object.values(remaining).reduce((sum, n) => sum + n, 0);
  return { verified: totalRemaining === 0, remaining };
}

async function upsertAgentCardVerificationsWithFallback(
  rows: Record<string, unknown> | Record<string, unknown>[],
  writeFn: typeof supabaseUpsert = supabaseUpsert
): Promise<void> {
  try {
    await writeFn('agent_card_verifications', rows, 'token');
  } catch (err) {
    const isMissing0017Col =
      err instanceof SupabaseOperationError &&
      (err.code === 'PGRST204' || err.code === '42703') &&
      /agent_id|polling_unit_code|passport_photo_url/i.test(`${err.pgMessage} ${err.message}`);
    if (!isMissing0017Col) throw err;
    const stripRow = (r: Record<string, unknown>) => {
      const { agent_id: _aid, polling_unit_code: _puc, passport_photo_url: _ppu, ...legacyRow } = r;
      return legacyRow;
    };
    const fallbackRows = Array.isArray(rows) ? rows.map(stripRow) : stripRow(rows);
    await writeFn('agent_card_verifications', fallbackRows, 'token');
  }
}

export async function syncAgentIdCardToSupabase(card: AgentIdCardRecord): Promise<void> {
  if (!isSupabaseDbReady()) return;
  await supabaseUpsert('agent_id_cards', mapIdCardToRow(card));
  await upsertAgentCardVerificationsWithFallback(mapIdCardToVerificationRow(card));
}

export async function deactivateAgentSoftInSupabase(params: {
  agentId: string;
  mode: 'DEACTIVATE' | 'ARCHIVE';
  actorEmail: string;
  reason?: string;
  revokeAssignment?: boolean;
}): Promise<void> {
  if (!isSupabaseDbReady() || !params.agentId) return;
  const { agentId, mode, actorEmail, reason = '', revokeAssignment = true } = params;
  const nowIso = new Date().toISOString();
  const targetStatus = mode === 'ARCHIVE' ? 'ARCHIVED' : 'DEACTIVATED';
  const cleanReason = nullableText(reason) || (mode === 'ARCHIVE' ? 'Archived by administrator' : 'Deactivated by administrator');

  let rpcHandled = false;
  try {
    const res = await supabaseRpcDetailed<{ ok?: boolean }>(
      'deactivate_agent_soft',
      {
        p_agent_id: agentId,
        p_mode: mode,
        p_actor: actorEmail || 'admin',
        p_reason: cleanReason,
        p_revoke_assignment: revokeAssignment,
      },
      { recordErrorOn404: false }
    );
    if (res && res.ok === true) rpcHandled = true;
  } catch (err) {
    if (err instanceof SupabaseOperationError) {
      const rpcMissing = err.status === 404 || err.code === 'PGRST202' || err.code === '42883';
      if (!rpcMissing) throw err;
    } else {
      throw err;
    }
  }

  if (!rpcHandled) {
    await patchAgentFieldsInSupabase(agentId, {
      status: targetStatus,
      is_active: false,
      ...(mode === 'ARCHIVE'
        ? {
            archived_at: nowIso,
            archived_by: actorEmail || 'admin',
            archive_reason: cleanReason,
          }
        : {
            deactivated_at: nowIso,
            deactivated_by: actorEmail || 'admin',
            deactivation_reason: cleanReason,
          }),
      approval_notes: cleanReason,
      reviewed_by: actorEmail || 'admin',
      reviewed_at: nowIso,
      updated_at: nowIso,
    }).catch(async (patchErr) => {
      // If remote DB has older CHECK constraint without DEACTIVATED/ARCHIVED, fall back to SUSPENDED
      if (
        patchErr instanceof SupabaseOperationError &&
        patchErr.code === '23514'
      ) {
        await patchAgentFieldsInSupabase(agentId, {
          status: 'SUSPENDED',
          approval_notes: `[${targetStatus}] ${cleanReason}`,
          reviewed_by: actorEmail || 'admin',
          reviewed_at: nowIso,
          updated_at: nowIso,
        });
        return;
      }
      throw patchErr;
    });

    if (revokeAssignment) {
      await supabasePatchEq('agent_assignments', 'agent_id', agentId, {
        status: 'SUSPENDED',
        updated_at: nowIso,
      }).catch(() => undefined);
    }

    const cardRows = await supabaseSelectSafe<Record<string, unknown>>(
      'agent_id_cards',
      `select=qr_verification_token&agent_id=eq.${encodeURIComponent(agentId)}`
    );
    const tokens = cardRows
      .map((c) => cleanText(c.qr_verification_token))
      .filter(Boolean);
    for (const tok of tokens) {
      await supabasePatchEq('agent_card_verifications', 'token', tok, {
        verification_status: 'REVOKED',
        updated_at: nowIso,
      }).catch(() => undefined);
    }
  }
}

export async function reactivateAgentSoftInSupabase(params: {
  agentId: string;
  actorEmail: string;
  targetStatus?: 'ACTIVE' | 'VERIFIED';
  reactivateAssignment?: boolean;
}): Promise<void> {
  if (!isSupabaseDbReady() || !params.agentId) return;
  const { agentId, actorEmail, targetStatus = 'VERIFIED', reactivateAssignment = true } = params;
  const nowIso = new Date().toISOString();

  let rpcHandled = false;
  try {
    const res = await supabaseRpcDetailed<{ ok?: boolean }>(
      'reactivate_agent_soft',
      {
        p_agent_id: agentId,
        p_actor: actorEmail || 'admin',
        p_target_status: targetStatus,
        p_reactivate_assignment: reactivateAssignment,
      },
      { recordErrorOn404: false }
    );
    if (res && res.ok === true) rpcHandled = true;
  } catch (err) {
    if (err instanceof SupabaseOperationError) {
      const rpcMissing = err.status === 404 || err.code === 'PGRST202' || err.code === '42883';
      if (!rpcMissing) throw err;
    } else {
      throw err;
    }
  }

  if (!rpcHandled) {
    await patchAgentFieldsInSupabase(agentId, {
      status: targetStatus,
      is_active: true,
      deactivated_at: null,
      deactivated_by: null,
      deactivation_reason: null,
      archived_at: null,
      archived_by: null,
      archive_reason: null,
      reviewed_by: actorEmail || 'admin',
      reviewed_at: nowIso,
      updated_at: nowIso,
    });
    if (reactivateAssignment) {
      await supabasePatchEq('agent_assignments', 'agent_id', agentId, {
        status: 'ACTIVE',
        updated_at: nowIso,
      }).catch(() => undefined);
    }
  }
}

export async function removeAgentAssignmentsInSupabase(params: {
  agentId: string;
  mode?: 'DELETE' | 'SUSPEND';
}): Promise<void> {
  if (!isSupabaseDbReady() || !params.agentId) return;
  const mode = params.mode === 'SUSPEND' ? 'SUSPEND' : 'DELETE';
  if (mode === 'SUSPEND') {
    await supabasePatchEq('agent_assignments', 'agent_id', params.agentId, {
      status: 'SUSPENDED',
      updated_at: new Date().toISOString(),
    });
    return;
  }
  await supabaseDeleteEq('agent_assignments', 'agent_id', params.agentId);
}

export async function deleteSingleElectionReportFromSupabase(params: {
  reportId: string;
  agentId?: string | null;
  resetAgentIsUsed?: boolean;
}): Promise<void> {
  if (!isSupabaseDbReady() || !params.reportId) return;
  const { reportId, agentId, resetAgentIsUsed = false } = params;

  let rpcHandled = false;
  try {
    const res = await supabaseRpcDetailed<{ ok?: boolean }>(
      'delete_single_election_report',
      {
        p_report_id: reportId,
        p_reset_agent_is_used: resetAgentIsUsed,
      },
      { recordErrorOn404: false }
    );
    if (res && res.ok === true) rpcHandled = true;
  } catch (err) {
    if (err instanceof SupabaseOperationError) {
      const rpcMissing = err.status === 404 || err.code === 'PGRST202' || err.code === '42883';
      if (!rpcMissing) throw err;
    } else {
      throw err;
    }
  }

  if (!rpcHandled) {
    const ec8aRows = await supabaseSelectSafe<{ id: string }>(
      'ec8a_documents',
      `select=id&report_id=eq.${encodeURIComponent(reportId)}`
    );
    const verTargetIds = Array.from(new Set([reportId, ...ec8aRows.map((d) => cleanText(d.id)).filter(Boolean)]));
    if (verTargetIds.length > 0) {
      await supabaseDeleteIn('verification_records', 'target_id', verTargetIds);
    }
    await supabaseDeleteEq('candidate_vote_scores', 'report_id', reportId);
    await supabaseDeleteEq('ec8a_documents', 'report_id', reportId);
    await supabaseDeleteEq('election_reports', 'id', reportId);

    if (resetAgentIsUsed && agentId) {
      await patchAgentFieldsInSupabase(agentId, {
        is_used: false,
        status: 'VERIFIED',
        updated_at: new Date().toISOString(),
      }).catch(() => undefined);
    }
  }
}

export interface GlobalDeletedRecordRow {
  id: number | string;
  source_schema: string;
  source_table: string;
  record_id: Record<string, unknown> | string | number | null;
  row_data: Record<string, unknown>;
  deleted_at: string;
  deleted_by: string | null;
  deleted_by_email: string | null;
  restored_at: string | null;
  restored_by: string | null;
  status: 'deleted' | 'restored' | 'permanently_deleted' | 'restore_failed' | string;
}

export async function fetchGlobalDeletedRecordsFromSupabase(): Promise<{
  available: boolean;
  rows: GlobalDeletedRecordRow[];
  detail?: string;
}> {
  if (!isSupabaseDbReady()) return { available: false, rows: [], detail: 'Supabase admin not configured' };
  try {
    const rows = await supabaseSelectAll<GlobalDeletedRecordRow>(
      'global_deleted_records',
      'order=deleted_at.desc',
      { timeoutMs: 12000, retries: 1 }
    );
    return { available: true, rows };
  } catch (err) {
    if (err instanceof SupabaseOperationError) {
      const missingTable =
        err.status === 404 ||
        err.code === 'PGRST205' ||
        err.code === '42P01' ||
        /global_deleted_records/i.test(err.pgMessage);
      if (missingTable) {
        return {
          available: false,
          rows: [],
          detail: 'Table public.global_deleted_records is not reachable via service_role in Supabase.',
        };
      }
      return {
        available: false,
        rows: [],
        detail: `${err.code || err.status}: ${err.pgMessage}`,
      };
    }
    return {
      available: false,
      rows: [],
      detail: err instanceof Error ? err.message : 'Unable to query global_deleted_records',
    };
  }
}

export async function updateGlobalDeletedRecordInSupabase(
  backupId: string | number,
  patch: {
    status?: string;
    restored_at?: string | null;
    restored_by?: string | null;
  }
): Promise<void> {
  if (!isSupabaseDbReady() || backupId === '' || backupId === null || backupId === undefined) return;
  const safePatch: Record<string, unknown> = {};
  if (patch.status !== undefined) safePatch.status = patch.status;
  if (patch.restored_at !== undefined) safePatch.restored_at = patch.restored_at;
  if (patch.restored_by !== undefined) safePatch.restored_by = patch.restored_by;
  if (Object.keys(safePatch).length === 0) return;
  try {
    await supabasePatchEq('global_deleted_records', 'id', String(backupId), safePatch);
  } catch {
    // Non-fatal fallback if PostgREST rejects status patch
  }
}

function getConflictColumnForTable(tableName: string): string {
  switch (tableName) {
    case 'agent_card_verifications':
      return 'token';
    case 'portal_settings':
      return 'key';
    case 'media_engagement':
      return 'media_id';
    case 'blocked_ips':
      return 'ip_address';
    case 'application_drafts':
      return 'draft_key';
    case 'translations':
      return 'lang';
    default:
      return 'id';
  }
}

export async function restoreGlobalDeletedRecordInSupabase(params: {
  backupId: string | number;
  restoredBy: string;
  sourceTable?: string;
  recordId?: string;
  rowData?: Record<string, unknown>;
}): Promise<{
  ok: boolean;
  tableName: string;
  recordId: string;
  code?: string;
  error?: string;
}> {
  if (!isSupabaseDbReady()) {
    return {
      ok: true,
      tableName: params.sourceTable || 'unknown',
      recordId: params.recordId || String(params.backupId),
    };
  }

  const rawIdStr = String(params.backupId ?? '').trim();
  const rpcBackupId: number | string = /^\d+$/.test(rawIdStr) ? Number(rawIdStr) : rawIdStr;
  const restorer = params.restoredBy || 'Chief Administrator';

  // 1. Prefer 2-arg restore_global_deleted_record(bigint, text) if deployed via Migration 0017
  try {
    const rpcRes = await supabaseRpcDetailed<{
      ok?: boolean;
      code?: string;
      error?: string;
      table_name?: string;
      record_id?: string;
    }>(
      'restore_global_deleted_record',
      {
        p_backup_id: rpcBackupId,
        p_restored_by: restorer,
      },
      { recordErrorOn404: false }
    );
    if (rpcRes && typeof rpcRes.ok === 'boolean') {
      if (!rpcRes.ok) {
        return {
          ok: false,
          tableName: cleanText(rpcRes.table_name, params.sourceTable || ''),
          recordId: cleanText(rpcRes.record_id, params.recordId || ''),
          code: rpcRes.code || 'RESTORE_FAILED',
          error: rpcRes.error || 'Database restore RPC rejected restoration.',
        };
      }
      return {
        ok: true,
        tableName: cleanText(rpcRes.table_name, params.sourceTable || ''),
        recordId: cleanText(rpcRes.record_id, params.recordId || ''),
      };
    }
  } catch (err) {
    if (err instanceof SupabaseOperationError) {
      const rpcMissing = err.status === 404 || err.code === 'PGRST202' || err.code === '42883';
      if (!rpcMissing) {
        return {
          ok: false,
          tableName: params.sourceTable || '',
          recordId: params.recordId || '',
          code: err.code || String(err.status),
          error: err.pgMessage,
        };
      }
    } else {
      throw err;
    }
  }

  // 2. Fallback to existing production 1-arg restore_deleted_record(p_backup_id BIGINT)
  try {
    const legacyRpcRes = await supabaseRpcDetailed<Record<string, unknown> | null>(
      'restore_deleted_record',
      {
        p_backup_id: rpcBackupId,
      },
      { recordErrorOn404: false }
    );
    if (legacyRpcRes && typeof legacyRpcRes === 'object' && typeof (legacyRpcRes as any).ok === 'boolean') {
      const typed = legacyRpcRes as {
        ok: boolean;
        code?: string;
        error?: string;
        table_name?: string;
        record_id?: string;
      };
      if (!typed.ok) {
        return {
          ok: false,
          tableName: cleanText(typed.table_name, params.sourceTable || ''),
          recordId: cleanText(typed.record_id, params.recordId || ''),
          code: typed.code || 'RESTORE_FAILED',
          error: typed.error || 'Database restore RPC rejected restoration.',
        };
      }
    }
    await updateGlobalDeletedRecordInSupabase(rawIdStr, {
      status: 'restored',
      restored_at: new Date().toISOString(),
      restored_by: restorer,
    });
    return {
      ok: true,
      tableName: params.sourceTable || '',
      recordId: params.recordId || rawIdStr,
    };
  } catch (err) {
    if (err instanceof SupabaseOperationError) {
      const rpcMissing = err.status === 404 || err.code === 'PGRST202' || err.code === '42883';
      if (!rpcMissing) {
        const lowerMsg = err.pgMessage.toLowerCase();
        const inferredCode =
          err.code === '23503' || lowerMsg.includes('foreign key')
            ? 'MISSING_DEPENDENCY'
            : err.code === '23505' || lowerMsg.includes('duplicate key')
              ? 'DUPLICATE_ID'
              : err.code || String(err.status);
        return {
          ok: false,
          tableName: params.sourceTable || '',
          recordId: params.recordId || '',
          code: inferredCode,
          error: err.pgMessage,
        };
      }
    } else {
      throw err;
    }
  }

  // 3. Fallback path if neither RPC is exposed via PostgREST: duplicate-safe REST re-insert
  if (!params.sourceTable || !params.rowData) {
    return {
      ok: false,
      tableName: params.sourceTable || '',
      recordId: params.recordId || '',
      code: 'RPC_MISSING',
      error: 'Database restore RPC is not exposed and row_data snapshot is unavailable.',
    };
  }

  try {
    const conflictCol = getConflictColumnForTable(params.sourceTable);
    const pkValue = params.rowData[conflictCol] !== undefined ? String(params.rowData[conflictCol]) : '';
    if (pkValue) {
      const existing = await supabaseSelectAll<Record<string, unknown>>(
        params.sourceTable,
        `${encodeURIComponent(conflictCol)}=eq.${encodeURIComponent(pkValue)}&select=${encodeURIComponent(conflictCol)}`
      );
      if (existing.length > 0) {
        return {
          ok: false,
          tableName: params.sourceTable,
          recordId: params.recordId || pkValue,
          code: 'DUPLICATE_ID',
          error: `Conflict: active record already exists in ${params.sourceTable} (${conflictCol}=${pkValue}).`,
        };
      }
    }

    await supabaseInsertStrict(params.sourceTable, params.rowData);
    await updateGlobalDeletedRecordInSupabase(rawIdStr, {
      status: 'restored',
      restored_at: new Date().toISOString(),
      restored_by: restorer,
    });
    return {
      ok: true,
      tableName: params.sourceTable,
      recordId: params.recordId || pkValue,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to restore database row.';
    const code = err instanceof SupabaseOperationError ? err.code || String(err.status) : 'RESTORE_FAILED';
    await updateGlobalDeletedRecordInSupabase(rawIdStr, {
      status: 'restore_failed',
      restored_by: restorer,
    });
    return {
      ok: false,
      tableName: params.sourceTable,
      recordId: params.recordId || '',
      code,
      error: msg,
    };
  }
}

export async function ensureGlobalDeleteTriggersInSupabase(): Promise<{
  ok: boolean;
  attachedTables?: string[];
  tableCount?: number;
  error?: string;
}> {
  if (!isSupabaseDbReady()) return { ok: false, error: 'Supabase not configured' };
  try {
    const res = await supabaseRpcDetailed<{
      ok?: boolean;
      attached_tables?: string[];
      table_count?: number;
    }>('attach_global_delete_trigger_to_all_tables', {}, { recordErrorOn404: false });
    return {
      ok: Boolean(res?.ok ?? true),
      attachedTables: Array.isArray(res?.attached_tables) ? res.attached_tables : [],
      tableCount: Number(res?.table_count || 0),
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'RPC attach_global_delete_trigger_to_all_tables unavailable',
    };
  }
}

export async function auditAgentIdCardMismatchesInSupabase(): Promise<{
  available: boolean;
  mismatches: Array<Record<string, unknown>>;
}> {
  if (!isSupabaseDbReady()) return { available: false, mismatches: [] };
  try {
    const rows = await supabaseRpcDetailed<Array<Record<string, unknown>>>(
      'audit_agent_id_card_mismatches',
      {},
      { recordErrorOn404: false }
    );
    return {
      available: true,
      mismatches: Array.isArray(rows) ? rows : [],
    };
  } catch {
    return { available: false, mismatches: [] };
  }
}

export async function syncPrimaryElectionReportToSupabase(
  report: Record<string, unknown>,
  options?: {
    knownAgentIds?: Set<string>;
    knownElectionIds?: Set<string>;
    masterState?: ElectionDatabaseState;
    agentRecord?: StoredAgentRecord;
  }
): Promise<void> {
  if (!isSupabaseDbReady()) return;
  const row = mapElectionReportToRow(
    report,
    options?.knownAgentIds,
    'elec-2026-yabo-shagari',
    options?.knownElectionIds
  );
  try {
    await supabaseUpsert('election_reports', row);
  } catch (err) {
    if (err instanceof SupabaseOperationError && err.code === '23503') {
      const detailText = `${err.pgMessage} ${err.details || ''}`.toLowerCase();
      if (detailText.includes('election_id') && options?.masterState) {
        await syncElectionMasterToSupabase(options.masterState).catch(() => undefined);
        await supabaseUpsert('election_reports', row);
        return;
      }
      // Never upsert or recreate a polling_unit_agents row during report submission.
      if (detailText.includes('agent_id')) {
        const fallbackRow = { ...row, agent_id: null };
        await supabaseUpsert('election_reports', fallbackRow);
        return;
      }
    }
    throw err;
  }
}

export async function syncCandidateVoteScoresToSupabase(
  scores: CandidateVoteScoreRecord[],
  masterState?: ElectionDatabaseState
): Promise<void> {
  if (!isSupabaseDbReady() || !Array.isArray(scores) || scores.length === 0) return;
  const rows = scores.map((s) => ({
    id: s.id,
    report_id: s.reportId,
    election_id: s.electionId,
    candidate_id: s.candidateId,
    party_code: s.partyCode,
    votes: Math.max(0, Number(s.votes || 0)),
  }));
  try {
    await supabaseUpsert('candidate_vote_scores', rows);
  } catch (err) {
    if (err instanceof SupabaseOperationError && err.code === '23503' && masterState) {
      await syncElectionMasterToSupabase(masterState);
      await supabaseUpsert('candidate_vote_scores', rows);
      return;
    }
    throw err;
  }
}

export async function syncElectionReportToSupabase(
  report: Record<string, unknown>,
  scores?: CandidateVoteScoreRecord[],
  ec8aDoc?: Ec8aDocumentRecord
): Promise<void> {
  if (!isSupabaseDbReady()) return;
  await syncPrimaryElectionReportToSupabase(report);
  if (Array.isArray(scores) && scores.length > 0) {
    await syncCandidateVoteScoresToSupabase(scores);
  }
  if (ec8aDoc) {
    await syncEc8aDocumentToSupabase(ec8aDoc);
  }
}

export async function syncEc8aDocumentToSupabase(
  doc: Ec8aDocumentRecord,
  options?: {
    masterState?: ElectionDatabaseState;
    agentRecord?: StoredAgentRecord;
    knownElectionIds?: Set<string>;
  }
): Promise<void> {
  if (!isSupabaseDbReady()) return;
  const row = {
    id: doc.id,
    report_id: doc.reportId,
    agent_id: nullableText(doc.agentId),
    election_id: doc.electionId,
    polling_unit_code: doc.pollingUnitCode,
    polling_unit_name: doc.pollingUnitName,
    ward: doc.ward,
    local_government: doc.localGovernment,
    file_url: doc.fileUrl,
    storage_path: doc.storagePath,
    sha256: doc.sha256,
    verification_status: doc.verificationStatus,
    review_notes: nullableText(doc.reviewNotes),
    reviewed_by: nullableText(doc.reviewedBy),
    reviewed_at: coerceIsoTimestamp(doc.reviewedAt, false),
  };
  try {
    await supabaseUpsert('ec8a_documents', row);
  } catch (err) {
    if (err instanceof SupabaseOperationError && err.code === '23505') {
      const detailText = `${err.pgMessage} ${err.details || ''}`.toLowerCase();
      if (detailText.includes('sha256') || detailText.includes('report')) {
        const { id: _omitId, ...patchWithoutId } = row;
        await supabaseUpsert('ec8a_documents', patchWithoutId, 'report_id,sha256');
        return;
      }
    }
    if (err instanceof SupabaseOperationError && err.code === '23503') {
      const detailText = `${err.pgMessage} ${err.details || ''}`.toLowerCase();
      if (detailText.includes('election_id') && options?.masterState) {
        await syncElectionMasterToSupabase(options.masterState).catch(() => undefined);
        await supabaseUpsert('ec8a_documents', row);
        return;
      }
      // Strictly avoid touching polling_unit_agents during EC8A document upload retries/writes.
      if (detailText.includes('agent_id')) {
        const fallbackDocRow = { ...row, agent_id: null };
        await supabaseUpsert('ec8a_documents', fallbackDocRow);
        return;
      }
    }
    throw err;
  }
}

export async function syncElectionIncidentToSupabase(inc: {
  id: string;
  agentId?: string;
  pollingUnitCode: string;
  pollingUnitName: string;
  ward?: string;
  localGovernment?: string;
  category: string;
  severity: string;
  description: string;
  status: string;
  adminResponse?: string;
  respondedBy?: string;
  respondedAt?: string;
  adminRespondedBy?: string;
  adminRespondedAt?: string;
  createdAt?: string;
  submittedAt?: string;
}): Promise<void> {
  if (!isSupabaseDbReady()) return;
  await supabaseUpsert('election_incidents', {
    id: inc.id,
    agent_id: nullableText(inc.agentId),
    polling_unit_code: cleanText(inc.pollingUnitCode),
    polling_unit_name: cleanText(inc.pollingUnitName),
    ward: cleanText(inc.ward),
    local_government: cleanText(inc.localGovernment),
    category: cleanText(inc.category, 'Logistics'),
    severity: (['Low', 'Medium', 'High', 'Critical'] as const).includes(inc.severity as 'Low' | 'Medium' | 'High' | 'Critical')
      ? inc.severity
      : 'Medium',
    description: cleanText(inc.description, 'Incident report'),
    status: (['OPEN', 'ACKNOWLEDGED', 'RESOLVED'] as const).includes(inc.status as 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED')
      ? inc.status
      : 'OPEN',
    admin_response: nullableText(inc.adminResponse),
    responded_by: nullableText(inc.adminRespondedBy || inc.respondedBy),
    responded_at: coerceIsoTimestamp(inc.adminRespondedAt || inc.respondedAt, false),
    created_at: coerceIsoTimestamp(inc.createdAt || inc.submittedAt, true),
  });
}

export async function syncNotificationToSupabase(n: NotificationRecord): Promise<void> {
  if (!isSupabaseDbReady()) return;
  await supabaseUpsert('notifications', {
    id: n.id,
    recipient_id: n.recipientId,
    recipient_role: n.recipientRole === 'ADMIN' ? 'ADMIN' : 'AGENT',
    title: n.title,
    message: n.message,
    category: n.category || 'GENERAL',
    is_read: Boolean(n.isRead),
    created_at: coerceIsoTimestamp(n.createdAt, true),
  });
}

export async function syncVerificationRecordToSupabase(v: VerificationRecordEntry): Promise<void> {
  if (!isSupabaseDbReady()) return;
  await supabaseUpsert('verification_records', {
    id: v.id,
    target_type: v.targetType,
    target_id: v.targetId,
    agent_id: nullableText(v.agentId),
    decision: v.decision,
    reviewer_email: v.reviewerEmail,
    notes: cleanText(v.notes),
    created_at: coerceIsoTimestamp(v.createdAt, true),
  });
}

export async function syncElectionAuditLogToSupabase(a: ElectionAuditEntry): Promise<void> {
  if (!isSupabaseDbReady()) return;
  await supabaseUpsert('election_audit_logs', {
    id: a.id,
    actor_email: a.actorEmail,
    actor_role: a.actorRole,
    action: a.action,
    entity_type: a.entityType,
    entity_id: a.entityId,
    status: a.status,
    ip_address: nullableText(a.ip),
    details: cleanText(a.details),
    created_at: coerceIsoTimestamp(a.createdAt, true),
  });
}

// ==================== BACKUPS IN POSTGRESQL ====================

export async function saveBackupToSupabase(snapshot: {
  id: string;
  createdAt: string;
  dateKey: string;
  trigger: 'manual' | 'scheduled' | 'pre-restore';
  createdBy: string;
  sizeBytes: number;
  sha256: string;
  recordCounts: Record<string, number>;
  data: Record<string, unknown>;
}): Promise<void> {
  if (!isSupabaseDbReady()) return;
  await supabaseUpsert('portal_backups', {
    id: snapshot.id,
    date_key: coerceIsoDate(snapshot.dateKey, 0),
    checksum: snapshot.sha256,
    trigger_type: snapshot.trigger,
    size_bytes: Math.max(0, Number(snapshot.sizeBytes || 0)),
    record_counts: snapshot.recordCounts || {},
    payload_json: snapshot.data || {},
    created_by: cleanText(snapshot.createdBy, 'system'),
    created_at: coerceIsoTimestamp(snapshot.createdAt, true),
  });
}

export async function listBackupsFromSupabase(): Promise<Array<{
  id: string;
  createdAt: string;
  dateKey: string;
  trigger: 'manual' | 'scheduled' | 'pre-restore';
  createdBy: string;
  sizeBytes: number;
  sha256: string;
  recordCounts: Record<string, number>;
}>> {
  if (!isSupabaseDbReady()) return [];
  const rows = await supabaseSelectAll<Record<string, unknown>>('portal_backups', 'order=created_at.desc');
  return rows.map((r) => ({
    id: cleanText(r.id),
    createdAt: cleanText(r.created_at),
    dateKey: cleanText(r.date_key),
    trigger: cleanText(r.trigger_type, 'manual') as 'manual' | 'scheduled' | 'pre-restore',
    createdBy: cleanText(r.created_by, 'system'),
    sizeBytes: Number(r.size_bytes || 0),
    sha256: cleanText(r.checksum),
    recordCounts: (r.record_counts && typeof r.record_counts === 'object' ? r.record_counts : {}) as Record<string, number>,
  }));
}

export async function getBackupFromSupabase(id: string): Promise<{
  id: string;
  createdAt: string;
  dateKey: string;
  trigger: 'manual' | 'scheduled' | 'pre-restore';
  createdBy: string;
  sizeBytes: number;
  sha256: string;
  recordCounts: Record<string, number>;
  data: Record<string, unknown>;
} | null> {
  if (!isSupabaseDbReady()) return null;
  const rows = await supabaseSelectAll<Record<string, unknown>>('portal_backups', `id=eq.${encodeURIComponent(id)}`);
  if (rows.length === 0) return null;
  const r = rows[0];
  return {
    id: cleanText(r.id),
    createdAt: cleanText(r.created_at),
    dateKey: cleanText(r.date_key),
    trigger: cleanText(r.trigger_type, 'manual') as 'manual' | 'scheduled' | 'pre-restore',
    createdBy: cleanText(r.created_by, 'system'),
    sizeBytes: Number(r.size_bytes || 0),
    sha256: cleanText(r.checksum),
    recordCounts: (r.record_counts && typeof r.record_counts === 'object' ? r.record_counts : {}) as Record<string, number>,
    data: (r.payload_json && typeof r.payload_json === 'object' ? r.payload_json : {}) as Record<string, unknown>,
  };
}

export async function deleteBackupFromSupabase(id: string): Promise<void> {
  if (!isSupabaseDbReady()) return;
  await supabaseDeleteEq('portal_backups', 'id', id);
}

// ==================== TARGETED LIVE AUTHORITATIVE DOMAIN READERS ====================

export async function fetchPortalSettingsMapFromSupabase(): Promise<Map<string, Record<string, unknown>>> {
  const settingsRows = await supabaseSelectAll<Record<string, unknown>>('portal_settings');
  const map = new Map<string, Record<string, unknown>>();
  for (const row of settingsRows) {
    if (typeof row.key === 'string' && row.payload && typeof row.payload === 'object') {
      map.set(row.key, row.payload as Record<string, unknown>);
    }
  }
  return map;
}

export async function fetchProjectsFromSupabase(): Promise<Project[]> {
  const rows = await supabaseSelectAll<Record<string, unknown>>('projects', 'order=created_at.desc');
  return rows.map(mapRowToProject);
}

export async function fetchLegislativeFromSupabase(): Promise<LegislativeRecord[]> {
  const rows = await supabaseSelectAll<Record<string, unknown>>('legislative_records', 'order=created_at.desc');
  return rows.map(mapRowToLegislative);
}

export async function fetchProgramsFromSupabase(): Promise<EmpowermentProgram[]> {
  const rows = await supabaseSelectAll<Record<string, unknown>>('empowerment_programs', 'order=created_at.desc');
  return rows.map(mapRowToProgram);
}

export async function fetchNewsFromSupabase(): Promise<NewsArticle[]> {
  const rows = await supabaseSelectAll<Record<string, unknown>>('news_articles', 'order=created_at.desc');
  return rows.map(mapRowToNews);
}

export async function fetchGalleryFromSupabase(): Promise<GalleryItem[]> {
  const rows = await supabaseSelectAll<Record<string, unknown>>('gallery_items', 'order=created_at.desc');
  return rows.map(mapRowToGallery);
}

export async function fetchContactsFromSupabase(): Promise<ContactSubmission[]> {
  const rows = await supabaseSelectAll<Record<string, unknown>>('contact_submissions', 'order=created_at.desc');
  return rows.map(mapRowToContact);
}

export async function fetchApplicationsFromSupabase(): Promise<ProgramApplication[]> {
  const rows = await supabaseSelectAll<Record<string, unknown>>('program_applications', 'order=created_at.desc');
  return rows.map(mapRowToApplication);
}

export async function fetchApplicationDraftByKeyFromSupabase(
  draftKey: string
): Promise<{ draftKey: string; programId: string; step: number; data: Record<string, unknown>; savedAt: string } | null> {
  const rows = await supabaseSelectAll<Record<string, unknown>>(
    'application_drafts',
    `draft_key=eq.${encodeURIComponent(draftKey)}`
  );
  if (rows.length === 0) return null;
  const d = rows[0];
  return {
    draftKey: cleanText(d.draft_key),
    programId: cleanText(d.program_id),
    step: Number(d.step || 1),
    data: (d.data && typeof d.data === 'object' ? d.data : {}) as Record<string, unknown>,
    savedAt: cleanText(d.updated_at, new Date().toISOString()),
  };
}

export async function fetchPetitionsFromSupabase(): Promise<ProgramApplication[]> {
  const rows = await supabaseSelectAll<Record<string, unknown>>('citizen_petitions', 'order=created_at.desc');
  return rows.map(mapRowToPetition);
}

export async function fetchTownHallFromSupabase(): Promise<TownHallTopic[]> {
  const [topicRows, topicCommentRows] = await Promise.all([
    supabaseSelectAll<Record<string, unknown>>('town_hall_topics', 'order=created_at.desc'),
    supabaseSelectAll<Record<string, unknown>>('town_hall_comments', 'order=created_at.asc'),
  ]);
  const commentsByTopic = new Map<string, TownHallTopic['comments']>();
  for (const c of topicCommentRows) {
    const topicId = cleanText(c.topic_id);
    if (!topicId) continue;
    const list = commentsByTopic.get(topicId) || [];
    list.push({
      id: cleanText(c.id),
      author: cleanText(c.author),
      text: cleanText(c.comment_text),
      date: cleanText(c.comment_date),
      isVerifiedConstituent: Boolean(c.is_verified_constituent),
    });
    commentsByTopic.set(topicId, list);
  }
  return topicRows.map((t) => {
    const comments = commentsByTopic.get(cleanText(t.id)) || [];
    return {
      id: cleanText(t.id),
      title: cleanText(t.title),
      category: cleanText(t.category),
      description: cleanText(t.description),
      author: cleanText(t.author),
      date: cleanText(t.topic_date),
      votes: Number(t.votes || 0),
      commentsCount: comments.length || Number(t.comments_count || 0),
      status: cleanText(t.status, 'Open') as TownHallTopic['status'],
      comments,
    };
  });
}

export async function fetchMediaEngagementFromSupabase(): Promise<Record<string, MediaEngagementItem>> {
  const [engagementRows, mediaCommentRows] = await Promise.all([
    supabaseSelectAll<Record<string, unknown>>('media_engagement'),
    supabaseSelectAll<Record<string, unknown>>('media_comments', 'order=created_at.asc'),
  ]);
  const mediaCommentsByMedia = new Map<string, MediaEngagementItem['comments']>();
  for (const mc of mediaCommentRows) {
    const mId = cleanText(mc.media_id);
    if (!mId) continue;
    const list = mediaCommentsByMedia.get(mId) || [];
    list.push({
      id: cleanText(mc.id),
      author: cleanText(mc.author),
      ward: cleanText(mc.ward),
      text: cleanText(mc.comment_text),
      date: cleanText(mc.display_date),
      likes: Number(mc.likes || 0),
    });
    mediaCommentsByMedia.set(mId, list);
  }
  const result: Record<string, MediaEngagementItem> = {};
  for (const me of engagementRows) {
    const mId = cleanText(me.media_id);
    if (!mId) continue;
    result[mId] = {
      mediaId: mId,
      views: Number(me.views || 0),
      likes: Number(me.likes || 0),
      updatedAt: cleanText(me.updated_at, new Date().toISOString()),
      comments: mediaCommentsByMedia.get(mId) || [],
    };
  }
  return result;
}

export async function fetchAnalyticsFromSupabase(): Promise<AnalyticsStateShape | null> {
  const [settingsRows, analyticsDailyRows, analyticsEventRows] = await Promise.all([
    supabaseSelectAll<Record<string, unknown>>('portal_settings', 'key=eq.analytics_meta'),
    supabaseSelectAll<Record<string, unknown>>('site_analytics_daily', 'order=date_key.desc'),
    supabaseSelectAll<Record<string, unknown>>('site_analytics_events', 'order=created_at.desc'),
  ]);
  const analyticsMeta = (settingsRows[0]?.payload && typeof settingsRows[0].payload === 'object'
    ? settingsRows[0].payload
    : undefined) as Record<string, unknown> | undefined;
  if (!analyticsMeta && analyticsDailyRows.length === 0 && analyticsEventRows.length === 0) {
    return null;
  }
  const dailyVisits: AnalyticsStateShape['dailyVisits'] = {};
  for (const row of analyticsDailyRows) {
    const dateKey = cleanText(row.date_key);
    if (!dateKey) continue;
    dailyVisits[dateKey] = {
      date: dateKey,
      views: Number(row.views || 0),
      visits: Number(row.visits || 0),
    };
  }
  return {
    baselineDate: cleanText(analyticsMeta?.baselineDate, new Date().toISOString()),
    totalPageViews: Number(analyticsMeta?.totalPageViews || 0),
    totalVisits: Number(analyticsMeta?.totalVisits || 0),
    uniqueVisitors: Array.isArray(analyticsMeta?.uniqueVisitors) ? (analyticsMeta.uniqueVisitors as string[]) : [],
    topPages: (analyticsMeta?.topPages && typeof analyticsMeta?.topPages === 'object'
      ? analyticsMeta.topPages
      : {}) as AnalyticsStateShape['topPages'],
    deviceCategories: (analyticsMeta?.deviceCategories && typeof analyticsMeta?.deviceCategories === 'object'
      ? analyticsMeta.deviceCategories
      : { desktop: 0, mobile: 0, tablet: 0 }) as AnalyticsStateShape['deviceCategories'],
    trafficSources: (analyticsMeta?.trafficSources && typeof analyticsMeta?.trafficSources === 'object'
      ? analyticsMeta.trafficSources
      : {}) as Record<string, number>,
    dailyVisits,
    recentActivity:
      analyticsEventRows.length > 0
        ? analyticsEventRows.slice(0, 50).map((ev) => ({
            id: cleanText(ev.id),
            path: cleanText(ev.path),
            title: cleanText(ev.title),
            timestamp: cleanText(ev.created_at, new Date().toISOString()),
            device: normalizeDevice(ev.device),
            source: cleanText(ev.source, 'Direct'),
            visitorIdShort: cleanText(ev.visitor_id_short),
          }))
        : Array.isArray(analyticsMeta?.recentActivity)
          ? (analyticsMeta.recentActivity as AnalyticsStateShape['recentActivity'])
          : [],
  };
}

// ==================== FULL AUTHORITATIVE COLD-START HYDRATION ====================

interface SafeSelectResult<T> {
  table: string;
  ok: boolean;
  rows: T[];
  detail?: string;
}

async function safeSelectAll<T = Record<string, unknown>>(
  table: string,
  extraQuery = ''
): Promise<SafeSelectResult<T>> {
  try {
    const rows = await supabaseSelectAll<T>(table, extraQuery, {
      timeoutMs: 15000,
      retries: 2,
    });
    return { table, ok: true, rows };
  } catch (err) {
    if (err instanceof SupabaseOperationError) {
      const codePart = err.code ? ` code=${err.code}` : '';
      const hintPart = err.hint ? ` hint=${err.hint}` : '';
      return {
        table,
        ok: false,
        rows: [],
        detail: `${table}: HTTP ${err.status}${codePart} (${err.pgMessage})${hintPart}`,
      };
    }
    const msg = err instanceof Error ? err.message : 'Unknown error reading table.';
    recordPersistenceError({
      operation: 'SELECT',
      table,
      status: 500,
      message: msg,
    });
    return {
      table,
      ok: false,
      rows: [],
      detail: `${table}: ${msg}`,
    };
  }
}

async function safeSelectLimited<T = Record<string, unknown>>(
  table: string,
  extraQuery = '',
  limit = 250,
  timeoutMs = 12000,
  maxRetries = 2
): Promise<SafeSelectResult<T>> {
  const suffix = extraQuery ? (extraQuery.startsWith('&') ? extraQuery : `&${extraQuery}`) : '';
  let lastError: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const result = await runWithSupabaseReadLimit(async (): Promise<SafeSelectResult<T>> => {
        const res = await supabaseRestRequest(
          `/rest/v1/${table}?select=*${suffix}&limit=${Math.max(1, Math.floor(limit))}`,
          {
            method: 'GET',
            useServiceRole: true,
            timeoutMs,
          }
        );
        if (!res.ok) {
          const errText = await res.text().catch(() => '');
          if ((res.status === 502 || res.status === 503 || res.status === 504 || res.status === 408 || res.status === 429) && attempt < maxRetries) {
            throw new SupabaseOperationError({
              table,
              operation: 'SELECT',
              status: res.status,
              pgMessage: `HTTP ${res.status}`,
              rawBody: errText,
            });
          }
          return {
            table,
            ok: false,
            rows: [],
            detail: `${table}: HTTP ${res.status} (${errText.slice(0, 180) || 'Read failed'})`,
          };
        }
        const rows = (await res.json()) as T[];
        return { table, ok: true, rows: Array.isArray(rows) ? rows : [] };
      });
      return result;
    } catch (err) {
      lastError = err;
      if (attempt < maxRetries && isTransientSupabaseError(err)) {
        await new Promise((resolve) => setTimeout(resolve, 300 * (attempt + 1)));
        continue;
      }
      break;
    }
  }

  if (lastError instanceof SupabaseOperationError) {
    const codePart = lastError.code ? ` code=${lastError.code}` : '';
    const hintPart = lastError.hint ? ` hint=${lastError.hint}` : '';
    return {
      table,
      ok: false,
      rows: [],
      detail: `${table}: HTTP ${lastError.status}${codePart} (${lastError.pgMessage})${hintPart}`,
    };
  }
  const msg = lastError instanceof Error ? lastError.message : 'Unknown error reading table.';
  recordPersistenceError({
    operation: 'SELECT',
    table,
    status: 500,
    message: msg,
  });
  return {
    table,
    ok: false,
    rows: [],
    detail: `${table}: ${msg}`,
  };
}

function collectFailedTables(results: Array<SafeSelectResult<unknown>>): {
  failedTables: string[];
  failedDetails: string[];
} {
  const failedTables: string[] = [];
  const failedDetails: string[] = [];
  for (const r of results) {
    if (!r.ok) {
      failedTables.push(r.table);
      if (r.detail) failedDetails.push(r.detail);
    }
  }
  return { failedTables, failedDetails };
}

export async function loadFullPortalStateFromSupabase(): Promise<HydratedPortalState> {
  const results = await Promise.all([
    safeSelectAll<Record<string, unknown>>('portal_settings'),
    safeSelectAll<Record<string, unknown>>('projects', 'order=created_at.desc'),
    safeSelectAll<Record<string, unknown>>('legislative_records', 'order=created_at.desc'),
    safeSelectAll<Record<string, unknown>>('empowerment_programs', 'order=created_at.desc'),
    safeSelectAll<Record<string, unknown>>('news_articles', 'order=created_at.desc'),
    safeSelectAll<Record<string, unknown>>('gallery_items', 'order=created_at.desc'),
    safeSelectAll<Record<string, unknown>>('contact_submissions', 'order=created_at.desc'),
    safeSelectAll<Record<string, unknown>>('program_applications', 'order=created_at.desc'),
    safeSelectAll<Record<string, unknown>>('citizen_petitions', 'order=created_at.desc'),
    safeSelectAll<Record<string, unknown>>('application_drafts', 'order=updated_at.desc'),
    safeSelectAll<Record<string, unknown>>('town_hall_topics', 'order=created_at.desc'),
    safeSelectAll<Record<string, unknown>>('town_hall_comments', 'order=created_at.asc'),
    safeSelectAll<Record<string, unknown>>('media_engagement'),
    safeSelectAll<Record<string, unknown>>('media_comments', 'order=created_at.asc'),
    safeSelectAll<Record<string, unknown>>('site_analytics_daily', 'order=date_key.desc'),
    safeSelectAll<Record<string, unknown>>('site_analytics_events', 'order=created_at.desc'),
  ]);

  const [
    settingsRes,
    projectRes,
    legislativeRes,
    programRes,
    newsRes,
    galleryRes,
    contactRes,
    applicationRes,
    petitionRes,
    draftRes,
    topicRes,
    topicCommentRes,
    engagementRes,
    mediaCommentRes,
    analyticsDailyRes,
    analyticsEventRes,
  ] = results;

  const settingsRows = settingsRes.rows;
  const projectRows = projectRes.rows;
  const legislativeRows = legislativeRes.rows;
  const programRows = programRes.rows;
  const newsRows = newsRes.rows;
  const galleryRows = galleryRes.rows;
  const contactRows = contactRes.rows;
  const applicationRows = applicationRes.rows;
  const petitionRows = petitionRes.rows;
  const draftRows = draftRes.rows;
  const topicRows = topicRes.rows;
  const topicCommentRows = topicCommentRes.rows;
  const engagementRows = engagementRes.rows;
  const mediaCommentRows = mediaCommentRes.rows;
  const analyticsDailyRows = analyticsDailyRes.rows;
  const analyticsEventRows = analyticsEventRes.rows;
  const { failedTables, failedDetails } = collectFailedTables(results);

  const settingsMap = new Map<string, Record<string, unknown>>();
  for (const row of settingsRows) {
    if (typeof row.key === 'string' && row.payload && typeof row.payload === 'object') {
      settingsMap.set(row.key, row.payload as Record<string, unknown>);
    }
  }

  const seededFlag = settingsMap.get('portal_seeded_v1')?.seeded === true;
  const stats = settingsMap.get('stats') as PortalStatsPayload | undefined;
  const translations = settingsMap.get('translations') as Partial<Translations> | undefined;
  const analyticsMeta = settingsMap.get('analytics_meta');

  const commentsByTopic = new Map<string, TownHallTopic['comments']>();
  for (const c of topicCommentRows) {
    const topicId = cleanText(c.topic_id);
    if (!topicId) continue;
    const list = commentsByTopic.get(topicId) || [];
    list.push({
      id: cleanText(c.id),
      author: cleanText(c.author),
      text: cleanText(c.comment_text),
      date: cleanText(c.comment_date),
      isVerifiedConstituent: Boolean(c.is_verified_constituent),
    });
    commentsByTopic.set(topicId, list);
  }

  const townHallTopics: TownHallTopic[] = topicRows.map((t) => {
    const comments = commentsByTopic.get(cleanText(t.id)) || [];
    return {
      id: cleanText(t.id),
      title: cleanText(t.title),
      category: cleanText(t.category),
      description: cleanText(t.description),
      author: cleanText(t.author),
      date: cleanText(t.topic_date),
      votes: Number(t.votes || 0),
      commentsCount: comments.length || Number(t.comments_count || 0),
      status: cleanText(t.status, 'Open') as TownHallTopic['status'],
      comments,
    };
  });

  const mediaCommentsByMedia = new Map<string, MediaEngagementItem['comments']>();
  for (const mc of mediaCommentRows) {
    const mId = cleanText(mc.media_id);
    if (!mId) continue;
    const list = mediaCommentsByMedia.get(mId) || [];
    list.push({
      id: cleanText(mc.id),
      author: cleanText(mc.author),
      ward: cleanText(mc.ward),
      text: cleanText(mc.comment_text),
      date: cleanText(mc.display_date),
      likes: Number(mc.likes || 0),
    });
    mediaCommentsByMedia.set(mId, list);
  }

  const mediaEngagement: Record<string, MediaEngagementItem> = {};
  for (const me of engagementRows) {
    const mId = cleanText(me.media_id);
    if (!mId) continue;
    mediaEngagement[mId] = {
      mediaId: mId,
      views: Number(me.views || 0),
      likes: Number(me.likes || 0),
      updatedAt: cleanText(me.updated_at, new Date().toISOString()),
      comments: mediaCommentsByMedia.get(mId) || [],
    };
  }

  const applicationDrafts: HydratedPortalState['applicationDrafts'] = {};
  for (const d of draftRows) {
    const k = cleanText(d.draft_key);
    if (!k) continue;
    applicationDrafts[k] = {
      draftKey: k,
      programId: cleanText(d.program_id),
      step: Number(d.step || 1),
      data: (d.data && typeof d.data === 'object' ? d.data : {}) as Record<string, unknown>,
      savedAt: cleanText(d.updated_at, new Date().toISOString()),
    };
  }

  let analytics: AnalyticsStateShape | undefined;
  if (analyticsMeta || analyticsDailyRows.length > 0 || analyticsEventRows.length > 0) {
    const dailyVisits: AnalyticsStateShape['dailyVisits'] = {};
    for (const row of analyticsDailyRows) {
      const dateKey = cleanText(row.date_key);
      if (!dateKey) continue;
      dailyVisits[dateKey] = {
        date: dateKey,
        views: Number(row.views || 0),
        visits: Number(row.visits || 0),
      };
    }
    analytics = {
      baselineDate: cleanText(analyticsMeta?.baselineDate, new Date().toISOString()),
      totalPageViews: Number(analyticsMeta?.totalPageViews || 0),
      totalVisits: Number(analyticsMeta?.totalVisits || 0),
      uniqueVisitors: Array.isArray(analyticsMeta?.uniqueVisitors) ? (analyticsMeta.uniqueVisitors as string[]) : [],
      topPages: (analyticsMeta?.topPages && typeof analyticsMeta.topPages === 'object'
        ? analyticsMeta.topPages
        : {}) as AnalyticsStateShape['topPages'],
      deviceCategories: (analyticsMeta?.deviceCategories && typeof analyticsMeta.deviceCategories === 'object'
        ? analyticsMeta.deviceCategories
        : { desktop: 0, mobile: 0, tablet: 0 }) as AnalyticsStateShape['deviceCategories'],
      trafficSources: (analyticsMeta?.trafficSources && typeof analyticsMeta.trafficSources === 'object'
        ? analyticsMeta.trafficSources
        : {}) as Record<string, number>,
      dailyVisits,
      recentActivity:
        analyticsEventRows.length > 0
          ? analyticsEventRows.slice(0, 50).map((ev) => ({
              id: cleanText(ev.id),
              path: cleanText(ev.path),
              title: cleanText(ev.title),
              timestamp: cleanText(ev.created_at, new Date().toISOString()),
              device: normalizeDevice(ev.device),
              source: cleanText(ev.source, 'Direct'),
              visitorIdShort: cleanText(ev.visitor_id_short),
            }))
          : Array.isArray(analyticsMeta?.recentActivity)
            ? (analyticsMeta.recentActivity as AnalyticsStateShape['recentActivity'])
            : [],
    };
  }

  return {
    seeded: seededFlag,
    stats,
    translations,
    analytics,
    projects: projectRows.map(mapRowToProject),
    legislative: legislativeRows.map(mapRowToLegislative),
    programs: programRows.map(mapRowToProgram),
    news: newsRows.map(mapRowToNews),
    gallery: galleryRows.map(mapRowToGallery),
    contacts: contactRows.map(mapRowToContact),
    applications: applicationRows.map(mapRowToApplication),
    petitions: petitionRows.map(mapRowToPetition),
    applicationDrafts,
    townHallTopics,
    mediaEngagement,
    failedTables,
    failedDetails,
  };
}

export async function pushInitialPortalStateToSupabase(
  state: {
    stats: PortalStatsPayload;
    translations: Translations;
    projects: Project[];
    legislative: LegislativeRecord[];
    programs: EmpowermentProgram[];
    news: NewsArticle[];
    gallery: GalleryItem[];
    contacts: ContactSubmission[];
    applications: ProgramApplication[];
    petitions: ProgramApplication[];
    townHallTopics: TownHallTopic[];
    mediaEngagement: Record<string, MediaEngagementItem>;
    analytics: AnalyticsStateShape;
  },
  options?: { onlyInsertMissing?: boolean }
): Promise<void> {
  if (!isSupabaseDbReady()) return;
  const onlyInsertMissing = Boolean(options?.onlyInsertMissing);
  const writeFn = onlyInsertMissing ? supabaseInsertIfMissing : supabaseUpsert;

  await syncPortalSettingToSupabase('stats', state.stats, 'seed', onlyInsertMissing);
  await syncPortalSettingToSupabase('translations', state.translations, 'seed', onlyInsertMissing);

  if (state.projects.length > 0) {
    await writeFn('projects', state.projects.map(mapProjectToRow));
  }
  if (state.legislative.length > 0) {
    await writeFn('legislative_records', state.legislative.map(mapLegislativeToRow));
  }
  if (state.programs.length > 0) {
    await writeFn('empowerment_programs', state.programs.map(mapProgramToRow));
  }
  if (state.news.length > 0) {
    await writeFn('news_articles', state.news.map(mapNewsToRow));
  }
  if (state.gallery.length > 0) {
    await writeFn('gallery_items', state.gallery.map(mapGalleryToRow));
  }
  if (state.contacts.length > 0) {
    await writeFn('contact_submissions', state.contacts.map(mapContactToRow));
  }
  const progIds = new Set(state.programs.map((p) => p.id));
  if (state.applications.length > 0) {
    await writeFn('program_applications', state.applications.map((a) => mapApplicationToRow(a, progIds)));
  }
  if (state.petitions.length > 0) {
    await writeFn('citizen_petitions', state.petitions.map(mapPetitionToRow));
  }
  for (const t of state.townHallTopics) {
    await syncTopicToSupabase(t, onlyInsertMissing);
  }
  for (const me of Object.values(state.mediaEngagement)) {
    await syncMediaEngagementToSupabase(me, onlyInsertMissing);
  }
  await syncAnalyticsToSupabase(state.analytics, onlyInsertMissing);
  await syncPortalSettingToSupabase('portal_seeded_v1', { seeded: true, seededAt: new Date().toISOString() }, 'seed', onlyInsertMissing);
}

export async function loadAuthStateFromSupabase(): Promise<HydratedAuthState> {
  const [userRes, logRes, ipRes, settingsRes, revokedSessionIds] = await Promise.all([
    safeSelectAll<Record<string, unknown>>('admin_users'),
    safeSelectLimited<Record<string, unknown>>('auth_audit_logs', 'order=created_at.desc', 250, 12000),
    safeSelectAll<Record<string, unknown>>('blocked_ips'),
    safeSelectAll<Record<string, unknown>>('portal_settings', 'key=eq.security_state'),
    loadActiveRevokedSessionsFromSupabase('admin'),
  ]);
  const results = [userRes, logRes, ipRes, settingsRes];
  const userRows = userRes.rows;
  const logRows = logRes.rows;
  const ipRows = ipRes.rows;
  const settingsRows = settingsRes.rows;
  const { failedTables, failedDetails } = collectFailedTables(results);

  const secPayload = (settingsRows[0]?.payload && typeof settingsRows[0].payload === 'object'
    ? settingsRows[0].payload
    : {}) as Record<string, unknown>;

  return {
    users: userRows.map(mapRowToAdminUser),
    auditLogs: logRows.slice(0, 250).map((r) => ({
      id: cleanText(r.id),
      timestamp: cleanText(r.created_at, new Date().toISOString()),
      email: cleanText(r.actor_email),
      role: cleanText(r.actor_role),
      action: cleanText(r.action),
      status: cleanText(r.status, 'SUCCESS') as AuthAuditLog['status'],
      ip: cleanText(r.ip_address, 'unknown'),
      details: cleanText(r.details),
    })),
    blockedIps: ipRows.map((r) => ({
      ip: cleanText(r.ip_address),
      reason: cleanText(r.reason),
      blockedAt: cleanText(r.created_at, new Date().toISOString()),
      blockedBy: cleanText(r.blocked_by, 'admin'),
    })),
    bootstrapClaimed: Boolean(secPayload.bootstrapClaimed),
    emergencyLockdown: Boolean(secPayload.emergencyLockdown),
    revokedSessionIds,
    failedTables,
    failedDetails,
  };
}

export async function loadElectionStateFromSupabase(): Promise<
  Partial<ElectionDatabaseState> & { failedTables?: string[]; failedDetails?: string[] }
> {
  const [results, revokedSessionIds] = await Promise.all([
    Promise.all([
      safeSelectAll<Record<string, unknown>>('elections'),
      safeSelectAll<Record<string, unknown>>('political_parties'),
      safeSelectAll<Record<string, unknown>>('candidates'),
      safeSelectAll<Record<string, unknown>>('lgas'),
      safeSelectAll<Record<string, unknown>>('wards'),
      safeSelectAll<Record<string, unknown>>('polling_units'),
      safeSelectAll<Record<string, unknown>>('polling_unit_agents', 'order=created_at.desc'),
      safeSelectAll<Record<string, unknown>>('agent_assignments'),
      safeSelectAll<Record<string, unknown>>('agent_id_cards', 'order=created_at.desc'),
      safeSelectAll<Record<string, unknown>>('election_reports', 'order=submitted_at.desc'),
      safeSelectAll<Record<string, unknown>>('candidate_vote_scores'),
      safeSelectAll<Record<string, unknown>>('ec8a_documents', 'order=created_at.desc'),
      safeSelectAll<Record<string, unknown>>('election_incidents', 'order=created_at.desc'),
      safeSelectAll<Record<string, unknown>>('notifications', 'order=created_at.desc'),
      safeSelectAll<Record<string, unknown>>('verification_records', 'order=created_at.desc'),
      safeSelectAll<Record<string, unknown>>('election_audit_logs', 'order=created_at.desc'),
    ]),
    loadActiveRevokedSessionsFromSupabase('agent'),
  ]);

  const [
    electionsRes,
    partyRes,
    candidateRes,
    lgaRes,
    wardRes,
    puRes,
    agentRes,
    assignmentRes,
    cardRes,
    reportRes,
    scoreRes,
    ec8aRes,
    incidentRes,
    notifRes,
    verifRes,
    auditRes,
  ] = results;

  const electionsRows = electionsRes.rows;
  const partyRows = partyRes.rows;
  const candidateRows = candidateRes.rows;
  const lgaRows = lgaRes.rows;
  const wardRows = wardRes.rows;
  const puRows = puRes.rows;
  const agentRows = agentRes.rows;
  const assignmentRows = assignmentRes.rows;
  const cardRows = cardRes.rows;
  const reportRows = reportRes.rows;
  const scoreRows = scoreRes.rows;
  const ec8aRows = ec8aRes.rows;
  const incidentRows = incidentRes.rows;
  const notifRows = notifRes.rows;
  const verifRows = verifRes.rows;
  const auditRows = auditRes.rows;
  const { failedTables, failedDetails } = collectFailedTables(results);

  return {
    failedTables,
    failedDetails,
    revokedSessionIds,
    elections: electionsRows.map((r): ElectionRecord => ({
      id: cleanText(r.id),
      title: cleanText(r.title),
      constituency: cleanText(r.constituency),
      electionType: cleanText(r.election_type),
      electionDate: cleanText(r.election_date),
      status: cleanText(r.status, 'ACTIVE') as ElectionRecord['status'],
      createdAt: cleanText(r.created_at),
      updatedAt: cleanText(r.updated_at),
    })),
    politicalParties: partyRows.map((r): PoliticalPartyRecord => ({
      id: cleanText(r.id),
      code: cleanText(r.code),
      name: cleanText(r.name),
      colorHex: cleanText(r.color_hex, '#103C2E'),
      ...(r.logo_url ? { logoUrl: cleanText(r.logo_url) } : {}),
      createdAt: cleanText(r.created_at),
      updatedAt: cleanText(r.updated_at),
    })),
    candidates: candidateRows.map((r): CandidateRecord => ({
      id: cleanText(r.id),
      electionId: cleanText(r.election_id),
      partyId: cleanText(r.party_id),
      partyCode: cleanText(r.party_code),
      fullName: cleanText(r.full_name),
      isPrimaryCandidate: Boolean(r.is_primary_candidate),
      createdAt: cleanText(r.created_at),
      updatedAt: cleanText(r.updated_at),
    })),
    lgas: lgaRows.map((r): LgaRecord => ({
      id: cleanText(r.id),
      name: cleanText(r.name),
      state: cleanText(r.state, 'Sokoto'),
      code: cleanText(r.code),
      createdAt: cleanText(r.created_at),
      updatedAt: cleanText(r.updated_at),
    })),
    wards: wardRows.map((r): WardRecord => ({
      id: cleanText(r.id),
      lgaId: cleanText(r.lga_id),
      lgaName: cleanText(r.lga_name),
      name: cleanText(r.name),
      code: cleanText(r.code),
      createdAt: cleanText(r.created_at),
      updatedAt: cleanText(r.updated_at),
    })),
    pollingUnits: puRows.map((r): PollingUnitRecord => {
      const rawLat = r.latitude;
      const rawLng = r.longitude;
      const parsedLat = rawLat !== null && rawLat !== undefined && rawLat !== '' ? Number(rawLat) : NaN;
      const parsedLng = rawLng !== null && rawLng !== undefined && rawLng !== '' ? Number(rawLng) : NaN;
      const validPair =
        Number.isFinite(parsedLat) &&
        Number.isFinite(parsedLng) &&
        parsedLat >= -90 &&
        parsedLat <= 90 &&
        parsedLng >= -180 &&
        parsedLng <= 180;
      return {
        id: cleanText(r.id),
        lgaId: cleanText(r.lga_id),
        wardId: cleanText(r.ward_id),
        lgaName: cleanText(r.lga_name),
        wardName: cleanText(r.ward_name),
        name: cleanText(r.name),
        code: cleanText(r.code),
        registeredVoters: Number(r.registered_voters || 0),
        latitude: validPair ? parsedLat : null,
        longitude: validPair ? parsedLng : null,
        coordinateVerified: validPair && Boolean(r.coordinate_verified),
        coordinateVerifiedAt: validPair && Boolean(r.coordinate_verified) && r.coordinate_verified_at ? cleanText(r.coordinate_verified_at) : null,
        coordinateSource: r.coordinate_source ? cleanText(r.coordinate_source) : null,
        createdAt: cleanText(r.created_at),
        updatedAt: cleanText(r.updated_at),
      };
    }),
    agents: agentRows.map(mapRowToAgent),
    agentAssignments: assignmentRows.map((r): AgentAssignmentRecord => ({
      id: cleanText(r.id),
      agentId: cleanText(r.agent_id),
      electionId: cleanText(r.election_id),
      lgaId: cleanText(r.lga_id),
      wardId: cleanText(r.ward_id),
      pollingUnitId: cleanText(r.polling_unit_id),
      status: cleanText(r.status, 'ACTIVE') as AgentAssignmentRecord['status'],
      createdAt: cleanText(r.created_at),
      updatedAt: cleanText(r.updated_at),
    })),
    agentIdCards: cardRows.map(mapRowToIdCard),
    electionReports: reportRows.map(mapRowToElectionReport) as unknown as ElectionDatabaseState['electionReports'],
    candidateVoteScores: scoreRows.map((r): CandidateVoteScoreRecord => ({
      id: cleanText(r.id),
      reportId: cleanText(r.report_id),
      electionId: cleanText(r.election_id),
      candidateId: cleanText(r.candidate_id),
      partyCode: cleanText(r.party_code),
      votes: Number(r.votes || 0),
      createdAt: cleanText(r.created_at),
      updatedAt: cleanText(r.updated_at),
    })),
    ec8aDocuments: ec8aRows.map((r): Ec8aDocumentRecord => ({
      id: cleanText(r.id),
      reportId: cleanText(r.report_id),
      agentId: cleanText(r.agent_id),
      electionId: cleanText(r.election_id),
      pollingUnitCode: cleanText(r.polling_unit_code),
      pollingUnitName: cleanText(r.polling_unit_name),
      ward: cleanText(r.ward),
      localGovernment: cleanText(r.local_government),
      fileUrl: cleanText(r.file_url),
      storagePath: cleanText(r.storage_path),
      sha256: cleanText(r.sha256),
      verificationStatus: cleanText(r.verification_status, 'PENDING_REVIEW') as Ec8aDocumentRecord['verificationStatus'],
      ...(r.review_notes ? { reviewNotes: cleanText(r.review_notes) } : {}),
      ...(r.reviewed_by ? { reviewedBy: cleanText(r.reviewed_by) } : {}),
      ...(r.reviewed_at ? { reviewedAt: cleanText(r.reviewed_at) } : {}),
      createdAt: cleanText(r.created_at),
      updatedAt: cleanText(r.updated_at),
    })),
    electionIncidents: incidentRows.map((r) => {
      const aId = cleanText(r.agent_id);
      const matchedAgent = agentRows.find((ag) => cleanText(ag.id) === aId);
      const agentDisplayName = matchedAgent
        ? cleanText(matchedAgent.full_name || matchedAgent.agent_name, 'Polling Unit Agent')
        : 'Polling Unit Agent';
      const agentLinkToken = matchedAgent ? cleanText(matchedAgent.token || matchedAgent.unique_token, aId) : aId;
      return {
        id: cleanText(r.id),
        agentId: aId,
        linkId: agentLinkToken,
        agentName: agentDisplayName,
        pollingUnitCode: cleanText(r.polling_unit_code),
        pollingUnitName: cleanText(r.polling_unit_name),
        ward: cleanText(r.ward),
        localGovernment: cleanText(r.local_government),
        category: cleanText(r.category),
        severity: cleanText(r.severity, 'Medium') as ElectionDatabaseState['electionIncidents'][number]['severity'],
        description: cleanText(r.description),
        status: cleanText(r.status, 'OPEN') as ElectionDatabaseState['electionIncidents'][number]['status'],
        ...(r.admin_response ? { adminResponse: cleanText(r.admin_response) } : {}),
        ...(r.responded_by ? { respondedBy: cleanText(r.responded_by), adminRespondedBy: cleanText(r.responded_by) } : {}),
        ...(r.responded_at ? { respondedAt: cleanText(r.responded_at), adminRespondedAt: cleanText(r.responded_at) } : {}),
        createdAt: cleanText(r.created_at),
        submittedAt: cleanText(r.created_at),
      };
    }),
    notifications: notifRows.map((r): NotificationRecord => ({
      id: cleanText(r.id),
      recipientId: cleanText(r.recipient_id),
      recipientRole: (r.recipient_role === 'ADMIN' ? 'ADMIN' : 'AGENT'),
      title: cleanText(r.title),
      message: cleanText(r.message),
      category: cleanText(r.category, 'GENERAL'),
      isRead: Boolean(r.is_read),
      createdAt: cleanText(r.created_at),
      updatedAt: cleanText(r.updated_at),
    })),
    verificationRecords: verifRows.map((r): VerificationRecordEntry => ({
      id: cleanText(r.id),
      targetType: cleanText(r.target_type) as VerificationRecordEntry['targetType'],
      targetId: cleanText(r.target_id),
      agentId: cleanText(r.agent_id),
      decision: cleanText(r.decision),
      reviewerEmail: cleanText(r.reviewer_email),
      notes: cleanText(r.notes),
      createdAt: cleanText(r.created_at),
    })),
    auditLogs: auditRows.slice(0, 300).map((r): ElectionAuditEntry => ({
      id: cleanText(r.id),
      actorEmail: cleanText(r.actor_email),
      actorRole: cleanText(r.actor_role),
      action: cleanText(r.action),
      entityType: cleanText(r.entity_type),
      entityId: cleanText(r.entity_id),
      status: cleanText(r.status, 'SUCCESS') as ElectionAuditEntry['status'],
      ip: cleanText(r.ip_address),
      details: cleanText(r.details),
      createdAt: cleanText(r.created_at),
    })),
  };
}

export async function pushFullElectionStateToSupabase(
  state: ElectionDatabaseState,
  options?: { onlyInsertMissing?: boolean }
): Promise<void> {
  if (!isSupabaseDbReady()) return;
  const onlyInsertMissing = Boolean(options?.onlyInsertMissing);
  const writeFn = onlyInsertMissing ? supabaseInsertIfMissing : supabaseUpsert;
  await syncElectionMasterToSupabase(state, onlyInsertMissing);
  const elecIds = new Set(state.elections.map((e) => e.id));
  if (state.agents.length > 0) {
    const takenAuthEmails = new Set<string>();
    const agentRows = state.agents.map((a) => {
      const row = mapAgentToRow(a, elecIds, takenAuthEmails);
      if (typeof row.auth_login_email === 'string' && row.auth_login_email.trim()) {
        takenAuthEmails.add(row.auth_login_email.trim().toLowerCase());
      }
      return row;
    });
    try {
      await writeFn('polling_unit_agents', agentRows);
    } catch (err) {
      if (isMissingOptionalAgentColError(err)) {
        await writeFn('polling_unit_agents', agentRows.map(stripOptionalAgentMigrationCols));
      } else {
        throw err;
      }
    }
  }
  if (state.agentAssignments.length > 0) {
    await writeFn(
      'agent_assignments',
      state.agentAssignments.map((a) => ({
        id: a.id,
        agent_id: a.agentId,
        election_id: a.electionId,
        lga_id: nullableText(a.lgaId),
        ward_id: nullableText(a.wardId),
        polling_unit_id: nullableText(a.pollingUnitId),
        status: a.status || 'ACTIVE',
      }))
    );
  }
  if (state.agentIdCards.length > 0) {
    await writeFn('agent_id_cards', state.agentIdCards.map(mapIdCardToRow));
    await upsertAgentCardVerificationsWithFallback(
      state.agentIdCards.map(mapIdCardToVerificationRow),
      writeFn
    );
  }
  const agentIds = new Set(state.agents.map((a) => a.id));
  const defaultElecId = state.elections[0]?.id || 'elec-2026-yabo-shagari';
  if (state.electionReports.length > 0) {
    await writeFn(
      'election_reports',
      state.electionReports.map((r) => mapElectionReportToRow(r as unknown as Record<string, unknown>, agentIds, defaultElecId))
    );
  }
  if (state.candidateVoteScores.length > 0) {
    await writeFn(
      'candidate_vote_scores',
      state.candidateVoteScores.map((s) => ({
        id: s.id,
        report_id: s.reportId,
        election_id: s.electionId,
        candidate_id: s.candidateId,
        party_code: s.partyCode,
        votes: Math.max(0, Number(s.votes || 0)),
      }))
    );
  }
  if (state.ec8aDocuments.length > 0) {
    await writeFn(
      'ec8a_documents',
      state.ec8aDocuments.map((doc) => ({
        id: doc.id,
        report_id: doc.reportId,
        agent_id: doc.agentId && agentIds.has(doc.agentId) ? doc.agentId : null,
        election_id: elecIds.has(doc.electionId) ? doc.electionId : defaultElecId,
        polling_unit_code: doc.pollingUnitCode,
        polling_unit_name: doc.pollingUnitName,
        ward: doc.ward,
        local_government: doc.localGovernment,
        file_url: doc.fileUrl,
        storage_path: doc.storagePath,
        sha256: doc.sha256,
        verification_status: doc.verificationStatus,
        review_notes: nullableText(doc.reviewNotes),
        reviewed_by: nullableText(doc.reviewedBy),
        reviewed_at: coerceIsoTimestamp(doc.reviewedAt, false),
      }))
    );
  }
  if (state.electionIncidents.length > 0) {
    await writeFn(
      'election_incidents',
      state.electionIncidents.map((inc) => ({
        id: inc.id,
        agent_id: inc.agentId && agentIds.has(inc.agentId) ? inc.agentId : null,
        polling_unit_code: cleanText(inc.pollingUnitCode),
        polling_unit_name: cleanText(inc.pollingUnitName),
        ward: cleanText(inc.ward),
        local_government: cleanText(inc.localGovernment),
        category: cleanText(inc.category, 'Logistics'),
        severity: inc.severity || 'Medium',
        description: cleanText(inc.description, 'Incident report'),
        status: inc.status || 'OPEN',
        admin_response: nullableText(inc.adminResponse),
        responded_by: nullableText(inc.respondedBy),
        responded_at: coerceIsoTimestamp(inc.respondedAt, false),
        created_at: coerceIsoTimestamp(inc.createdAt, true),
      }))
    );
  }
  if (state.notifications.length > 0) {
    await writeFn(
      'notifications',
      state.notifications.slice(0, 200).map((n) => ({
        id: n.id,
        recipient_id: n.recipientId,
        recipient_role: n.recipientRole === 'ADMIN' ? 'ADMIN' : 'AGENT',
        title: n.title,
        message: n.message,
        category: n.category || 'GENERAL',
        is_read: Boolean(n.isRead),
        created_at: coerceIsoTimestamp(n.createdAt, true),
      }))
    );
  }
  if (state.verificationRecords.length > 0) {
    await writeFn(
      'verification_records',
      state.verificationRecords.slice(0, 200).map((v) => ({
        id: v.id,
        target_type: v.targetType,
        target_id: v.targetId,
        agent_id: v.agentId && agentIds.has(v.agentId) ? v.agentId : null,
        decision: v.decision,
        reviewer_email: v.reviewerEmail,
        notes: cleanText(v.notes),
        created_at: coerceIsoTimestamp(v.createdAt, true),
      }))
    );
  }
  if (state.auditLogs.length > 0) {
    await writeFn(
      'election_audit_logs',
      state.auditLogs.slice(0, 200).map((a) => ({
        id: a.id,
        actor_email: a.actorEmail,
        actor_role: a.actorRole,
        action: a.action,
        entity_type: a.entityType,
        entity_id: a.entityId,
        status: a.status,
        ip_address: nullableText(a.ip),
        details: cleanText(a.details),
        created_at: coerceIsoTimestamp(a.createdAt, true),
      }))
    );
  }
}

export async function isSupabaseHealthyForWrites(): Promise<boolean> {
  return isSupabaseConfigured() && isSupabaseAdminConfigured();
}

export async function fetchRawRowsByEq<T = Record<string, unknown>>(
  table: string,
  column: string,
  value: string,
  extraQuery = ''
): Promise<T[]> {
  if (!isSupabaseDbReady()) return [];
  const suffix = extraQuery ? `&${extraQuery.replace(/^&+/, '')}` : '';
  return supabaseSelectAll<T>(
    table,
    `${encodeURIComponent(column)}=eq.${encodeURIComponent(value)}${suffix}`
  );
}

export async function fetchRawRowsIn<T = Record<string, unknown>>(
  table: string,
  column: string,
  values: string[],
  extraQuery = ''
): Promise<T[]> {
  if (!isSupabaseDbReady()) return [];
  const uniqueValues = Array.from(new Set(values.map((v) => String(v || '').trim()).filter(Boolean)));
  if (uniqueValues.length === 0) return [];
  const rows: T[] = [];
  const chunkSize = 80;
  const suffix = extraQuery ? `&${extraQuery.replace(/^&+/, '')}` : '';
  for (let i = 0; i < uniqueValues.length; i += chunkSize) {
    const chunk = uniqueValues.slice(i, i + chunkSize);
    const inClause = buildPostgrestInClause(chunk);
    const batch = await supabaseSelectAll<T>(
      table,
      `${encodeURIComponent(column)}=in.(${encodeURIComponent(inClause)})${suffix}`
    );
    rows.push(...batch);
  }
  return rows;
}

export async function fetchAllRawRows<T = Record<string, unknown>>(
  table: string,
  extraQuery = ''
): Promise<T[]> {
  if (!isSupabaseDbReady()) return [];
  return supabaseSelectAll<T>(table, extraQuery);
}

export async function upsertRawRowsStrict(
  table: string,
  rows: Record<string, unknown> | Record<string, unknown>[],
  onConflict = 'id'
): Promise<void> {
  if (!isSupabaseDbReady()) return;
  await supabaseUpsert(table, rows, onConflict);
}

export async function insertRawRowsIfMissing(
  table: string,
  rows: Record<string, unknown> | Record<string, unknown>[],
  onConflict = 'id'
): Promise<void> {
  if (!isSupabaseDbReady()) return;
  await supabaseInsertIfMissing(table, rows, onConflict);
}

export async function insertRawRowsStrict(
  table: string,
  rows: Record<string, unknown> | Record<string, unknown>[]
): Promise<void> {
  if (!isSupabaseDbReady()) return;
  await supabaseInsertStrict(table, rows);
}

export async function updatePollingUnitCoordinatesInSupabase(params: {
  id: string;
  latitude: number | null;
  longitude: number | null;
  coordinateVerified: boolean;
  coordinateVerifiedAt: string | null;
  coordinateSource: string | null;
}): Promise<{ persisted: boolean; updatedRow?: Record<string, unknown> }> {
  const hasPair =
    params.latitude !== null &&
    params.longitude !== null &&
    Number.isFinite(params.latitude) &&
    Number.isFinite(params.longitude);
  if (params.coordinateVerified && !hasPair) {
    throw new SupabaseOperationError({
      table: 'polling_units',
      operation: 'UPDATE',
      status: 400,
      code: 'INVALID_COORDINATES',
      pgMessage: 'Verified coordinates require both valid latitude and longitude values.',
    });
  }
  if ((params.latitude === null) !== (params.longitude === null)) {
    throw new SupabaseOperationError({
      table: 'polling_units',
      operation: 'UPDATE',
      status: 400,
      code: 'INVALID_COORDINATES',
      pgMessage: 'Latitude and longitude must both be provided or both be null.',
    });
  }
  if (!isSupabaseDbReady()) {
    return { persisted: false };
  }
  try {
    const updated = await supabasePatchEq<Record<string, unknown>>(
      'polling_units',
      'id',
      params.id,
      {
        latitude: params.latitude,
        longitude: params.longitude,
        coordinate_verified: params.coordinateVerified,
        coordinate_verified_at: params.coordinateVerified ? params.coordinateVerifiedAt : null,
        coordinate_source: params.coordinateSource,
      }
    );
    if (updated.length === 0) {
      throw new SupabaseOperationError({
        table: 'polling_units',
        operation: 'UPDATE',
        status: 404,
        code: 'POLLING_UNIT_NOT_FOUND',
        pgMessage: `Polling unit "${params.id}" was not found in public.polling_units.`,
      });
    }
    return { persisted: true, updatedRow: updated[0] };
  } catch (err) {
    if (err instanceof SupabaseOperationError) {
      const msg = `${err.code || ''} ${err.pgMessage || ''} ${err.message || ''}`.toLowerCase();
      if (
        err.code === '42703' ||
        err.code === 'PGRST204' ||
        (msg.includes('column') && (msg.includes('latitude') || msg.includes('longitude') || msg.includes('coordinate_')))
      ) {
        throw new SupabaseOperationError({
          table: 'polling_units',
          operation: 'UPDATE',
          status: 409,
          code: 'COORDINATE_COLUMNS_MISSING',
          pgMessage:
            'Coordinate columns are not yet present in public.polling_units. Apply supabase/migrations/0018_polling_units_coordinates.sql before saving coordinates.',
        });
      }
      throw err;
    }
    const rawMsg = err instanceof Error ? err.message : String(err);
    const lower = rawMsg.toLowerCase();
    if (
      lower.includes('42703') ||
      lower.includes('pgrst204') ||
      (lower.includes('column') && (lower.includes('latitude') || lower.includes('longitude') || lower.includes('coordinate_')))
    ) {
      throw new SupabaseOperationError({
        table: 'polling_units',
        operation: 'UPDATE',
        status: 409,
        code: 'COORDINATE_COLUMNS_MISSING',
        pgMessage:
          'Coordinate columns are not yet present in public.polling_units. Apply supabase/migrations/0018_polling_units_coordinates.sql before saving coordinates.',
      });
    }
    throw err;
  }
}

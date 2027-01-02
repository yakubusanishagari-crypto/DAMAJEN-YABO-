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

const optionalNullableText = (max: number, label = 'Field') =>
  z.preprocess(
    (v) => {
      if (v === null || v === undefined) return undefined;
      const s = typeof v === 'string' ? v.trim() : String(v).trim();
      return s;
    },
    z.string().max(max, `${label} must not exceed ${max.toLocaleString()} characters.`).optional()
  );

const nullableEmptyAsUndefinedText = (max: number, label = 'Field') =>
  z.preprocess(
    (v) => {
      if (v === null || v === undefined) return undefined;
      const s = typeof v === 'string' ? v.trim() : String(v).trim();
      return s.length > 0 ? s : undefined;
    },
    z.string().max(max, `${label} must not exceed ${max.toLocaleString()} characters.`).optional()
  );

const nullableDefaultEmptyText = (max: number, label = 'Field') =>
  z.preprocess(
    (v) => (v === null || v === undefined ? '' : typeof v === 'string' ? v.trim() : String(v).trim()),
    z.string().max(max, `${label} must not exceed ${max.toLocaleString()} characters.`)
  );

const updateNullableEmptyText = (max: number, label = 'Field') =>
  z.preprocess(
    (v) => {
      if (v === undefined) return undefined;
      if (v === null) return '';
      return typeof v === 'string' ? v.trim() : String(v).trim();
    },
    z.string().max(max, `${label} must not exceed ${max.toLocaleString()} characters.`).optional()
  );

const PROJECT_CATEGORIES = [
  'Roads & Infrastructure',
  'Education',
  'Healthcare',
  'Water & Sanitation',
  'Youth Development',
  'Women Empowerment',
  'Agriculture',
  'Community Facilities',
] as const;

const PROJECT_STATUSES = ['Proposed', 'Ongoing', 'Completed', 'Suspended'] as const;

const projectBaseShape = {
  title: z
    .string({ message: 'Project Title is required.' })
    .trim()
    .min(2, 'Project Title must be at least 2 characters.')
    .max(200, 'Project Title must not exceed 200 characters.'),
  category: z.enum(PROJECT_CATEGORIES, { message: 'Please select a valid project category.' }),
  location: z
    .string({ message: 'Project Location is required.' })
    .trim()
    .min(2, 'Project Location must be at least 2 characters.')
    .max(160, 'Project Location must not exceed 160 characters.'),
  status: z.enum(PROJECT_STATUSES, { message: 'Please select a valid project status.' }),
  description: nullableDefaultEmptyText(5000, 'Project Description'),
  startDate: nullableDefaultEmptyText(40, 'Start Date'),
  completionDate: optionalNullableText(40, 'Completion Date'),
  budgetNotes: optionalNullableText(500, 'Budget Notes'),
  expenditure: optionalNullableText(100, 'Expenditure'),
  year: optionalNullableText(16, 'Execution Year'),
  currency: optionalNullableText(16, 'Currency'),
  contractor: optionalNullableText(160, 'Contractor'),
  images: z.preprocess(
    (v) =>
      Array.isArray(v)
        ? v.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).map((item) => item.trim())
        : [],
    z.array(z.string().max(2000, 'Project image URL is too long.')).max(20, 'Maximum 20 project images allowed.')
  ),
  updates: z.preprocess((v) => (Array.isArray(v) ? v : []), z.array(z.any()).max(40)),
  date: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() ? v.trim() : new Date().toISOString().split('T')[0]),
    z.string().max(40, 'Project Date must not exceed 40 characters.')
  ),
  isFeatured: z.boolean().nullish().transform((v) => (v === null ? undefined : v)),
};

const projectUpdateShape = {
  title: projectBaseShape.title,
  category: projectBaseShape.category,
  location: projectBaseShape.location,
  status: projectBaseShape.status,
  description: updateNullableEmptyText(5000, 'Project Description'),
  startDate: updateNullableEmptyText(40, 'Start Date'),
  completionDate: optionalNullableText(40, 'Completion Date'),
  budgetNotes: optionalNullableText(500, 'Budget Notes'),
  expenditure: optionalNullableText(100, 'Expenditure'),
  year: optionalNullableText(16, 'Execution Year'),
  currency: optionalNullableText(16, 'Currency'),
  contractor: optionalNullableText(160, 'Contractor'),
  images: z.preprocess(
    (v) =>
      v === undefined
        ? undefined
        : Array.isArray(v)
        ? v.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).map((item) => item.trim())
        : [],
    z.array(z.string().max(2000, 'Project image URL is too long.')).max(20, 'Maximum 20 project images allowed.').optional()
  ),
  updates: z.preprocess(
    (v) => (v === undefined ? undefined : Array.isArray(v) ? v : []),
    z.array(z.any()).max(40).optional()
  ),
  date: z.preprocess(
    (v) => (v === undefined ? undefined : typeof v === 'string' && v.trim() ? v.trim() : new Date().toISOString().split('T')[0]),
    z.string().max(40, 'Project Date must not exceed 40 characters.').optional()
  ),
  isFeatured: projectBaseShape.isFeatured,
};

export const projectSchema = z.object({
  ...projectBaseShape,
  description: projectBaseShape.description.optional().default(''),
  startDate: projectBaseShape.startDate.optional().default(''),
  images: projectBaseShape.images.optional().default([]),
  updates: projectBaseShape.updates.optional().default([]),
  date: projectBaseShape.date.optional().default(() => new Date().toISOString().split('T')[0]),
});

const NEWS_CATEGORIES = ['Press Release', 'Constituency News', 'Legislative Update', 'Speech', 'Event'] as const;

const newsBaseShape = {
  title: z
    .string({ message: 'Article Headline is required.' })
    .trim()
    .min(2, 'Article Headline must be at least 2 characters.')
    .max(240, 'Article Headline must not exceed 240 characters.'),
  excerpt: z
    .string({ message: 'Short Excerpt / Kicker is required.' })
    .trim()
    .min(2, 'Short Excerpt / Kicker must be at least 2 characters.')
    .max(600, 'Short Excerpt / Kicker must not exceed 600 characters.'),
  content: z
    .string({ message: 'Full Article Content is required.' })
    .trim()
    .min(1, 'Full Article Content is required.')
    .max(20000, 'Full Article Content must not exceed 20,000 characters.'),
  category: z.enum(NEWS_CATEGORIES, { message: 'Please select a valid news category.' }),
  date: z.preprocess(
    (v) => (typeof v === 'string' && v.trim().length >= 4 ? v.trim() : new Date().toISOString().split('T')[0]),
    z.string().min(4, 'Publication Date is invalid.').max(40, 'Publication Date must not exceed 40 characters.')
  ),
  imageUrl: z.preprocess(
    (v) => (typeof v === 'string' && v.trim().length > 0 ? v.trim() : '/official_logo.png'),
    z.string().max(2000, 'Featured Image URL must not exceed 2,000 characters.')
  ),
  videoUrl: nullableEmptyAsUndefinedText(2000, 'Video URL'),
  showOnHomepage: z.boolean().nullish().transform((v) => (v === null ? undefined : v)),
  author: z
    .string({ message: 'Author / Office is required.' })
    .trim()
    .min(2, 'Author / Office must be at least 2 characters.')
    .max(120, 'Author / Office must not exceed 120 characters.'),
  isFeatured: z.boolean().nullish().transform((v) => (v === null ? undefined : v)),
  tags: z.preprocess(
    (v) =>
      Array.isArray(v)
        ? v
            .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
            .map((t) => t.trim().slice(0, 40))
        : [],
    z.array(z.string().max(40)).max(20)
  ),
};

const newsUpdateShape = {
  title: newsBaseShape.title,
  excerpt: newsBaseShape.excerpt,
  content: newsBaseShape.content,
  category: newsBaseShape.category,
  date: z.preprocess(
    (v) => (v === undefined ? undefined : typeof v === 'string' && v.trim().length >= 4 ? v.trim() : new Date().toISOString().split('T')[0]),
    z.string().min(4, 'Publication Date is invalid.').max(40, 'Publication Date must not exceed 40 characters.').optional()
  ),
  imageUrl: z.preprocess(
    (v) => (v === undefined ? undefined : typeof v === 'string' && v.trim().length > 0 ? v.trim() : '/official_logo.png'),
    z.string().max(2000, 'Featured Image URL must not exceed 2,000 characters.').optional()
  ),
  videoUrl: newsBaseShape.videoUrl,
  showOnHomepage: newsBaseShape.showOnHomepage,
  author: newsBaseShape.author,
  isFeatured: newsBaseShape.isFeatured,
  tags: z.preprocess(
    (v) =>
      v === undefined
        ? undefined
        : Array.isArray(v)
        ? v
            .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
            .map((t) => t.trim().slice(0, 40))
        : [],
    z.array(z.string().max(40)).max(20).optional()
  ),
};

export const newsSchema = z.object({
  ...newsBaseShape,
  date: newsBaseShape.date.optional().default(() => new Date().toISOString().split('T')[0]),
  imageUrl: newsBaseShape.imageUrl.optional().default('/official_logo.png'),
  tags: newsBaseShape.tags.optional().default([]),
});

export const ALLOWED_UPLOAD_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
] as const;

export type AllowedUploadMime = (typeof ALLOWED_UPLOAD_MIME_TYPES)[number];

export const VAULT_ALLOWED_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'audio/mpeg',
  'audio/wav',
  'audio/ogg',
  'audio/mp4',
  'application/pdf',
  'application/zip',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/msword',
  'text/csv',
  'text/plain',
] as const;

export type VaultUploadMime = (typeof VAULT_ALLOWED_MIME_TYPES)[number];

export const VAULT_FOLDERS = [
  'General Archive',
  'Projects',
  'News & Press',
  'Gallery & Videos',
  'Legislative Docs',
  'Empowerment',
  'Election & Agents',
  'Citizen Dossiers',
] as const;

export type VaultFolder = (typeof VAULT_FOLDERS)[number];

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB base64 JSON limit (public & citizen forms)
export const MAX_VAULT_FILE_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB streaming vault file limit

const normalizedUploadMime = z.preprocess(
  (v) => (typeof v === 'string' && v.trim().toLowerCase() === 'image/jpg' ? 'image/jpeg' : typeof v === 'string' ? v.trim().toLowerCase() : v),
  z.enum(ALLOWED_UPLOAD_MIME_TYPES)
);

const MIME_ALIAS_MAP: Record<string, VaultUploadMime> = {
  'image/jpg': 'image/jpeg',
  'image/pjpeg': 'image/jpeg',
  'application/x-zip-compressed': 'application/zip',
  'application/x-zip': 'application/zip',
  'audio/mp3': 'audio/mpeg',
  'audio/x-wav': 'audio/wav',
  'audio/wave': 'audio/wav',
  'audio/x-m4a': 'audio/mp4',
  'audio/aac': 'audio/mp4',
  'video/x-m4v': 'video/mp4',
  'application/csv': 'text/csv',
};

const EXT_TO_VAULT_MIME: Record<string, VaultUploadMime> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  m4a: 'audio/mp4',
  pdf: 'application/pdf',
  zip: 'application/zip',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  doc: 'application/msword',
  csv: 'text/csv',
  txt: 'text/plain',
};

const BLOCKED_EXECUTABLE_EXT = new Set([
  'exe', 'msi', 'bat', 'cmd', 'sh', 'bash', 'zsh', 'ps1', 'vbs', 'js', 'mjs', 'cjs', 'php', 'py', 'rb', 'pl', 'cgi', 'html', 'htm', 'svg', 'dll', 'so', 'dylib', 'app', 'apk', 'jar',
]);

export function resolveVaultMimeType(rawMime: string | undefined, fileName: string): VaultUploadMime | null {
  const cleanName = String(fileName || '').trim();
  const ext = cleanName.includes('.') ? cleanName.split('.').pop()!.toLowerCase() : '';
  if (ext && BLOCKED_EXECUTABLE_EXT.has(ext)) {
    return null;
  }

  const lower = String(rawMime || '').trim().toLowerCase().split(';')[0];
  const canonical = MIME_ALIAS_MAP[lower] || lower;
  if ((VAULT_ALLOWED_MIME_TYPES as readonly string[]).includes(canonical)) {
    return canonical as VaultUploadMime;
  }
  if (ext && EXT_TO_VAULT_MIME[ext]) {
    return EXT_TO_VAULT_MIME[ext];
  }
  return null;
}

export const uploadRequestSchema = z.object({
  fileName: z.string().trim().min(1).max(160),
  mimeType: normalizedUploadMime,
  dataBase64: z.string().min(8).max(35_000_000),
  visibility: z.enum(['public', 'private']).optional().default('private'),
  category: z.string().trim().max(64).optional().default('general'),
});

export const publicRegisterSupabaseUploadSchema = z.object({
  id: z.string().trim().regex(/^upl_[a-zA-Z0-9_-]{8,64}$/, 'Invalid upload ID format.').optional(),
  fileName: z.string().trim().min(1).max(200),
  mimeType: z.string().trim().max(160).optional().default(''),
  sizeBytes: z.coerce.number().int().min(1).max(MAX_VAULT_FILE_BYTES),
  sha256: z.string().trim().regex(/^[a-f0-9]{64}$/i, 'Valid 64-character SHA-256 digest required.').optional(),
  visibility: z.enum(['public', 'private']).optional().default('private'),
  category: z.string().trim().max(64).optional().default('general'),
  folder: z.string().trim().max(64).optional(),
  storagePath: z.string().trim().min(3).max(300),
  bucket: z.string().trim().min(2).max(64).optional(),
  storageBucket: z.string().trim().min(2).max(64).optional(),
  cloudUrl: z.string().trim().max(1200).optional(),
  cloudPath: z.string().trim().max(300).optional(),
  agentId: z.string().trim().max(64).optional(),
});

const canonicalUploadIdSchema = z
  .string()
  .trim()
  .regex(/^upl_[a-zA-Z0-9_-]{8,64}$/, 'Invalid canonical upload ID format.');

export function isTrustedCloudMediaUrl(rawUrl: string | undefined | null): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 1200) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host.endsWith('.supabase.co') ||
      host.endsWith('.supabase.in') ||
      host === 'storage.googleapis.com' ||
      host.endsWith('.public.blob.vercel-storage.com')
    );
  } catch {
    return false;
  }
}

const optionalTrustedCloudUrlSchema = z
  .string()
  .trim()
  .max(1200)
  .refine((val) => val === '' || isTrustedCloudMediaUrl(val), 'Untrusted cloud storage URL domain.')
  .optional();

export const vaultInitUploadSchema = z.object({
  id: canonicalUploadIdSchema.optional(),
  fileName: z.string().trim().min(1).max(200),
  mimeType: z.string().trim().max(160).optional().default(''),
  totalBytes: z.coerce.number().int().min(1).max(MAX_VAULT_FILE_BYTES),
  visibility: z.enum(['public', 'private']).optional().default('public'),
  category: z.string().trim().max(64).optional().default('admin-vault'),
  folder: z.string().trim().max(64).optional().default('General Archive'),
  tags: z.array(z.string().trim().max(40)).max(12).optional().default([]),
  notes: z.string().trim().max(500).optional().default(''),
  cloudUrl: optionalTrustedCloudUrlSchema,
  cloudPath: cleanText(300).optional(),
});

export const vaultSingleUploadSchema = z.object({
  id: canonicalUploadIdSchema.optional(),
  fileName: z.string().trim().min(1).max(200),
  mimeType: z.string().trim().max(160).optional().default(''),
  dataBase64: z.string().min(8).max(35_000_000),
  visibility: z.enum(['public', 'private']).optional().default('public'),
  category: z.string().trim().max(64).optional().default('admin-vault'),
  folder: z.string().trim().max(64).optional().default('General Archive'),
  tags: z.array(z.string().trim().max(40)).max(12).optional().default([]),
  notes: z.string().trim().max(500).optional().default(''),
  cloudUrl: optionalTrustedCloudUrlSchema,
  cloudPath: cleanText(300).optional(),
});

export const vaultRegisterCloudSchema = z.object({
  id: canonicalUploadIdSchema.optional(),
  fileName: z.string().trim().min(1).max(200),
  mimeType: z.string().trim().max(160).optional().default(''),
  sizeBytes: z.coerce.number().int().min(1).max(MAX_VAULT_FILE_BYTES),
  sha256: z.string().trim().regex(/^[a-f0-9]{64}$/i, 'Valid 64-character SHA-256 digest required.'),
  visibility: z.enum(['public', 'private']).optional().default('public'),
  category: z.string().trim().max(64).optional().default('admin-vault'),
  folder: z.string().trim().max(64).optional().default('General Archive'),
  tags: z.array(z.string().trim().max(40)).max(12).optional().default([]),
  notes: z.string().trim().max(500).optional().default(''),
  pinned: z.boolean().optional().default(false),
  cloudUrl: z
    .string()
    .trim()
    .min(10)
    .max(1200)
    .refine((val) => isTrustedCloudMediaUrl(val), 'Cloud storage URL must point to a trusted storage bucket.'),
  cloudPath: cleanText(300).optional(),
  storageBucket: z.string().trim().min(2).max(64).optional(),
  bucket: z.string().trim().min(2).max(64).optional(),
});

export const vaultUpdateMetadataSchema = z.object({
  originalName: z.string().trim().min(1).max(160).optional(),
  visibility: z.enum(['public', 'private']).optional(),
  folder: z.string().trim().min(1).max(64).optional(),
  category: z.string().trim().min(1).max(64).optional(),
  tags: z.array(z.string().trim().max(40)).max(12).optional(),
  notes: z.string().trim().max(500).optional(),
  pinned: z.boolean().optional(),
  cloudUrl: optionalTrustedCloudUrlSchema,
  cloudPath: cleanText(300).optional(),
});

export function verifyMagicBytes(buffer: Buffer, mimeType: string): boolean {
  if (!buffer || buffer.length < 2) return false;
  switch (mimeType) {
    case 'image/jpeg':
      return buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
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
    case 'image/gif': {
      const hdr = buffer.subarray(0, Math.min(6, buffer.length)).toString('ascii');
      return hdr === 'GIF87a' || hdr === 'GIF89a';
    }
    case 'application/pdf': {
      const head = buffer.subarray(0, Math.min(32, buffer.length)).toString('ascii');
      return head.includes('%PDF-');
    }
    case 'application/zip':
    case 'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
    case 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':
    case 'application/vnd.openxmlformats-officedocument.presentationml.presentation':
      return (
        buffer.length >= 4 &&
        buffer[0] === 0x50 &&
        buffer[1] === 0x4b &&
        (buffer[2] === 0x03 || buffer[2] === 0x05 || buffer[2] === 0x07)
      );
    case 'application/msword':
      return (
        buffer.length >= 4 &&
        buffer[0] === 0xd0 &&
        buffer[1] === 0xcf &&
        buffer[2] === 0x11 &&
        buffer[3] === 0xe0
      );
    case 'video/mp4':
    case 'video/quicktime':
    case 'audio/mp4': {
      if (buffer.length < 12) return false;
      return buffer.subarray(4, 8).toString('ascii') === 'ftyp';
    }
    case 'video/webm':
      return (
        buffer.length >= 4 &&
        buffer[0] === 0x1a &&
        buffer[1] === 0x45 &&
        buffer[2] === 0xdf &&
        buffer[3] === 0xa3
      );
    case 'audio/mpeg':
      return (
        (buffer.length >= 3 && buffer.subarray(0, 3).toString('ascii') === 'ID3') ||
        (buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0)
      );
    case 'audio/wav':
      return (
        buffer.length >= 12 &&
        buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
        buffer.subarray(8, 12).toString('ascii') === 'WAVE'
      );
    case 'audio/ogg':
      return buffer.length >= 4 && buffer.subarray(0, 4).toString('ascii') === 'OggS';
    case 'text/csv':
    case 'text/plain': {
      // Block NUL bytes / binary executables masquerading as plain text
      for (let i = 0; i < Math.min(buffer.length, 512); i++) {
        if (buffer[i] === 0x00) return false;
      }
      return true;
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

const ZOD_FIELD_LABELS: Record<string, string> = {
  title: 'Title',
  location: 'Location',
  category: 'Category',
  status: 'Status',
  description: 'Description',
  startDate: 'Start Date',
  completionDate: 'Completion Date',
  budgetNotes: 'Budget Notes',
  expenditure: 'Expenditure',
  year: 'Execution Year',
  currency: 'Currency',
  contractor: 'Contractor',
  images: 'Images',
  excerpt: 'Short Excerpt / Kicker',
  content: 'Article Content',
  author: 'Author / Office',
  date: 'Date',
  imageUrl: 'Featured Image URL',
  videoUrl: 'Video URL',
  tags: 'Tags',
  eligibility: 'Eligibility',
  targetBeneficiaries: 'Target Beneficiaries',
  fileName: 'File Name',
  storagePath: 'Storage Path',
  storageBucket: 'Storage Bucket',
  cloudUrl: 'Cloud URL',
};

export function formatZodError(err: z.ZodError): string {
  return err.issues
    .slice(0, 3)
    .map((issue) => {
      const rawKey = issue.path.length > 0 ? String(issue.path[0]) : '';
      const label =
        ZOD_FIELD_LABELS[rawKey] ||
        (rawKey ? rawKey.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase()) : '');
      const msg = issue.message;
      if (!label) return msg;
      const lowerMsg = msg.toLowerCase();
      if (lowerMsg.includes(label.toLowerCase()) || lowerMsg.includes(rawKey.toLowerCase())) {
        return msg;
      }
      return `${label}: ${msg}`;
    })
    .join(' ');
}

// ==================== ELECTION & AGENT VALIDATION SCHEMAS ====================

export const agentLoginSchema = z.object({
  identifier: z.string().trim().min(2, 'Username or email address is required.').max(256),
  password: z.string().trim().min(3, 'Password is required.').max(128),
  totpCode: z.string().trim().max(12).optional(),
});

export const agentSelfRegisterSchema = z
  .object({
    fullName: z.string().trim().min(2, 'Full name is required.').max(120),
    username: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9._-]{3,40}$/, 'Username must be 3–40 characters (letters, numbers, dots, underscores, or hyphens).'),
    email: z.string().trim().toLowerCase().email('Please provide a valid email address.').max(120),
    gender: z.enum(['Male', 'Female', 'Other']).optional().default('Male'),
    phone: z
      .string()
      .trim()
      .max(32)
      .optional()
      .default('')
      .refine((val) => !val || phoneRegex.test(val), 'Please enter a valid contact phone number.'),
    lgaId: cleanText(120).optional(),
    localGovernment: z.string().trim().min(2, 'Local Government Area is required.').max(120),
    wardId: cleanText(120).optional(),
    ward: z.string().trim().min(2, 'Ward is required.').max(120),
    pollingUnitId: cleanText(120).optional(),
    pollingUnitName: z.string().trim().min(2, 'Polling Unit is required.').max(160),
    pollingUnitCode: z.string().trim().max(40).optional().default(''),
    partyName: z.string().trim().max(40).optional().default('ADC'),
    designation: z.string().trim().max(80).optional().default('Polling Unit Agent'),
    password: z.string().trim().min(6, 'Password must be at least 6 characters.').max(128),
    confirmPassword: z.string().trim().max(128).optional(),
    residentialAddress: cleanText(300).optional().default(''),
  })
  .refine((d) => d.confirmPassword === undefined || d.confirmPassword === d.password, {
    message: 'Passwords do not match.',
    path: ['confirmPassword'],
  });

export const agentForgotPasswordSchema = z.object({
  identifier: z.string().trim().min(2, 'Username or email address is required.').max(256),
});

export const agentResetPasswordConfirmSchema = z
  .object({
    resetToken: z.string().trim().min(10, 'Valid reset token is required.').max(4096).optional(),
    accessToken: z.string().trim().min(10, 'Valid recovery token is required.').max(4096).optional(),
    newPassword: z.string().trim().min(6, 'New password must be at least 6 characters.').max(128),
    confirmPassword: z.string().trim().max(128).optional(),
  })
  .refine((d) => Boolean((d.resetToken && d.resetToken.length >= 10) || (d.accessToken && d.accessToken.length >= 10)), {
    message: 'Valid password reset link token is required.',
    path: ['resetToken'],
  })
  .refine((d) => d.confirmPassword === undefined || d.confirmPassword === d.newPassword, {
    message: 'Passwords do not match.',
    path: ['confirmPassword'],
  });

export const ALLOWED_AGENT_STATUSES = [
  'PENDING',
  'ACTIVE',
  'SUBMITTED',
  'VERIFIED',
  'REJECTED',
  'REVOKED',
  'SUSPENDED',
  'DEACTIVATED',
  'ARCHIVED',
] as const;

export type AgentAccountStatus = (typeof ALLOWED_AGENT_STATUSES)[number];

export const ALLOWED_ID_CARD_STATUSES = [
  'NOT_ENROLLED',
  'PENDING_APPROVAL',
  'APPROVED',
  'REJECTED',
] as const;

export type AgentIdCardStatus = (typeof ALLOWED_ID_CARD_STATUSES)[number];

export const ALLOWED_CARD_VERIFICATION_STATUSES = [
  'PENDING_APPROVAL',
  'APPROVED',
  'REJECTED',
  'REVOKED',
  'SUSPENDED',
] as const;

export type AgentCardVerificationStatus = (typeof ALLOWED_CARD_VERIFICATION_STATUSES)[number];

export function normalizeAgentStatusStrict(
  raw: unknown
): { ok: true; value: AgentAccountStatus } | { ok: false; error: string } {
  if (typeof raw !== 'string' || !raw.trim()) {
    return {
      ok: false,
      error: `Invalid or missing agent account status. Allowed values: ${ALLOWED_AGENT_STATUSES.join(', ')}.`,
    };
  }
  const normalized = raw.trim().toUpperCase();
  if ((ALLOWED_AGENT_STATUSES as readonly string[]).includes(normalized)) {
    return { ok: true, value: normalized as AgentAccountStatus };
  }
  return {
    ok: false,
    error: `Invalid agent account status "${raw.trim()}". Allowed values: ${ALLOWED_AGENT_STATUSES.join(', ')}.`,
  };
}

export function normalizeIdCardStatusStrict(
  raw: unknown
): { ok: true; value: AgentIdCardStatus } | { ok: false; error: string } {
  if (typeof raw !== 'string' || !raw.trim()) {
    return {
      ok: false,
      error: `Invalid or missing ID card status. Allowed values: ${ALLOWED_ID_CARD_STATUSES.join(', ')}.`,
    };
  }
  const normalized = raw.trim().toUpperCase();
  if ((ALLOWED_ID_CARD_STATUSES as readonly string[]).includes(normalized)) {
    return { ok: true, value: normalized as AgentIdCardStatus };
  }
  return {
    ok: false,
    error: `Invalid ID card status "${raw.trim()}". Allowed values: ${ALLOWED_ID_CARD_STATUSES.join(', ')}.`,
  };
}

export function normalizeCardVerificationStatusStrict(
  raw: unknown
): { ok: true; value: AgentCardVerificationStatus } | { ok: false; error: string } {
  if (typeof raw !== 'string' || !raw.trim()) {
    return {
      ok: false,
      error: `Invalid or missing ID card verification status. Allowed values: ${ALLOWED_CARD_VERIFICATION_STATUSES.join(', ')}.`,
    };
  }
  const normalized = raw.trim().toUpperCase();
  if ((ALLOWED_CARD_VERIFICATION_STATUSES as readonly string[]).includes(normalized)) {
    return { ok: true, value: normalized as AgentCardVerificationStatus };
  }
  return {
    ok: false,
    error: `Invalid ID card verification status "${raw.trim()}". Allowed values: ${ALLOWED_CARD_VERIFICATION_STATUSES.join(', ')}.`,
  };
}

export const adminReviewAgentApplicationSchema = z.object({
  decision: z.enum(['APPROVE', 'REJECT', 'SUSPEND', 'REACTIVATE', 'DEACTIVATE', 'ARCHIVE']),
  notes: cleanText(1000).optional().default(''),
  lgaId: cleanText(120).optional(),
  localGovernment: cleanText(120).optional(),
  wardId: cleanText(120).optional(),
  ward: cleanText(120).optional(),
  pollingUnitName: cleanText(160).optional(),
  pollingUnitCode: cleanText(40).optional(),
  pollingUnitId: cleanText(120).optional(),
  electionId: cleanText(120).optional(),
});

export const adminDeactivateAgentSchema = z.object({
  mode: z.enum(['DEACTIVATE', 'ARCHIVE']).optional().default('DEACTIVATE'),
  reason: cleanText(500).optional().default(''),
  revokeAssignment: z.boolean().optional().default(true),
});

export const adminDeleteSingleReportSchema = z.object({
  reason: cleanText(500).optional().default(''),
  deleteEc8aDocuments: z.boolean().optional().default(true),
  resetAgentSubmissionStatus: z.boolean().optional().default(true),
});

export const adminRemoveAssignmentSchema = z.object({
  reason: cleanText(500).optional().default(''),
  mode: z.enum(['DELETE', 'SUSPEND']).optional().default('DELETE'),
});

export const adminUpdateAgentSchema = z.object({
  agentName: cleanText(120).optional(),
  phone: cleanText(32).optional(),
  email: cleanText(120).optional(),
  partyName: cleanText(40).optional(),
  lgaId: cleanText(120).optional(),
  localGovernment: cleanText(120).optional(),
  wardId: cleanText(120).optional(),
  ward: cleanText(120).optional(),
  pollingUnitName: cleanText(160).optional(),
  pollingUnitCode: cleanText(40).optional(),
  designation: cleanText(80).optional(),
  status: z.string().optional(),
  idCardStatus: z.string().optional(),
  pollingUnitId: cleanText(120).optional(),
  electionId: cleanText(120).optional(),
});

export const adminCreateAgentSchema = z.object({
  localGovernment: z.string().trim().min(2, 'Local Government Area is required.').max(120),
  ward: z.string().trim().min(2, 'Ward name is required.').max(120),
  pollingUnitName: z.string().trim().min(2, 'Polling Unit name is required.').max(160),
  pollingUnitCode: z.string().trim().max(40).optional().default(''),
  agentName: z.string().trim().min(2, 'Agent full name is required.').max(120),
  phone: z.string().trim().max(32).optional().default(''),
  email: z.string().trim().email('Please enter a valid email address.').max(120).optional().or(z.literal('')).default(''),
  password: z
    .string()
    .trim()
    .max(128)
    .optional()
    .default('')
    .refine((val) => !val || val.length >= 4, {
      message: 'Custom agent password must be at least 4 characters.',
    }),
  partyName: z.string().trim().max(40).optional().default('ADC'),
  designation: z.string().trim().max(80).optional().default('Polling Unit Agent'),
  status: z.enum(['ACTIVE', 'PENDING', 'VERIFIED']).optional().default('ACTIVE'),
});

export const adminResetAgentPasswordSchema = z.object({
  password: z
    .string()
    .trim()
    .max(128)
    .optional()
    .default('')
    .refine((val) => !val || val.length >= 4, {
      message: 'Password must be at least 4 characters.',
    }),
});

export const agentIdEnrollmentSchema = z.object({
  fullName: z.string().trim().min(2, 'Full name is required.').max(120),
  gender: z.enum(['Male', 'Female', 'Other']),
  phone: z.string().trim().regex(phoneRegex, 'Please provide a valid phone number.'),
  dateOfBirth: cleanText(40).optional().default(''),
  email: z.string().trim().email().max(120).optional().or(z.literal('')),
  nin: cleanText(32).optional().default(''),
  votersCardNumber: cleanText(40).optional().default(''),
  partyName: z.string().trim().min(1).max(40).default('ADC'),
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
  danmajePartyName: z.string().trim().max(40).optional().default('ADC'),
  opponentVotes: z.coerce.number().int().min(0).max(50000),
  opponentPartyName: z.string().trim().max(40).optional().default('APC'),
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
  dataBase64: z.string().min(16).max(7_500_000).optional(),
  reportId: z.string().trim().max(128).optional(),
  storagePath: cleanText(300).optional(),
  cloudDownloadUrl: cleanText(500).optional(),
  sha256: z.string().trim().regex(/^[a-f0-9]{64}$/i).optional(),
  sizeBytes: z.coerce.number().int().min(1).max(50 * 1024 * 1024).optional(),
}).refine((d) => Boolean(d.dataBase64 || (d.storagePath && d.cloudDownloadUrl)), {
  message: 'Either image bytes or verified Supabase cloud storage path is required.',
});

export const agentIncidentSchema = z.object({
  category: z.string().trim().min(2).max(80),
  severity: z.enum(['Low', 'Medium', 'High', 'Critical']),
  description: z.string().trim().min(5, 'Incident description must be at least 5 characters.').max(4000),
  anonymous: z.boolean().optional().default(false),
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
  title: z.string().trim().min(2, 'Legislative Title must be at least 2 characters.').max(240),
  category: z.enum(['Bill', 'Motion', 'Committee', 'Parliamentary Question', 'Petition']),
  status: z.enum(['Introduced', 'Pending', 'Passed', 'Assented', 'Withdrawn']),
  date: z.string().trim().min(4, 'Legislative Date is required.').max(40),
  description: z.string().trim().min(2, 'Legislative Description must be at least 2 characters.').max(5000),
  documentUrl: cleanText(1000).optional(),
  source: cleanText(240).optional(),
  coSponsors: z.array(cleanText(120)).max(30).optional(),
});

export const programSchema = z.object({
  title: z.string().trim().min(2, 'Programme Title must be at least 2 characters.').max(240),
  category: z.enum([
    'Skills Acquisition',
    'Youth Development',
    'Women Empowerment',
    'Educational Support',
    'Small Business Grant',
    'Agricultural Support',
  ]),
  eligibility: z.string().trim().min(2, 'Eligibility criteria must be at least 2 characters.').max(1000),
  targetBeneficiaries: z.string().trim().min(2, 'Target Beneficiaries must be at least 2 characters.').max(500),
  startDate: cleanText(40),
  deadline: cleanText(40),
  status: z.enum(['Active', 'Upcoming', 'Closed']),
  isPublished: z.boolean().optional(),
  imageUrl: cleanText(1000).optional(),
  description: z.string().trim().min(2, 'Programme Description must be at least 2 characters.').max(5000),
  requirements: z.array(cleanText(300)).max(25).optional().default([]),
  slotsAvailable: z.coerce.number().int().min(0).max(100000).optional(),
  requiredDocs: z.array(cleanText(200)).max(20).optional(),
  stages: z.array(cleanText(120)).max(20).optional(),
  grantPackage: cleanText(200).optional(),
  requirePassportPhoto: z.boolean().optional(),
  submissionInstructions: cleanText(2000).optional(),
});

export const gallerySchema = z.object({
  title: z.string().trim().min(2, 'Media Title must be at least 2 characters.').max(240),
  type: z.enum(['photo', 'video']).optional(),
  category: z.enum([
    'Projects',
    'Constituency Visits',
    'National Assembly',
    'Empowerment',
    'Town Halls',
    'Interviews & Debates',
  ]),
  imageUrl: z.string().trim().min(1, 'Media Image URL is required.').max(1000),
  videoUrl: cleanText(1000).optional(),
  showOnHomepage: z.boolean().optional(),
  youtubeTitle: cleanText(240).optional(),
  date: cleanText(40),
  description: z.string().trim().min(1, 'Media Caption / Description is required.').max(3000),
});

export const projectUpdateSchema = z.object(projectUpdateShape).partial();
export const legislativeUpdateSchema = legislativeSchema.partial();
export const programUpdateSchema = programSchema.partial();
export const newsUpdateSchema = z.object(newsUpdateShape).partial();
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


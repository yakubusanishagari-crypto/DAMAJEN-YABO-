-- ============================================================================
-- COMPLETE WEBSITE SUPABASE POSTGRESQL MIGRATION (SAFE FOR 0 AUTH USERS)
-- Hon. (Dr.) Umar Yusuf (Danmaje Yabo) Constituency Portal & Election System
--
-- COVERS THE ENTIRE WEBSITE:
--   1. Auth, RBAC, Admin Users, Security Audit Logs & Firewall Blocked IPs
--   2. Portal Settings (Stats & Translations), Projects, Legislative Records,
--      Empowerment Programs, News Articles, Photo/Video Gallery & Media Comments
--   3. Town Hall Forum, Citizen Contact Enquiries, Empowerment Applications,
--      Citizen Petitions, Drafts & Masked Reference Tracking RPC
--   4. Site Analytics & Verified Portal Backups
--   5. Media Vault Assets & Supabase Storage Buckets
--   6. Elections, Parties, Candidates, LGAs, Wards, Polling Units, Agents,
--      Assignments, ID Cards, QR Verifications, Reports, EC8A, Incidents,
--      SMS/USSD Logs, Notifications & Verification Audit Trail
--
-- WHERE TO RUN:
--   Supabase Dashboard -> SQL Editor -> New Query -> Paste All & Click "Run"
-- ============================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. CORE TRIGGERS, PROFILES, ADMIN RBAC & SECURITY TABLES
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE TABLE IF NOT EXISTS public.user_profiles (
  auth_user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email text,
  full_name text NOT NULL DEFAULT '',
  role text NOT NULL DEFAULT 'CONSTITUENT',
  account_status text NOT NULL DEFAULT 'ACTIVE',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.user_profiles
  ADD COLUMN IF NOT EXISTS email text,
  ADD COLUMN IF NOT EXISTS full_name text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS role text NOT NULL DEFAULT 'CONSTITUENT',
  ADD COLUMN IF NOT EXISTS account_status text NOT NULL DEFAULT 'ACTIVE',
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_profiles_role_check') THEN
    ALTER TABLE public.user_profiles
      ADD CONSTRAINT user_profiles_role_check
      CHECK (role IN (
        'CHIEF_ADMIN','CONTENT_MANAGER','NEWS_EDITOR','PROJECTS_MANAGER',
        'TRANSLATION_MANAGER','ANALYTICS_VIEWER','ELECTION_AGENT','CONSTITUENT'
      ));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_profiles_status_check') THEN
    ALTER TABLE public.user_profiles
      ADD CONSTRAINT user_profiles_status_check
      CHECK (account_status IN ('ACTIVE', 'PENDING', 'SUSPENDED', 'REVOKED'));
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_user_profiles_email_lower_uq
  ON public.user_profiles (lower(email))
  WHERE email IS NOT NULL AND length(trim(email)) > 0;

DROP TRIGGER IF EXISTS trg_user_profiles_updated_at ON public.user_profiles;
CREATE TRIGGER trg_user_profiles_updated_at
  BEFORE UPDATE ON public.user_profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.admin_users (
  id text PRIMARY KEY,
  auth_user_id uuid UNIQUE REFERENCES auth.users(id) ON DELETE SET NULL,
  email text NOT NULL,
  full_name text NOT NULL,
  admin_role text NOT NULL DEFAULT 'Content Manager',
  status text NOT NULL DEFAULT 'Active',
  permissions text NOT NULL DEFAULT '',
  must_change_password boolean NOT NULL DEFAULT false,
  failed_attempts integer NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
  locked_until timestamptz,
  last_login_at timestamptz,
  password_updated_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.admin_users
  ADD COLUMN IF NOT EXISTS auth_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS email text,
  ADD COLUMN IF NOT EXISTS full_name text,
  ADD COLUMN IF NOT EXISTS admin_role text NOT NULL DEFAULT 'Content Manager',
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'Active',
  ADD COLUMN IF NOT EXISTS permissions text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS must_change_password boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS failed_attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS locked_until timestamptz,
  ADD COLUMN IF NOT EXISTS last_login_at timestamptz,
  ADD COLUMN IF NOT EXISTS password_updated_at timestamptz,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_users_role_check') THEN
    ALTER TABLE public.admin_users
      ADD CONSTRAINT admin_users_role_check
      CHECK (admin_role IN (
        'Chief Administrator','Content Manager','News Editor',
        'Projects Manager','Translation Manager','Analytics Viewer'
      ));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_users_status_check') THEN
    ALTER TABLE public.admin_users
      ADD CONSTRAINT admin_users_status_check
      CHECK (status IN ('Active', 'Inactive'));
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_admin_users_email_lower_uq
  ON public.admin_users (lower(email));

DROP TRIGGER IF EXISTS trg_admin_users_updated_at ON public.admin_users;
CREATE TRIGGER trg_admin_users_updated_at
  BEFORE UPDATE ON public.admin_users
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.auth_audit_logs (
  id text PRIMARY KEY,
  actor_email text NOT NULL,
  actor_role text NOT NULL,
  action text NOT NULL,
  status text NOT NULL CHECK (status IN ('SUCCESS', 'WARNING', 'BLOCKED')),
  ip_address text,
  details text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_auth_audit_logs_created_at ON public.auth_audit_logs (created_at DESC);
DROP TRIGGER IF EXISTS trg_auth_audit_logs_updated_at ON public.auth_audit_logs;
CREATE TRIGGER trg_auth_audit_logs_updated_at BEFORE UPDATE ON public.auth_audit_logs FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.blocked_ips (
  ip_address text PRIMARY KEY,
  reason text NOT NULL DEFAULT '',
  blocked_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
DROP TRIGGER IF EXISTS trg_blocked_ips_updated_at ON public.blocked_ips;
CREATE TRIGGER trg_blocked_ips_updated_at BEFORE UPDATE ON public.blocked_ips FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.admin_users a
    WHERE a.auth_user_id = (SELECT auth.uid()) AND a.status = 'Active'
  )
  OR EXISTS (
    SELECT 1 FROM public.user_profiles p
    WHERE p.auth_user_id = (SELECT auth.uid())
      AND p.account_status = 'ACTIVE'
      AND p.role IN (
        'CHIEF_ADMIN','CONTENT_MANAGER','NEWS_EDITOR',
        'PROJECTS_MANAGER','TRANSLATION_MANAGER','ANALYTICS_VIEWER'
      )
  );
$$;

CREATE OR REPLACE FUNCTION public.is_chief_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.admin_users a
    WHERE a.auth_user_id = (SELECT auth.uid())
      AND a.status = 'Active'
      AND a.admin_role = 'Chief Administrator'
  )
  OR EXISTS (
    SELECT 1 FROM public.user_profiles p
    WHERE p.auth_user_id = (SELECT auth.uid())
      AND p.account_status = 'ACTIVE'
      AND p.role = 'CHIEF_ADMIN'
  );
$$;

REVOKE ALL ON FUNCTION public.is_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated;
REVOKE ALL ON FUNCTION public.is_chief_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_chief_admin() TO authenticated;

CREATE OR REPLACE FUNCTION public.ensure_user_profile()
RETURNS public.user_profiles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_uid uuid;
  v_email text;
  v_confirmed timestamptz;
  v_app_meta jsonb;
  v_user_meta jsonb;
  v_role text;
  v_admin_role text;
  v_full_name text;
  v_profile public.user_profiles;
BEGIN
  v_uid := (SELECT auth.uid());
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT u.email, u.email_confirmed_at, u.raw_app_meta_data, u.raw_user_meta_data
  INTO v_email, v_confirmed, v_app_meta, v_user_meta
  FROM auth.users u
  WHERE u.id = v_uid
  LIMIT 1;

  v_role := COALESCE(NULLIF(v_app_meta->>'portal_role', ''), 'CONSTITUENT');
  IF v_role NOT IN (
    'CHIEF_ADMIN','CONTENT_MANAGER','NEWS_EDITOR','PROJECTS_MANAGER',
    'TRANSLATION_MANAGER','ANALYTICS_VIEWER','ELECTION_AGENT','CONSTITUENT'
  ) THEN
    v_role := 'CONSTITUENT';
  END IF;

  IF v_email IS NOT NULL AND v_confirmed IS NOT NULL THEN
    SELECT a.admin_role INTO v_admin_role
    FROM public.admin_users a
    WHERE lower(a.email) = lower(v_email) AND a.status = 'Active'
    LIMIT 1;

    IF v_admin_role IS NOT NULL THEN
      UPDATE public.admin_users
      SET auth_user_id = v_uid, last_login_at = now()
      WHERE lower(email) = lower(v_email) AND (auth_user_id IS NULL OR auth_user_id = v_uid);

      v_role := CASE v_admin_role
        WHEN 'Chief Administrator' THEN 'CHIEF_ADMIN'
        WHEN 'Content Manager' THEN 'CONTENT_MANAGER'
        WHEN 'News Editor' THEN 'NEWS_EDITOR'
        WHEN 'Projects Manager' THEN 'PROJECTS_MANAGER'
        WHEN 'Translation Manager' THEN 'TRANSLATION_MANAGER'
        WHEN 'Analytics Viewer' THEN 'ANALYTICS_VIEWER'
        ELSE v_role
      END;
    END IF;
  END IF;

  v_full_name := COALESCE(
    NULLIF(v_user_meta->>'full_name', ''),
    NULLIF(v_user_meta->>'name', ''),
    split_part(COALESCE(v_email, 'User'), '@', 1)
  );

  INSERT INTO public.user_profiles (auth_user_id, email, full_name, role, account_status)
  VALUES (v_uid, v_email, v_full_name, v_role, 'ACTIVE')
  ON CONFLICT (auth_user_id) DO UPDATE
  SET role = CASE WHEN EXCLUDED.role <> 'CONSTITUENT' THEN EXCLUDED.role ELSE public.user_profiles.role END
  RETURNING * INTO v_profile;

  RETURN v_profile;
END;
$$;

REVOKE ALL ON FUNCTION public.ensure_user_profile() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ensure_user_profile() TO authenticated;

CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_role text;
  v_full_name text;
  v_admin_role text;
BEGIN
  v_role := COALESCE(NULLIF(NEW.raw_app_meta_data->>'portal_role', ''), 'CONSTITUENT');
  IF v_role NOT IN (
    'CHIEF_ADMIN','CONTENT_MANAGER','NEWS_EDITOR','PROJECTS_MANAGER',
    'TRANSLATION_MANAGER','ANALYTICS_VIEWER','ELECTION_AGENT','CONSTITUENT'
  ) THEN
    v_role := 'CONSTITUENT';
  END IF;

  IF NEW.email IS NOT NULL AND NEW.email_confirmed_at IS NOT NULL THEN
    SELECT a.admin_role INTO v_admin_role
    FROM public.admin_users a
    WHERE lower(a.email) = lower(NEW.email) AND a.status = 'Active'
    LIMIT 1;

    IF v_admin_role IS NOT NULL THEN
      UPDATE public.admin_users
      SET auth_user_id = NEW.id
      WHERE lower(email) = lower(NEW.email) AND auth_user_id IS NULL;

      v_role := CASE v_admin_role
        WHEN 'Chief Administrator' THEN 'CHIEF_ADMIN'
        WHEN 'Content Manager' THEN 'CONTENT_MANAGER'
        WHEN 'News Editor' THEN 'NEWS_EDITOR'
        WHEN 'Projects Manager' THEN 'PROJECTS_MANAGER'
        WHEN 'Translation Manager' THEN 'TRANSLATION_MANAGER'
        WHEN 'Analytics Viewer' THEN 'ANALYTICS_VIEWER'
        ELSE v_role
      END;
    END IF;
  END IF;

  v_full_name := COALESCE(
    NULLIF(NEW.raw_user_meta_data->>'full_name', ''),
    NULLIF(NEW.raw_user_meta_data->>'name', ''),
    split_part(COALESCE(NEW.email, 'User'), '@', 1)
  );

  INSERT INTO public.user_profiles (auth_user_id, email, full_name, role, account_status)
  VALUES (NEW.id, NEW.email, v_full_name, v_role, 'ACTIVE')
  ON CONFLICT DO NOTHING;

  RETURN NEW;
END;
$$;

DO $$
BEGIN
  EXECUTE 'DROP TRIGGER IF EXISTS trg_auth_users_create_profile ON auth.users';
  EXECUTE 'CREATE TRIGGER trg_auth_users_create_profile AFTER INSERT OR UPDATE OF email_confirmed_at ON auth.users FOR EACH ROW EXECUTE FUNCTION public.handle_new_auth_user()';
EXCEPTION
  WHEN insufficient_privilege THEN
    RAISE NOTICE 'Notice: skipped auth.users trigger due to role ownership; public.ensure_user_profile() handles sync on sign-in.';
END $$;

-- ----------------------------------------------------------------------------
-- 2. PUBLIC CONSTITUENCY PORTAL CMS TABLES
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.portal_settings (
  key text PRIMARY KEY,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
DROP TRIGGER IF EXISTS trg_portal_settings_updated_at ON public.portal_settings;
CREATE TRIGGER trg_portal_settings_updated_at BEFORE UPDATE ON public.portal_settings FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.projects (
  id text PRIMARY KEY,
  title text NOT NULL CHECK (length(trim(title)) >= 2),
  category text NOT NULL,
  location text NOT NULL,
  status text NOT NULL DEFAULT 'Ongoing' CHECK (status IN ('Proposed', 'Ongoing', 'Completed', 'Suspended')),
  description text NOT NULL DEFAULT '',
  start_date text NOT NULL DEFAULT '',
  completion_date text,
  budget_notes text,
  expenditure text,
  year text,
  currency text DEFAULT 'NGN',
  contractor text,
  images jsonb NOT NULL DEFAULT '[]'::jsonb,
  updates jsonb NOT NULL DEFAULT '[]'::jsonb,
  published_date text NOT NULL DEFAULT '',
  is_featured boolean NOT NULL DEFAULT false,
  created_by_admin_id text REFERENCES public.admin_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_projects_status_featured ON public.projects (status, is_featured);
DROP TRIGGER IF EXISTS trg_projects_updated_at ON public.projects;
CREATE TRIGGER trg_projects_updated_at BEFORE UPDATE ON public.projects FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.legislative_records (
  id text PRIMARY KEY,
  title text NOT NULL CHECK (length(trim(title)) >= 2),
  category text NOT NULL CHECK (category IN ('Bill', 'Motion', 'Committee', 'Parliamentary Question', 'Petition')),
  status text NOT NULL DEFAULT 'Pending' CHECK (status IN ('Introduced', 'Pending', 'Passed', 'Assented', 'Withdrawn')),
  published_date text NOT NULL DEFAULT '',
  description text NOT NULL DEFAULT '',
  document_url text,
  source text,
  co_sponsors jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_by_admin_id text REFERENCES public.admin_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_legislative_category_status ON public.legislative_records (category, status);
DROP TRIGGER IF EXISTS trg_legislative_records_updated_at ON public.legislative_records;
CREATE TRIGGER trg_legislative_records_updated_at BEFORE UPDATE ON public.legislative_records FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.empowerment_programs (
  id text PRIMARY KEY,
  title text NOT NULL CHECK (length(trim(title)) >= 2),
  category text NOT NULL,
  eligibility text NOT NULL DEFAULT '',
  target_beneficiaries text NOT NULL DEFAULT '',
  start_date text NOT NULL DEFAULT '',
  deadline text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Upcoming', 'Closed')),
  is_published boolean NOT NULL DEFAULT true,
  image_url text,
  description text NOT NULL DEFAULT '',
  requirements jsonb NOT NULL DEFAULT '[]'::jsonb,
  slots_available integer CHECK (slots_available IS NULL OR slots_available >= 0),
  required_docs jsonb NOT NULL DEFAULT '[]'::jsonb,
  stages jsonb NOT NULL DEFAULT '[]'::jsonb,
  grant_package text,
  require_passport_photo boolean NOT NULL DEFAULT false,
  submission_instructions text,
  created_by_admin_id text REFERENCES public.admin_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_programs_status_published ON public.empowerment_programs (status, is_published);
DROP TRIGGER IF EXISTS trg_empowerment_programs_updated_at ON public.empowerment_programs;
CREATE TRIGGER trg_empowerment_programs_updated_at BEFORE UPDATE ON public.empowerment_programs FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.news_articles (
  id text PRIMARY KEY,
  title text NOT NULL CHECK (length(trim(title)) >= 2),
  excerpt text NOT NULL DEFAULT '',
  content text NOT NULL DEFAULT '',
  category text NOT NULL DEFAULT 'Constituency News',
  published_date text NOT NULL DEFAULT '',
  image_url text NOT NULL DEFAULT '',
  video_url text,
  show_on_homepage boolean NOT NULL DEFAULT true,
  author text NOT NULL DEFAULT 'Media Office',
  is_featured boolean NOT NULL DEFAULT false,
  tags jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_by_admin_id text REFERENCES public.admin_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_news_category_featured ON public.news_articles (category, is_featured);
DROP TRIGGER IF EXISTS trg_news_articles_updated_at ON public.news_articles;
CREATE TRIGGER trg_news_articles_updated_at BEFORE UPDATE ON public.news_articles FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.gallery_items (
  id text PRIMARY KEY,
  title text NOT NULL CHECK (length(trim(title)) >= 2),
  media_type text NOT NULL DEFAULT 'photo' CHECK (media_type IN ('photo', 'video')),
  category text NOT NULL DEFAULT 'Projects',
  image_url text NOT NULL DEFAULT '',
  video_url text,
  show_on_homepage boolean NOT NULL DEFAULT true,
  youtube_title text,
  published_date text NOT NULL DEFAULT '',
  description text NOT NULL DEFAULT '',
  created_by_admin_id text REFERENCES public.admin_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_gallery_type_category ON public.gallery_items (media_type, category);
DROP TRIGGER IF EXISTS trg_gallery_items_updated_at ON public.gallery_items;
CREATE TRIGGER trg_gallery_items_updated_at BEFORE UPDATE ON public.gallery_items FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.media_engagement (
  media_id text PRIMARY KEY,
  views bigint NOT NULL DEFAULT 0 CHECK (views >= 0),
  likes bigint NOT NULL DEFAULT 0 CHECK (likes >= 0),
  comments_count integer NOT NULL DEFAULT 0 CHECK (comments_count >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
DROP TRIGGER IF EXISTS trg_media_engagement_updated_at ON public.media_engagement;
CREATE TRIGGER trg_media_engagement_updated_at BEFORE UPDATE ON public.media_engagement FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.media_comments (
  id text PRIMARY KEY,
  media_id text NOT NULL REFERENCES public.media_engagement(media_id) ON DELETE CASCADE,
  author text NOT NULL CHECK (length(trim(author)) >= 2),
  ward text NOT NULL DEFAULT '',
  comment_text text NOT NULL CHECK (length(trim(comment_text)) >= 2),
  display_date text NOT NULL DEFAULT '',
  likes integer NOT NULL DEFAULT 0 CHECK (likes >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_media_comments_media_id ON public.media_comments (media_id, created_at DESC);
DROP TRIGGER IF EXISTS trg_media_comments_updated_at ON public.media_comments;
CREATE TRIGGER trg_media_comments_updated_at BEFORE UPDATE ON public.media_comments FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 3. TOWN HALL FORUM & CITIZEN SERVICES (PII-ISOLATED)
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.town_hall_topics (
  id text PRIMARY KEY,
  title text NOT NULL CHECK (length(trim(title)) >= 4),
  category text NOT NULL,
  description text NOT NULL DEFAULT '',
  author text NOT NULL,
  topic_date text NOT NULL DEFAULT '',
  votes integer NOT NULL DEFAULT 0 CHECK (votes >= 0),
  comments_count integer NOT NULL DEFAULT 0 CHECK (comments_count >= 0),
  status text NOT NULL DEFAULT 'Open' CHECK (status IN ('Open', 'Under Review', 'Scheduled for Debate')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_town_hall_status ON public.town_hall_topics (status, votes DESC);
DROP TRIGGER IF EXISTS trg_town_hall_topics_updated_at ON public.town_hall_topics;
CREATE TRIGGER trg_town_hall_topics_updated_at BEFORE UPDATE ON public.town_hall_topics FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.town_hall_comments (
  id text PRIMARY KEY,
  topic_id text NOT NULL REFERENCES public.town_hall_topics(id) ON DELETE CASCADE,
  author text NOT NULL CHECK (length(trim(author)) >= 2),
  comment_text text NOT NULL CHECK (length(trim(comment_text)) >= 2),
  comment_date text NOT NULL DEFAULT '',
  is_verified_constituent boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_town_hall_comments_topic ON public.town_hall_comments (topic_id, created_at ASC);
DROP TRIGGER IF EXISTS trg_town_hall_comments_updated_at ON public.town_hall_comments;
CREATE TRIGGER trg_town_hall_comments_updated_at BEFORE UPDATE ON public.town_hall_comments FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.contact_submissions (
  id text PRIMARY KEY,
  owner_auth_uid uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  name text NOT NULL CHECK (length(trim(name)) >= 2),
  email text NOT NULL DEFAULT '',
  phone text NOT NULL DEFAULT '',
  category text NOT NULL DEFAULT 'General Inquiry',
  message text NOT NULL CHECK (length(trim(message)) >= 5),
  submitted_date text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'Unread' CHECK (status IN ('Unread', 'In Progress', 'Resolved')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_contact_submissions_status ON public.contact_submissions (status, created_at DESC);
DROP TRIGGER IF EXISTS trg_contact_submissions_updated_at ON public.contact_submissions;
CREATE TRIGGER trg_contact_submissions_updated_at BEFORE UPDATE ON public.contact_submissions FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.program_applications (
  id text PRIMARY KEY,
  owner_auth_uid uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  reference_number text NOT NULL UNIQUE,
  program_id text REFERENCES public.empowerment_programs(id) ON DELETE SET NULL,
  program_title text NOT NULL,
  program_category text,
  applicant_name text NOT NULL CHECK (length(trim(applicant_name)) >= 2),
  gender text,
  dob text,
  nin text,
  email text NOT NULL DEFAULT '',
  phone text NOT NULL,
  alt_phone text,
  lga text,
  ward_or_town text NOT NULL DEFAULT '',
  residential_address text,
  passport_photo_url text,
  award_grant_package text,
  highest_education text,
  institution_name text,
  course_of_study text,
  graduation_year text,
  employment_status text,
  monthly_income text,
  qualifications text NOT NULL DEFAULT '',
  statement text NOT NULL DEFAULT '',
  target_grant_use text,
  has_received_previous_support text,
  previous_support_details text,
  bank_name text,
  account_number text,
  account_name text,
  documents jsonb NOT NULL DEFAULT '[]'::jsonb,
  submitted_date text NOT NULL DEFAULT '',
  submission_time text,
  status text NOT NULL DEFAULT 'SUBMITTED',
  current_stage text DEFAULT 'SUBMITTED',
  timeline jsonb NOT NULL DEFAULT '[]'::jsonb,
  public_feedback text,
  notes text,
  verified_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_program_applications_status ON public.program_applications (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_program_applications_program ON public.program_applications (program_id);
DROP TRIGGER IF EXISTS trg_program_applications_updated_at ON public.program_applications;
CREATE TRIGGER trg_program_applications_updated_at BEFORE UPDATE ON public.program_applications FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.citizen_petitions (
  id text PRIMARY KEY,
  owner_auth_uid uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  reference_number text NOT NULL UNIQUE,
  program_title text NOT NULL,
  program_category text DEFAULT 'Constituency Petition',
  applicant_name text NOT NULL CHECK (length(trim(applicant_name)) >= 2),
  email text DEFAULT '',
  phone text NOT NULL,
  lga text,
  ward_or_town text NOT NULL DEFAULT '',
  qualifications text DEFAULT 'Community Request',
  statement text NOT NULL DEFAULT '',
  submitted_date text NOT NULL DEFAULT '',
  submission_time text,
  status text NOT NULL DEFAULT 'SUBMITTED',
  current_stage text DEFAULT 'SUBMITTED',
  timeline jsonb NOT NULL DEFAULT '[]'::jsonb,
  public_feedback text,
  notes text,
  verified_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_citizen_petitions_status ON public.citizen_petitions (status, created_at DESC);
DROP TRIGGER IF EXISTS trg_citizen_petitions_updated_at ON public.citizen_petitions;
CREATE TRIGGER trg_citizen_petitions_updated_at BEFORE UPDATE ON public.citizen_petitions FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.application_drafts (
  draft_key text PRIMARY KEY,
  owner_auth_uid uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  program_id text REFERENCES public.empowerment_programs(id) ON DELETE SET NULL,
  step integer NOT NULL DEFAULT 1 CHECK (step >= 1),
  data jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
DROP TRIGGER IF EXISTS trg_application_drafts_updated_at ON public.application_drafts;
CREATE TRIGGER trg_application_drafts_updated_at BEFORE UPDATE ON public.application_drafts FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Masked non-PII public reference tracking lookup (prevents exposing NIN/phone/bank details)
CREATE OR REPLACE FUNCTION public.track_citizen_submission(p_reference_number text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ref text;
  v_app public.program_applications;
  v_pet public.citizen_petitions;
BEGIN
  v_ref := upper(trim(COALESCE(p_reference_number, '')));
  IF v_ref = '' THEN
    RETURN NULL;
  END IF;

  SELECT * INTO v_app FROM public.program_applications WHERE upper(reference_number) = v_ref LIMIT 1;
  IF FOUND THEN
    RETURN jsonb_build_object(
      'kind', 'application',
      'id', v_app.id,
      'referenceNumber', v_app.reference_number,
      'programTitle', v_app.program_title,
      'applicantName', v_app.applicant_name,
      'wardOrTown', v_app.ward_or_town,
      'status', v_app.status,
      'currentStage', v_app.current_stage,
      'timeline', v_app.timeline,
      'publicFeedback', v_app.public_feedback,
      'submittedDate', v_app.submitted_date
    );
  END IF;

  SELECT * INTO v_pet FROM public.citizen_petitions WHERE upper(reference_number) = v_ref LIMIT 1;
  IF FOUND THEN
    RETURN jsonb_build_object(
      'kind', 'petition',
      'id', v_pet.id,
      'referenceNumber', v_pet.reference_number,
      'programTitle', v_pet.program_title,
      'applicantName', v_pet.applicant_name,
      'wardOrTown', v_pet.ward_or_town,
      'status', v_pet.status,
      'currentStage', v_pet.current_stage,
      'timeline', v_pet.timeline,
      'publicFeedback', v_pet.public_feedback,
      'submittedDate', v_pet.submitted_date
    );
  END IF;

  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.track_citizen_submission(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.track_citizen_submission(text) TO anon, authenticated;

-- ----------------------------------------------------------------------------
-- 4. SITE ANALYTICS & PORTAL BACKUPS
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.site_analytics_daily (
  date_key date PRIMARY KEY,
  views bigint NOT NULL DEFAULT 0 CHECK (views >= 0),
  visits bigint NOT NULL DEFAULT 0 CHECK (visits >= 0),
  device_desktop bigint NOT NULL DEFAULT 0 CHECK (device_desktop >= 0),
  device_mobile bigint NOT NULL DEFAULT 0 CHECK (device_mobile >= 0),
  device_tablet bigint NOT NULL DEFAULT 0 CHECK (device_tablet >= 0),
  top_pages jsonb NOT NULL DEFAULT '{}'::jsonb,
  traffic_sources jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
DROP TRIGGER IF EXISTS trg_site_analytics_daily_updated_at ON public.site_analytics_daily;
CREATE TRIGGER trg_site_analytics_daily_updated_at BEFORE UPDATE ON public.site_analytics_daily FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.site_analytics_events (
  id text PRIMARY KEY,
  path text NOT NULL,
  title text NOT NULL DEFAULT '',
  device text NOT NULL DEFAULT 'Desktop' CHECK (device IN ('Desktop', 'Mobile', 'Tablet')),
  source text NOT NULL DEFAULT 'Direct',
  visitor_id_short text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_analytics_events_created_at ON public.site_analytics_events (created_at DESC);
DROP TRIGGER IF EXISTS trg_site_analytics_events_updated_at ON public.site_analytics_events;
CREATE TRIGGER trg_site_analytics_events_updated_at BEFORE UPDATE ON public.site_analytics_events FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.portal_backups (
  id text PRIMARY KEY,
  date_key date NOT NULL DEFAULT CURRENT_DATE,
  checksum text NOT NULL,
  trigger_type text NOT NULL DEFAULT 'manual' CHECK (trigger_type IN ('manual', 'scheduled', 'pre-restore', 'cloud-sync')),
  size_bytes bigint NOT NULL DEFAULT 0 CHECK (size_bytes >= 0),
  record_counts jsonb NOT NULL DEFAULT '{}'::jsonb,
  payload_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
DROP TRIGGER IF EXISTS trg_portal_backups_updated_at ON public.portal_backups;
CREATE TRIGGER trg_portal_backups_updated_at BEFORE UPDATE ON public.portal_backups FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 5. ELECTION MASTER DATA (ELECTIONS, PARTIES, CANDIDATES, LGAs, WARDS, PUs)
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.elections (
  id text PRIMARY KEY,
  title text NOT NULL CHECK (length(trim(title)) >= 2),
  constituency text NOT NULL,
  election_type text NOT NULL,
  election_date date NOT NULL,
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('UPCOMING', 'ACTIVE', 'CLOSED')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
DROP TRIGGER IF EXISTS trg_elections_updated_at ON public.elections;
CREATE TRIGGER trg_elections_updated_at BEFORE UPDATE ON public.elections FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.political_parties (
  id text PRIMARY KEY,
  code text NOT NULL UNIQUE CHECK (length(trim(code)) >= 2),
  name text NOT NULL CHECK (length(trim(name)) >= 2),
  color_hex text NOT NULL DEFAULT '#103C2E',
  logo_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
DROP TRIGGER IF EXISTS trg_political_parties_updated_at ON public.political_parties;
CREATE TRIGGER trg_political_parties_updated_at BEFORE UPDATE ON public.political_parties FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.candidates (
  id text PRIMARY KEY,
  election_id text NOT NULL REFERENCES public.elections(id) ON DELETE CASCADE,
  party_id text NOT NULL REFERENCES public.political_parties(id) ON DELETE RESTRICT,
  party_code text NOT NULL,
  full_name text NOT NULL CHECK (length(trim(full_name)) >= 2),
  is_primary_candidate boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_candidates_election_id ON public.candidates (election_id);
CREATE INDEX IF NOT EXISTS idx_candidates_party_id ON public.candidates (party_id);
DROP TRIGGER IF EXISTS trg_candidates_updated_at ON public.candidates;
CREATE TRIGGER trg_candidates_updated_at BEFORE UPDATE ON public.candidates FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.lgas (
  id text PRIMARY KEY,
  name text NOT NULL UNIQUE,
  state text NOT NULL DEFAULT 'Sokoto',
  code text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
DROP TRIGGER IF EXISTS trg_lgas_updated_at ON public.lgas;
CREATE TRIGGER trg_lgas_updated_at BEFORE UPDATE ON public.lgas FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.wards (
  id text PRIMARY KEY,
  lga_id text NOT NULL REFERENCES public.lgas(id) ON DELETE RESTRICT,
  lga_name text NOT NULL,
  name text NOT NULL,
  code text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT wards_lga_name_uq UNIQUE (lga_id, name)
);
CREATE INDEX IF NOT EXISTS idx_wards_lga_id ON public.wards (lga_id);
DROP TRIGGER IF EXISTS trg_wards_updated_at ON public.wards;
CREATE TRIGGER trg_wards_updated_at BEFORE UPDATE ON public.wards FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.polling_units (
  id text PRIMARY KEY,
  lga_id text NOT NULL REFERENCES public.lgas(id) ON DELETE RESTRICT,
  ward_id text NOT NULL REFERENCES public.wards(id) ON DELETE RESTRICT,
  lga_name text NOT NULL,
  ward_name text NOT NULL,
  name text NOT NULL,
  code text NOT NULL UNIQUE,
  registered_voters integer NOT NULL DEFAULT 0 CHECK (registered_voters >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_polling_units_lga_ward ON public.polling_units (lga_id, ward_id);
DROP TRIGGER IF EXISTS trg_polling_units_updated_at ON public.polling_units;
CREATE TRIGGER trg_polling_units_updated_at BEFORE UPDATE ON public.polling_units FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 6. POLLING UNIT AGENTS, ASSIGNMENTS, ID CARDS, REPORTS, EC8A, INCIDENTS
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.polling_unit_agents (
  id text PRIMARY KEY,
  auth_user_id uuid UNIQUE REFERENCES auth.users(id) ON DELETE SET NULL,
  election_id text REFERENCES public.elections(id) ON DELETE SET NULL,
  created_by_admin_id text REFERENCES public.admin_users(id) ON DELETE SET NULL,
  agent_name text NOT NULL CHECK (length(trim(agent_name)) >= 2),
  full_name text,
  gender text CHECK (gender IS NULL OR gender IN ('Male', 'Female', 'Other')),
  phone text NOT NULL DEFAULT '',
  email text,
  auth_login_email text NOT NULL,
  local_government text NOT NULL,
  ward text NOT NULL,
  polling_unit_name text NOT NULL,
  polling_unit_code text NOT NULL,
  unique_token text NOT NULL,
  party_name text NOT NULL DEFAULT 'APC',
  designation text NOT NULL DEFAULT 'Polling Unit Agent',
  date_of_birth text,
  nin text,
  voters_card_number text,
  residential_address text,
  emergency_contact text,
  passport_photo_url text,
  status text NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'ACTIVE', 'SUBMITTED', 'VERIFIED', 'REVOKED', 'SUSPENDED')),
  id_card_status text NOT NULL DEFAULT 'NOT_ENROLLED'
    CHECK (id_card_status IN ('NOT_ENROLLED', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED')),
  id_card_number text,
  id_card_submitted_at timestamptz,
  id_card_reviewed_at timestamptz,
  id_card_reviewed_by text,
  id_card_admin_notes text,
  is_used boolean NOT NULL DEFAULT false,
  activated_at timestamptz,
  password_updated_at timestamptz,
  last_login_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.polling_unit_agents
  ADD COLUMN IF NOT EXISTS auth_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS election_id text REFERENCES public.elections(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS auth_login_email text,
  ADD COLUMN IF NOT EXISTS unique_token text,
  ADD COLUMN IF NOT EXISTS polling_unit_code text,
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'PENDING',
  ADD COLUMN IF NOT EXISTS password_updated_at timestamptz,
  ADD COLUMN IF NOT EXISTS activated_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_login_at timestamptz,
  ADD COLUMN IF NOT EXISTS is_used boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

CREATE UNIQUE INDEX IF NOT EXISTS idx_agents_unique_token_lower_uq
  ON public.polling_unit_agents (lower(unique_token))
  WHERE unique_token IS NOT NULL AND length(trim(unique_token)) > 0;
CREATE UNIQUE INDEX IF NOT EXISTS idx_agents_auth_login_email_lower_uq
  ON public.polling_unit_agents (lower(auth_login_email))
  WHERE auth_login_email IS NOT NULL AND length(trim(auth_login_email)) > 0;
CREATE INDEX IF NOT EXISTS idx_agents_pu_code
  ON public.polling_unit_agents (upper(polling_unit_code))
  WHERE polling_unit_code IS NOT NULL AND length(trim(polling_unit_code)) > 0;
CREATE INDEX IF NOT EXISTS idx_agents_status ON public.polling_unit_agents (status);
CREATE INDEX IF NOT EXISTS idx_agents_lga_ward ON public.polling_unit_agents (local_government, ward);

DROP TRIGGER IF EXISTS trg_polling_unit_agents_updated_at ON public.polling_unit_agents;
CREATE TRIGGER trg_polling_unit_agents_updated_at
  BEFORE UPDATE ON public.polling_unit_agents
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE OR REPLACE FUNCTION public.current_agent_id()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT a.id FROM public.polling_unit_agents a
  WHERE a.auth_user_id = (SELECT auth.uid())
    AND a.status NOT IN ('REVOKED', 'SUSPENDED')
  LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.current_agent_id() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.current_agent_id() TO authenticated;

CREATE OR REPLACE FUNCTION public.mark_agent_login(p_agent_id text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
BEGIN
  UPDATE public.polling_unit_agents
  SET
    last_login_at = now(),
    activated_at = COALESCE(activated_at, now()),
    status = CASE WHEN status = 'PENDING' THEN 'ACTIVE' ELSE status END
  WHERE id = p_agent_id
    AND (auth_user_id = (SELECT auth.uid()) OR public.is_admin())
    AND status NOT IN ('REVOKED', 'SUSPENDED');
END;
$$;
REVOKE ALL ON FUNCTION public.mark_agent_login(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mark_agent_login(text) TO authenticated;

CREATE TABLE IF NOT EXISTS public.agent_assignments (
  id text PRIMARY KEY,
  agent_id text NOT NULL REFERENCES public.polling_unit_agents(id) ON DELETE CASCADE,
  election_id text NOT NULL REFERENCES public.elections(id) ON DELETE CASCADE,
  lga_id text NOT NULL REFERENCES public.lgas(id) ON DELETE RESTRICT,
  ward_id text NOT NULL REFERENCES public.wards(id) ON DELETE RESTRICT,
  polling_unit_id text NOT NULL REFERENCES public.polling_units(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'REASSIGNED', 'REVOKED')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_agent_assignments_agent ON public.agent_assignments (agent_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_assignments_active_uq
  ON public.agent_assignments (election_id, polling_unit_id) WHERE status = 'ACTIVE';
DROP TRIGGER IF EXISTS trg_agent_assignments_updated_at ON public.agent_assignments;
CREATE TRIGGER trg_agent_assignments_updated_at BEFORE UPDATE ON public.agent_assignments FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.agent_id_cards (
  id text PRIMARY KEY,
  agent_id text NOT NULL UNIQUE REFERENCES public.polling_unit_agents(id) ON DELETE CASCADE,
  card_number text NOT NULL UNIQUE,
  full_name text NOT NULL,
  gender text NOT NULL DEFAULT 'Male',
  phone text NOT NULL DEFAULT '',
  party_name text NOT NULL DEFAULT 'APC',
  designation text NOT NULL DEFAULT 'Polling Unit Agent',
  local_government text NOT NULL,
  ward text NOT NULL,
  polling_unit_name text NOT NULL,
  polling_unit_code text NOT NULL,
  passport_photo_url text NOT NULL DEFAULT '',
  verification_status text NOT NULL DEFAULT 'PENDING_APPROVAL'
    CHECK (verification_status IN ('PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'REVOKED', 'SUSPENDED')),
  issue_date date NOT NULL DEFAULT CURRENT_DATE,
  expiry_date date NOT NULL DEFAULT (CURRENT_DATE + INTERVAL '2 years')::date,
  qr_verification_token text NOT NULL UNIQUE,
  admin_notes text,
  history jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_agent_id_cards_status ON public.agent_id_cards (verification_status);
DROP TRIGGER IF EXISTS trg_agent_id_cards_updated_at ON public.agent_id_cards;
CREATE TRIGGER trg_agent_id_cards_updated_at BEFORE UPDATE ON public.agent_id_cards FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.agent_card_verifications (
  token text PRIMARY KEY,
  card_number text NOT NULL UNIQUE,
  agent_display_name text NOT NULL,
  party_name text NOT NULL,
  designation text NOT NULL,
  local_government text NOT NULL,
  ward text NOT NULL,
  polling_unit_name text NOT NULL,
  verification_status text NOT NULL
    CHECK (verification_status IN ('PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'REVOKED', 'SUSPENDED')),
  issue_date date NOT NULL,
  expiry_date date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
DROP TRIGGER IF EXISTS trg_agent_card_verifications_updated_at ON public.agent_card_verifications;
CREATE TRIGGER trg_agent_card_verifications_updated_at BEFORE UPDATE ON public.agent_card_verifications FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.election_reports (
  id text PRIMARY KEY,
  election_id text NOT NULL REFERENCES public.elections(id) ON DELETE RESTRICT,
  agent_id text REFERENCES public.polling_unit_agents(id) ON DELETE SET NULL,
  link_token text NOT NULL,
  agent_name text NOT NULL,
  ward text NOT NULL,
  local_government text NOT NULL,
  polling_unit_name text NOT NULL,
  polling_unit_code text NOT NULL,
  phone text NOT NULL DEFAULT '',
  total_registered_voters integer NOT NULL CHECK (total_registered_voters >= 0),
  total_accredited_voters integer NOT NULL CHECK (total_accredited_voters >= 0),
  total_valid_votes integer NOT NULL CHECK (total_valid_votes >= 0),
  rejected_votes integer NOT NULL DEFAULT 0 CHECK (rejected_votes >= 0),
  danmaje_votes integer NOT NULL CHECK (danmaje_votes >= 0),
  danmaje_party_name text NOT NULL DEFAULT 'APC',
  opponent_votes integer NOT NULL CHECK (opponent_votes >= 0),
  opponent_party_name text NOT NULL DEFAULT 'PDP',
  other_party_votes integer NOT NULL DEFAULT 0 CHECK (other_party_votes >= 0),
  other_party_name text NOT NULL DEFAULT 'Other Parties',
  ec8a_photo_url text,
  evidence_verified_status text NOT NULL DEFAULT 'PENDING'
    CHECK (evidence_verified_status IN ('PENDING', 'PENDING_REVIEW', 'APPROVED', 'REJECTED')),
  verification_status text NOT NULL DEFAULT 'PENDING'
    CHECK (verification_status IN ('PENDING', 'VERIFIED', 'REJECTED')),
  notes text,
  inquiry_details text,
  incidents_reported text,
  audit_notes text,
  admin_response text,
  reviewed_by text,
  reviewed_at timestamptz,
  submitted_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT election_reports_accredited_le_registered CHECK (total_accredited_voters <= total_registered_voters),
  CONSTRAINT election_reports_ballots_le_accredited CHECK (total_valid_votes + rejected_votes <= total_accredited_voters),
  CONSTRAINT election_reports_party_sum_eq_valid CHECK (danmaje_votes + opponent_votes + other_party_votes = total_valid_votes)
);
CREATE INDEX IF NOT EXISTS idx_election_reports_election_status ON public.election_reports (election_id, verification_status);
CREATE INDEX IF NOT EXISTS idx_election_reports_agent_id ON public.election_reports (agent_id);
CREATE INDEX IF NOT EXISTS idx_election_reports_pu_code ON public.election_reports (polling_unit_code);
DROP TRIGGER IF EXISTS trg_election_reports_updated_at ON public.election_reports;
CREATE TRIGGER trg_election_reports_updated_at BEFORE UPDATE ON public.election_reports FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.candidate_vote_scores (
  id text PRIMARY KEY,
  report_id text NOT NULL REFERENCES public.election_reports(id) ON DELETE CASCADE,
  election_id text NOT NULL REFERENCES public.elections(id) ON DELETE CASCADE,
  candidate_id text NOT NULL REFERENCES public.candidates(id) ON DELETE RESTRICT,
  party_code text NOT NULL,
  votes integer NOT NULL CHECK (votes >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT candidate_vote_scores_report_cand_uq UNIQUE (report_id, candidate_id)
);
CREATE INDEX IF NOT EXISTS idx_candidate_vote_scores_election ON public.candidate_vote_scores (election_id, candidate_id);
DROP TRIGGER IF EXISTS trg_candidate_vote_scores_updated_at ON public.candidate_vote_scores;
CREATE TRIGGER trg_candidate_vote_scores_updated_at BEFORE UPDATE ON public.candidate_vote_scores FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.ec8a_documents (
  id text PRIMARY KEY,
  report_id text NOT NULL REFERENCES public.election_reports(id) ON DELETE CASCADE,
  agent_id text REFERENCES public.polling_unit_agents(id) ON DELETE SET NULL,
  election_id text NOT NULL REFERENCES public.elections(id) ON DELETE RESTRICT,
  polling_unit_code text NOT NULL,
  polling_unit_name text NOT NULL,
  ward text NOT NULL,
  local_government text NOT NULL,
  file_url text NOT NULL,
  storage_path text NOT NULL,
  sha256 text NOT NULL,
  verification_status text NOT NULL DEFAULT 'PENDING_REVIEW'
    CHECK (verification_status IN ('PENDING_REVIEW', 'APPROVED', 'REJECTED')),
  review_notes text,
  reviewed_by text,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ec8a_documents_report_id ON public.ec8a_documents (report_id);
CREATE INDEX IF NOT EXISTS idx_ec8a_documents_status ON public.ec8a_documents (verification_status);
DROP TRIGGER IF EXISTS trg_ec8a_documents_updated_at ON public.ec8a_documents;
CREATE TRIGGER trg_ec8a_documents_updated_at BEFORE UPDATE ON public.ec8a_documents FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.election_incidents (
  id text PRIMARY KEY,
  agent_id text REFERENCES public.polling_unit_agents(id) ON DELETE SET NULL,
  polling_unit_code text NOT NULL,
  polling_unit_name text NOT NULL,
  ward text NOT NULL DEFAULT '',
  local_government text NOT NULL DEFAULT '',
  category text NOT NULL,
  severity text NOT NULL DEFAULT 'Medium' CHECK (severity IN ('Low', 'Medium', 'High', 'Critical')),
  description text NOT NULL CHECK (length(trim(description)) >= 5),
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'ACKNOWLEDGED', 'RESOLVED')),
  admin_response text,
  responded_by text,
  responded_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_election_incidents_agent_status ON public.election_incidents (agent_id, status);
DROP TRIGGER IF EXISTS trg_election_incidents_updated_at ON public.election_incidents;
CREATE TRIGGER trg_election_incidents_updated_at BEFORE UPDATE ON public.election_incidents FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.sms_broadcasts (
  id text PRIMARY KEY,
  sender_id text NOT NULL,
  target_group text NOT NULL,
  recipients_count integer NOT NULL DEFAULT 0 CHECK (recipients_count >= 0),
  message text NOT NULL,
  status text NOT NULL DEFAULT 'DISPATCHED' CHECK (status IN ('DELIVERED', 'DISPATCHED', 'FAILED')),
  delivery_rate text NOT NULL DEFAULT '0%',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
DROP TRIGGER IF EXISTS trg_sms_broadcasts_updated_at ON public.sms_broadcasts;
CREATE TRIGGER trg_sms_broadcasts_updated_at BEFORE UPDATE ON public.sms_broadcasts FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.ussd_sessions (
  id text PRIMARY KEY,
  phone_number text NOT NULL,
  service_code text NOT NULL,
  session_duration text NOT NULL DEFAULT '0s',
  menu_accessed text NOT NULL DEFAULT '',
  network_carrier text NOT NULL CHECK (network_carrier IN ('MTN', 'AIRTEL', 'GLO', '9MOBILE')),
  status text NOT NULL DEFAULT 'COMPLETED' CHECK (status IN ('COMPLETED', 'TIMEOUT')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
DROP TRIGGER IF EXISTS trg_ussd_sessions_updated_at ON public.ussd_sessions;
CREATE TRIGGER trg_ussd_sessions_updated_at BEFORE UPDATE ON public.ussd_sessions FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.notifications (
  id text PRIMARY KEY,
  recipient_id text NOT NULL,
  recipient_role text NOT NULL CHECK (recipient_role IN ('ADMIN', 'AGENT')),
  title text NOT NULL,
  message text NOT NULL,
  category text NOT NULL DEFAULT 'GENERAL',
  is_read boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_notifications_recipient ON public.notifications (recipient_id, recipient_role, is_read);
DROP TRIGGER IF EXISTS trg_notifications_updated_at ON public.notifications;
CREATE TRIGGER trg_notifications_updated_at BEFORE UPDATE ON public.notifications FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.verification_records (
  id text PRIMARY KEY,
  target_type text NOT NULL CHECK (target_type IN ('AGENT', 'ID_CARD', 'ELECTION_REPORT', 'EC8A_DOCUMENT', 'INCIDENT')),
  target_id text NOT NULL,
  agent_id text REFERENCES public.polling_unit_agents(id) ON DELETE SET NULL,
  decision text NOT NULL,
  reviewer_email text NOT NULL,
  notes text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_verification_records_target ON public.verification_records (target_type, target_id);
DROP TRIGGER IF EXISTS trg_verification_records_updated_at ON public.verification_records;
CREATE TRIGGER trg_verification_records_updated_at BEFORE UPDATE ON public.verification_records FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.election_audit_logs (
  id text PRIMARY KEY,
  actor_email text NOT NULL,
  actor_role text NOT NULL,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id text NOT NULL,
  status text NOT NULL CHECK (status IN ('SUCCESS', 'WARNING', 'BLOCKED')),
  ip_address text,
  details text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_election_audit_logs_created_at ON public.election_audit_logs (created_at DESC);
DROP TRIGGER IF EXISTS trg_election_audit_logs_updated_at ON public.election_audit_logs;
CREATE TRIGGER trg_election_audit_logs_updated_at BEFORE UPDATE ON public.election_audit_logs FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 7. MEDIA VAULT ASSETS & SUPABASE STORAGE BUCKETS
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.media_vault_assets (
  id text PRIMARY KEY,
  original_name text NOT NULL,
  mime_type text NOT NULL,
  asset_kind text NOT NULL CHECK (asset_kind IN ('image', 'video', 'audio', 'document', 'archive')),
  size_bytes bigint NOT NULL CHECK (size_bytes >= 0),
  sha256 text NOT NULL,
  blob_hash text,
  visibility text NOT NULL DEFAULT 'private' CHECK (visibility IN ('public', 'private')),
  category text NOT NULL DEFAULT 'general',
  folder text NOT NULL DEFAULT 'General Archive',
  tags jsonb NOT NULL DEFAULT '[]'::jsonb,
  notes text,
  pinned boolean NOT NULL DEFAULT false,
  uploaded_by text,
  owner_agent_id text REFERENCES public.polling_unit_agents(id) ON DELETE SET NULL,
  storage_bucket text DEFAULT 'media-vault',
  storage_path text,
  cloud_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_media_vault_visibility ON public.media_vault_assets (visibility, asset_kind);
CREATE INDEX IF NOT EXISTS idx_media_vault_sha256 ON public.media_vault_assets (sha256);
CREATE INDEX IF NOT EXISTS idx_media_vault_owner_agent ON public.media_vault_assets (owner_agent_id);
DROP TRIGGER IF EXISTS trg_media_vault_assets_updated_at ON public.media_vault_assets;
CREATE TRIGGER trg_media_vault_assets_updated_at BEFORE UPDATE ON public.media_vault_assets FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DO $$
BEGIN
  INSERT INTO storage.buckets (id, name, public)
  VALUES ('media-vault', 'media-vault', false), ('portal-public-media', 'portal-public-media', true)
  ON CONFLICT (id) DO NOTHING;
EXCEPTION
  WHEN insufficient_privilege OR undefined_table THEN
    RAISE NOTICE 'Notice: skipped storage.buckets creation; create buckets in Supabase Storage UI if needed.';
END $$;

-- ----------------------------------------------------------------------------
-- 8. ROW LEVEL SECURITY (RLS) ON EVERY TABLE
-- ----------------------------------------------------------------------------

ALTER TABLE public.user_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.auth_audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.blocked_ips ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.portal_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.legislative_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.empowerment_programs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.news_articles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gallery_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.media_engagement ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.media_comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.town_hall_topics ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.town_hall_comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.contact_submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.program_applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.citizen_petitions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.application_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.site_analytics_daily ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.site_analytics_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.portal_backups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.elections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.political_parties ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.candidates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lgas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wards ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.polling_units ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.polling_unit_agents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_id_cards ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_card_verifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.election_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.candidate_vote_scores ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ec8a_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.election_incidents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sms_broadcasts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ussd_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.verification_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.election_audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.media_vault_assets ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  -- Profiles, Admins, Security Audit & Firewall
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='user_profiles' AND policyname='user_profiles_select_own_or_admin') THEN
    CREATE POLICY user_profiles_select_own_or_admin ON public.user_profiles FOR SELECT TO authenticated USING (auth_user_id = (SELECT auth.uid()) OR public.is_admin());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='user_profiles' AND policyname='user_profiles_admin_all') THEN
    CREATE POLICY user_profiles_admin_all ON public.user_profiles FOR ALL TO authenticated USING (public.is_chief_admin()) WITH CHECK (public.is_chief_admin());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='admin_users' AND policyname='admin_users_read_admins') THEN
    CREATE POLICY admin_users_read_admins ON public.admin_users FOR SELECT TO authenticated USING (public.is_admin());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='admin_users' AND policyname='admin_users_chief_write') THEN
    CREATE POLICY admin_users_chief_write ON public.admin_users FOR ALL TO authenticated USING (public.is_chief_admin()) WITH CHECK (public.is_chief_admin());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='auth_audit_logs' AND policyname='auth_audit_logs_admin_only') THEN
    CREATE POLICY auth_audit_logs_admin_only ON public.auth_audit_logs FOR ALL TO authenticated USING (public.is_chief_admin()) WITH CHECK (public.is_chief_admin());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='blocked_ips' AND policyname='blocked_ips_admin_only') THEN
    CREATE POLICY blocked_ips_admin_only ON public.blocked_ips FOR ALL TO authenticated USING (public.is_chief_admin()) WITH CHECK (public.is_chief_admin());
  END IF;

  -- Public Portal CMS (Public Read, Admin Write)
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='portal_settings' AND policyname='portal_settings_public_read') THEN
    CREATE POLICY portal_settings_public_read ON public.portal_settings FOR SELECT TO anon, authenticated USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='portal_settings' AND policyname='portal_settings_admin_write') THEN
    CREATE POLICY portal_settings_admin_write ON public.portal_settings FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='projects' AND policyname='projects_public_read') THEN
    CREATE POLICY projects_public_read ON public.projects FOR SELECT TO anon, authenticated USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='projects' AND policyname='projects_admin_write') THEN
    CREATE POLICY projects_admin_write ON public.projects FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='legislative_records' AND policyname='legislative_public_read') THEN
    CREATE POLICY legislative_public_read ON public.legislative_records FOR SELECT TO anon, authenticated USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='legislative_records' AND policyname='legislative_admin_write') THEN
    CREATE POLICY legislative_admin_write ON public.legislative_records FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='empowerment_programs' AND policyname='programs_public_read') THEN
    CREATE POLICY programs_public_read ON public.empowerment_programs FOR SELECT TO anon, authenticated USING (is_published = true OR public.is_admin());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='empowerment_programs' AND policyname='programs_admin_write') THEN
    CREATE POLICY programs_admin_write ON public.empowerment_programs FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='news_articles' AND policyname='news_public_read') THEN
    CREATE POLICY news_public_read ON public.news_articles FOR SELECT TO anon, authenticated USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='news_articles' AND policyname='news_admin_write') THEN
    CREATE POLICY news_admin_write ON public.news_articles FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='gallery_items' AND policyname='gallery_public_read') THEN
    CREATE POLICY gallery_public_read ON public.gallery_items FOR SELECT TO anon, authenticated USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='gallery_items' AND policyname='gallery_admin_write') THEN
    CREATE POLICY gallery_admin_write ON public.gallery_items FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='media_engagement' AND policyname='media_engagement_public_read') THEN
    CREATE POLICY media_engagement_public_read ON public.media_engagement FOR SELECT TO anon, authenticated USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='media_engagement' AND policyname='media_engagement_admin_write') THEN
    CREATE POLICY media_engagement_admin_write ON public.media_engagement FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='media_comments' AND policyname='media_comments_public_read') THEN
    CREATE POLICY media_comments_public_read ON public.media_comments FOR SELECT TO anon, authenticated USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='media_comments' AND policyname='media_comments_public_insert') THEN
    CREATE POLICY media_comments_public_insert ON public.media_comments FOR INSERT TO anon, authenticated WITH CHECK (length(trim(author)) >= 2 AND length(trim(comment_text)) >= 2);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='media_comments' AND policyname='media_comments_admin_manage') THEN
    CREATE POLICY media_comments_admin_manage ON public.media_comments FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
  END IF;

  -- Town Hall Forum
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='town_hall_topics' AND policyname='town_hall_topics_public_read') THEN
    CREATE POLICY town_hall_topics_public_read ON public.town_hall_topics FOR SELECT TO anon, authenticated USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='town_hall_topics' AND policyname='town_hall_topics_public_create') THEN
    CREATE POLICY town_hall_topics_public_create ON public.town_hall_topics FOR INSERT TO anon, authenticated WITH CHECK (status = 'Open' AND length(trim(title)) >= 4);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='town_hall_topics' AND policyname='town_hall_topics_admin_manage') THEN
    CREATE POLICY town_hall_topics_admin_manage ON public.town_hall_topics FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='town_hall_comments' AND policyname='town_hall_comments_public_read') THEN
    CREATE POLICY town_hall_comments_public_read ON public.town_hall_comments FOR SELECT TO anon, authenticated USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='town_hall_comments' AND policyname='town_hall_comments_public_create') THEN
    CREATE POLICY town_hall_comments_public_create ON public.town_hall_comments FOR INSERT TO anon, authenticated WITH CHECK (is_verified_constituent = false AND length(trim(comment_text)) >= 2);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='town_hall_comments' AND policyname='town_hall_comments_admin_manage') THEN
    CREATE POLICY town_hall_comments_admin_manage ON public.town_hall_comments FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
  END IF;

  -- PII-Isolated Citizen Submissions (Contacts, Empowerment Applications, Petitions, Drafts)
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='contact_submissions' AND policyname='contacts_public_submit') THEN
    CREATE POLICY contacts_public_submit ON public.contact_submissions FOR INSERT TO anon, authenticated WITH CHECK ((owner_auth_uid IS NULL OR owner_auth_uid = (SELECT auth.uid())) AND status = 'Unread');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='contact_submissions' AND policyname='contacts_read_own_or_admin') THEN
    CREATE POLICY contacts_read_own_or_admin ON public.contact_submissions FOR SELECT TO authenticated USING (owner_auth_uid = (SELECT auth.uid()) OR public.is_admin());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='contact_submissions' AND policyname='contacts_admin_manage') THEN
    CREATE POLICY contacts_admin_manage ON public.contact_submissions FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='program_applications' AND policyname='applications_public_submit') THEN
    CREATE POLICY applications_public_submit ON public.program_applications FOR INSERT TO anon, authenticated WITH CHECK ((owner_auth_uid IS NULL OR owner_auth_uid = (SELECT auth.uid())) AND status = 'SUBMITTED');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='program_applications' AND policyname='applications_read_own_or_admin') THEN
    CREATE POLICY applications_read_own_or_admin ON public.program_applications FOR SELECT TO authenticated USING (owner_auth_uid = (SELECT auth.uid()) OR public.is_admin());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='program_applications' AND policyname='applications_admin_manage') THEN
    CREATE POLICY applications_admin_manage ON public.program_applications FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='citizen_petitions' AND policyname='petitions_public_submit') THEN
    CREATE POLICY petitions_public_submit ON public.citizen_petitions FOR INSERT TO anon, authenticated WITH CHECK ((owner_auth_uid IS NULL OR owner_auth_uid = (SELECT auth.uid())) AND status = 'SUBMITTED');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='citizen_petitions' AND policyname='petitions_read_own_or_admin') THEN
    CREATE POLICY petitions_read_own_or_admin ON public.citizen_petitions FOR SELECT TO authenticated USING (owner_auth_uid = (SELECT auth.uid()) OR public.is_admin());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='citizen_petitions' AND policyname='petitions_admin_manage') THEN
    CREATE POLICY petitions_admin_manage ON public.citizen_petitions FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='application_drafts' AND policyname='drafts_own_or_admin') THEN
    CREATE POLICY drafts_own_or_admin ON public.application_drafts FOR ALL TO authenticated USING (owner_auth_uid = (SELECT auth.uid()) OR public.is_admin()) WITH CHECK (owner_auth_uid = (SELECT auth.uid()) OR public.is_admin());
  END IF;

  -- Analytics & Backups
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='site_analytics_daily' AND policyname='analytics_daily_admin_only') THEN
    CREATE POLICY analytics_daily_admin_only ON public.site_analytics_daily FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='site_analytics_events' AND policyname='analytics_events_public_insert') THEN
    CREATE POLICY analytics_events_public_insert ON public.site_analytics_events FOR INSERT TO anon, authenticated WITH CHECK (length(trim(path)) >= 1);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='site_analytics_events' AND policyname='analytics_events_admin_read') THEN
    CREATE POLICY analytics_events_admin_read ON public.site_analytics_events FOR SELECT TO authenticated USING (public.is_admin());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='portal_backups' AND policyname='portal_backups_admin_only') THEN
    CREATE POLICY portal_backups_admin_only ON public.portal_backups FOR ALL TO authenticated USING (public.is_chief_admin()) WITH CHECK (public.is_chief_admin());
  END IF;

  -- Election Master, Agents, ID Cards, Reports, EC8A, Incidents, Communications & Vault
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='elections' AND policyname='elections_public_read') THEN
    CREATE POLICY elections_public_read ON public.elections FOR SELECT TO anon, authenticated USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='elections' AND policyname='elections_admin_write') THEN
    CREATE POLICY elections_admin_write ON public.elections FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='political_parties' AND policyname='parties_public_read') THEN
    CREATE POLICY parties_public_read ON public.political_parties FOR SELECT TO anon, authenticated USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='political_parties' AND policyname='parties_admin_write') THEN
    CREATE POLICY parties_admin_write ON public.political_parties FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='candidates' AND policyname='candidates_public_read') THEN
    CREATE POLICY candidates_public_read ON public.candidates FOR SELECT TO anon, authenticated USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='candidates' AND policyname='candidates_admin_write') THEN
    CREATE POLICY candidates_admin_write ON public.candidates FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='lgas' AND policyname='lgas_public_read') THEN
    CREATE POLICY lgas_public_read ON public.lgas FOR SELECT TO anon, authenticated USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='lgas' AND policyname='lgas_admin_write') THEN
    CREATE POLICY lgas_admin_write ON public.lgas FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='wards' AND policyname='wards_public_read') THEN
    CREATE POLICY wards_public_read ON public.wards FOR SELECT TO anon, authenticated USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='wards' AND policyname='wards_admin_write') THEN
    CREATE POLICY wards_admin_write ON public.wards FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='polling_units' AND policyname='polling_units_public_read') THEN
    CREATE POLICY polling_units_public_read ON public.polling_units FOR SELECT TO anon, authenticated USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='polling_units' AND policyname='polling_units_admin_write') THEN
    CREATE POLICY polling_units_admin_write ON public.polling_units FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='polling_unit_agents' AND policyname='agents_select_self_or_admin') THEN
    CREATE POLICY agents_select_self_or_admin ON public.polling_unit_agents FOR SELECT TO authenticated USING (auth_user_id = (SELECT auth.uid()) OR public.is_admin());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='polling_unit_agents' AND policyname='agents_admin_write') THEN
    CREATE POLICY agents_admin_write ON public.polling_unit_agents FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='agent_assignments' AND policyname='assignments_select_self_or_admin') THEN
    CREATE POLICY assignments_select_self_or_admin ON public.agent_assignments FOR SELECT TO authenticated USING (agent_id = public.current_agent_id() OR public.is_admin());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='agent_assignments' AND policyname='assignments_admin_write') THEN
    CREATE POLICY assignments_admin_write ON public.agent_assignments FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='agent_id_cards' AND policyname='id_cards_select_self_or_admin') THEN
    CREATE POLICY id_cards_select_self_or_admin ON public.agent_id_cards FOR SELECT TO authenticated USING (agent_id = public.current_agent_id() OR public.is_admin());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='agent_id_cards' AND policyname='id_cards_agent_insert_pending') THEN
    CREATE POLICY id_cards_agent_insert_pending ON public.agent_id_cards FOR INSERT TO authenticated WITH CHECK (agent_id = public.current_agent_id() AND verification_status = 'PENDING_APPROVAL');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='agent_id_cards' AND policyname='id_cards_admin_write') THEN
    CREATE POLICY id_cards_admin_write ON public.agent_id_cards FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='agent_card_verifications' AND policyname='qr_verifications_public_read') THEN
    CREATE POLICY qr_verifications_public_read ON public.agent_card_verifications FOR SELECT TO anon, authenticated USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='agent_card_verifications' AND policyname='qr_verifications_admin_write') THEN
    CREATE POLICY qr_verifications_admin_write ON public.agent_card_verifications FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='election_reports' AND policyname='reports_select_self_or_admin') THEN
    CREATE POLICY reports_select_self_or_admin ON public.election_reports FOR SELECT TO authenticated USING (agent_id = public.current_agent_id() OR public.is_admin());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='election_reports' AND policyname='reports_agent_insert_own') THEN
    CREATE POLICY reports_agent_insert_own ON public.election_reports FOR INSERT TO authenticated WITH CHECK (agent_id = public.current_agent_id() AND verification_status = 'PENDING');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='election_reports' AND policyname='reports_admin_write') THEN
    CREATE POLICY reports_admin_write ON public.election_reports FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='candidate_vote_scores' AND policyname='scores_select_own_or_admin') THEN
    CREATE POLICY scores_select_own_or_admin ON public.candidate_vote_scores FOR SELECT TO authenticated
      USING (public.is_admin() OR EXISTS (SELECT 1 FROM public.election_reports r WHERE r.id = report_id AND r.agent_id = public.current_agent_id()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='candidate_vote_scores' AND policyname='scores_agent_insert_own') THEN
    CREATE POLICY scores_agent_insert_own ON public.candidate_vote_scores FOR INSERT TO authenticated
      WITH CHECK (EXISTS (SELECT 1 FROM public.election_reports r WHERE r.id = report_id AND r.agent_id = public.current_agent_id()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='candidate_vote_scores' AND policyname='scores_admin_write') THEN
    CREATE POLICY scores_admin_write ON public.candidate_vote_scores FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='ec8a_documents' AND policyname='ec8a_select_own_or_admin') THEN
    CREATE POLICY ec8a_select_own_or_admin ON public.ec8a_documents FOR SELECT TO authenticated USING (agent_id = public.current_agent_id() OR public.is_admin());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='ec8a_documents' AND policyname='ec8a_agent_insert_own') THEN
    CREATE POLICY ec8a_agent_insert_own ON public.ec8a_documents FOR INSERT TO authenticated WITH CHECK (agent_id = public.current_agent_id() AND verification_status = 'PENDING_REVIEW');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='ec8a_documents' AND policyname='ec8a_admin_write') THEN
    CREATE POLICY ec8a_admin_write ON public.ec8a_documents FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='election_incidents' AND policyname='incidents_select_own_or_admin') THEN
    CREATE POLICY incidents_select_own_or_admin ON public.election_incidents FOR SELECT TO authenticated USING (agent_id = public.current_agent_id() OR public.is_admin());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='election_incidents' AND policyname='incidents_agent_insert_own') THEN
    CREATE POLICY incidents_agent_insert_own ON public.election_incidents FOR INSERT TO authenticated WITH CHECK (agent_id = public.current_agent_id() AND status = 'OPEN');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='election_incidents' AND policyname='incidents_admin_write') THEN
    CREATE POLICY incidents_admin_write ON public.election_incidents FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='sms_broadcasts' AND policyname='sms_broadcasts_admin_only') THEN
    CREATE POLICY sms_broadcasts_admin_only ON public.sms_broadcasts FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='ussd_sessions' AND policyname='ussd_sessions_admin_only') THEN
    CREATE POLICY ussd_sessions_admin_only ON public.ussd_sessions FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='notifications' AND policyname='notifications_select_recipient_or_admin') THEN
    CREATE POLICY notifications_select_recipient_or_admin ON public.notifications FOR SELECT TO authenticated
      USING (public.is_admin() OR (recipient_role = 'AGENT' AND recipient_id = public.current_agent_id()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='notifications' AND policyname='notifications_mark_read_own') THEN
    CREATE POLICY notifications_mark_read_own ON public.notifications FOR UPDATE TO authenticated
      USING (public.is_admin() OR (recipient_role = 'AGENT' AND recipient_id = public.current_agent_id()))
      WITH CHECK (public.is_admin() OR (recipient_role = 'AGENT' AND recipient_id = public.current_agent_id()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='notifications' AND policyname='notifications_admin_insert_delete') THEN
    CREATE POLICY notifications_admin_insert_delete ON public.notifications FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='verification_records' AND policyname='verification_records_admin_only') THEN
    CREATE POLICY verification_records_admin_only ON public.verification_records FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='election_audit_logs' AND policyname='audit_logs_admin_select') THEN
    CREATE POLICY audit_logs_admin_select ON public.election_audit_logs FOR SELECT TO authenticated USING (public.is_admin());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='election_audit_logs' AND policyname='audit_logs_admin_insert') THEN
    CREATE POLICY audit_logs_admin_insert ON public.election_audit_logs FOR INSERT TO authenticated WITH CHECK (public.is_admin());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='media_vault_assets' AND policyname='media_vault_public_read') THEN
    CREATE POLICY media_vault_public_read ON public.media_vault_assets FOR SELECT TO anon, authenticated
      USING (visibility = 'public' OR public.is_admin() OR (owner_agent_id IS NOT NULL AND owner_agent_id = public.current_agent_id()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='media_vault_assets' AND policyname='media_vault_agent_insert_own') THEN
    CREATE POLICY media_vault_agent_insert_own ON public.media_vault_assets FOR INSERT TO authenticated
      WITH CHECK (public.is_admin() OR (owner_agent_id = public.current_agent_id() AND visibility = 'private'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='media_vault_assets' AND policyname='media_vault_admin_write') THEN
    CREATE POLICY media_vault_admin_write ON public.media_vault_assets FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 9. SAFE IDEMPOTENT MASTER REFERENCE SEED (WORKS WITH 0 AUTH USERS)
-- ----------------------------------------------------------------------------

INSERT INTO public.admin_users (id, auth_user_id, email, full_name, admin_role, status, permissions)
SELECT
  'adm-chief-1',
  (SELECT id FROM auth.users WHERE lower(email) = 'yakubusanishagari@gmail.com' AND email_confirmed_at IS NOT NULL LIMIT 1),
  'yakubusanishagari@gmail.com',
  'Chief Portal Administrator',
  'Chief Administrator',
  'Active',
  'ALL'
ON CONFLICT DO NOTHING;

INSERT INTO public.portal_settings (key, payload, updated_by)
VALUES (
  'stats',
  '{"projectsCount":"24+","billsCount":"12+","citizensCount":"4,500+","wardsCount":"22"}'::jsonb,
  'system'
)
ON CONFLICT DO NOTHING;

INSERT INTO public.elections (id, title, constituency, election_type, election_date, status)
VALUES ('elec-2026-yabo-shagari', 'Yabo / Shagari Federal Constituency General Election', 'Yabo / Shagari Federal Constituency, Sokoto State', 'House of Representatives', '2026-10-18', 'ACTIVE')
ON CONFLICT DO NOTHING;

INSERT INTO public.political_parties (id, code, name, color_hex)
VALUES
  ('pty-apc', 'APC', 'All Progressives Congress', '#103C2E'),
  ('pty-pdp', 'PDP', 'Peoples Democratic Party', '#B91C1C'),
  ('pty-lp', 'LP', 'Labour Party', '#059669'),
  ('pty-nnpp', 'NNPP', 'New Nigeria Peoples Party', '#2563EB'),
  ('pty-apga', 'APGA', 'All Progressives Grand Alliance', '#D97706')
ON CONFLICT DO NOTHING;

INSERT INTO public.candidates (id, election_id, party_id, party_code, full_name, is_primary_candidate)
VALUES
  ('cand-danmaje', 'elec-2026-yabo-shagari', 'pty-apc', 'APC', 'Hon. Umar Yusuf (Danmaje Yabo)', true),
  ('cand-opponent', 'elec-2026-yabo-shagari', 'pty-pdp', 'PDP', 'Main Challenger (PDP)', false),
  ('cand-others', 'elec-2026-yabo-shagari', 'pty-lp', 'OTHERS', 'Other Registered Parties', false)
ON CONFLICT DO NOTHING;

INSERT INTO public.lgas (id, name, state, code)
VALUES ('lga-yabo', 'Yabo', 'Sokoto', '01/05'), ('lga-shagari', 'Shagari', 'Sokoto', '01/06')
ON CONFLICT DO NOTHING;

INSERT INTO public.wards (id, lga_id, lga_name, name, code)
VALUES
  ('ward-yabo-1', 'lga-yabo', 'Yabo', 'Yabo Central Ward', '01/05/01'),
  ('ward-yabo-2', 'lga-yabo', 'Yabo', 'Kuchi Ward', '01/05/02'),
  ('ward-yabo-3', 'lga-yabo', 'Yabo', 'Kilgori Ward', '01/05/03'),
  ('ward-yabo-4', 'lga-yabo', 'Yabo', 'Bingaje Ward', '01/05/04'),
  ('ward-yabo-5', 'lga-yabo', 'Yabo', 'Birnin Ruwa Ward', '01/05/05'),
  ('ward-yabo-6', 'lga-yabo', 'Yabo', 'Fakka Ward', '01/05/06'),
  ('ward-yabo-7', 'lga-yabo', 'Yabo', 'Ruggar Iya Ward', '01/05/07'),
  ('ward-yabo-8', 'lga-yabo', 'Yabo', 'Toranka Ward', '01/05/08'),
  ('ward-yabo-9', 'lga-yabo', 'Yabo', 'Bakale Ward', '01/05/09'),
  ('ward-yabo-10', 'lga-yabo', 'Yabo', 'Muza Ward', '01/05/10'),
  ('ward-shagari-1', 'lga-shagari', 'Shagari', 'Shagari South Ward', '01/06/01'),
  ('ward-shagari-2', 'lga-shagari', 'Shagari', 'Shagari North Ward', '01/06/02'),
  ('ward-shagari-3', 'lga-shagari', 'Shagari', 'Dandin Mahe Ward', '01/06/03'),
  ('ward-shagari-4', 'lga-shagari', 'Shagari', 'Gangam Ward', '01/06/04'),
  ('ward-shagari-5', 'lga-shagari', 'Shagari', 'Horo Birni Ward', '01/06/05'),
  ('ward-shagari-6', 'lga-shagari', 'Shagari', 'Jaredi Ward', '01/06/06'),
  ('ward-shagari-7', 'lga-shagari', 'Shagari', 'Kajiji Ward', '01/06/07'),
  ('ward-shagari-8', 'lga-shagari', 'Shagari', 'Kambama Ward', '01/06/08'),
  ('ward-shagari-9', 'lga-shagari', 'Shagari', 'Lambara Ward', '01/06/09'),
  ('ward-shagari-10', 'lga-shagari', 'Shagari', 'Mandera Ward', '01/06/10'),
  ('ward-shagari-11', 'lga-shagari', 'Shagari', 'Sanyinna Ward', '01/06/11'),
  ('ward-shagari-12', 'lga-shagari', 'Shagari', 'Shalla Ward', '01/06/12')
ON CONFLICT DO NOTHING;

COMMIT;

-- ----------------------------------------------------------------------------
-- 10. POST-RUN VERIFICATION SUMMARY (READ-ONLY)
-- ----------------------------------------------------------------------------
SELECT
  (SELECT COUNT(*) FROM auth.users) AS total_auth_users,
  (SELECT COUNT(*) FROM pg_tables WHERE schemaname = 'public') AS public_tables_count,
  (SELECT COUNT(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity = true) AS rls_enabled_tables,
  (SELECT COUNT(*) FROM public.admin_users) AS admin_users_count,
  (SELECT COUNT(*) FROM public.elections) AS elections_count,
  (SELECT COUNT(*) FROM public.lgas) AS lgas_count,
  (SELECT COUNT(*) FROM public.wards) AS wards_count;

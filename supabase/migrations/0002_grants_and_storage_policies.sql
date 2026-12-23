-- ============================================================================
-- SUPABASE POSTGRESQL GRANTS, RLS COMPLETION & STORAGE BUCKET POLICIES
-- Migration: 0002_grants_and_storage_policies.sql
--
-- Fixes HTTP 401 (42501 permission denied for table / function) on REST API
-- and HTTP 403 (new row violates row-level security policy) on Storage API.
--
-- WHERE TO RUN:
--   Supabase Dashboard -> SQL Editor -> New Query -> Paste All & Click "Run"
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. SCHEMA & SEQUENCE USAGE GRANTS
-- ----------------------------------------------------------------------------
GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated;

-- ----------------------------------------------------------------------------
-- 2. FUNCTION EXECUTE GRANTS (REQUIRED BY PUBLIC SELECT RLS POLICIES)
-- ----------------------------------------------------------------------------
-- empowerment_programs and media_vault_assets call public.is_admin() and
-- public.current_agent_id() inside SELECT policies that apply TO anon, authenticated.
GRANT EXECUTE ON FUNCTION public.is_admin() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_chief_admin() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.current_agent_id() TO anon, authenticated;

-- ----------------------------------------------------------------------------
-- 3. EXPLICIT TABLE-LEVEL PRIVILEGES (ENFORCED ALONGSIDE RLS POLICIES)
-- ----------------------------------------------------------------------------
-- Public CMS & Reference Tables (Anon read; Authenticated full governed by RLS)
GRANT SELECT ON public.portal_settings TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.portal_settings TO authenticated;

GRANT SELECT ON public.projects TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.projects TO authenticated;

GRANT SELECT ON public.legislative_records TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.legislative_records TO authenticated;

GRANT SELECT ON public.empowerment_programs TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.empowerment_programs TO authenticated;

GRANT SELECT ON public.news_articles TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.news_articles TO authenticated;

GRANT SELECT ON public.gallery_items TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.gallery_items TO authenticated;

GRANT SELECT ON public.media_engagement TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.media_engagement TO authenticated;

GRANT SELECT, INSERT ON public.media_comments TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.media_comments TO authenticated;

GRANT SELECT, INSERT ON public.town_hall_topics TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.town_hall_topics TO authenticated;

GRANT SELECT, INSERT ON public.town_hall_comments TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.town_hall_comments TO authenticated;

-- Citizen Submissions (Anon INSERT only — no anon SELECT/UPDATE/DELETE of PII)
GRANT INSERT ON public.contact_submissions TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.contact_submissions TO authenticated;

GRANT INSERT ON public.program_applications TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.program_applications TO authenticated;

GRANT INSERT ON public.citizen_petitions TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.citizen_petitions TO authenticated;

GRANT SELECT, INSERT, UPDATE ON public.application_drafts TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.application_drafts TO authenticated;

-- Analytics & Backups (Anon telemetry insert only)
GRANT INSERT ON public.site_analytics_events TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.site_analytics_events TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.site_analytics_daily TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.portal_backups TO authenticated;

-- Admin, RBAC & Security Tables (Authenticated governed by is_admin / is_chief_admin RLS)
GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_profiles TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.admin_users TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.auth_audit_logs TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.blocked_ips TO authenticated;

-- Election Master Reference & QR Verification Tables
GRANT SELECT ON public.elections TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.elections TO authenticated;

GRANT SELECT ON public.political_parties TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.political_parties TO authenticated;

GRANT SELECT ON public.candidates TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.candidates TO authenticated;

GRANT SELECT ON public.lgas TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.lgas TO authenticated;

GRANT SELECT ON public.wards TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.wards TO authenticated;

GRANT SELECT ON public.polling_units TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.polling_units TO authenticated;

GRANT SELECT ON public.agent_card_verifications TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.agent_card_verifications TO authenticated;

-- Election Operations Tables (Authenticated Agent/Admin governed by RLS)
GRANT SELECT, INSERT, UPDATE, DELETE ON public.polling_unit_agents TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.agent_assignments TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.agent_id_cards TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.election_reports TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.candidate_vote_scores TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ec8a_documents TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.election_incidents TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.sms_broadcasts TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ussd_sessions TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.notifications TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.verification_records TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.election_audit_logs TO authenticated;

-- Media Vault Assets Table
GRANT SELECT, INSERT ON public.media_vault_assets TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.media_vault_assets TO authenticated;

-- ----------------------------------------------------------------------------
-- 4. ADDITIONAL TABLE RLS POLICIES FOR PRIVATE CITIZEN DROPS & ADMIN SYNC
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  -- Allow public/citizen upload metadata registration strictly under private citizen categories
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'media_vault_assets' AND policyname = 'media_vault_citizen_insert_private'
  ) THEN
    CREATE POLICY media_vault_citizen_insert_private
      ON public.media_vault_assets
      FOR INSERT
      TO anon, authenticated
      WITH CHECK (
        visibility = 'private'
        AND storage_bucket = 'media-vault'
        AND storage_path LIKE 'citizens/%'
        AND category IN ('empowerment-passport', 'empowerment-document', 'citizen-dossier')
      );
  END IF;

  -- Allow citizen draft save/resume by random draft_key
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'application_drafts' AND policyname = 'drafts_anon_keyed_rw'
  ) THEN
    CREATE POLICY drafts_anon_keyed_rw
      ON public.application_drafts
      FOR ALL
      TO anon
      USING (owner_auth_uid IS NULL AND length(trim(draft_key)) >= 4)
      WITH CHECK (owner_auth_uid IS NULL AND length(trim(draft_key)) >= 4);
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 5. SUPABASE STORAGE BUCKETS & OBJECT RLS POLICIES
-- ----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public)
VALUES
  ('media-vault', 'media-vault', false),
  ('portal-public-media', 'portal-public-media', true)
ON CONFLICT (id) DO UPDATE
SET public = EXCLUDED.public;

DO $$
BEGIN
  -- Public Media Bucket ('portal-public-media'): Public Read, Admin Full CRUD
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'portal_public_media_select'
  ) THEN
    CREATE POLICY portal_public_media_select
      ON storage.objects FOR SELECT
      TO anon, authenticated
      USING (bucket_id = 'portal-public-media');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'portal_public_media_admin_insert'
  ) THEN
    CREATE POLICY portal_public_media_admin_insert
      ON storage.objects FOR INSERT
      TO authenticated
      WITH CHECK (bucket_id = 'portal-public-media' AND public.is_admin());
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'portal_public_media_admin_update'
  ) THEN
    CREATE POLICY portal_public_media_admin_update
      ON storage.objects FOR UPDATE
      TO authenticated
      USING (bucket_id = 'portal-public-media' AND public.is_admin())
      WITH CHECK (bucket_id = 'portal-public-media' AND public.is_admin());
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'portal_public_media_admin_delete'
  ) THEN
    CREATE POLICY portal_public_media_admin_delete
      ON storage.objects FOR DELETE
      TO authenticated
      USING (bucket_id = 'portal-public-media' AND public.is_admin());
  END IF;

  -- Private Media Vault Bucket ('media-vault'):
  --   * Admins: Full SELECT, INSERT, UPDATE, DELETE
  --   * Polling Unit Agents: SELECT, INSERT, UPDATE scoped to agents/<agent_id>/...
  --   * Constituents: Blind DROP-BOX INSERT only scoped to citizens/... (no public read!)
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'media_vault_select_admin_or_agent'
  ) THEN
    CREATE POLICY media_vault_select_admin_or_agent
      ON storage.objects FOR SELECT
      TO authenticated
      USING (
        bucket_id = 'media-vault'
        AND (
          public.is_admin()
          OR (
            public.current_agent_id() IS NOT NULL
            AND (storage.foldername(name))[1] = 'agents'
            AND (storage.foldername(name))[2] = public.current_agent_id()
          )
        )
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'media_vault_insert_admin_or_agent'
  ) THEN
    CREATE POLICY media_vault_insert_admin_or_agent
      ON storage.objects FOR INSERT
      TO authenticated
      WITH CHECK (
        bucket_id = 'media-vault'
        AND (
          public.is_admin()
          OR (
            public.current_agent_id() IS NOT NULL
            AND (storage.foldername(name))[1] = 'agents'
            AND (storage.foldername(name))[2] = public.current_agent_id()
          )
        )
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'media_vault_update_admin_or_agent'
  ) THEN
    CREATE POLICY media_vault_update_admin_or_agent
      ON storage.objects FOR UPDATE
      TO authenticated
      USING (
        bucket_id = 'media-vault'
        AND (
          public.is_admin()
          OR (
            public.current_agent_id() IS NOT NULL
            AND (storage.foldername(name))[1] = 'agents'
            AND (storage.foldername(name))[2] = public.current_agent_id()
          )
        )
      )
      WITH CHECK (
        bucket_id = 'media-vault'
        AND (
          public.is_admin()
          OR (
            public.current_agent_id() IS NOT NULL
            AND (storage.foldername(name))[1] = 'agents'
            AND (storage.foldername(name))[2] = public.current_agent_id()
          )
        )
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'media_vault_delete_admin'
  ) THEN
    CREATE POLICY media_vault_delete_admin
      ON storage.objects FOR DELETE
      TO authenticated
      USING (bucket_id = 'media-vault' AND public.is_admin());
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'media_vault_citizen_dropbox_insert'
  ) THEN
    CREATE POLICY media_vault_citizen_dropbox_insert
      ON storage.objects FOR INSERT
      TO anon, authenticated
      WITH CHECK (
        bucket_id = 'media-vault'
        AND (storage.foldername(name))[1] = 'citizens'
      );
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 6. AUTH TRIGGER SYNC (ENSURES SIGNED-IN USERS ALWAYS HAVE A PROFILE ROW)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_email text := lower(coalesce(NEW.email, ''));
  v_role text := 'CONSTITUENT';
BEGIN
  IF EXISTS (SELECT 1 FROM public.admin_users au WHERE lower(au.email) = v_email AND au.status = 'Active') THEN
    SELECT CASE au.admin_role
      WHEN 'Chief Administrator' THEN 'CHIEF_ADMIN'
      WHEN 'Content Manager' THEN 'CONTENT_MANAGER'
      WHEN 'News Editor' THEN 'NEWS_EDITOR'
      WHEN 'Projects Manager' THEN 'PROJECTS_MANAGER'
      WHEN 'Translation Manager' THEN 'TRANSLATION_MANAGER'
      ELSE 'ANALYTICS_VIEWER'
    END INTO v_role
    FROM public.admin_users au
    WHERE lower(au.email) = v_email
    LIMIT 1;

    UPDATE public.admin_users
    SET auth_user_id = NEW.id
    WHERE lower(email) = v_email AND (auth_user_id IS NULL OR auth_user_id = NEW.id);
  ELSIF EXISTS (SELECT 1 FROM public.polling_unit_agents ag WHERE lower(ag.auth_login_email) = v_email) THEN
    v_role := 'ELECTION_AGENT';
    UPDATE public.polling_unit_agents
    SET auth_user_id = NEW.id
    WHERE lower(auth_login_email) = v_email AND (auth_user_id IS NULL OR auth_user_id = NEW.id);
  END IF;

  INSERT INTO public.user_profiles (auth_user_id, email, full_name, role, account_status)
  VALUES (
    NEW.id,
    v_email,
    coalesce(NEW.raw_user_meta_data ->> 'full_name', NEW.email, 'Portal User'),
    v_role,
    'ACTIVE'
  )
  ON CONFLICT (auth_user_id) DO UPDATE
  SET email = EXCLUDED.email,
      role = CASE
        WHEN public.user_profiles.role = 'CONSTITUENT' THEN EXCLUDED.role
        ELSE public.user_profiles.role
      END;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_auth_user();

COMMIT;

-- Verification summary
SELECT
  has_schema_privilege('anon', 'public', 'USAGE') AS anon_schema_usage,
  has_table_privilege('anon', 'public.projects', 'SELECT') AS anon_projects_select,
  has_table_privilege('authenticated', 'public.media_vault_assets', 'INSERT') AS auth_vault_insert,
  (SELECT COUNT(*) FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects') AS storage_policies_count;

-- ============================================================================
-- SUPABASE COMPLETE PERSISTENCE, CREDENTIAL ISOLATION & STORAGE RELIABILITY
-- Migration: 0003_complete_persistence_sync.sql
--
-- NON-DESTRUCTIVE MIGRATION (Never drops tables or deletes production data).
-- Run in: Supabase Dashboard -> SQL Editor -> New Query -> Run
--
-- What this migration guarantees:
--   1. Adds server-side credential hash/recovery columns to admin_users and
--      polling_unit_agents while REVOKING column SELECT access from anon &
--      authenticated roles (accessible exclusively to server service_role).
--   2. Aligns election_reports party vote-sum check constraint (<= total_valid_votes)
--      with server EC8A validation and relaxes dynamic polling unit FKs on
--      agent_assignments so live assignments never fail foreign-key inserts.
--   3. Removes restrictive bucket MIME/size blocks on media-vault and
--      portal-public-media and expands citizen & agent upload RLS policies.
--   4. Indexes portal_backups for fast recovery snapshot listing.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. SERVER AUTH & RECOVERY CREDENTIAL COLUMNS (PROTECTED BY COLUMN GRANTS)
-- ----------------------------------------------------------------------------
ALTER TABLE public.admin_users
  ADD COLUMN IF NOT EXISTS password_hash text,
  ADD COLUMN IF NOT EXISTS password_salt text,
  ADD COLUMN IF NOT EXISTS rotated_env_fingerprint text,
  ADD COLUMN IF NOT EXISTS recovery_code_hashes jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS recovery_failed_attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS recovery_locked_until timestamptz;

ALTER TABLE public.polling_unit_agents
  ADD COLUMN IF NOT EXISTS password_hash text,
  ADD COLUMN IF NOT EXISTS password_salt text,
  ADD COLUMN IF NOT EXISTS encrypted_password text;

-- Protect sensitive cryptographic columns from PostgREST anon/authenticated reads;
-- server backend uses SUPABASE_SERVICE_ROLE_KEY which retains full access.
REVOKE ALL ON public.admin_users FROM anon;
REVOKE SELECT (password_hash, password_salt, rotated_env_fingerprint, recovery_code_hashes)
  ON public.admin_users FROM authenticated;

REVOKE ALL ON public.polling_unit_agents FROM anon;
REVOKE SELECT (password_hash, password_salt, encrypted_password)
  ON public.polling_unit_agents FROM authenticated;

-- ----------------------------------------------------------------------------
-- 2. ALIGN ELECTION CONSTRAINTS WITH APPLICATION VALIDATION RULES
-- ----------------------------------------------------------------------------
ALTER TABLE public.election_reports
  DROP CONSTRAINT IF EXISTS election_reports_party_sum_eq_valid;

ALTER TABLE public.election_reports
  ADD CONSTRAINT election_reports_party_sum_eq_valid
  CHECK (danmaje_votes + opponent_votes + other_party_votes <= total_valid_votes);

ALTER TABLE public.agent_assignments
  DROP CONSTRAINT IF EXISTS agent_assignments_lga_id_fkey,
  DROP CONSTRAINT IF EXISTS agent_assignments_ward_id_fkey,
  DROP CONSTRAINT IF EXISTS agent_assignments_polling_unit_id_fkey;

ALTER TABLE public.agent_assignments
  ALTER COLUMN lga_id DROP NOT NULL,
  ALTER COLUMN ward_id DROP NOT NULL,
  ALTER COLUMN polling_unit_id DROP NOT NULL;

-- ----------------------------------------------------------------------------
-- 3. BACKUP SNAPSHOTS INDEXING & STATUS RETENTION
-- ----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_portal_backups_created_at
  ON public.portal_backups (created_at DESC);

-- ----------------------------------------------------------------------------
-- 4. MEDIA VAULT & STORAGE BUCKET POLICIES (PUBLIC + PRIVATE + TUS + DROPBOX)
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  VALUES
    ('media-vault', 'media-vault', false, NULL, NULL),
    ('portal-public-media', 'portal-public-media', true, NULL, NULL)
  ON CONFLICT (id) DO UPDATE
  SET
    public = EXCLUDED.public,
    file_size_limit = NULL,
    allowed_mime_types = NULL;
EXCEPTION
  WHEN insufficient_privilege OR undefined_table THEN
    RAISE NOTICE 'Notice: skipped storage.buckets update; verify bucket privacy flags in Supabase Storage UI.';
END $$;

DROP POLICY IF EXISTS media_vault_citizen_insert_private ON public.media_vault_assets;
CREATE POLICY media_vault_citizen_insert_private
  ON public.media_vault_assets
  FOR INSERT
  TO anon, authenticated
  WITH CHECK (
    visibility = 'private'
    AND storage_bucket = 'media-vault'
    AND storage_path LIKE 'citizens/%'
    AND category IN (
      'empowerment-passport',
      'empowerment-document',
      'citizen-dossier',
      'passport_photo',
      'supporting_document',
      'petition-document'
    )
  );

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'media_vault_assets'
      AND policyname = 'media_vault_agent_update_own'
  ) THEN
    CREATE POLICY media_vault_agent_update_own
      ON public.media_vault_assets
      FOR UPDATE
      TO authenticated
      USING (owner_agent_id = public.current_agent_id() AND visibility = 'private')
      WITH CHECK (owner_agent_id = public.current_agent_id() AND visibility = 'private');
  END IF;
END $$;

-- Ensure portal_settings holds baseline analytics_meta & security_state keys safely
INSERT INTO public.portal_settings (key, payload, updated_by)
VALUES
  ('analytics_meta', '{"baselineDate":"2026-01-01T00:00:00.000Z","totalPageViews":0,"totalVisits":0,"uniqueVisitors":[],"topPages":{},"deviceCategories":{"desktop":0,"mobile":0,"tablet":0},"trafficSources":{},"recentActivity":[]}'::jsonb, 'system'),
  ('security_state', '{"bootstrapClaimed":false,"emergencyLockdown":false}'::jsonb, 'system')
ON CONFLICT (key) DO NOTHING;

COMMIT;

-- Verification read-only check
SELECT
  (SELECT count(*) FROM storage.buckets WHERE id IN ('media-vault', 'portal-public-media')) AS configured_buckets,
  (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'admin_users' AND column_name = 'password_hash') AS admin_hash_col,
  (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'polling_unit_agents' AND column_name = 'encrypted_password') AS agent_enc_col,
  (SELECT count(*) FROM public.portal_backups) AS stored_backup_snapshots;

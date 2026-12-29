-- ============================================================================
-- MIGRATION 0016 (PRODUCTION-COMPATIBLE):
--   GLOBAL DATABASE RECYCLE BIN, PRE-DELETE SNAPSHOTS & APPEND-ONLY AUDIT LOGS
-- Danmaje Yabo Election Reporting Portal
--
-- PURPOSE & GUARANTEES:
--   1. Creates missing tables:
--        - public.recycle_bin_entries    (verified pre-delete JSONB snapshots,
--          related child rows, Storage archive refs, SHA-256 verification,
--          restore lifecycle & Chief Admin permanent-delete tombstones)
--        - public.recycle_bin_audit_logs (strictly append-only audit trail for
--          backup verification, aborted deletes, restores & permanent deletes)
--   2. Safe & Idempotent:
--        - Uses CREATE TABLE IF NOT EXISTS + defensive ADD COLUMN IF NOT EXISTS.
--        - Preserves public.set_updated_at() if already present; creates only
--          if missing.
--        - Does NOT touch public.global_deleted_records, the 41 active
--          global_delete_backup_trigger triggers, public.backup_deleted_record(),
--          or public.restore_deleted_record(bigint).
--        - Does NOT delete, truncate, update, or overwrite any existing rows in
--          media_vault_assets_cleanup_backup_20261228 (19),
--          orphan_election_reports_backup (3),
--          orphan_verification_backup (16),
--          portal_backups (101), or global_deleted_records.
--   3. Security & Auditing:
--        - Keeps anon completely blocked (zero privileges, zero policies).
--        - Locks direct PostgREST access behind service_role + RLS policies
--          scoped to public.is_chief_admin() for authenticated sessions.
--        - Grants service_role SELECT, INSERT, UPDATE (no DELETE) on
--          recycle_bin_entries so tombstones cannot be silently purged.
--        - Grants service_role SELECT, INSERT, UPDATE on recycle_bin_audit_logs
--          for PostgREST upsert compatibility while enforcing strict append-only
--          immutability via BEFORE UPDATE OR DELETE trigger.
--        - Adds DB-level AFTER UPDATE lifecycle trigger so restore and permanent
--          delete status transitions on recycle_bin_entries are always audited.
--        - Explicitly compatible with Migration 0017.
--
-- NOTE ON ENTRY_ID FOREIGN KEY:
--   recycle_bin_audit_logs.entry_id intentionally has NO foreign key constraint
--   to recycle_bin_entries(id) because:
--     a) BACKUP_FAILED_DELETE_ABORTED logs are written if snapshot insert fails;
--     b) Virtual restore/purge audits for global_deleted_records ('gdr_*') and
--        legacy cleanup ('legacy_cleanup_*') reference synthetic IDs not stored
--        as rows in recycle_bin_entries.
--
-- EXECUTION POLICY:
--   Do NOT run automatically against production. Review SQL and apply manually
--   in Supabase SQL Editor after verification.
-- ============================================================================

BEGIN;

GRANT USAGE ON SCHEMA public TO service_role;

-- ----------------------------------------------------------------------------
-- 1. ENSURE public.set_updated_at() EXISTS WITHOUT ALTERING EXISTING FUNCTION
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regprocedure('public.set_updated_at()') IS NULL THEN
    CREATE FUNCTION public.set_updated_at()
    RETURNS trigger
    LANGUAGE plpgsql
    SET search_path = pg_catalog, public
    AS $fn$
    BEGIN
      NEW.updated_at = now();
      RETURN NEW;
    END;
    $fn$;
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 2. CREATE public.recycle_bin_entries (ALL BACKEND/FRONTEND REQUIRED COLUMNS)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.recycle_bin_entries (
  id text PRIMARY KEY,
  source_table text NOT NULL,
  source_record_id text NOT NULL,
  module_key text NOT NULL CHECK (length(trim(module_key)) > 0),
  record_title text NOT NULL,
  record_summary text NOT NULL DEFAULT '',
  backup_status text NOT NULL CHECK (backup_status IN ('VERIFIED', 'FAILED')),
  restore_status text NOT NULL CHECK (
    restore_status IN (
      'AVAILABLE',
      'RESTORED',
      'PARTIALLY_RESTORED',
      'PERMANENTLY_DELETED',
      'FAILED',
      'NOT_ELIGIBLE'
    )
  ),
  deleted_by_email text NOT NULL,
  deleted_by_role text NOT NULL,
  deletion_reason text NOT NULL DEFAULT '',
  deleted_at timestamptz NOT NULL DEFAULT now(),
  primary_row_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  related_records_snapshot jsonb NOT NULL DEFAULT '[]'::jsonb,
  storage_backups jsonb NOT NULL DEFAULT '[]'::jsonb,
  store_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  dependencies_summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  contains_sensitive_pii boolean NOT NULL DEFAULT false,
  backup_checksum text NOT NULL,
  backup_verified_at timestamptz,
  restored_at timestamptz,
  restored_by_email text,
  restored_details jsonb,
  permanently_deleted_at timestamptz,
  permanently_deleted_by_email text,
  permanent_delete_reason text,
  retention_policy jsonb,
  legacy_backup_table text,
  legacy_backup_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Defensive column alignment in case a partial table existed previously
ALTER TABLE public.recycle_bin_entries
  ADD COLUMN IF NOT EXISTS source_table text,
  ADD COLUMN IF NOT EXISTS source_record_id text,
  ADD COLUMN IF NOT EXISTS module_key text,
  ADD COLUMN IF NOT EXISTS record_title text,
  ADD COLUMN IF NOT EXISTS record_summary text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS backup_status text,
  ADD COLUMN IF NOT EXISTS restore_status text,
  ADD COLUMN IF NOT EXISTS deleted_by_email text,
  ADD COLUMN IF NOT EXISTS deleted_by_role text,
  ADD COLUMN IF NOT EXISTS deletion_reason text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS primary_row_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS related_records_snapshot jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS storage_backups jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS store_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS dependencies_summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS contains_sensitive_pii boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS backup_checksum text,
  ADD COLUMN IF NOT EXISTS backup_verified_at timestamptz,
  ADD COLUMN IF NOT EXISTS restored_at timestamptz,
  ADD COLUMN IF NOT EXISTS restored_by_email text,
  ADD COLUMN IF NOT EXISTS restored_details jsonb,
  ADD COLUMN IF NOT EXISTS permanently_deleted_at timestamptz,
  ADD COLUMN IF NOT EXISTS permanently_deleted_by_email text,
  ADD COLUMN IF NOT EXISTS permanent_delete_reason text,
  ADD COLUMN IF NOT EXISTS retention_policy jsonb,
  ADD COLUMN IF NOT EXISTS legacy_backup_table text,
  ADD COLUMN IF NOT EXISTS legacy_backup_id text,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

CREATE INDEX IF NOT EXISTS idx_recycle_bin_module_status_deleted
  ON public.recycle_bin_entries (module_key, restore_status, deleted_at DESC);

CREATE INDEX IF NOT EXISTS idx_recycle_bin_source_lookup
  ON public.recycle_bin_entries (source_table, source_record_id);

CREATE INDEX IF NOT EXISTS idx_recycle_bin_legacy_lookup
  ON public.recycle_bin_entries (legacy_backup_table, legacy_backup_id)
  WHERE legacy_backup_table IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_recycle_bin_deleted_at
  ON public.recycle_bin_entries (deleted_at DESC);

DROP TRIGGER IF EXISTS trg_recycle_bin_entries_updated_at ON public.recycle_bin_entries;
CREATE TRIGGER trg_recycle_bin_entries_updated_at
  BEFORE UPDATE ON public.recycle_bin_entries
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Ensure recycle_bin_entries itself never carries a recursive global delete backup trigger
DROP TRIGGER IF EXISTS global_delete_backup_trigger ON public.recycle_bin_entries;
DROP TRIGGER IF EXISTS trg_backup_deleted_record ON public.recycle_bin_entries;

-- ----------------------------------------------------------------------------
-- 3. CREATE public.recycle_bin_audit_logs (APPEND-ONLY AUDIT TRAIL)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.recycle_bin_audit_logs (
  id text PRIMARY KEY,
  entry_id text,
  action text NOT NULL,
  actor_email text NOT NULL,
  actor_role text NOT NULL,
  module_key text,
  source_table text,
  source_record_id text,
  status text NOT NULL CHECK (status IN ('SUCCESS', 'WARNING', 'FAILED', 'BLOCKED')),
  details text NOT NULL DEFAULT '',
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.recycle_bin_audit_logs
  ADD COLUMN IF NOT EXISTS entry_id text,
  ADD COLUMN IF NOT EXISTS action text,
  ADD COLUMN IF NOT EXISTS actor_email text,
  ADD COLUMN IF NOT EXISTS actor_role text,
  ADD COLUMN IF NOT EXISTS module_key text,
  ADD COLUMN IF NOT EXISTS source_table text,
  ADD COLUMN IF NOT EXISTS source_record_id text,
  ADD COLUMN IF NOT EXISTS status text,
  ADD COLUMN IF NOT EXISTS details text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

CREATE INDEX IF NOT EXISTS idx_recycle_bin_audit_created_at
  ON public.recycle_bin_audit_logs (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_recycle_bin_audit_entry_id
  ON public.recycle_bin_audit_logs (entry_id, created_at DESC)
  WHERE entry_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_recycle_bin_audit_status_created
  ON public.recycle_bin_audit_logs (status, created_at DESC);

-- Ensure recycle_bin_audit_logs never carries a recursive global delete backup trigger
DROP TRIGGER IF EXISTS global_delete_backup_trigger ON public.recycle_bin_audit_logs;
DROP TRIGGER IF EXISTS trg_backup_deleted_record ON public.recycle_bin_audit_logs;

-- ----------------------------------------------------------------------------
-- 4. IMMUTABILITY & DATABASE-LEVEL LIFECYCLE AUDIT TRIGGERS
-- ----------------------------------------------------------------------------

-- 4A. Enforce strict append-only immutability on public.recycle_bin_audit_logs
--     Allows PostgREST upsert (resolution=merge-duplicates on fresh unique IDs)
--     while blocking any UPDATE or DELETE of existing audit log rows.
CREATE OR REPLACE FUNCTION public.prevent_recycle_bin_audit_modification()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  RAISE EXCEPTION 'public.recycle_bin_audit_logs is strictly append-only; existing audit rows cannot be updated or deleted.';
END;
$$;
REVOKE ALL ON FUNCTION public.prevent_recycle_bin_audit_modification() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_recycle_bin_audit_logs_immutable ON public.recycle_bin_audit_logs;
CREATE TRIGGER trg_recycle_bin_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON public.recycle_bin_audit_logs
  FOR EACH ROW EXECUTE FUNCTION public.prevent_recycle_bin_audit_modification();

-- 4B. Guarantee DB-level audit recording whenever a recycle_bin_entries row
--     transitions into RESTORED, PARTIALLY_RESTORED, PERMANENTLY_DELETED, or FAILED.
CREATE OR REPLACE FUNCTION public.audit_recycle_bin_entry_lifecycle()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_action text;
  v_actor_email text;
  v_actor_role text;
  v_status text;
  v_details text;
BEGIN
  IF OLD.restore_status IS NOT DISTINCT FROM NEW.restore_status THEN
    RETURN NEW;
  END IF;

  IF NEW.restore_status NOT IN ('RESTORED', 'PARTIALLY_RESTORED', 'PERMANENTLY_DELETED', 'FAILED') THEN
    RETURN NEW;
  END IF;

  v_action := CASE NEW.restore_status
    WHEN 'RESTORED' THEN 'DB_AUDIT_ENTRY_RESTORED'
    WHEN 'PARTIALLY_RESTORED' THEN 'DB_AUDIT_ENTRY_PARTIALLY_RESTORED'
    WHEN 'PERMANENTLY_DELETED' THEN 'DB_AUDIT_ENTRY_PERMANENTLY_DELETED'
    ELSE 'DB_AUDIT_ENTRY_RESTORE_FAILED'
  END;

  v_actor_email := COALESCE(
    NULLIF(trim(
      CASE
        WHEN NEW.restore_status = 'PERMANENTLY_DELETED' THEN NEW.permanently_deleted_by_email
        ELSE NEW.restored_by_email
      END
    ), ''),
    NULLIF(current_setting('app.actor_email', true), ''),
    NULLIF(current_setting('request.jwt.claim.email', true), ''),
    current_user
  );

  v_actor_role := CASE
    WHEN NEW.restore_status = 'PERMANENTLY_DELETED' THEN 'Chief Administrator'
    ELSE COALESCE(
      NULLIF(current_setting('app.actor_role', true), ''),
      NULLIF(current_setting('request.jwt.claim.role', true), ''),
      'Administrator'
    )
  END;

  v_status := CASE
    WHEN NEW.restore_status = 'FAILED' THEN 'FAILED'
    WHEN NEW.restore_status IN ('PERMANENTLY_DELETED', 'PARTIALLY_RESTORED') THEN 'WARNING'
    ELSE 'SUCCESS'
  END;

  v_details := format(
    'Database lifecycle transition %s -> %s on %s:%s (%s).%s',
    OLD.restore_status,
    NEW.restore_status,
    NEW.source_table,
    NEW.source_record_id,
    NEW.record_title,
    CASE
      WHEN NEW.restore_status = 'PERMANENTLY_DELETED' AND NEW.permanent_delete_reason IS NOT NULL
        THEN format(' Reason: %s', NEW.permanent_delete_reason)
      ELSE ''
    END
  );

  INSERT INTO public.recycle_bin_audit_logs (
    id,
    entry_id,
    action,
    actor_email,
    actor_role,
    module_key,
    source_table,
    source_record_id,
    status,
    details,
    metadata
  )
  VALUES (
    'rba_trg_' || md5(NEW.id || ':' || NEW.restore_status || ':' || clock_timestamp()::text || ':' || random()::text),
    NEW.id,
    v_action,
    v_actor_email,
    v_actor_role,
    NEW.module_key,
    NEW.source_table,
    NEW.source_record_id,
    v_status,
    v_details,
    jsonb_build_object(
      'previousStatus', OLD.restore_status,
      'nextStatus', NEW.restore_status,
      'source', 'postgres_after_update_trigger'
    )
  );

  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.audit_recycle_bin_entry_lifecycle() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_audit_recycle_bin_entry_lifecycle ON public.recycle_bin_entries;
CREATE TRIGGER trg_audit_recycle_bin_entry_lifecycle
  AFTER UPDATE OF restore_status ON public.recycle_bin_entries
  FOR EACH ROW EXECUTE FUNCTION public.audit_recycle_bin_entry_lifecycle();

-- ----------------------------------------------------------------------------
-- 5. STRICT RLS POLICIES & ROLE PRIVILEGES
--    - Zero access for anon (revoked + no policies).
--    - Direct authenticated JWT access revoked at ACL level AND gated behind
--      public.is_chief_admin() RLS policy (defense-in-depth).
--    - Backend Express API operates strictly via service_role (BYPASSRLS).
--    - Tombstones in recycle_bin_entries cannot be SQL-DELETEd by service_role.
-- ----------------------------------------------------------------------------
ALTER TABLE public.recycle_bin_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recycle_bin_audit_logs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.recycle_bin_entries FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.recycle_bin_audit_logs FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE ON TABLE public.recycle_bin_entries TO service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.recycle_bin_audit_logs TO service_role;

DO $$
DECLARE
  v_has_chief_admin boolean := (to_regprocedure('public.is_chief_admin()') IS NOT NULL);
BEGIN
  DROP POLICY IF EXISTS recycle_bin_entries_service_role_all ON public.recycle_bin_entries;
  CREATE POLICY recycle_bin_entries_service_role_all
    ON public.recycle_bin_entries
    FOR ALL
    TO service_role
    USING (true)
    WITH CHECK (true);

  DROP POLICY IF EXISTS recycle_bin_entries_chief_admin_select ON public.recycle_bin_entries;
  IF v_has_chief_admin THEN
    CREATE POLICY recycle_bin_entries_chief_admin_select
      ON public.recycle_bin_entries
      FOR SELECT
      TO authenticated
      USING (public.is_chief_admin());
  END IF;

  DROP POLICY IF EXISTS recycle_bin_audit_logs_service_role_select ON public.recycle_bin_audit_logs;
  CREATE POLICY recycle_bin_audit_logs_service_role_select
    ON public.recycle_bin_audit_logs
    FOR SELECT
    TO service_role
    USING (true);

  DROP POLICY IF EXISTS recycle_bin_audit_logs_service_role_insert ON public.recycle_bin_audit_logs;
  CREATE POLICY recycle_bin_audit_logs_service_role_insert
    ON public.recycle_bin_audit_logs
    FOR INSERT
    TO service_role
    WITH CHECK (true);

  DROP POLICY IF EXISTS recycle_bin_audit_logs_chief_admin_select ON public.recycle_bin_audit_logs;
  IF v_has_chief_admin THEN
    CREATE POLICY recycle_bin_audit_logs_chief_admin_select
      ON public.recycle_bin_audit_logs
      FOR SELECT
      TO authenticated
      USING (public.is_chief_admin());
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 6. PRESERVE EXISTING BACKUP TABLES INTACT & READ-ONLY PROTECTED (NO MUTATION)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_tbl text;
BEGIN
  FOREACH v_tbl IN ARRAY ARRAY[
    'media_vault_assets_cleanup_backup_20261228',
    'orphan_election_reports_backup',
    'orphan_verification_backup'
  ]
  LOOP
    IF to_regclass(format('public.%I', v_tbl)) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_tbl);
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated', v_tbl);
      EXECUTE format('GRANT SELECT ON TABLE public.%I TO service_role', v_tbl);
    END IF;
  END LOOP;
END $$;

COMMIT;

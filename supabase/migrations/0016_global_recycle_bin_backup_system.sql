-- ============================================================================
-- MIGRATION 0016: GLOBAL DATABASE RECYCLE BIN, BACKUP & RESTORE SYSTEM
--
-- PURPOSE:
--   1. Creates public.recycle_bin_entries to store verified pre-deletion
--      snapshots, related dependent rows, Storage archive references, SHA-256
--      verification checksums, restoration status, and Chief Admin permanent
--      deletion records across ALL portal and election modules.
--   2. Creates public.recycle_bin_audit_logs (append-only) to record every
--      backup, failed backup / aborted delete, restore, permanent deletion,
--      and legacy cleanup integration event.
--   3. Preserves public.media_vault_assets_cleanup_backup_20261228 and all 19
--      legacy cleanup backup records intact (strictly read-only integration).
--   4. Enables Row Level Security (RLS) on all new tables with service_role-only
--      access and zero public/anon/authenticated exposure.
--
-- SAFE TO RUN MULTIPLE TIMES (IDEMPOTENT, NON-DESTRUCTIVE).
-- ============================================================================

BEGIN;

GRANT USAGE ON SCHEMA public TO service_role;

CREATE TABLE IF NOT EXISTS public.recycle_bin_entries (
  id text PRIMARY KEY,
  source_table text NOT NULL,
  source_record_id text NOT NULL,
  module_key text NOT NULL,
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

CREATE INDEX IF NOT EXISTS idx_recycle_bin_audit_created_at
  ON public.recycle_bin_audit_logs (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_recycle_bin_audit_entry_id
  ON public.recycle_bin_audit_logs (entry_id, created_at DESC)
  WHERE entry_id IS NOT NULL;

-- Strict Security & RLS Enforcement (NEVER weaken RLS; NEVER expose deleted records publicly)
ALTER TABLE public.recycle_bin_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recycle_bin_audit_logs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.recycle_bin_entries FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.recycle_bin_audit_logs FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.recycle_bin_entries TO service_role;
-- Append-only audit log: service_role may only read and insert immutable audit events
GRANT SELECT, INSERT ON TABLE public.recycle_bin_audit_logs TO service_role;

DO $$
BEGIN
  IF to_regclass('public.media_vault_assets_cleanup_backup_20261228') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.media_vault_assets_cleanup_backup_20261228 ENABLE ROW LEVEL SECURITY';
    EXECUTE 'REVOKE ALL ON TABLE public.media_vault_assets_cleanup_backup_20261228 FROM PUBLIC, anon, authenticated';
    EXECUTE 'GRANT SELECT ON TABLE public.media_vault_assets_cleanup_backup_20261228 TO service_role';
  END IF;
END $$;

COMMIT;

-- ============================================================================
-- READ-ONLY DEPLOYMENT VERIFICATION
-- ============================================================================
SELECT
  c.relname AS table_name,
  c.relrowsecurity AS rls_enabled,
  has_table_privilege('service_role', format('public.%I', c.relname), 'SELECT') AS service_role_select,
  has_table_privilege('service_role', format('public.%I', c.relname), 'INSERT') AS service_role_insert,
  has_table_privilege('anon', format('public.%I', c.relname), 'SELECT') AS anon_select,
  has_table_privilege('authenticated', format('public.%I', c.relname), 'SELECT') AS authenticated_select
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname IN ('recycle_bin_entries', 'recycle_bin_audit_logs')
ORDER BY c.relname;

SELECT
  CASE
    WHEN to_regclass('public.media_vault_assets_cleanup_backup_20261228') IS NOT NULL
    THEN (SELECT count(*) FROM public.media_vault_assets_cleanup_backup_20261228)
    ELSE 0
  END AS legacy_cleanup_backup_row_count;

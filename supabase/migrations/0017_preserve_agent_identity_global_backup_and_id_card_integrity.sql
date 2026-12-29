-- ============================================================================
-- MIGRATION 0017 (PRODUCTION-RECONCILED):
--   AGENT IDENTITY PRESERVATION, GLOBAL TRIGGER BACKUP/RESTORE RECONCILIATION,
--   AND CANONICAL AGENT_ID BINDING FOR DIGITAL ID CARDS
-- Danmaje Yabo Election Reporting Portal
--
-- RECONCILED AGAINST VERIFIED PRODUCTION DATABASE SCHEMA:
--   1. public.global_deleted_records uses REAL production columns:
--        (id bigint, source_schema text, source_table text, record_id jsonb,
--         row_data jsonb, deleted_at timestamptz, deleted_by text,
--         deleted_by_email text, restored_at timestamptz, restored_by text,
--         status text DEFAULT 'deleted')
--      Zero incompatible columns (no table_schema, deleted_data, restore_status).
--   2. Preserves existing public.backup_deleted_record() contract and enhances
--      it with search_path hardening + recursive backup-table exclusion.
--   3. Preserves existing public.restore_deleted_record(p_backup_id bigint) intact
--      (never drops, renames, or breaks it) and adds a non-conflicting
--      public.restore_global_deleted_record(p_backup_id bigint, p_restored_by text)
--      with preflight PK/FK checks and structured JSONB diagnostics.
--   4. Preserves existing 45 'global_delete_backup_trigger' triggers WITHOUT
--      creating duplicate 'trg_backup_deleted_record' triggers, while
--      detaching self-backup triggers from backup/archive tables.
--   5. Preserves ALL 139 existing backup rows across:
--        - media_vault_assets_cleanup_backup_20261228 (19)
--        - orphan_election_reports_backup (3)
--        - orphan_verification_backup (16)
--        - portal_backups (101)
--      plus the existing record in public.global_deleted_records.
--   6. Protects agent identity on report deletion, assignment removal, and
--      soft deactivation/archival; aligns ID cards & QR verifications strictly
--      to canonical agent_id; logs mismatches without destroying data.
--
-- NOTE ON SUPABASE STORAGE:
--   Database DELETE triggers back up table rows (including ec8a_documents and
--   media_vault_assets metadata) into public.global_deleted_records. They do
--   NOT copy or back up binary object bytes inside Supabase Storage buckets.
--   Binary storage archival must continue using application-level archive hooks.
--
-- EXECUTION POLICY:
--   Review pre-migration checks first. Run once in a transaction (idempotent).
-- ============================================================================

BEGIN;

GRANT USAGE ON SCHEMA public TO service_role;

-- ============================================================================
-- PART 1: AGENT IDENTITY PRESERVATION, ASSIGNMENTS & SAFE REPORT DELETION
-- ============================================================================

-- 1A. Add non-destructive soft-deactivation / archival metadata columns
ALTER TABLE public.polling_unit_agents
  ADD COLUMN IF NOT EXISTS approval_notes text,
  ADD COLUMN IF NOT EXISTS reviewed_by text,
  ADD COLUMN IF NOT EXISTS reviewed_at timestamptz,
  ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS deactivated_at timestamptz,
  ADD COLUMN IF NOT EXISTS deactivated_by text,
  ADD COLUMN IF NOT EXISTS deactivation_reason text,
  ADD COLUMN IF NOT EXISTS archived_at timestamptz,
  ADD COLUMN IF NOT EXISTS archived_by text,
  ADD COLUMN IF NOT EXISTS archive_reason text;

-- 1B. Pre-flight check before altering status CHECK constraints (fail loudly, never mutate unknown data)
DO $$
DECLARE
  v_invalid_agent_status integer := 0;
  v_invalid_card_status integer := 0;
  v_invalid_assignment_status integer := 0;
BEGIN
  SELECT count(*)
    INTO v_invalid_agent_status
    FROM public.polling_unit_agents
   WHERE status IS NULL
      OR status NOT IN (
        'PENDING', 'ACTIVE', 'SUBMITTED', 'VERIFIED',
        'REJECTED', 'REVOKED', 'SUSPENDED', 'DEACTIVATED', 'ARCHIVED'
      );

  IF v_invalid_agent_status > 0 THEN
    RAISE EXCEPTION
      'Aborting migration 0017: % row(s) in public.polling_unit_agents have unexpected status values.',
      v_invalid_agent_status;
  END IF;

  SELECT count(*)
    INTO v_invalid_card_status
    FROM public.polling_unit_agents
   WHERE id_card_status IS NULL
      OR id_card_status NOT IN ('NOT_ENROLLED', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED');

  IF v_invalid_card_status > 0 THEN
    RAISE EXCEPTION
      'Aborting migration 0017: % row(s) in public.polling_unit_agents have unexpected id_card_status values.',
      v_invalid_card_status;
  END IF;

  SELECT count(*)
    INTO v_invalid_assignment_status
    FROM public.agent_assignments
   WHERE status IS NULL
      OR status NOT IN ('ACTIVE', 'REASSIGNED', 'REVOKED', 'SUSPENDED');

  IF v_invalid_assignment_status > 0 THEN
    RAISE EXCEPTION
      'Aborting migration 0017: % row(s) in public.agent_assignments have unexpected status values.',
      v_invalid_assignment_status;
  END IF;
END $$;

-- 1C. Replace ONLY the account status CHECK constraint on polling_unit_agents
--     (explicitly preserves id_card_status CHECK constraint per migration 0009)
DO $$
DECLARE
  v_con record;
BEGIN
  FOR v_con IN
    SELECT con.conname
      FROM pg_constraint con
      JOIN pg_class rel ON rel.oid = con.conrelid
      JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
     WHERE nsp.nspname = 'public'
       AND rel.relname = 'polling_unit_agents'
       AND con.contype = 'c'
       AND pg_get_constraintdef(con.oid) ~* '\mstatus\M'
       AND pg_get_constraintdef(con.oid) !~* '\mid_card_status\M'
  LOOP
    EXECUTE format('ALTER TABLE public.polling_unit_agents DROP CONSTRAINT IF EXISTS %I', v_con.conname);
  END LOOP;
END $$;

ALTER TABLE public.polling_unit_agents
  ADD CONSTRAINT polling_unit_agents_status_check
  CHECK (
    status IN (
      'PENDING',
      'ACTIVE',
      'SUBMITTED',
      'VERIFIED',
      'REJECTED',
      'REVOKED',
      'SUSPENDED',
      'DEACTIVATED',
      'ARCHIVED'
    )
  ) NOT VALID;

ALTER TABLE public.polling_unit_agents
  VALIDATE CONSTRAINT polling_unit_agents_status_check;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint con
      JOIN pg_class rel ON rel.oid = con.conrelid
      JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
     WHERE nsp.nspname = 'public'
       AND rel.relname = 'polling_unit_agents'
       AND con.conname = 'polling_unit_agents_id_card_status_check'
  ) THEN
    ALTER TABLE public.polling_unit_agents
      ADD CONSTRAINT polling_unit_agents_id_card_status_check
      CHECK (id_card_status IN ('NOT_ENROLLED', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED'))
      NOT VALID;
  END IF;
END $$;

ALTER TABLE public.polling_unit_agents
  VALIDATE CONSTRAINT polling_unit_agents_id_card_status_check;

-- 1D. Allow 'SUSPENDED' on agent_assignments alongside ('ACTIVE','REASSIGNED','REVOKED')
DO $$
DECLARE
  v_con record;
BEGIN
  FOR v_con IN
    SELECT con.conname
      FROM pg_constraint con
      JOIN pg_class rel ON rel.oid = con.conrelid
      JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
     WHERE nsp.nspname = 'public'
       AND rel.relname = 'agent_assignments'
       AND con.contype = 'c'
       AND pg_get_constraintdef(con.oid) ~* '\mstatus\M'
  LOOP
    EXECUTE format('ALTER TABLE public.agent_assignments DROP CONSTRAINT IF EXISTS %I', v_con.conname);
  END LOOP;
END $$;

ALTER TABLE public.agent_assignments
  ADD CONSTRAINT agent_assignments_status_check
  CHECK (status IN ('ACTIVE', 'REASSIGNED', 'REVOKED', 'SUSPENDED'))
  NOT VALID;

ALTER TABLE public.agent_assignments
  VALIDATE CONSTRAINT agent_assignments_status_check;

-- Synchronize is_active cleanly based on current account status
UPDATE public.polling_unit_agents
   SET is_active = false
 WHERE status IN ('REJECTED', 'REVOKED', 'SUSPENDED', 'DEACTIVATED', 'ARCHIVED')
   AND is_active IS DISTINCT FROM false;

UPDATE public.polling_unit_agents
   SET is_active = true
 WHERE status IN ('PENDING', 'ACTIVE', 'SUBMITTED', 'VERIFIED')
   AND is_active IS DISTINCT FROM true;

-- 1E. Session helper functions (preserve anon grant from 0002 & PENDING guard from 0009)
CREATE OR REPLACE FUNCTION public.current_agent_id()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
  SELECT a.id
    FROM public.polling_unit_agents a
   WHERE a.auth_user_id = (SELECT auth.uid())
     AND a.status NOT IN ('REJECTED', 'REVOKED', 'SUSPENDED', 'DEACTIVATED', 'ARCHIVED')
   LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.current_agent_id() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.current_agent_id() TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.mark_agent_login(p_agent_id text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
BEGIN
  UPDATE public.polling_unit_agents
     SET last_login_at = now(),
         activated_at = CASE
           WHEN status IN ('ACTIVE', 'SUBMITTED', 'VERIFIED') THEN COALESCE(activated_at, now())
           ELSE activated_at
         END
   WHERE id = p_agent_id
     AND (auth_user_id = (SELECT auth.uid()) OR public.is_admin())
     AND status NOT IN ('REJECTED', 'REVOKED', 'SUSPENDED', 'DEACTIVATED', 'ARCHIVED');
END;
$$;
REVOKE ALL ON FUNCTION public.mark_agent_login(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_agent_login(text) TO authenticated, service_role;

-- 1F. Soft deactivation / archival without destroying agent identity, profile, credentials, or reports
DROP FUNCTION IF EXISTS public.deactivate_agent_soft(text, text, text, text);
DROP FUNCTION IF EXISTS public.deactivate_agent_soft(text, text, text, text, boolean);

CREATE OR REPLACE FUNCTION public.deactivate_agent_soft(
  p_agent_id text,
  p_mode text DEFAULT 'DEACTIVATE',
  p_actor text DEFAULT 'admin',
  p_reason text DEFAULT '',
  p_revoke_assignment boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_raw_mode text := upper(trim(COALESCE(p_mode, 'DEACTIVATE')));
  v_status text;
  v_agent record;
  v_actor text := COALESCE(NULLIF(trim(p_actor), ''), 'admin');
  v_reason text := NULLIF(trim(COALESCE(p_reason, '')), '');
  v_revoked_assignments integer := 0;
  v_updated_cards integer := 0;
BEGIN
  IF p_agent_id IS NULL OR length(trim(p_agent_id)) = 0 THEN
    RAISE EXCEPTION 'p_agent_id is required';
  END IF;

  v_status := CASE v_raw_mode
    WHEN 'ARCHIVE' THEN 'ARCHIVED'
    WHEN 'ARCHIVED' THEN 'ARCHIVED'
    WHEN 'DEACTIVATE' THEN 'DEACTIVATED'
    WHEN 'DEACTIVATED' THEN 'DEACTIVATED'
    WHEN 'SUSPENDED' THEN 'SUSPENDED'
    WHEN 'REVOKED' THEN 'REVOKED'
    ELSE NULL
  END;

  IF v_status IS NULL THEN
    RAISE EXCEPTION 'Invalid deactivation mode or status: %', v_raw_mode;
  END IF;

  SELECT id, status, unique_token
    INTO v_agent
    FROM public.polling_unit_agents
   WHERE id = p_agent_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Agent % not found', p_agent_id;
  END IF;

  UPDATE public.polling_unit_agents
     SET status = v_status,
         is_active = false,
         deactivated_at = CASE WHEN v_status IN ('DEACTIVATED', 'SUSPENDED', 'REVOKED') THEN now() ELSE deactivated_at END,
         deactivated_by = CASE WHEN v_status IN ('DEACTIVATED', 'SUSPENDED', 'REVOKED') THEN v_actor ELSE deactivated_by END,
         deactivation_reason = CASE WHEN v_status IN ('DEACTIVATED', 'SUSPENDED', 'REVOKED') THEN COALESCE(v_reason, deactivation_reason) ELSE deactivation_reason END,
         archived_at = CASE WHEN v_status = 'ARCHIVED' THEN now() ELSE archived_at END,
         archived_by = CASE WHEN v_status = 'ARCHIVED' THEN v_actor ELSE archived_by END,
         archive_reason = CASE WHEN v_status = 'ARCHIVED' THEN COALESCE(v_reason, archive_reason) ELSE archive_reason END,
         approval_notes = COALESCE(v_reason, approval_notes),
         reviewed_by = v_actor,
         reviewed_at = now(),
         updated_at = now()
   WHERE id = p_agent_id;

  IF COALESCE(p_revoke_assignment, true) THEN
    UPDATE public.agent_assignments
       SET status = 'SUSPENDED',
           updated_at = now()
     WHERE agent_id = p_agent_id
       AND status = 'ACTIVE';
    GET DIAGNOSTICS v_revoked_assignments = ROW_COUNT;
  END IF;

  UPDATE public.agent_id_cards
     SET verification_status = 'REVOKED',
         admin_notes = COALESCE(v_reason, 'Account ' || lower(v_status) || ' by administrator'),
         updated_at = now()
   WHERE agent_id = p_agent_id
     AND verification_status IN ('PENDING_APPROVAL', 'APPROVED');
  GET DIAGNOSTICS v_updated_cards = ROW_COUNT;

  UPDATE public.agent_card_verifications v
     SET verification_status = 'REVOKED',
         updated_at = now()
   WHERE v.verification_status IN ('PENDING_APPROVAL', 'APPROVED')
     AND (
       v.agent_id = p_agent_id
       OR v.token IN (
         SELECT c.qr_verification_token
           FROM public.agent_id_cards c
          WHERE c.agent_id = p_agent_id
       )
     );

  INSERT INTO public.election_audit_logs (
    id, actor_email, actor_role, action, entity_type, entity_id, status, details
  )
  VALUES (
    'aud-deact-' || md5(p_agent_id || ':' || clock_timestamp()::text || ':' || random()::text),
    v_actor,
    'Administrator',
    CASE WHEN v_status = 'ARCHIVED' THEN 'ARCHIVED_AGENT_ACCOUNT' ELSE 'DEACTIVATED_AGENT_ACCOUNT' END,
    'polling_unit_agent',
    p_agent_id,
    'WARNING',
    format('Set agent %s to %s (identity, auth credentials & reports preserved; assignments suspended=%s)', p_agent_id, v_status, v_revoked_assignments)
  );

  RETURN jsonb_build_object(
    'ok', true,
    'success', true,
    'agentId', p_agent_id,
    'status', v_status,
    'revokedAssignments', v_revoked_assignments,
    'updatedCards', v_updated_cards
  );
END;
$$;
REVOKE ALL ON FUNCTION public.deactivate_agent_soft(text, text, text, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.deactivate_agent_soft(text, text, text, text, boolean) TO service_role;

-- 1G. Reactivate soft-deactivated / archived agent cleanly without duplicate-PU collision
DROP FUNCTION IF EXISTS public.reactivate_agent_soft(text, text, text);
DROP FUNCTION IF EXISTS public.reactivate_agent_soft(text, text, text, boolean, text);

CREATE OR REPLACE FUNCTION public.reactivate_agent_soft(
  p_agent_id text,
  p_actor text DEFAULT 'admin',
  p_target_status text DEFAULT NULL,
  p_reactivate_assignment boolean DEFAULT true,
  p_notes text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_id_card_status text;
  v_next_status text;
  v_actor text := COALESCE(NULLIF(trim(p_actor), ''), 'admin');
  v_notes text := NULLIF(trim(COALESCE(p_notes, '')), '');
  v_candidate_asg record;
  v_reactivated_assignments integer := 0;
  v_restored_card_status text;
BEGIN
  IF p_agent_id IS NULL OR length(trim(p_agent_id)) = 0 THEN
    RAISE EXCEPTION 'p_agent_id is required';
  END IF;

  SELECT id_card_status
    INTO v_id_card_status
    FROM public.polling_unit_agents
   WHERE id = p_agent_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Agent % not found', p_agent_id;
  END IF;

  IF upper(trim(COALESCE(p_target_status, ''))) IN ('ACTIVE', 'VERIFIED') THEN
    v_next_status := upper(trim(p_target_status));
  ELSE
    v_next_status := CASE WHEN v_id_card_status = 'APPROVED' THEN 'VERIFIED' ELSE 'ACTIVE' END;
  END IF;

  UPDATE public.polling_unit_agents
     SET status = v_next_status,
         is_active = true,
         deactivated_at = NULL,
         deactivated_by = NULL,
         deactivation_reason = NULL,
         archived_at = NULL,
         archived_by = NULL,
         archive_reason = NULL,
         reviewed_by = v_actor,
         reviewed_at = now(),
         approval_notes = COALESCE(v_notes, approval_notes),
         updated_at = now()
   WHERE id = p_agent_id;

  IF COALESCE(p_reactivate_assignment, true) THEN
    SELECT asg.id, asg.election_id, asg.polling_unit_id
      INTO v_candidate_asg
      FROM public.agent_assignments asg
     WHERE asg.agent_id = p_agent_id
       AND asg.status IN ('SUSPENDED', 'REVOKED')
     ORDER BY asg.updated_at DESC NULLS LAST, asg.created_at DESC
     LIMIT 1;

    IF FOUND AND NOT EXISTS (
      SELECT 1
        FROM public.agent_assignments other
       WHERE other.agent_id <> p_agent_id
         AND other.election_id = v_candidate_asg.election_id
         AND other.polling_unit_id = v_candidate_asg.polling_unit_id
         AND other.status = 'ACTIVE'
    ) THEN
      UPDATE public.agent_assignments
         SET status = 'ACTIVE',
             updated_at = now()
       WHERE id = v_candidate_asg.id;
      GET DIAGNOSTICS v_reactivated_assignments = ROW_COUNT;
    END IF;
  END IF;

  v_restored_card_status := CASE WHEN v_id_card_status = 'APPROVED' THEN 'APPROVED' ELSE 'PENDING_APPROVAL' END;

  UPDATE public.agent_id_cards
     SET verification_status = v_restored_card_status,
         admin_notes = COALESCE(v_notes, 'Account reactivated by administrator'),
         updated_at = now()
   WHERE agent_id = p_agent_id
     AND verification_status IN ('REVOKED', 'SUSPENDED');

  UPDATE public.agent_card_verifications v
     SET verification_status = v_restored_card_status,
         updated_at = now()
   WHERE v.verification_status IN ('REVOKED', 'SUSPENDED')
     AND (
       v.agent_id = p_agent_id
       OR v.token IN (
         SELECT c.qr_verification_token
           FROM public.agent_id_cards c
          WHERE c.agent_id = p_agent_id
       )
     );

  INSERT INTO public.election_audit_logs (
    id, actor_email, actor_role, action, entity_type, entity_id, status, details
  )
  VALUES (
    'aud-react-' || md5(p_agent_id || ':' || clock_timestamp()::text || ':' || random()::text),
    v_actor,
    'Administrator',
    'REACTIVATED_AGENT_ACCOUNT',
    'polling_unit_agent',
    p_agent_id,
    'SUCCESS',
    format('Reactivated agent %s to %s (assignments restored=%s)', p_agent_id, v_next_status, v_reactivated_assignments)
  );

  RETURN jsonb_build_object(
    'ok', true,
    'success', true,
    'agentId', p_agent_id,
    'status', v_next_status,
    'reactivatedAssignments', v_reactivated_assignments
  );
END;
$$;
REVOKE ALL ON FUNCTION public.reactivate_agent_soft(text, text, text, boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reactivate_agent_soft(text, text, text, boolean, text) TO service_role;

-- 1H. Delete ONLY a single election report & its scores/EC8A metadata rows,
--     NEVER touching agent identity, registration profile, assignments, or Auth credentials.
--     Each DELETE fires global_delete_backup_trigger -> public.backup_deleted_record().
DROP FUNCTION IF EXISTS public.delete_single_election_report(text);
DROP FUNCTION IF EXISTS public.delete_single_election_report(text, boolean);

CREATE OR REPLACE FUNCTION public.delete_single_election_report(
  p_report_id text,
  p_reset_agent_is_used boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_agent_id text;
  v_link_token text;
  v_remaining_reports integer := 0;
  v_del_verifs integer := 0;
  v_del_scores integer := 0;
  v_del_ec8a integer := 0;
  v_del_reports integer := 0;
BEGIN
  IF p_report_id IS NULL OR length(trim(p_report_id)) = 0 THEN
    RAISE EXCEPTION 'p_report_id is required';
  END IF;

  SELECT agent_id, link_token
    INTO v_agent_id, v_link_token
    FROM public.election_reports
   WHERE id = p_report_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Election report % not found', p_report_id;
  END IF;

  DELETE FROM public.verification_records
   WHERE (target_type = 'ELECTION_REPORT' AND target_id = p_report_id)
      OR (
        target_type = 'EC8A_DOCUMENT'
        AND target_id IN (SELECT id FROM public.ec8a_documents WHERE report_id = p_report_id)
      );
  GET DIAGNOSTICS v_del_verifs = ROW_COUNT;

  DELETE FROM public.candidate_vote_scores WHERE report_id = p_report_id;
  GET DIAGNOSTICS v_del_scores = ROW_COUNT;

  DELETE FROM public.ec8a_documents WHERE report_id = p_report_id;
  GET DIAGNOSTICS v_del_ec8a = ROW_COUNT;

  DELETE FROM public.election_reports WHERE id = p_report_id;
  GET DIAGNOSTICS v_del_reports = ROW_COUNT;

  IF v_agent_id IS NOT NULL AND COALESCE(p_reset_agent_is_used, true) THEN
    SELECT count(*)
      INTO v_remaining_reports
      FROM public.election_reports
     WHERE agent_id = v_agent_id
        OR (v_link_token IS NOT NULL AND length(trim(v_link_token)) > 0 AND link_token = v_link_token);

    IF v_remaining_reports = 0 THEN
      UPDATE public.polling_unit_agents
         SET is_used = false,
             status = CASE
               WHEN status = 'SUBMITTED' THEN
                 CASE WHEN id_card_status = 'APPROVED' THEN 'VERIFIED' ELSE 'ACTIVE' END
               ELSE status
             END,
             updated_at = now()
       WHERE id = v_agent_id
         AND status NOT IN ('REJECTED', 'REVOKED', 'SUSPENDED', 'DEACTIVATED', 'ARCHIVED');
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'success', true,
    'reportId', p_report_id,
    'preservedAgentId', v_agent_id,
    'deletedVerificationRecords', v_del_verifs,
    'deletedScores', v_del_scores,
    'deletedEc8a', v_del_ec8a,
    'deletedReports', v_del_reports
  );
END;
$$;
REVOKE ALL ON FUNCTION public.delete_single_election_report(text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_single_election_report(text, boolean) TO service_role;

-- ============================================================================
-- PART 2: GLOBAL DELETE BACKUP & RESTORE RECONCILIATION (PRODUCTION SCHEMA)
-- ============================================================================

-- 2A. Idempotently ensure public.global_deleted_records matches exact production schema
--     (NO destructive ALTER, NO incompatible table_schema / deleted_data / restore_status columns)
CREATE TABLE IF NOT EXISTS public.global_deleted_records (
  id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  source_schema text NOT NULL DEFAULT 'public',
  source_table text NOT NULL,
  record_id jsonb,
  row_data jsonb NOT NULL,
  deleted_at timestamptz NOT NULL DEFAULT now(),
  deleted_by text,
  deleted_by_email text,
  restored_at timestamptz,
  restored_by text,
  status text NOT NULL DEFAULT 'deleted'
);

CREATE INDEX IF NOT EXISTS idx_global_deleted_records_source_table_deleted
  ON public.global_deleted_records (source_table, deleted_at DESC);

CREATE INDEX IF NOT EXISTS idx_global_deleted_records_status_deleted
  ON public.global_deleted_records (status, deleted_at DESC);

CREATE INDEX IF NOT EXISTS idx_global_deleted_records_record_id_gin
  ON public.global_deleted_records USING gin (record_id);

-- Enforce strict RLS & least privilege: only service_role reads/updates backups (no DELETE/TRUNCATE)
ALTER TABLE public.global_deleted_records ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.global_deleted_records FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.global_deleted_records TO service_role;

DO $$
BEGIN
  IF pg_get_serial_sequence('public.global_deleted_records', 'id') IS NOT NULL THEN
    EXECUTE 'GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO service_role';
  END IF;
END $$;

-- 2B. Protect ALL 4 existing backup tables cleanly (preserve all 139 existing records untouched)
DO $$
DECLARE
  v_archive_tbl text;
BEGIN
  FOREACH v_archive_tbl IN ARRAY ARRAY[
    'media_vault_assets_cleanup_backup_20261228',
    'orphan_election_reports_backup',
    'orphan_verification_backup'
  ]
  LOOP
    IF to_regclass(format('public.%I', v_archive_tbl)) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_archive_tbl);
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated', v_archive_tbl);
      EXECUTE format('GRANT SELECT ON TABLE public.%I TO service_role', v_archive_tbl);
    END IF;
  END LOOP;

  IF to_regclass('public.portal_backups') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.portal_backups ENABLE ROW LEVEL SECURITY';
    EXECUTE 'REVOKE ALL ON TABLE public.portal_backups FROM PUBLIC, anon';
  END IF;
END $$;

-- 2C. Helper to map table names dynamically to Recycle Bin module keys (no extra DB column required)
CREATE OR REPLACE FUNCTION public.resolve_module_key_for_table(p_table_name text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, public
AS $$
  SELECT CASE p_table_name
    WHEN 'polling_unit_agents' THEN 'election_agents'
    WHEN 'agent_assignments' THEN 'agent_assignments'
    WHEN 'agent_id_cards' THEN 'agent_id_cards'
    WHEN 'agent_card_verifications' THEN 'agent_card_verifications'
    WHEN 'election_reports' THEN 'election_reports'
    WHEN 'candidate_vote_scores' THEN 'candidate_vote_scores'
    WHEN 'ec8a_documents' THEN 'ec8a_documents'
    WHEN 'election_incidents' THEN 'election_incidents'
    WHEN 'verification_records' THEN 'verification_records'
    WHEN 'elections' THEN 'election_master'
    WHEN 'political_parties' THEN 'election_master'
    WHEN 'candidates' THEN 'election_master'
    WHEN 'lgas' THEN 'election_master'
    WHEN 'wards' THEN 'election_master'
    WHEN 'polling_units' THEN 'election_master'
    WHEN 'projects' THEN 'projects'
    WHEN 'legislative_records' THEN 'legislative'
    WHEN 'empowerment_programs' THEN 'programs'
    WHEN 'program_applications' THEN 'applications'
    WHEN 'application_drafts' THEN 'applications'
    WHEN 'citizen_petitions' THEN 'petitions'
    WHEN 'news_articles' THEN 'news'
    WHEN 'gallery_items' THEN 'gallery'
    WHEN 'media_engagement' THEN 'gallery'
    WHEN 'media_comments' THEN 'gallery'
    WHEN 'contact_submissions' THEN 'contacts'
    WHEN 'town_hall_topics' THEN 'town_hall'
    WHEN 'town_hall_comments' THEN 'town_hall'
    WHEN 'media_vault_assets' THEN 'media_vault'
    WHEN 'notifications' THEN 'notifications'
    WHEN 'admin_users' THEN 'admin_users'
    WHEN 'blocked_ips' THEN 'blocked_ips'
    WHEN 'portal_backups' THEN 'portal_backups'
    ELSE 'database_records'
  END;
$$;
REVOKE ALL ON FUNCTION public.resolve_module_key_for_table(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.resolve_module_key_for_table(text) TO service_role;

-- 2D. Harden public.backup_deleted_record() strictly matching production schema
--     Inserts into (source_schema, source_table, record_id, row_data, deleted_at, deleted_by, deleted_by_email, status)
--     with automatic composite/single PK JSONB extraction + recursion prevention for backup tables.
CREATE OR REPLACE FUNCTION public.backup_deleted_record()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_row jsonb;
  v_record_id jsonb;
  v_actor_role text;
  v_actor_email text;
BEGIN
  -- Recursion guard: skip nested trigger backup calls and all backup/recycle-bin archive tables
  IF pg_trigger_depth() > 1 THEN
    RETURN OLD;
  END IF;

  IF TG_TABLE_NAME IN (
    'global_deleted_records',
    'recycle_bin_entries',
    'recycle_bin_audit_logs',
    'media_vault_assets_cleanup_backup_20261228',
    'orphan_election_reports_backup',
    'orphan_verification_backup',
    'portal_backups'
  ) THEN
    RETURN OLD;
  END IF;

  v_row := to_jsonb(OLD);

  SELECT jsonb_object_agg(a.attname, v_row -> a.attname)
    INTO v_record_id
    FROM pg_catalog.pg_index i
    JOIN pg_catalog.pg_attribute a
      ON a.attrelid = i.indrelid
     AND a.attnum = ANY(i.indkey)
   WHERE i.indrelid = TG_RELID
     AND i.indisprimary;

  IF v_record_id IS NULL THEN
    IF v_row ? 'id' THEN
      v_record_id := jsonb_build_object('id', v_row -> 'id');
    ELSIF v_row ? 'token' THEN
      v_record_id := jsonb_build_object('token', v_row -> 'token');
    ELSE
      v_record_id := jsonb_build_object('row_md5', md5(v_row::text));
    END IF;
  END IF;

  v_actor_role := COALESCE(
    NULLIF(current_setting('app.actor_role', true), ''),
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    current_user
  );

  v_actor_email := COALESCE(
    NULLIF(current_setting('app.actor_email', true), ''),
    NULLIF(current_setting('request.jwt.claim.email', true), ''),
    current_user
  );

  INSERT INTO public.global_deleted_records (
    source_schema,
    source_table,
    record_id,
    row_data,
    deleted_at,
    deleted_by,
    deleted_by_email,
    status
  )
  VALUES (
    TG_TABLE_SCHEMA,
    TG_TABLE_NAME,
    v_record_id,
    v_row,
    now(),
    v_actor_role,
    v_actor_email,
    'deleted'
  );

  RETURN OLD;
END;
$$;
REVOKE ALL ON FUNCTION public.backup_deleted_record() FROM PUBLIC, anon, authenticated;

-- 2E. Safe trigger attachment & duplicate reconciliation using canonical 'global_delete_backup_trigger'
CREATE OR REPLACE FUNCTION public.attach_global_delete_trigger_to_table(p_table regclass)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_schema text;
  v_name text;
  v_has_canonical_fn boolean := false;
BEGIN
  SELECT n.nspname, c.relname
    INTO v_schema, v_name
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
   WHERE c.oid = p_table
     AND c.relkind IN ('r', 'p');

  IF v_name IS NULL OR v_schema IS DISTINCT FROM 'public' THEN
    RETURN false;
  END IF;

  -- Remove any backup trigger on excluded backup/archive tables to prevent recursive backups
  IF v_name IN (
    'global_deleted_records',
    'recycle_bin_entries',
    'recycle_bin_audit_logs',
    'media_vault_assets_cleanup_backup_20261228',
    'orphan_election_reports_backup',
    'orphan_verification_backup',
    'portal_backups'
  ) THEN
    EXECUTE format('DROP TRIGGER IF EXISTS global_delete_backup_trigger ON %I.%I', v_schema, v_name);
    EXECUTE format('DROP TRIGGER IF EXISTS trg_backup_deleted_record ON %I.%I', v_schema, v_name);
    RETURN false;
  END IF;

  -- If any trigger calling public.backup_deleted_record() already exists (e.g. global_delete_backup_trigger),
  -- remove any duplicate trg_backup_deleted_record and do NOT add a second trigger.
  SELECT EXISTS (
    SELECT 1
      FROM pg_catalog.pg_trigger t
      JOIN pg_catalog.pg_proc p ON p.oid = t.tgfoid
      JOIN pg_catalog.pg_namespace pn ON pn.oid = p.pronamespace
     WHERE t.tgrelid = p_table
       AND NOT t.tgisinternal
       AND pn.nspname = 'public'
       AND p.proname = 'backup_deleted_record'
       AND t.tgname <> 'trg_backup_deleted_record'
  ) INTO v_has_canonical_fn;

  IF v_has_canonical_fn THEN
    EXECUTE format('DROP TRIGGER IF EXISTS trg_backup_deleted_record ON %I.%I', v_schema, v_name);
    RETURN false;
  END IF;

  -- Only if NO backup_deleted_record() trigger exists yet, check trg_backup_deleted_record or install canonical trigger
  IF NOT EXISTS (
    SELECT 1
      FROM pg_catalog.pg_trigger t
      JOIN pg_catalog.pg_proc p ON p.oid = t.tgfoid
      JOIN pg_catalog.pg_namespace pn ON pn.oid = p.pronamespace
     WHERE t.tgrelid = p_table
       AND NOT t.tgisinternal
       AND pn.nspname = 'public'
       AND p.proname = 'backup_deleted_record'
  ) THEN
    EXECUTE format(
      'CREATE TRIGGER global_delete_backup_trigger BEFORE DELETE ON %I.%I FOR EACH ROW EXECUTE FUNCTION public.backup_deleted_record()',
      v_schema,
      v_name
    );
    RETURN true;
  END IF;

  RETURN false;
END;
$$;
REVOKE ALL ON FUNCTION public.attach_global_delete_trigger_to_table(regclass) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.attach_global_delete_trigger_to_table(regclass) TO service_role;

DROP FUNCTION IF EXISTS public.attach_global_delete_trigger_to_all_tables();

CREATE OR REPLACE FUNCTION public.attach_global_delete_trigger_to_all_tables()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_tbl record;
  v_attached text[] := ARRAY[]::text[];
  v_total_protected integer := 0;
BEGIN
  FOR v_tbl IN
    SELECT c.oid AS reg_oid, c.relname
      FROM pg_catalog.pg_class c
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public'
       AND c.relkind IN ('r', 'p')
     ORDER BY c.relname
  LOOP
    IF public.attach_global_delete_trigger_to_table(v_tbl.reg_oid) THEN
      v_attached := array_append(v_attached, v_tbl.relname);
    END IF;
  END LOOP;

  SELECT count(DISTINCT t.tgrelid)
    INTO v_total_protected
    FROM pg_catalog.pg_trigger t
    JOIN pg_catalog.pg_proc p ON p.oid = t.tgfoid
    JOIN pg_catalog.pg_namespace pn ON pn.oid = p.pronamespace
    JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
    JOIN pg_catalog.pg_namespace cn ON cn.oid = c.relnamespace
   WHERE NOT t.tgisinternal
     AND pn.nspname = 'public'
     AND p.proname = 'backup_deleted_record'
     AND cn.nspname = 'public';

  RETURN jsonb_build_object(
    'ok', true,
    'table_count', v_total_protected,
    'newly_attached_count', COALESCE(array_length(v_attached, 1), 0),
    'attached_tables', to_jsonb(v_attached)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.attach_global_delete_trigger_to_all_tables() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.attach_global_delete_trigger_to_all_tables() TO service_role;

SELECT public.attach_global_delete_trigger_to_all_tables();

-- 2F. Auto-attach global_delete_backup_trigger on future CREATE TABLE migrations (privilege-safe)
CREATE OR REPLACE FUNCTION public.handle_ddl_attach_global_delete_trigger()
RETURNS event_trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_cmd record;
BEGIN
  FOR v_cmd IN
    SELECT *
      FROM pg_catalog.pg_event_trigger_ddl_commands()
     WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
       AND schema_name = 'public'
  LOOP
    IF v_cmd.objid IS NOT NULL THEN
      PERFORM public.attach_global_delete_trigger_to_table(v_cmd.objid::regclass);
    END IF;
  END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION public.handle_ddl_attach_global_delete_trigger() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  DROP EVENT TRIGGER IF EXISTS trg_auto_attach_global_delete_trigger;
  CREATE EVENT TRIGGER trg_auto_attach_global_delete_trigger
    ON ddl_command_end
    WHEN TAG IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
    EXECUTE FUNCTION public.handle_ddl_attach_global_delete_trigger();
EXCEPTION
  WHEN insufficient_privilege THEN
    RAISE NOTICE 'Event trigger creation skipped due to managed Postgres privilege limits; run SELECT public.attach_global_delete_trigger_to_all_tables() after creating future tables.';
END $$;

-- 2G. Preserve existing public.restore_deleted_record(p_backup_id BIGINT) untouched!
--     Clean up only unused draft signatures (uuid / text / (text,text)) if ever created,
--     and add non-conflicting public.restore_global_deleted_record(bigint, text).
DROP FUNCTION IF EXISTS public.restore_deleted_record(uuid);
DROP FUNCTION IF EXISTS public.restore_deleted_record(text);
DROP FUNCTION IF EXISTS public.restore_deleted_record(text, text);
DROP FUNCTION IF EXISTS public.restore_global_deleted_record(bigint, text);

CREATE OR REPLACE FUNCTION public.restore_global_deleted_record(
  p_backup_id bigint,
  p_restored_by text DEFAULT 'Chief Administrator'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_rec public.global_deleted_records%ROWTYPE;
  v_schema text;
  v_table text;
  v_pk_where text;
  v_pk_match_count integer := 0;
  v_col_list text;
  v_sql text;
  v_err_detail text;
  v_err_constraint text;
  v_restorer text := COALESCE(NULLIF(trim(p_restored_by), ''), current_user);
BEGIN
  IF p_backup_id IS NULL THEN
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'INVALID_BACKUP_ID',
      'error', 'p_backup_id is required.'
    );
  END IF;

  SELECT *
    INTO v_rec
    FROM public.global_deleted_records
   WHERE id = p_backup_id
   LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'BACKUP_NOT_FOUND',
      'error', format('No backup record found with id %s', p_backup_id)
    );
  END IF;

  IF lower(trim(COALESCE(v_rec.status, 'deleted'))) = 'permanently_deleted' THEN
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'NOT_ELIGIBLE',
      'table_name', v_rec.source_table,
      'record_id', COALESCE(v_rec.record_id::text, v_rec.id::text),
      'error', format('Backup record %s has been permanently purged.', p_backup_id)
    );
  END IF;

  IF lower(trim(COALESCE(v_rec.status, 'deleted'))) = 'restored' THEN
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'ALREADY_RESTORED',
      'table_name', v_rec.source_table,
      'record_id', COALESCE(v_rec.record_id::text, v_rec.id::text),
      'error', format('Backup record %s has already been restored.', p_backup_id)
    );
  END IF;

  v_schema := COALESCE(NULLIF(trim(v_rec.source_schema), ''), 'public');
  v_table := trim(COALESCE(v_rec.source_table, ''));

  IF v_table = '' OR to_regclass(format('%I.%I', v_schema, v_table)) IS NULL THEN
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'MISSING_TABLE',
      'table_name', v_table,
      'record_id', COALESCE(v_rec.record_id::text, v_rec.id::text),
      'error', format('Destination table %s.%s does not exist.', v_schema, v_table)
    );
  END IF;

  -- Composite-safe primary key duplicate check using row_data values
  SELECT string_agg(
           format('%I::text = %L', a.attname, v_rec.row_data ->> a.attname),
           ' AND '
         )
    INTO v_pk_where
    FROM pg_catalog.pg_index i
    JOIN pg_catalog.pg_attribute a
      ON a.attrelid = i.indrelid
     AND a.attnum = ANY(i.indkey)
   WHERE i.indrelid = format('%I.%I', v_schema, v_table)::regclass
     AND i.indisprimary
     AND (v_rec.row_data ? a.attname)
     AND (v_rec.row_data ->> a.attname) IS NOT NULL;

  IF v_pk_where IS NOT NULL AND length(trim(v_pk_where)) > 0 THEN
    EXECUTE format('SELECT count(*) FROM %I.%I WHERE %s', v_schema, v_table, v_pk_where)
      INTO v_pk_match_count;

    IF v_pk_match_count > 0 THEN
      RETURN jsonb_build_object(
        'ok', false,
        'code', 'DUPLICATE_ID',
        'table_name', v_table,
        'record_id', COALESCE(v_rec.record_id::text, v_rec.id::text),
        'error', format('Active record already exists in %s.%s matching primary key.', v_schema, v_table)
      );
    END IF;
  END IF;

  SELECT string_agg(quote_ident(attname), ', ' ORDER BY attnum)
    INTO v_col_list
    FROM pg_catalog.pg_attribute
   WHERE attrelid = format('%I.%I', v_schema, v_table)::regclass
     AND attnum > 0
     AND NOT attisdropped
     AND attgenerated = ''
     AND (v_rec.row_data ? attname);

  IF v_col_list IS NULL OR length(trim(v_col_list)) = 0 THEN
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'INVALID_BACKUP_PAYLOAD',
      'table_name', v_table,
      'record_id', COALESCE(v_rec.record_id::text, v_rec.id::text),
      'error', format('Backup row_data does not match any writable columns in %s.%s.', v_schema, v_table)
    );
  END IF;

  v_sql := format(
    'INSERT INTO %I.%I (%s) SELECT %s FROM pg_catalog.jsonb_populate_record(NULL::%I.%I, $1)',
    v_schema,
    v_table,
    v_col_list,
    v_col_list,
    v_schema,
    v_table
  );

  BEGIN
    EXECUTE v_sql USING v_rec.row_data;
  EXCEPTION
    WHEN foreign_key_violation THEN
      GET STACKED DIAGNOSTICS
        v_err_detail = PG_EXCEPTION_DETAIL,
        v_err_constraint = CONSTRAINT_NAME;
      RETURN jsonb_build_object(
        'ok', false,
        'code', 'MISSING_DEPENDENCY',
        'table_name', v_table,
        'record_id', COALESCE(v_rec.record_id::text, v_rec.id::text),
        'constraint', COALESCE(v_err_constraint, 'fk'),
        'error', format(
          'Cannot restore %s.%s (%s): missing parent dependency (%s: %s)',
          v_schema, v_table, COALESCE(v_rec.record_id::text, ''), COALESCE(v_err_constraint, 'fk'), COALESCE(v_err_detail, SQLERRM)
        )
      );
    WHEN unique_violation THEN
      GET STACKED DIAGNOSTICS
        v_err_detail = PG_EXCEPTION_DETAIL,
        v_err_constraint = CONSTRAINT_NAME;
      RETURN jsonb_build_object(
        'ok', false,
        'code', 'DUPLICATE_UNIQUE',
        'table_name', v_table,
        'record_id', COALESCE(v_rec.record_id::text, v_rec.id::text),
        'constraint', COALESCE(v_err_constraint, 'unique'),
        'error', format(
          'Cannot restore %s.%s (%s): unique constraint conflict (%s: %s)',
          v_schema, v_table, COALESCE(v_rec.record_id::text, ''), COALESCE(v_err_constraint, 'unique'), COALESCE(v_err_detail, SQLERRM)
        )
      );
  END;

  UPDATE public.global_deleted_records
     SET status = 'restored',
         restored_at = now(),
         restored_by = v_restorer
   WHERE id = v_rec.id;

  INSERT INTO public.election_audit_logs (
    id, actor_email, actor_role, action, entity_type, entity_id, status, details
  )
  VALUES (
    'aud-rest-' || md5(v_rec.id::text || ':' || clock_timestamp()::text || ':' || random()::text),
    v_restorer,
    'Chief Administrator',
    'RESTORED_GLOBAL_DELETED_RECORD',
    v_table,
    COALESCE(v_rec.record_id::text, v_rec.id::text),
    'SUCCESS',
    format('Restored backup #%s into %s.%s', v_rec.id, v_schema, v_table)
  );

  RETURN jsonb_build_object(
    'ok', true,
    'success', true,
    'backupId', v_rec.id,
    'table_name', v_table,
    'record_id', COALESCE(v_rec.record_id::text, v_rec.id::text),
    'restoredAt', now(),
    'restoredBy', v_restorer
  );
END;
$$;
REVOKE ALL ON FUNCTION public.restore_global_deleted_record(bigint, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.restore_global_deleted_record(bigint, text) TO service_role;

-- ============================================================================
-- PART 3: CANONICAL AGENT_ID BINDING FOR ID CARDS & MISMATCH INTEGRITY AUDIT
-- ============================================================================

ALTER TABLE public.agent_card_verifications
  ADD COLUMN IF NOT EXISTS agent_id text,
  ADD COLUMN IF NOT EXISTS polling_unit_code text DEFAULT '',
  ADD COLUMN IF NOT EXISTS passport_photo_url text DEFAULT '';

-- 3A. Unambiguous, name-verified backfill of agent_id on agent_card_verifications
--     Pass 1: Exact QR token match to agent_id_cards + verified agent display name match
--     Uses DISTINCT ON (agent_id) so two rows can NEVER bind the same agent_id and cause 23505.
WITH ranked_card_matches AS (
  SELECT DISTINCT ON (c.agent_id)
    v.token AS verif_token,
    c.agent_id,
    c.polling_unit_code,
    c.passport_photo_url
  FROM public.agent_card_verifications v
  JOIN public.agent_id_cards c
    ON v.token = c.qr_verification_token
  JOIN public.polling_unit_agents a
    ON a.id = c.agent_id
  WHERE v.agent_id IS NULL
    AND lower(trim(COALESCE(v.agent_display_name, ''))) = lower(trim(COALESCE(NULLIF(a.full_name, ''), a.agent_name, '')))
    AND NOT EXISTS (
      SELECT 1
        FROM public.agent_card_verifications v_existing
       WHERE v_existing.agent_id = c.agent_id
    )
  ORDER BY c.agent_id, v.updated_at DESC NULLS LAST, v.created_at DESC
)
UPDATE public.agent_card_verifications v
   SET agent_id = m.agent_id,
       polling_unit_code = COALESCE(NULLIF(v.polling_unit_code, ''), m.polling_unit_code, ''),
       passport_photo_url = COALESCE(NULLIF(v.passport_photo_url, ''), m.passport_photo_url, '')
  FROM ranked_card_matches m
 WHERE v.token = m.verif_token
   AND v.agent_id IS NULL;

--     Pass 2: Fallback exact token match directly against polling_unit_agents.unique_token (with name check)
WITH ranked_agent_matches AS (
  SELECT DISTINCT ON (a.id)
    v.token AS verif_token,
    a.id AS agent_id,
    a.polling_unit_code,
    a.passport_photo_url
  FROM public.agent_card_verifications v
  JOIN public.polling_unit_agents a
    ON v.token = a.unique_token
  WHERE v.agent_id IS NULL
    AND lower(trim(COALESCE(v.agent_display_name, ''))) = lower(trim(COALESCE(NULLIF(a.full_name, ''), a.agent_name, '')))
    AND NOT EXISTS (
      SELECT 1
        FROM public.agent_card_verifications v_existing
       WHERE v_existing.agent_id = a.id
    )
  ORDER BY a.id, v.updated_at DESC NULLS LAST, v.created_at DESC
)
UPDATE public.agent_card_verifications v
   SET agent_id = m.agent_id,
       polling_unit_code = COALESCE(NULLIF(v.polling_unit_code, ''), m.polling_unit_code, ''),
       passport_photo_url = COALESCE(NULLIF(v.passport_photo_url, ''), m.passport_photo_url, '')
  FROM ranked_agent_matches m
 WHERE v.token = m.verif_token
   AND v.agent_id IS NULL;

-- 3B. Verify zero duplicate non-null agent_id bindings before applying FK & UNIQUE index
DO $$
DECLARE
  v_dup_count integer := 0;
BEGIN
  SELECT count(*)
    INTO v_dup_count
    FROM (
      SELECT agent_id
        FROM public.agent_card_verifications
       WHERE agent_id IS NOT NULL
       GROUP BY agent_id
      HAVING count(*) > 1
    ) dups;

  IF v_dup_count > 0 THEN
    RAISE EXCEPTION
      'Aborting migration 0017: % duplicate non-null agent_id values exist in public.agent_card_verifications.',
      v_dup_count;
  END IF;
END $$;

ALTER TABLE public.agent_card_verifications
  DROP CONSTRAINT IF EXISTS agent_card_verifications_agent_id_fkey;

ALTER TABLE public.agent_card_verifications
  ADD CONSTRAINT agent_card_verifications_agent_id_fkey
  FOREIGN KEY (agent_id)
  REFERENCES public.polling_unit_agents(id)
  ON DELETE CASCADE;

CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_card_verifications_agent_id_uq
  ON public.agent_card_verifications (agent_id)
  WHERE agent_id IS NOT NULL;

-- 3C. Read-only Integrity Audit Function for agent_id_cards & agent_card_verifications
CREATE OR REPLACE FUNCTION public.audit_agent_id_card_mismatches()
RETURNS TABLE (
  source_table text,
  card_or_token_id text,
  linked_agent_id text,
  card_full_name text,
  agent_full_name text,
  card_pu_code text,
  expected_pu_code text,
  mismatch_reason text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT
    'agent_id_cards'::text AS source_table,
    c.id AS card_or_token_id,
    c.agent_id AS linked_agent_id,
    c.full_name AS card_full_name,
    COALESCE(NULLIF(a.full_name, ''), a.agent_name, '') AS agent_full_name,
    COALESCE(c.polling_unit_code, '') AS card_pu_code,
    COALESCE(pu.code, a.polling_unit_code, '') AS expected_pu_code,
    CASE
      WHEN a.id IS NULL THEN 'ORPHANED_CARD_MISSING_AGENT'
      WHEN lower(trim(c.full_name)) <> lower(trim(COALESCE(NULLIF(a.full_name, ''), a.agent_name, ''))) THEN 'NAME_MISMATCH'
      WHEN c.qr_verification_token <> COALESCE(a.unique_token, '') THEN 'TOKEN_MISMATCH'
      WHEN COALESCE(NULLIF(trim(a.id_card_number), ''), '') <> ''
           AND c.card_number <> a.id_card_number THEN 'CARD_NUMBER_MISMATCH'
      WHEN COALESCE(pu.code, a.polling_unit_code, '') <> ''
           AND COALESCE(c.polling_unit_code, '') <> COALESCE(pu.code, a.polling_unit_code, '') THEN 'POLLING_UNIT_CODE_MISMATCH'
      WHEN COALESCE(pu.name, a.polling_unit_name, '') <> ''
           AND lower(trim(COALESCE(c.polling_unit_name, ''))) <> lower(trim(COALESCE(pu.name, a.polling_unit_name, ''))) THEN 'POLLING_UNIT_NAME_MISMATCH'
      WHEN COALESCE(pu.ward_name, a.ward, '') <> ''
           AND lower(trim(COALESCE(c.ward, ''))) <> lower(trim(COALESCE(pu.ward_name, a.ward, ''))) THEN 'WARD_MISMATCH'
      ELSE 'LOCATION_OR_METADATA_DRIFT'
    END AS mismatch_reason
  FROM public.agent_id_cards c
  LEFT JOIN public.polling_unit_agents a ON a.id = c.agent_id
  LEFT JOIN LATERAL (
    SELECT p.code, p.name, p.ward_name, p.lga_name
      FROM public.agent_assignments asg
      JOIN public.polling_units p ON p.id = asg.polling_unit_id
     WHERE asg.agent_id = c.agent_id AND asg.status = 'ACTIVE'
     ORDER BY asg.updated_at DESC NULLS LAST, asg.created_at DESC
     LIMIT 1
  ) pu ON true
  WHERE a.id IS NULL
     OR lower(trim(c.full_name)) <> lower(trim(COALESCE(NULLIF(a.full_name, ''), a.agent_name, '')))
     OR c.qr_verification_token <> COALESCE(a.unique_token, '')
     OR (COALESCE(NULLIF(trim(a.id_card_number), ''), '') <> '' AND c.card_number <> a.id_card_number)
     OR (COALESCE(pu.code, a.polling_unit_code, '') <> '' AND COALESCE(c.polling_unit_code, '') <> COALESCE(pu.code, a.polling_unit_code, ''))
     OR (COALESCE(pu.name, a.polling_unit_name, '') <> '' AND lower(trim(COALESCE(c.polling_unit_name, ''))) <> lower(trim(COALESCE(pu.name, a.polling_unit_name, ''))))
     OR (COALESCE(pu.ward_name, a.ward, '') <> '' AND lower(trim(COALESCE(c.ward, ''))) <> lower(trim(COALESCE(pu.ward_name, a.ward, ''))))

  UNION ALL

  SELECT
    'agent_card_verifications'::text AS source_table,
    v.token AS card_or_token_id,
    v.agent_id AS linked_agent_id,
    v.agent_display_name AS card_full_name,
    COALESCE(NULLIF(a.full_name, ''), a.agent_name, '') AS agent_full_name,
    COALESCE(v.polling_unit_code, '') AS card_pu_code,
    COALESCE(pu.code, a.polling_unit_code, '') AS expected_pu_code,
    CASE
      WHEN v.agent_id IS NULL THEN 'MISSING_AGENT_ID_BINDING'
      WHEN a.id IS NULL THEN 'ORPHANED_VERIFICATION_ROW'
      WHEN lower(trim(v.agent_display_name)) <> lower(trim(COALESCE(NULLIF(a.full_name, ''), a.agent_name, ''))) THEN 'NAME_MISMATCH'
      WHEN c.id IS NOT NULL AND (v.card_number <> c.card_number OR v.token <> c.qr_verification_token) THEN 'VERIFICATION_CARD_DRIFT'
      WHEN COALESCE(pu.code, a.polling_unit_code, '') <> ''
           AND COALESCE(v.polling_unit_code, '') <> COALESCE(pu.code, a.polling_unit_code, '') THEN 'POLLING_UNIT_CODE_MISMATCH'
      ELSE 'CARD_OR_PU_MISMATCH'
    END AS mismatch_reason
  FROM public.agent_card_verifications v
  LEFT JOIN public.polling_unit_agents a ON a.id = v.agent_id
  LEFT JOIN public.agent_id_cards c ON c.agent_id = v.agent_id
  LEFT JOIN LATERAL (
    SELECT p.code, p.name
      FROM public.agent_assignments asg
      JOIN public.polling_units p ON p.id = asg.polling_unit_id
     WHERE asg.agent_id = v.agent_id AND asg.status = 'ACTIVE'
     ORDER BY asg.updated_at DESC NULLS LAST, asg.created_at DESC
     LIMIT 1
  ) pu ON true
  WHERE v.agent_id IS NULL
     OR a.id IS NULL
     OR lower(trim(v.agent_display_name)) <> lower(trim(COALESCE(NULLIF(a.full_name, ''), a.agent_name, '')))
     OR (c.id IS NOT NULL AND (v.card_number <> c.card_number OR v.token <> c.qr_verification_token))
     OR (COALESCE(pu.code, a.polling_unit_code, '') <> '' AND COALESCE(v.polling_unit_code, '') <> COALESCE(pu.code, a.polling_unit_code, ''));
$$;
REVOKE ALL ON FUNCTION public.audit_agent_id_card_mismatches() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.audit_agent_id_card_mismatches() TO service_role;

-- 3D. Non-destructively record migration audit summary (including any existing ID-card mismatches)
DO $$
DECLARE
  v_mismatch_count integer := 0;
  v_unmatched_verif integer := 0;
BEGIN
  SELECT count(*) INTO v_mismatch_count FROM public.audit_agent_id_card_mismatches();
  SELECT count(*) INTO v_unmatched_verif FROM public.agent_card_verifications WHERE agent_id IS NULL;

  INSERT INTO public.election_audit_logs (
    id, actor_email, actor_role, action, entity_type, entity_id, status, details
  )
  VALUES (
    'aud-m0017-audit-' || md5(clock_timestamp()::text || ':' || random()::text),
    'system-migration-0017@danmajeyabo.gov.ng',
    'Chief Administrator',
    'MIGRATION_0017_ID_CARD_INTEGRITY_AUDIT',
    'agent_id_card_audit',
    'migration_0017',
    CASE WHEN (v_mismatch_count + v_unmatched_verif) > 0 THEN 'WARNING' ELSE 'SUCCESS' END,
    format(
      'Migration 0017 completed non-destructive audit: total_mismatches=%s, unbound_verifications=%s.',
      v_mismatch_count,
      v_unmatched_verif
    )
  )
  ON CONFLICT (id) DO NOTHING;
END $$;

COMMIT;

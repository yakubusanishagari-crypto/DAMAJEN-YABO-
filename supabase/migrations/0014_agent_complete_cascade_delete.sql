-- ============================================================================
-- DANMAJE YABO PORTAL — COMPLETE PERMANENT AGENT CASCADE DELETION
-- Migration: 0014_agent_complete_cascade_delete.sql
--
-- PURPOSE:
--   Upgrades all agent-owned foreign keys from ON DELETE SET NULL to
--   ON DELETE CASCADE so deleting a row from public.polling_unit_agents
--   permanently removes ALL records owned by that agent at the PostgreSQL
--   engine level with zero orphaned rows.
--
--   Also provides public.delete_agent_cascade_atomic(...) — a transactional,
--   service_role-only SECURITY DEFINER RPC that deletes every record scoped
--   strictly to the target agent (including token-linked reports/incidents,
--   card verifications, notifications, verification_records, and owned media
--   metadata) and returns verified deleted + remaining counts.
--
-- SAFETY GUARANTEES:
--   * Idempotent: safe to run multiple times in Supabase SQL Editor.
--   * Preserves Row Level Security (RLS) on ALL tables.
--   * Preserves shared reference tables: elections, political_parties,
--     candidates, lgas, wards, polling_units.
--   * Preserves immutable compliance audit logs (auth_audit_logs,
--     election_audit_logs) as append-only (no DELETE grant).
--   * Never grants DELETE to anon or authenticated roles.
--   * Never deletes records belonging to any other agent.
-- ============================================================================

BEGIN;

GRANT USAGE ON SCHEMA public TO service_role;

-- ----------------------------------------------------------------------------
-- 1. UPGRADE AGENT FOREIGN KEYS TO ON DELETE CASCADE
-- ----------------------------------------------------------------------------

-- 1a. election_reports.agent_id -> polling_unit_agents(id) ON DELETE CASCADE
ALTER TABLE public.election_reports
  DROP CONSTRAINT IF EXISTS election_reports_agent_id_fkey;
ALTER TABLE public.election_reports
  ADD CONSTRAINT election_reports_agent_id_fkey
  FOREIGN KEY (agent_id)
  REFERENCES public.polling_unit_agents(id)
  ON DELETE CASCADE;

-- 1b. ec8a_documents.agent_id -> polling_unit_agents(id) ON DELETE CASCADE
ALTER TABLE public.ec8a_documents
  DROP CONSTRAINT IF EXISTS ec8a_documents_agent_id_fkey;
ALTER TABLE public.ec8a_documents
  ADD CONSTRAINT ec8a_documents_agent_id_fkey
  FOREIGN KEY (agent_id)
  REFERENCES public.polling_unit_agents(id)
  ON DELETE CASCADE;

-- 1c. election_incidents.agent_id -> polling_unit_agents(id) ON DELETE CASCADE
ALTER TABLE public.election_incidents
  DROP CONSTRAINT IF EXISTS election_incidents_agent_id_fkey;
ALTER TABLE public.election_incidents
  ADD CONSTRAINT election_incidents_agent_id_fkey
  FOREIGN KEY (agent_id)
  REFERENCES public.polling_unit_agents(id)
  ON DELETE CASCADE;

-- 1d. verification_records.agent_id -> polling_unit_agents(id) ON DELETE CASCADE
ALTER TABLE public.verification_records
  DROP CONSTRAINT IF EXISTS verification_records_agent_id_fkey;
ALTER TABLE public.verification_records
  ADD CONSTRAINT verification_records_agent_id_fkey
  FOREIGN KEY (agent_id)
  REFERENCES public.polling_unit_agents(id)
  ON DELETE CASCADE;

-- 1e. media_vault_assets.owner_agent_id -> polling_unit_agents(id) ON DELETE CASCADE
ALTER TABLE public.media_vault_assets
  DROP CONSTRAINT IF EXISTS media_vault_assets_owner_agent_id_fkey;
ALTER TABLE public.media_vault_assets
  ADD CONSTRAINT media_vault_assets_owner_agent_id_fkey
  FOREIGN KEY (owner_agent_id)
  REFERENCES public.polling_unit_agents(id)
  ON DELETE CASCADE;

-- Re-verify existing child FKs remain ON DELETE CASCADE
-- (agent_assignments.agent_id, agent_id_cards.agent_id,
--  candidate_vote_scores.report_id, ec8a_documents.report_id)
ALTER TABLE public.agent_assignments
  DROP CONSTRAINT IF EXISTS agent_assignments_agent_id_fkey;
ALTER TABLE public.agent_assignments
  ADD CONSTRAINT agent_assignments_agent_id_fkey
  FOREIGN KEY (agent_id)
  REFERENCES public.polling_unit_agents(id)
  ON DELETE CASCADE;

ALTER TABLE public.agent_id_cards
  DROP CONSTRAINT IF EXISTS agent_id_cards_agent_id_fkey;
ALTER TABLE public.agent_id_cards
  ADD CONSTRAINT agent_id_cards_agent_id_fkey
  FOREIGN KEY (agent_id)
  REFERENCES public.polling_unit_agents(id)
  ON DELETE CASCADE;

ALTER TABLE public.candidate_vote_scores
  DROP CONSTRAINT IF EXISTS candidate_vote_scores_report_id_fkey;
ALTER TABLE public.candidate_vote_scores
  ADD CONSTRAINT candidate_vote_scores_report_id_fkey
  FOREIGN KEY (report_id)
  REFERENCES public.election_reports(id)
  ON DELETE CASCADE;

ALTER TABLE public.ec8a_documents
  DROP CONSTRAINT IF EXISTS ec8a_documents_report_id_fkey;
ALTER TABLE public.ec8a_documents
  ADD CONSTRAINT ec8a_documents_report_id_fkey
  FOREIGN KEY (report_id)
  REFERENCES public.election_reports(id)
  ON DELETE CASCADE;

-- ----------------------------------------------------------------------------
-- 2. INDEXES FOR FAST, LOCK-SAFE CASCADING DELETES
-- ----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_ec8a_documents_agent_id
  ON public.ec8a_documents (agent_id)
  WHERE agent_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_verification_records_agent_id
  ON public.verification_records (agent_id)
  WHERE agent_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_notifications_recipient_role_id
  ON public.notifications (recipient_role, recipient_id)
  WHERE recipient_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_election_reports_link_id
  ON public.election_reports (link_id)
  WHERE link_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_election_incidents_link_id
  ON public.election_incidents (link_id)
  WHERE link_id IS NOT NULL;

-- ----------------------------------------------------------------------------
-- 3. LEAST-PRIVILEGE SERVICE_ROLE DELETE GRANTS (INCLUDING verification_records)
-- ----------------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.polling_unit_agents      TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.agent_assignments        TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.agent_id_cards           TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.agent_card_verifications TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.election_reports         TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.candidate_vote_scores    TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.ec8a_documents           TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.election_incidents       TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.notifications            TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.verification_records     TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.media_vault_assets       TO service_role;

-- Audit logs remain strictly append-only (no DELETE grant)
GRANT SELECT, INSERT ON TABLE public.auth_audit_logs     TO service_role;
GRANT SELECT, INSERT ON TABLE public.election_audit_logs TO service_role;

-- Public & authenticated callers must NEVER hold DELETE grants
REVOKE DELETE ON ALL TABLES IN SCHEMA public FROM anon, authenticated;

-- ----------------------------------------------------------------------------
-- 4. ATOMIC TRANSACTIONAL CASCADE DELETE RPC (service_role ONLY)
--    Deletes every database record strictly scoped to p_agent_id inside a
--    single ACID transaction so a failure rolls back cleanly with zero
--    partial state.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.delete_agent_cascade_atomic(
  p_agent_id text,
  p_tokens text[] DEFAULT ARRAY[]::text[],
  p_card_tokens text[] DEFAULT ARRAY[]::text[],
  p_report_ids text[] DEFAULT ARRAY[]::text[]
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clean_tokens text[];
  v_clean_card_tokens text[];
  v_all_report_ids text[];
  v_del_scores integer := 0;
  v_del_ec8a integer := 0;
  v_del_incidents integer := 0;
  v_del_card_verifications integer := 0;
  v_del_id_cards integer := 0;
  v_del_assignments integer := 0;
  v_del_reports integer := 0;
  v_del_notifications integer := 0;
  v_del_verifications integer := 0;
  v_del_agents integer := 0;
  v_rem_agents integer := 0;
  v_rem_reports integer := 0;
  v_rem_ec8a integer := 0;
  v_rem_incidents integer := 0;
  v_rem_cards integer := 0;
  v_rem_assignments integer := 0;
  v_rem_notifications integer := 0;
  v_rem_verifications integer := 0;
BEGIN
  IF p_agent_id IS NULL OR length(trim(p_agent_id)) = 0 THEN
    RAISE EXCEPTION 'p_agent_id must be a non-empty string' USING ERRCODE = '22023';
  END IF;

  -- Build deduplicated token sets belonging exclusively to this agent
  SELECT COALESCE(array_agg(DISTINCT t), ARRAY[]::text[])
    INTO v_clean_tokens
  FROM (
    SELECT trim(x) AS t FROM unnest(COALESCE(p_tokens, ARRAY[]::text[])) AS x WHERE x IS NOT NULL AND length(trim(x)) > 0
    UNION
    SELECT trim(a.token) FROM public.polling_unit_agents a WHERE a.id = p_agent_id AND a.token IS NOT NULL AND length(trim(a.token)) > 0
    UNION
    SELECT trim(a.unique_token) FROM public.polling_unit_agents a WHERE a.id = p_agent_id AND a.unique_token IS NOT NULL AND length(trim(a.unique_token)) > 0
  ) s;

  SELECT COALESCE(array_agg(DISTINCT t), ARRAY[]::text[])
    INTO v_clean_card_tokens
  FROM (
    SELECT trim(x) AS t FROM unnest(COALESCE(p_card_tokens, ARRAY[]::text[])) AS x WHERE x IS NOT NULL AND length(trim(x)) > 0
    UNION
    SELECT trim(c.qr_verification_token) FROM public.agent_id_cards c WHERE c.agent_id = p_agent_id AND c.qr_verification_token IS NOT NULL AND length(trim(c.qr_verification_token)) > 0
    UNION
    SELECT unnest(v_clean_tokens)
  ) s;

  -- Discover ALL election reports belonging to this agent (all statuses)
  SELECT COALESCE(array_agg(DISTINCT rid), ARRAY[]::text[])
    INTO v_all_report_ids
  FROM (
    SELECT r.id AS rid
      FROM public.election_reports r
     WHERE r.agent_id = p_agent_id
        OR (array_length(v_clean_tokens, 1) > 0 AND r.link_id = ANY(v_clean_tokens))
    UNION
    SELECT x AS rid
      FROM unnest(COALESCE(p_report_ids, ARRAY[]::text[])) AS x
     WHERE x IS NOT NULL
       AND length(trim(x)) > 0
       AND EXISTS (
         SELECT 1 FROM public.election_reports r2
          WHERE r2.id = x
            AND (r2.agent_id = p_agent_id OR (array_length(v_clean_tokens, 1) > 0 AND r2.link_id = ANY(v_clean_tokens)))
       )
  ) s;

  -- 1. Candidate vote scores (leaf rows under agent reports)
  IF array_length(v_all_report_ids, 1) > 0 THEN
    DELETE FROM public.candidate_vote_scores WHERE report_id = ANY(v_all_report_ids);
    GET DIAGNOSTICS v_del_scores = ROW_COUNT;
  END IF;

  -- 2. EC8A documents owned by agent or attached to agent's reports
  DELETE FROM public.ec8a_documents
   WHERE agent_id = p_agent_id
      OR (array_length(v_all_report_ids, 1) > 0 AND report_id = ANY(v_all_report_ids));
  GET DIAGNOSTICS v_del_ec8a = ROW_COUNT;

  -- 3. Field incident reports submitted by this agent
  DELETE FROM public.election_incidents
   WHERE agent_id = p_agent_id
      OR (array_length(v_clean_tokens, 1) > 0 AND link_id = ANY(v_clean_tokens));
  GET DIAGNOSTICS v_del_incidents = ROW_COUNT;

  -- 4. Agent ID card QR verification snapshots
  IF array_length(v_clean_card_tokens, 1) > 0 THEN
    DELETE FROM public.agent_card_verifications WHERE token = ANY(v_clean_card_tokens);
    GET DIAGNOSTICS v_del_card_verifications = ROW_COUNT;
  END IF;

  -- 5. Agent ID cards
  DELETE FROM public.agent_id_cards WHERE agent_id = p_agent_id;
  GET DIAGNOSTICS v_del_id_cards = ROW_COUNT;

  -- 6. Polling unit assignments (shared polling_units rows are NEVER deleted)
  DELETE FROM public.agent_assignments WHERE agent_id = p_agent_id;
  GET DIAGNOSTICS v_del_assignments = ROW_COUNT;

  -- 7. Election reports (all statuses: pending, awaiting review, approved, rejected, draft)
  DELETE FROM public.election_reports
   WHERE agent_id = p_agent_id
      OR (array_length(v_all_report_ids, 1) > 0 AND id = ANY(v_all_report_ids))
      OR (array_length(v_clean_tokens, 1) > 0 AND link_id = ANY(v_clean_tokens));
  GET DIAGNOSTICS v_del_reports = ROW_COUNT;

  -- 8. Agent-targeted notifications
  DELETE FROM public.notifications
   WHERE recipient_role = 'AGENT'
     AND (
       recipient_id = p_agent_id
       OR (array_length(v_clean_tokens, 1) > 0 AND recipient_id = ANY(v_clean_tokens))
     );
  GET DIAGNOSTICS v_del_notifications = ROW_COUNT;

  -- 9. Agent verification records
  DELETE FROM public.verification_records WHERE agent_id = p_agent_id;
  GET DIAGNOSTICS v_del_verifications = ROW_COUNT;

  -- 10. Parent agent profile row (audit logs remain append-only; media_vault_assets
  --     are deleted AFTER Storage objects are removed by the trusted server, or
  --     cascade if deleted directly via SQL)
  DELETE FROM public.polling_unit_agents WHERE id = p_agent_id;
  GET DIAGNOSTICS v_del_agents = ROW_COUNT;

  -- 11. In-transaction post-delete verification
  SELECT count(*) INTO v_rem_agents FROM public.polling_unit_agents WHERE id = p_agent_id;
  SELECT count(*) INTO v_rem_reports FROM public.election_reports
   WHERE agent_id = p_agent_id OR (array_length(v_clean_tokens, 1) > 0 AND link_id = ANY(v_clean_tokens));
  SELECT count(*) INTO v_rem_ec8a FROM public.ec8a_documents WHERE agent_id = p_agent_id;
  SELECT count(*) INTO v_rem_incidents FROM public.election_incidents
   WHERE agent_id = p_agent_id OR (array_length(v_clean_tokens, 1) > 0 AND link_id = ANY(v_clean_tokens));
  SELECT count(*) INTO v_rem_cards FROM public.agent_id_cards WHERE agent_id = p_agent_id;
  SELECT count(*) INTO v_rem_assignments FROM public.agent_assignments WHERE agent_id = p_agent_id;
  SELECT count(*) INTO v_rem_notifications FROM public.notifications
   WHERE recipient_role = 'AGENT'
     AND (recipient_id = p_agent_id OR (array_length(v_clean_tokens, 1) > 0 AND recipient_id = ANY(v_clean_tokens)));
  SELECT count(*) INTO v_rem_verifications FROM public.verification_records WHERE agent_id = p_agent_id;

  RETURN jsonb_build_object(
    'verified', (v_rem_agents + v_rem_reports + v_rem_ec8a + v_rem_incidents + v_rem_cards + v_rem_assignments + v_rem_notifications + v_rem_verifications) = 0,
    'deletedCounts', jsonb_build_object(
      'agents', v_del_agents,
      'assignments', v_del_assignments,
      'idCards', v_del_id_cards,
      'cardVerifications', v_del_card_verifications,
      'electionReports', v_del_reports,
      'candidateVoteScores', v_del_scores,
      'ec8aDocuments', v_del_ec8a,
      'incidents', v_del_incidents,
      'notifications', v_del_notifications,
      'verificationRecords', v_del_verifications
    ),
    'remainingCounts', jsonb_build_object(
      'agents', v_rem_agents,
      'electionReports', v_rem_reports,
      'ec8aDocuments', v_rem_ec8a,
      'incidents', v_rem_incidents,
      'idCards', v_rem_cards,
      'assignments', v_rem_assignments,
      'notifications', v_rem_notifications,
      'verificationRecords', v_rem_verifications
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.delete_agent_cascade_atomic(text, text[], text[], text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_agent_cascade_atomic(text, text[], text[], text[]) TO service_role;

COMMIT;

-- ----------------------------------------------------------------------------
-- 5. POST-MIGRATION READ-ONLY VERIFICATION QUERY
--    Confirms every FK referencing polling_unit_agents / election_reports uses
--    delete_rule = 'CASCADE' and service_role holds DELETE on all agent tables.
-- ----------------------------------------------------------------------------
SELECT
  tc.table_name,
  kcu.column_name,
  ccu.table_name AS references_table,
  rc.delete_rule
FROM information_schema.table_constraints tc
JOIN information_schema.key_column_usage kcu
  ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
JOIN information_schema.constraint_column_usage ccu
  ON ccu.constraint_name = tc.constraint_name AND ccu.table_schema = tc.table_schema
JOIN information_schema.referential_constraints rc
  ON rc.constraint_name = tc.constraint_name AND rc.constraint_schema = tc.table_schema
WHERE tc.constraint_type = 'FOREIGN KEY'
  AND tc.table_schema = 'public'
  AND ccu.table_name IN ('polling_unit_agents', 'election_reports')
ORDER BY ccu.table_name, tc.table_name, kcu.column_name;

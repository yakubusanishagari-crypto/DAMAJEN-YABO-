-- ============================================================================
-- MIGRATION 0014: COMPLETE AGENT ACCOUNT CASCADE DELETION & ORPHAN CLEANUP
-- Danmaje Yabo Election Reporting Portal
--
-- Fixes & Guarantees:
--  1. Uses EXACT schema column names verified against 0001_portal_and_election_schema.sql:
--       - public.polling_unit_agents.unique_token (no `token` column)
--       - public.election_reports.link_token      (no `link_id` column)
--       - public.election_incidents.agent_id      (no `link_id` / `link_token` column)
--  2. Upgrades every agent-owned foreign key from ON DELETE SET NULL to ON DELETE CASCADE:
--       - election_reports.agent_id       -> polling_unit_agents(id) ON DELETE CASCADE
--       - ec8a_documents.agent_id         -> polling_unit_agents(id) ON DELETE CASCADE
--       - election_incidents.agent_id     -> polling_unit_agents(id) ON DELETE CASCADE
--       - verification_records.agent_id   -> polling_unit_agents(id) ON DELETE CASCADE
--       - media_vault_assets.owner_agent_id -> polling_unit_agents(id) ON DELETE CASCADE
--     Re-asserts existing CASCADE FKs:
--       - agent_assignments.agent_id, agent_id_cards.agent_id
--       - candidate_vote_scores.report_id, ec8a_documents.report_id
--  3. Cleans up ALREADY-ORPHANED records left behind by agents deleted BEFORE this migration
--     (where agent_id IS NULL and link_token does NOT match any surviving agent), while
--     strictly preserving every active agent's reports and all shared reference tables.
--  4. Grants DELETE to service_role ONLY on agent operational tables (keeps audit logs
--     append-only and revokes DELETE from anon / authenticated).
--  5. Provides public.delete_agent_cascade_atomic() for single-transaction server cleanup.
--
-- SAFE TO RUN MULTIPLE TIMES (IDEMPOTENT).
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. BACKFILL link_token-MATCHED agent_id WHERE AGENT STILL EXISTS
--    (ensures no active agent's report ever gets treated as orphaned)
-- ----------------------------------------------------------------------------
UPDATE public.election_reports r
   SET agent_id = a.id
  FROM public.polling_unit_agents a
 WHERE r.agent_id IS NULL
   AND r.link_token IS NOT NULL
   AND length(trim(r.link_token)) > 0
   AND (
     r.link_token = a.id
     OR (
       a.unique_token IS NOT NULL
       AND length(trim(a.unique_token)) > 0
       AND lower(r.link_token) = lower(a.unique_token)
     )
   );

-- ----------------------------------------------------------------------------
-- 2. ONE-TIME CLEANUP OF ALREADY-ORPHANED RECORDS FROM PREVIOUSLY DELETED AGENTS
--    Strictly deletes ONLY rows with agent_id IS NULL whose ownership link
--    matches NO existing row in public.polling_unit_agents.
-- ----------------------------------------------------------------------------
WITH orphaned_reports AS (
  SELECT r.id
    FROM public.election_reports r
   WHERE r.agent_id IS NULL
     AND NOT EXISTS (
       SELECT 1
         FROM public.polling_unit_agents a
        WHERE (
          r.link_token IS NOT NULL
          AND length(trim(r.link_token)) > 0
          AND (
            a.id = r.link_token
            OR (
              a.unique_token IS NOT NULL
              AND length(trim(a.unique_token)) > 0
              AND lower(a.unique_token) = lower(r.link_token)
            )
          )
        )
     )
)
DELETE FROM public.verification_records v
 WHERE v.target_type = 'ELECTION_REPORT'
   AND v.target_id IN (SELECT id FROM orphaned_reports);

WITH orphaned_reports AS (
  SELECT r.id
    FROM public.election_reports r
   WHERE r.agent_id IS NULL
     AND NOT EXISTS (
       SELECT 1
         FROM public.polling_unit_agents a
        WHERE (
          r.link_token IS NOT NULL
          AND length(trim(r.link_token)) > 0
          AND (
            a.id = r.link_token
            OR (
              a.unique_token IS NOT NULL
              AND length(trim(a.unique_token)) > 0
              AND lower(a.unique_token) = lower(r.link_token)
            )
          )
        )
     )
),
orphaned_ec8a AS (
  SELECT d.id
    FROM public.ec8a_documents d
   WHERE d.report_id IN (SELECT id FROM orphaned_reports)
      OR (d.agent_id IS NULL AND NOT EXISTS (SELECT 1 FROM public.election_reports r WHERE r.id = d.report_id))
)
DELETE FROM public.verification_records v
 WHERE v.target_type = 'EC8A_DOCUMENT'
   AND v.target_id IN (SELECT id FROM orphaned_ec8a);

-- Delete orphaned election_reports (cascades candidate_vote_scores & ec8a_documents)
DELETE FROM public.election_reports r
 WHERE r.agent_id IS NULL
   AND NOT EXISTS (
     SELECT 1
       FROM public.polling_unit_agents a
      WHERE (
        r.link_token IS NOT NULL
        AND length(trim(r.link_token)) > 0
        AND (
          a.id = r.link_token
          OR (
            a.unique_token IS NOT NULL
            AND length(trim(a.unique_token)) > 0
            AND lower(a.unique_token) = lower(r.link_token)
          )
        )
      )
   );

-- Delete orphaned EC8A documents whose agent AND parent report are gone
DELETE FROM public.ec8a_documents d
 WHERE d.agent_id IS NULL
   AND NOT EXISTS (SELECT 1 FROM public.election_reports r WHERE r.id = d.report_id);

-- Delete orphaned agent incidents left behind with agent_id IS NULL
DELETE FROM public.verification_records v
 WHERE v.target_type = 'INCIDENT'
   AND v.target_id IN (SELECT id FROM public.election_incidents WHERE agent_id IS NULL);

DELETE FROM public.election_incidents
 WHERE agent_id IS NULL;

-- Delete orphaned verification records with agent_id IS NULL whose target no longer exists
DELETE FROM public.verification_records v
 WHERE v.agent_id IS NULL
   AND (
     (v.target_type = 'AGENT' AND NOT EXISTS (SELECT 1 FROM public.polling_unit_agents a WHERE a.id = v.target_id))
     OR (v.target_type = 'ID_CARD' AND NOT EXISTS (SELECT 1 FROM public.agent_id_cards c WHERE c.id = v.target_id))
     OR (v.target_type = 'ELECTION_REPORT' AND NOT EXISTS (SELECT 1 FROM public.election_reports r WHERE r.id = v.target_id))
     OR (v.target_type = 'EC8A_DOCUMENT' AND NOT EXISTS (SELECT 1 FROM public.ec8a_documents d WHERE d.id = v.target_id))
     OR (v.target_type = 'INCIDENT' AND NOT EXISTS (SELECT 1 FROM public.election_incidents i WHERE i.id = v.target_id))
   );

-- Clean orphaned agent-targeted notifications whose recipient no longer exists
DELETE FROM public.notifications n
 WHERE n.recipient_role = 'AGENT'
   AND NOT EXISTS (
     SELECT 1
       FROM public.polling_unit_agents a
      WHERE (
        n.recipient_id IS NOT NULL
        AND length(trim(n.recipient_id)) > 0
        AND (
          a.id = n.recipient_id
          OR (
            a.unique_token IS NOT NULL
            AND length(trim(a.unique_token)) > 0
            AND lower(a.unique_token) = lower(n.recipient_id)
          )
        )
      )
   );

-- ----------------------------------------------------------------------------
-- 3. UPGRADE AGENT-OWNED FOREIGN KEYS TO ON DELETE CASCADE
-- ----------------------------------------------------------------------------
ALTER TABLE public.election_reports
  DROP CONSTRAINT IF EXISTS election_reports_agent_id_fkey;
ALTER TABLE public.election_reports
  ADD CONSTRAINT election_reports_agent_id_fkey
  FOREIGN KEY (agent_id)
  REFERENCES public.polling_unit_agents(id)
  ON DELETE CASCADE;

ALTER TABLE public.ec8a_documents
  DROP CONSTRAINT IF EXISTS ec8a_documents_agent_id_fkey;
ALTER TABLE public.ec8a_documents
  ADD CONSTRAINT ec8a_documents_agent_id_fkey
  FOREIGN KEY (agent_id)
  REFERENCES public.polling_unit_agents(id)
  ON DELETE CASCADE;

ALTER TABLE public.election_incidents
  DROP CONSTRAINT IF EXISTS election_incidents_agent_id_fkey;
ALTER TABLE public.election_incidents
  ADD CONSTRAINT election_incidents_agent_id_fkey
  FOREIGN KEY (agent_id)
  REFERENCES public.polling_unit_agents(id)
  ON DELETE CASCADE;

ALTER TABLE public.verification_records
  DROP CONSTRAINT IF EXISTS verification_records_agent_id_fkey;
ALTER TABLE public.verification_records
  ADD CONSTRAINT verification_records_agent_id_fkey
  FOREIGN KEY (agent_id)
  REFERENCES public.polling_unit_agents(id)
  ON DELETE CASCADE;

ALTER TABLE public.media_vault_assets
  DROP CONSTRAINT IF EXISTS media_vault_assets_owner_agent_id_fkey;
ALTER TABLE public.media_vault_assets
  ADD CONSTRAINT media_vault_assets_owner_agent_id_fkey
  FOREIGN KEY (owner_agent_id)
  REFERENCES public.polling_unit_agents(id)
  ON DELETE CASCADE;

-- Re-assert existing CASCADE FKs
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
-- 4. INDEXES FOR FAST, LOCK-SAFE CASCADING DELETES (REAL COLUMNS ONLY)
-- ----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_election_reports_link_token
  ON public.election_reports (link_token);

CREATE INDEX IF NOT EXISTS idx_ec8a_documents_agent_id
  ON public.ec8a_documents (agent_id)
  WHERE agent_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_verification_records_agent_id
  ON public.verification_records (agent_id)
  WHERE agent_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_notifications_recipient_role_id
  ON public.notifications (recipient_role, recipient_id)
  WHERE recipient_id IS NOT NULL;

-- ----------------------------------------------------------------------------
-- 5. LEAST-PRIVILEGE SERVICE_ROLE DELETE GRANTS (INCLUDING verification_records)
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
-- 6. ATOMIC TRANSACTIONAL CASCADE DELETE RPC (service_role ONLY)
--    Uses ONLY real schema columns (unique_token, link_token, agent_id).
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
  v_all_ec8a_ids text[];
  v_all_incident_ids text[];
  v_all_card_ids text[];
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
    RAISE EXCEPTION 'p_agent_id is required';
  END IF;

  -- Gather agent tokens from input + live DB row (polling_unit_agents.unique_token)
  SELECT COALESCE(array_agg(DISTINCT t), ARRAY[]::text[])
    INTO v_clean_tokens
    FROM (
      SELECT trim(p_agent_id) AS t
      UNION
      SELECT trim(x) AS t FROM unnest(COALESCE(p_tokens, ARRAY[]::text[])) AS x WHERE x IS NOT NULL AND length(trim(x)) > 0
      UNION
      SELECT trim(a.unique_token) FROM public.polling_unit_agents a WHERE a.id = p_agent_id AND a.unique_token IS NOT NULL AND length(trim(a.unique_token)) > 0
    ) s;

  SELECT COALESCE(array_agg(DISTINCT t), ARRAY[]::text[])
    INTO v_clean_card_tokens
    FROM (
      SELECT trim(x) AS t FROM unnest(COALESCE(p_card_tokens, ARRAY[]::text[])) AS x WHERE x IS NOT NULL AND length(trim(x)) > 0
      UNION
      SELECT trim(x) AS t FROM unnest(v_clean_tokens) AS x
      UNION
      SELECT trim(c.qr_verification_token) FROM public.agent_id_cards c WHERE c.agent_id = p_agent_id AND c.qr_verification_token IS NOT NULL AND length(trim(c.qr_verification_token)) > 0
    ) s;

  -- Collect ALL reports belonging to this agent (by agent_id OR link_token) across all statuses
  SELECT COALESCE(array_agg(DISTINCT rid), ARRAY[]::text[])
    INTO v_all_report_ids
    FROM (
      SELECT r.id AS rid
        FROM public.election_reports r
       WHERE r.agent_id = p_agent_id
          OR (array_length(v_clean_tokens, 1) > 0 AND r.link_token = ANY(v_clean_tokens))
      UNION
      SELECT x AS rid
        FROM unnest(COALESCE(p_report_ids, ARRAY[]::text[])) AS x
       WHERE x IS NOT NULL
         AND length(trim(x)) > 0
         AND EXISTS (
           SELECT 1 FROM public.election_reports r2
            WHERE r2.id = x
              AND (r2.agent_id = p_agent_id OR (array_length(v_clean_tokens, 1) > 0 AND r2.link_token = ANY(v_clean_tokens)))
         )
    ) s;

  SELECT COALESCE(array_agg(DISTINCT d.id), ARRAY[]::text[])
    INTO v_all_ec8a_ids
    FROM public.ec8a_documents d
   WHERE d.agent_id = p_agent_id
      OR (array_length(v_all_report_ids, 1) > 0 AND d.report_id = ANY(v_all_report_ids));

  SELECT COALESCE(array_agg(DISTINCT i.id), ARRAY[]::text[])
    INTO v_all_incident_ids
    FROM public.election_incidents i
   WHERE i.agent_id = p_agent_id;

  SELECT COALESCE(array_agg(DISTINCT c.id), ARRAY[]::text[])
    INTO v_all_card_ids
    FROM public.agent_id_cards c
   WHERE c.agent_id = p_agent_id;

  -- 1. Verification records linked to agent or any of their targets
  DELETE FROM public.verification_records
   WHERE agent_id = p_agent_id
      OR (target_type = 'AGENT' AND target_id = p_agent_id)
      OR (target_type = 'ID_CARD' AND array_length(v_all_card_ids, 1) > 0 AND target_id = ANY(v_all_card_ids))
      OR (target_type = 'ELECTION_REPORT' AND array_length(v_all_report_ids, 1) > 0 AND target_id = ANY(v_all_report_ids))
      OR (target_type = 'EC8A_DOCUMENT' AND array_length(v_all_ec8a_ids, 1) > 0 AND target_id = ANY(v_all_ec8a_ids))
      OR (target_type = 'INCIDENT' AND array_length(v_all_incident_ids, 1) > 0 AND target_id = ANY(v_all_incident_ids));
  GET DIAGNOSTICS v_del_verifications = ROW_COUNT;

  -- 2. Candidate vote scores (leaf rows under agent reports)
  IF array_length(v_all_report_ids, 1) > 0 THEN
    DELETE FROM public.candidate_vote_scores WHERE report_id = ANY(v_all_report_ids);
    GET DIAGNOSTICS v_del_scores = ROW_COUNT;
  END IF;

  -- 3. EC8A documents owned by agent or attached to agent's reports
  DELETE FROM public.ec8a_documents
   WHERE agent_id = p_agent_id
      OR (array_length(v_all_report_ids, 1) > 0 AND report_id = ANY(v_all_report_ids));
  GET DIAGNOSTICS v_del_ec8a = ROW_COUNT;

  -- 4. Field incident reports submitted by this agent
  DELETE FROM public.election_incidents WHERE agent_id = p_agent_id;
  GET DIAGNOSTICS v_del_incidents = ROW_COUNT;

  -- 5. Agent ID card QR verification snapshots
  IF array_length(v_clean_card_tokens, 1) > 0 THEN
    DELETE FROM public.agent_card_verifications WHERE token = ANY(v_clean_card_tokens);
    GET DIAGNOSTICS v_del_card_verifications = ROW_COUNT;
  END IF;

  -- 6. Agent ID cards
  DELETE FROM public.agent_id_cards WHERE agent_id = p_agent_id;
  GET DIAGNOSTICS v_del_id_cards = ROW_COUNT;

  -- 7. Polling unit assignments (shared polling_units / wards / lgas NEVER deleted)
  DELETE FROM public.agent_assignments WHERE agent_id = p_agent_id;
  GET DIAGNOSTICS v_del_assignments = ROW_COUNT;

  -- 8. Election reports (all statuses: pending, verified/approved, rejected)
  DELETE FROM public.election_reports
   WHERE agent_id = p_agent_id
      OR (array_length(v_all_report_ids, 1) > 0 AND id = ANY(v_all_report_ids))
      OR (array_length(v_clean_tokens, 1) > 0 AND link_token = ANY(v_clean_tokens));
  GET DIAGNOSTICS v_del_reports = ROW_COUNT;

  -- 9. Agent-targeted notifications
  DELETE FROM public.notifications
   WHERE recipient_role = 'AGENT'
     AND recipient_id = ANY(v_clean_tokens);
  GET DIAGNOSTICS v_del_notifications = ROW_COUNT;

  -- 10. Parent agent profile row (audit logs remain append-only)
  DELETE FROM public.polling_unit_agents WHERE id = p_agent_id;
  GET DIAGNOSTICS v_del_agents = ROW_COUNT;

  -- 11. In-transaction post-delete verification
  SELECT count(*) INTO v_rem_agents FROM public.polling_unit_agents WHERE id = p_agent_id;
  SELECT count(*) INTO v_rem_reports FROM public.election_reports
   WHERE agent_id = p_agent_id OR (array_length(v_clean_tokens, 1) > 0 AND link_token = ANY(v_clean_tokens));
  SELECT count(*) INTO v_rem_ec8a FROM public.ec8a_documents WHERE agent_id = p_agent_id;
  SELECT count(*) INTO v_rem_incidents FROM public.election_incidents WHERE agent_id = p_agent_id;
  SELECT count(*) INTO v_rem_cards FROM public.agent_id_cards WHERE agent_id = p_agent_id;
  SELECT count(*) INTO v_rem_assignments FROM public.agent_assignments WHERE agent_id = p_agent_id;
  SELECT count(*) INTO v_rem_notifications FROM public.notifications
   WHERE recipient_role = 'AGENT' AND recipient_id = ANY(v_clean_tokens);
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
-- 7. POST-MIGRATION READ-ONLY VERIFICATION QUERIES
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

SELECT count(*) AS remaining_orphaned_election_reports
FROM public.election_reports r
WHERE r.agent_id IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM public.polling_unit_agents a
     WHERE a.id = r.link_token
        OR (a.unique_token IS NOT NULL AND lower(a.unique_token) = lower(r.link_token))
  );

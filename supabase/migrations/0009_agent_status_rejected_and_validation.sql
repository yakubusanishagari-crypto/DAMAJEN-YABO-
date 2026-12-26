-- ============================================================================
-- DANMAJE YABO ELECTION PORTAL — AGENT ACCOUNT STATUS & ID CARD STATUS MIGRATION
-- Migration: 0009_agent_status_rejected_and_validation.sql
--
-- PURPOSE:
--   1. Add 'REJECTED' to public.polling_unit_agents.status CHECK constraint so
--      the database explicitly supports all 7 agent account statuses:
--        PENDING, ACTIVE, SUBMITTED, VERIFIED, REJECTED, REVOKED, SUSPENDED
--   2. Preserve public.polling_unit_agents.id_card_status CHECK constraint:
--        NOT_ENROLLED, PENDING_APPROVAL, APPROVED, REJECTED
--   3. Update current_agent_id() and mark_agent_login(text) so 'REJECTED'
--      agent applications cannot authenticate or resolve active agent sessions.
--   4. Validate constraints cleanly inside a transaction without deleting,
--      overwriting, or mutating any existing agent IDs, assignments, polling
--      unit references, election reports, or EC8A documents.
--
-- EXECUTION POLICY:
--   Do NOT run automatically. Review in Supabase Dashboard -> SQL Editor and
--   execute only after explicit administrator approval.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. PRE-FLIGHT NON-DESTRUCTIVE DATA AUDIT
--    Fail explicitly if any existing row contains an unexpected status rather
--    than silently converting or deleting production records.
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  invalid_status_count integer;
  invalid_card_status_count integer;
BEGIN
  SELECT COUNT(*)
  INTO invalid_status_count
  FROM public.polling_unit_agents
  WHERE status IS NULL
     OR status NOT IN ('PENDING', 'ACTIVE', 'SUBMITTED', 'VERIFIED', 'REJECTED', 'REVOKED', 'SUSPENDED');

  IF invalid_status_count > 0 THEN
    RAISE EXCEPTION
      'Aborting migration 0009: % row(s) in public.polling_unit_agents have an invalid status outside (PENDING, ACTIVE, SUBMITTED, VERIFIED, REJECTED, REVOKED, SUSPENDED). Inspect and resolve manually before re-running.',
      invalid_status_count;
  END IF;

  SELECT COUNT(*)
  INTO invalid_card_status_count
  FROM public.polling_unit_agents
  WHERE id_card_status IS NULL
     OR id_card_status NOT IN ('NOT_ENROLLED', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED');

  IF invalid_card_status_count > 0 THEN
    RAISE EXCEPTION
      'Aborting migration 0009: % row(s) in public.polling_unit_agents have an invalid id_card_status outside (NOT_ENROLLED, PENDING_APPROVAL, APPROVED, REJECTED). Inspect and resolve manually before re-running.',
      invalid_card_status_count;
  END IF;
END
$$;

-- ----------------------------------------------------------------------------
-- 2. SAFELY REPLACE & VALIDATE polling_unit_agents_status_check
--    Drops any existing CHECK constraint targeting polling_unit_agents.status
--    (without touching id_card_status, foreign keys, or any row data),
--    re-creates polling_unit_agents_status_check with all 7 statuses, and
--    explicitly runs VALIDATE CONSTRAINT.
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  c_rec record;
BEGIN
  FOR c_rec IN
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
    EXECUTE format('ALTER TABLE public.polling_unit_agents DROP CONSTRAINT IF EXISTS %I', c_rec.conname);
  END LOOP;
END
$$;

ALTER TABLE public.polling_unit_agents
  ADD CONSTRAINT polling_unit_agents_status_check
  CHECK (status IN ('PENDING', 'ACTIVE', 'SUBMITTED', 'VERIFIED', 'REJECTED', 'REVOKED', 'SUSPENDED'))
  NOT VALID;

ALTER TABLE public.polling_unit_agents
  VALIDATE CONSTRAINT polling_unit_agents_status_check;

-- Ensure id_card_status constraint remains intact and validated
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
END
$$;

ALTER TABLE public.polling_unit_agents
  VALIDATE CONSTRAINT polling_unit_agents_id_card_status_check;

-- ----------------------------------------------------------------------------
-- 3. ALIGN AUTH SESSION HELPER FUNCTIONS WITH 'REJECTED' ACCOUNT STATUS
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.current_agent_id()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT a.id FROM public.polling_unit_agents a
  WHERE a.auth_user_id = (SELECT auth.uid())
    AND a.status NOT IN ('REJECTED', 'REVOKED', 'SUSPENDED')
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
    activated_at = CASE WHEN status IN ('ACTIVE', 'SUBMITTED', 'VERIFIED') THEN COALESCE(activated_at, now()) ELSE activated_at END
  WHERE id = p_agent_id
    AND (auth_user_id = (SELECT auth.uid()) OR public.is_admin())
    AND status NOT IN ('REJECTED', 'REVOKED', 'SUSPENDED');
END;
$$;
REVOKE ALL ON FUNCTION public.mark_agent_login(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mark_agent_login(text) TO authenticated;

COMMIT;

-- ----------------------------------------------------------------------------
-- 4. POST-MIGRATION READ-ONLY VERIFICATION (Run after COMMIT)
-- ----------------------------------------------------------------------------
SELECT
  con.conname AS constraint_name,
  con.convalidated AS is_validated,
  pg_get_constraintdef(con.oid) AS definition
FROM pg_constraint con
JOIN pg_class rel ON rel.oid = con.conrelid
JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
WHERE nsp.nspname = 'public'
  AND rel.relname = 'polling_unit_agents'
  AND con.contype = 'c'
ORDER BY con.conname;

SELECT
  status,
  id_card_status,
  COUNT(*) AS agent_count
FROM public.polling_unit_agents
GROUP BY status, id_card_status
ORDER BY status, id_card_status;

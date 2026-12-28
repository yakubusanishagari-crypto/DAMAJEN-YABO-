-- ============================================================================
-- MIGRATION 0015: EFFECTIVE DATABASE ROLE DIAGNOSTICS &
-- public.agent_card_verifications DELETE PRIVILEGE / RLS AUDIT
--
-- PURPOSE:
--   1. Confirms public.agent_card_verifications keeps RLS enabled while
--      preserving service_role CRUD + DELETE privileges and keeping DELETE
--      revoked from anon and authenticated roles.
--   2. Adds a SECURITY INVOKER, read-only diagnostic RPC
--      public.get_effective_request_role() restricted strictly to service_role
--      so the backend diagnostics endpoint can report the actual PostgreSQL
--      role executing PostgREST requests (without exposing any secrets).
--   3. Provides read-only SQL inspection queries for triggers, constraints,
--      RLS policies, BYPASSRLS status, and effective privileges on
--      public.agent_card_verifications.
--
-- SAFE TO RUN MULTIPLE TIMES (IDEMPOTENT, NON-DESTRUCTIVE).
-- ============================================================================

BEGIN;

GRANT USAGE ON SCHEMA public TO service_role;

-- Preserve RLS on public.agent_card_verifications (NEVER disable or weaken RLS)
ALTER TABLE public.agent_card_verifications ENABLE ROW LEVEL SECURITY;

-- Ensure service_role retains operational privileges including DELETE
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.agent_card_verifications TO service_role;

-- Ensure public & authenticated callers NEVER regain table-wide DELETE
REVOKE DELETE ON ALL TABLES IN SCHEMA public FROM anon, authenticated;

-- SECURITY INVOKER diagnostic RPC: reports the ACTUAL caller PostgreSQL role
-- (`current_user`), JWT `role` claim, `rolbypassrls`, and effective privileges
-- on `public.agent_card_verifications`. Executable strictly by `service_role`.
CREATE OR REPLACE FUNCTION public.get_effective_request_role()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_jwt_claims_raw text;
  v_jwt_role text := NULL;
  v_bypass_rls boolean := false;
  v_rls_enabled boolean := false;
  v_rls_forced boolean := false;
BEGIN
  v_jwt_claims_raw := NULLIF(current_setting('request.jwt.claims', true), '');
  IF v_jwt_claims_raw IS NOT NULL THEN
    BEGIN
      v_jwt_role := (v_jwt_claims_raw::jsonb) ->> 'role';
    EXCEPTION
      WHEN others THEN
        v_jwt_role := NULL;
    END;
  END IF;

  SELECT COALESCE(r.rolbypassrls, false)
    INTO v_bypass_rls
    FROM pg_roles r
   WHERE r.rolname = current_user
   LIMIT 1;

  SELECT c.relrowsecurity, c.relforcerowsecurity
    INTO v_rls_enabled, v_rls_forced
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public'
     AND c.relname = 'agent_card_verifications'
   LIMIT 1;

  RETURN jsonb_build_object(
    'currentUser', current_user,
    'sessionUser', session_user,
    'jwtRole', v_jwt_role,
    'isServiceRole', (current_user = 'service_role'),
    'roleBypassRls', COALESCE(v_bypass_rls, false),
    'agentCardVerifications', jsonb_build_object(
      'rlsEnabled', COALESCE(v_rls_enabled, false),
      'rlsForced', COALESCE(v_rls_forced, false),
      'canSelect', has_table_privilege(current_user, 'public.agent_card_verifications', 'SELECT'),
      'canDelete', has_table_privilege(current_user, 'public.agent_card_verifications', 'DELETE'),
      'serviceRoleCanSelect', has_table_privilege('service_role', 'public.agent_card_verifications', 'SELECT'),
      'serviceRoleCanDelete', has_table_privilege('service_role', 'public.agent_card_verifications', 'DELETE'),
      'anonCanDelete', has_table_privilege('anon', 'public.agent_card_verifications', 'DELETE'),
      'authenticatedCanDelete', has_table_privilege('authenticated', 'public.agent_card_verifications', 'DELETE')
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_effective_request_role() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_effective_request_role() TO service_role;

COMMIT;

-- ============================================================================
-- READ-ONLY VERIFICATION AUDIT FOR public.agent_card_verifications
-- ============================================================================
SELECT
  c.relname AS table_name,
  c.relrowsecurity AS rls_enabled,
  c.relforcerowsecurity AS rls_forced,
  (SELECT rolbypassrls FROM pg_roles WHERE rolname = 'service_role') AS service_role_bypass_rls,
  has_table_privilege('service_role', 'public.agent_card_verifications', 'SELECT') AS service_role_select,
  has_table_privilege('service_role', 'public.agent_card_verifications', 'DELETE') AS service_role_delete,
  has_table_privilege('anon', 'public.agent_card_verifications', 'DELETE') AS anon_delete,
  has_table_privilege('authenticated', 'public.agent_card_verifications', 'DELETE') AS authenticated_delete
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname = 'agent_card_verifications';

SELECT policyname, permissive, roles, cmd, qual, with_check
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename = 'agent_card_verifications'
ORDER BY policyname;

SELECT trigger_name, event_manipulation, action_timing, action_statement
FROM information_schema.triggers
WHERE event_object_schema = 'public'
  AND event_object_table = 'agent_card_verifications'
ORDER BY trigger_name;

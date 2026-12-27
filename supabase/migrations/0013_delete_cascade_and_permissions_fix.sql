-- ============================================================================
-- DANMAJE YABO PORTAL — COMPLETE DELETE CASCADE & SERVICE_ROLE PERMISSIONS FIX
-- Migration: 0013_delete_cascade_and_permissions_fix.sql
--
-- PURPOSE:
--   Migration 0007 revoked DELETE globally from service_role, and Migration 0008
--   restored DELETE only on 14 parent tables. Deleting child records during
--   cascades (agent operational records, drafts, comments, card verifications,
--   EC8A documents, candidate vote tallies, incidents, notifications) could fail
--   with HTTP 403 / SQLSTATE 42501 ("permission denied for table ...").
--
-- SAFETY GUARANTEES:
--   * Idempotent: safe to re-run multiple times in Supabase SQL Editor.
--   * Preserves Row Level Security (RLS) on ALL tables — NEVER disables RLS.
--   * Preserves strict isolation — NEVER grants unrestricted DELETE to anon or
--     authenticated roles.
--   * Grants least-privilege operational CRUD (including DELETE) exclusively
--     to service_role, used by the authenticated backend Express API.
--   * Keeps immutable audit logs (auth_audit_logs, election_audit_logs) append-only.
-- ============================================================================

BEGIN;

GRANT USAGE ON SCHEMA public TO service_role;

-- ----------------------------------------------------------------------------
-- 1. PORTAL CONTENT & CITIZEN DATA TABLES
-- ----------------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.admin_users          TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.blocked_ips          TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.revoked_sessions     TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.portal_settings      TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.projects             TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.legislative_records  TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.empowerment_programs TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.news_articles        TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.gallery_items        TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.media_engagement     TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.media_comments       TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.town_hall_topics     TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.town_hall_comments   TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.contact_submissions  TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.program_applications TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.citizen_petitions    TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.application_drafts   TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.site_analytics_daily TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.site_analytics_events TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.portal_backups       TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.media_vault_assets   TO service_role;

-- ----------------------------------------------------------------------------
-- 2. ELECTION & AGENT CASCADE TABLES
-- ----------------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE ON TABLE public.elections                    TO service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.political_parties            TO service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.candidates                   TO service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.lgas                         TO service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.wards                        TO service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.polling_units                TO service_role;

-- Agent parent & operational child tables cleared during Admin agent cascade delete:
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.polling_unit_agents      TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.agent_assignments        TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.agent_id_cards           TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.agent_card_verifications TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.election_reports         TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.candidate_vote_scores    TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.ec8a_documents           TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.election_incidents       TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.notifications            TO service_role;
GRANT SELECT, INSERT, UPDATE         ON TABLE public.verification_records     TO service_role;

-- Immutable security & election audit logs remain append-only (no DELETE grant):
GRANT SELECT, INSERT ON TABLE public.auth_audit_logs     TO service_role;
GRANT SELECT, INSERT ON TABLE public.election_audit_logs TO service_role;

-- Ensure sequence permissions remain intact for service_role writes:
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO service_role;

-- Ensure public/authenticated callers NEVER obtain table-wide DELETE:
REVOKE DELETE ON ALL TABLES IN SCHEMA public FROM anon, authenticated;

-- ----------------------------------------------------------------------------
-- 3. SUPABASE STORAGE NOTE (VERIFIED NON-DESTRUCTIVE)
--    Server-side media cleanup executes via Supabase Storage REST API using
--    the service_role bearer key on buckets 'portal-public-media' and
--    'media-vault', which bypasses client RLS safely on the server while
--    keeping anon/authenticated Storage DELETE blocked.
-- ----------------------------------------------------------------------------

COMMIT;

-- ----------------------------------------------------------------------------
-- 4. POST-MIGRATION READ-ONLY VERIFICATION QUERY
--    Confirms service_role holds DELETE privileges on all operational tables
--    while anon & authenticated hold 0 DELETE privileges.
-- ----------------------------------------------------------------------------
SELECT
  grantee,
  table_name,
  privilege_type
FROM information_schema.role_table_grants
WHERE table_schema = 'public'
  AND privilege_type = 'DELETE'
  AND grantee IN ('service_role', 'anon', 'authenticated')
ORDER BY grantee, table_name;

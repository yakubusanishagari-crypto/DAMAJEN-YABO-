-- ============================================================================
-- DANMAJE LEAST-PRIVILEGE SERVICE_ROLE PERMISSION MIGRATION (AUDITED)
-- Migration: 0007_least_privilege_service_role_audit.sql
--
-- SAFE & IDEMPOTENT:
--   * Does NOT disable or weaken Row Level Security (RLS).
--   * Does NOT grant ANY write access to anon or authenticated.
--   * Does NOT grant TRUNCATE, REFERENCES, TRIGGER, or ALL PRIVILEGES.
--   * Does NOT automatically grant DELETE (see commented opt-in block below).
--   * Does NOT grant privileges on the 3 unused tables:
--       - public.user_profiles   (trigger/SECURITY DEFINER only; 0 app queries)
--       - public.sms_broadcasts  (0 app references)
--       - public.ussd_sessions   (0 app references)
--   * Does NOT modify, delete, or reset any data, users, passwords, or schema.
--   * No sequences exist in public schema (all PKs are text/uuid/date).
--
-- NOTE ON UPSERT:
--   All backend writes go through PostgREST `POST ?on_conflict=<col>` with
--   `Prefer: resolution=merge-duplicates` (PostgreSQL INSERT ... ON CONFLICT
--   DO UPDATE), which requires SELECT, INSERT, and UPDATE on each table.
--
-- WHERE TO RUN:
--   Supabase Dashboard -> SQL Editor -> New Query -> Paste & Click "Run"
-- ============================================================================

BEGIN;

-- 1. Schema usage for server-side backend role only (no anon/authenticated change)
GRANT USAGE ON SCHEMA public TO service_role;

-- ----------------------------------------------------------------------------
-- 2. AUTH, RBAC & SECURITY TABLES (3 of 4 used; user_profiles excluded)
-- ----------------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE ON public.admin_users      TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.auth_audit_logs  TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.blocked_ips      TO service_role;

-- ----------------------------------------------------------------------------
-- 3. PORTAL SETTINGS & CMS TABLES (8 of 8 used)
-- ----------------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE ON public.portal_settings       TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.projects              TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.legislative_records   TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.empowerment_programs  TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.news_articles         TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.gallery_items         TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.media_engagement      TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.media_comments        TO service_role;

-- ----------------------------------------------------------------------------
-- 4. TOWN HALL & CITIZEN SERVICES (6 of 6 used)
-- ----------------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE ON public.town_hall_topics      TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.town_hall_comments    TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.contact_submissions   TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.program_applications  TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.citizen_petitions     TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.application_drafts    TO service_role;

-- ----------------------------------------------------------------------------
-- 5. ANALYTICS & BACKUPS (3 of 3 used)
-- ----------------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE ON public.site_analytics_daily   TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.site_analytics_events  TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.portal_backups         TO service_role;

-- ----------------------------------------------------------------------------
-- 6. ELECTION MASTER REFERENCE DATA (6 of 6 used)
-- ----------------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE ON public.elections          TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.political_parties  TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.candidates         TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.lgas               TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.wards              TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.polling_units      TO service_role;

-- ----------------------------------------------------------------------------
-- 7. ELECTION OPERATIONS, EVIDENCE & AUDIT (11 of 13 used; sms/ussd excluded)
-- ----------------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE ON public.polling_unit_agents       TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.agent_assignments         TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.agent_id_cards            TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.agent_card_verifications  TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.election_reports          TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.candidate_vote_scores     TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.ec8a_documents            TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.election_incidents        TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.notifications             TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.verification_records      TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.election_audit_logs       TO service_role;

-- ----------------------------------------------------------------------------
-- 8. MEDIA VAULT METADATA (1 of 1 used)
-- ----------------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE ON public.media_vault_assets TO service_role;

-- ----------------------------------------------------------------------------
-- 9. OPTIONAL DELETE GRANTS (INTENTIONALLY COMMENTED OUT — MANUAL OPT-IN ONLY)
--
-- Uncomment ONLY the specific tables where you want server-side admin DELETE
-- routes to permanently delete rows from PostgreSQL.
-- Note:
--   * Audit logs (auth_audit_logs, election_audit_logs, verification_records),
--     analytics, election master data, and submitted results/EC8A/incidents do
--     NOT have DELETE calls in code and should remain non-deletable.
--   * Deleting a town_hall_topics row cascades to town_hall_comments.
--   * Deleting a polling_unit_agents row cascades to agent_assignments &
--     agent_id_cards, and sets NULL on reports/EC8A/incidents/media_vault_assets.
--   * application_drafts has an unused helper deleteDraftFromSupabase() and is
--     NOT listed below.
-- ----------------------------------------------------------------------------
-- GRANT DELETE ON public.admin_users          TO service_role; -- DELETE /api/admin/users/:id
-- GRANT DELETE ON public.blocked_ips          TO service_role; -- DELETE /api/admin/security/blocked-ips/:ip
-- GRANT DELETE ON public.projects             TO service_role; -- DELETE /api/projects/:id (and backup replace_exact)
-- GRANT DELETE ON public.legislative_records  TO service_role; -- DELETE /api/legislative/:id
-- GRANT DELETE ON public.empowerment_programs TO service_role; -- DELETE /api/programs/:id
-- GRANT DELETE ON public.news_articles        TO service_role; -- DELETE /api/news/:id (and backup replace_exact)
-- GRANT DELETE ON public.gallery_items        TO service_role; -- DELETE /api/gallery/:id
-- GRANT DELETE ON public.contact_submissions  TO service_role; -- DELETE /api/contacts/:id
-- GRANT DELETE ON public.program_applications TO service_role; -- DELETE /api/applications/:id
-- GRANT DELETE ON public.citizen_petitions    TO service_role; -- DELETE /api/petitions/:id
-- GRANT DELETE ON public.town_hall_topics     TO service_role; -- DELETE /api/townhall/:id (FK cascade comments)
-- GRANT DELETE ON public.portal_backups       TO service_role; -- DELETE /api/admin/backups/:id (+ retention pruning)
-- GRANT DELETE ON public.polling_unit_agents  TO service_role; -- DELETE /api/admin/agents/:id (FK cascade cards/assignments)
-- GRANT DELETE ON public.media_vault_assets   TO service_role; -- DELETE /api/admin/uploads/:id

COMMIT;

-- ----------------------------------------------------------------------------
-- 10. READ-ONLY VERIFICATION QUERY (run after COMMIT)
-- ----------------------------------------------------------------------------
SELECT
  t.tablename AS table_name,
  has_table_privilege('service_role', format('%I.%I', t.schemaname, t.tablename), 'SELECT') AS svc_select,
  has_table_privilege('service_role', format('%I.%I', t.schemaname, t.tablename), 'INSERT') AS svc_insert,
  has_table_privilege('service_role', format('%I.%I', t.schemaname, t.tablename), 'UPDATE') AS svc_update,
  has_table_privilege('service_role', format('%I.%I', t.schemaname, t.tablename), 'DELETE') AS svc_delete,
  has_table_privilege('service_role', format('%I.%I', t.schemaname, t.tablename), 'TRUNCATE') AS svc_truncate,
  c.relrowsecurity AS rls_enabled
FROM pg_tables t
JOIN pg_class c ON c.relname = t.tablename
JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = t.schemaname
WHERE t.schemaname = 'public'
ORDER BY t.tablename;

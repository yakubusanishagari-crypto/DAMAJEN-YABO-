-- ============================================================================
-- DANMAJE YABO PORTAL — PRODUCTION AUTH, DELETE GRANTS, ANALYTICS RPC & REVOCATIONS
-- Migration: 0008_production_auth_deletes_and_revocations.sql
--
-- SAFE & IDEMPOTENT:
--   * Preserves ALL existing agent records, passwords, assignments, and reports.
--   * Does NOT drop or weaken idx_agents_auth_login_email_lower_uq.
--   * Does NOT disable or weaken Row Level Security (RLS).
--   * Grants DELETE on the 14 admin/operational tables required by DELETE routes.
--   * Adds username + registration review columns to public.polling_unit_agents.
--   * Adds composite uniqueness on public.ec8a_documents (report_id, sha256).
--   * Creates public.revoked_sessions for cross-lambda Vercel session revocation.
--   * Creates atomic public.increment_daily_analytics(...) RPC for Vercel safety.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. AGENT REGISTRATION & APPROVAL COLUMNS + UNIQUE USERNAME CONSTRAINT
-- ----------------------------------------------------------------------------
ALTER TABLE public.polling_unit_agents
  ADD COLUMN IF NOT EXISTS username text,
  ADD COLUMN IF NOT EXISTS approval_notes text,
  ADD COLUMN IF NOT EXISTS reviewed_by text,
  ADD COLUMN IF NOT EXISTS reviewed_at timestamptz;

ALTER TABLE public.polling_unit_agents
  DROP CONSTRAINT IF EXISTS polling_unit_agents_status_check;

ALTER TABLE public.polling_unit_agents
  ADD CONSTRAINT polling_unit_agents_status_check
  CHECK (status IN ('PENDING', 'ACTIVE', 'SUBMITTED', 'VERIFIED', 'REJECTED', 'REVOKED', 'SUSPENDED'));

CREATE UNIQUE INDEX IF NOT EXISTS idx_agents_username_lower_uq
  ON public.polling_unit_agents (lower(username))
  WHERE username IS NOT NULL AND length(trim(username)) > 0;

CREATE INDEX IF NOT EXISTS idx_agents_email_lower_idx
  ON public.polling_unit_agents (lower(email))
  WHERE email IS NOT NULL AND length(trim(email)) > 0;

-- ----------------------------------------------------------------------------
-- 2. EC8A DOCUMENT RETRY DEDUPLICATION INDEX (report_id, sha256)
-- ----------------------------------------------------------------------------
DELETE FROM public.ec8a_documents d
USING public.ec8a_documents dup
WHERE d.report_id = dup.report_id
  AND d.sha256 = dup.sha256
  AND d.ctid < dup.ctid;

CREATE UNIQUE INDEX IF NOT EXISTS idx_ec8a_documents_report_sha256_uq
  ON public.ec8a_documents (report_id, sha256);

-- ----------------------------------------------------------------------------
-- 3. CROSS-INSTANCE REVOKED SESSIONS TABLE (VERCEL SERVERLESS SAFETY)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.revoked_sessions (
  session_id text PRIMARY KEY,
  subject_type text NOT NULL CHECK (subject_type IN ('admin', 'agent')),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_revoked_sessions_expires_at
  ON public.revoked_sessions (expires_at);

ALTER TABLE public.revoked_sessions ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.revoked_sessions FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.revoked_sessions TO service_role;

-- ----------------------------------------------------------------------------
-- 4. ATOMIC DAILY ANALYTICS INCREMENT RPC
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.increment_daily_analytics(
  p_date_key date,
  p_views_inc integer DEFAULT 1,
  p_visits_inc integer DEFAULT 0,
  p_desktop_inc integer DEFAULT 0,
  p_mobile_inc integer DEFAULT 0,
  p_tablet_inc integer DEFAULT 0
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.site_analytics_daily (
    date_key,
    views,
    visits,
    device_desktop,
    device_mobile,
    device_tablet
  )
  VALUES (
    p_date_key,
    GREATEST(0, COALESCE(p_views_inc, 0)),
    GREATEST(0, COALESCE(p_visits_inc, 0)),
    GREATEST(0, COALESCE(p_desktop_inc, 0)),
    GREATEST(0, COALESCE(p_mobile_inc, 0)),
    GREATEST(0, COALESCE(p_tablet_inc, 0))
  )
  ON CONFLICT (date_key) DO UPDATE
  SET
    views = public.site_analytics_daily.views + GREATEST(0, COALESCE(p_views_inc, 0)),
    visits = public.site_analytics_daily.visits + GREATEST(0, COALESCE(p_visits_inc, 0)),
    device_desktop = public.site_analytics_daily.device_desktop + GREATEST(0, COALESCE(p_desktop_inc, 0)),
    device_mobile = public.site_analytics_daily.device_mobile + GREATEST(0, COALESCE(p_mobile_inc, 0)),
    device_tablet = public.site_analytics_daily.device_tablet + GREATEST(0, COALESCE(p_tablet_inc, 0)),
    updated_at = now();
END;
$$;

REVOKE ALL ON FUNCTION public.increment_daily_analytics(date, integer, integer, integer, integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.increment_daily_analytics(date, integer, integer, integer, integer, integer) TO service_role;

-- ----------------------------------------------------------------------------
-- 5. LEAST-PRIVILEGE SERVICE_ROLE DELETE GRANTS (14 DELETABLE TABLES)
-- ----------------------------------------------------------------------------
GRANT DELETE ON public.admin_users          TO service_role;
GRANT DELETE ON public.blocked_ips          TO service_role;
GRANT DELETE ON public.projects             TO service_role;
GRANT DELETE ON public.legislative_records  TO service_role;
GRANT DELETE ON public.empowerment_programs TO service_role;
GRANT DELETE ON public.news_articles        TO service_role;
GRANT DELETE ON public.gallery_items        TO service_role;
GRANT DELETE ON public.contact_submissions  TO service_role;
GRANT DELETE ON public.program_applications TO service_role;
GRANT DELETE ON public.citizen_petitions    TO service_role;
GRANT DELETE ON public.town_hall_topics     TO service_role;
GRANT DELETE ON public.portal_backups       TO service_role;
GRANT DELETE ON public.polling_unit_agents  TO service_role;
GRANT DELETE ON public.media_vault_assets   TO service_role;

COMMIT;

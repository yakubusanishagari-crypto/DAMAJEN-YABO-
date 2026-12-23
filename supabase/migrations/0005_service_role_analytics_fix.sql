-- ============================================================================
-- SUPABASE POSTGRESQL SERVICE_ROLE FULL PRIVILEGES & ADMIN/SETTINGS FIX
-- Migration: 0005_service_role_grants_fix.sql
-- ============================================================================

BEGIN;

-- 1. Ensure service_role has usage on public schema
GRANT USAGE ON SCHEMA public TO service_role;

-- 2. Grant ALL privileges on ALL tables in public schema to service_role
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL PRIVILEGES ON TABLES TO service_role;

-- 3. Grant all privileges on all sequences to service_role
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL PRIVILEGES ON SEQUENCES TO service_role;

-- 4. Specifically grant full privileges on admin_users and portal_settings to service_role
GRANT SELECT, INSERT, UPDATE, DELETE ON public.admin_users TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.portal_settings TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.site_analytics_events TO service_role;

COMMIT;

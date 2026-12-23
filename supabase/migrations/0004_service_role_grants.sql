-- ============================================================================
-- SUPABASE POSTGRESQL SERVICE ROLE GRANT & PERMISSIONS FIX
-- Migration: 0004_service_role_grants.sql
--
-- Ensures `service_role` has full USAGE and ALL PRIVILEGES on all public tables,
-- sequences, and functions to prevent HTTP 403 (42501) permission denied errors.
-- ============================================================================

BEGIN;

-- Grant schema usage
GRANT USAGE ON SCHEMA public TO service_role, anon, authenticated;

-- Grant all privileges on all tables in public to service_role
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL PRIVILEGES ON TABLES TO service_role;

-- Grant all privileges on all sequences to service_role
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL PRIVILEGES ON SEQUENCES TO service_role;

-- Grant execution on all functions
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO service_role, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO service_role, anon, authenticated;

COMMIT;

-- ============================================================================
-- SUPABASE ELECTION SUBMISSION & SECONDARY SYNC HARDENING
-- Migration: 0006_election_submission_sync_fix.sql
--
-- NON-DESTRUCTIVE MIGRATION (Safe to run on existing production databases).
-- Guarantees service_role access across all primary & secondary election tables,
-- relaxes strict equality check constraints on vote tally combinations, and
-- ensures parent election & candidate rows exist for foreign-key integrity.
-- ============================================================================

BEGIN;

GRANT USAGE ON SCHEMA public TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.elections TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.political_parties TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.candidates TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.lgas TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.wards TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.polling_units TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.polling_unit_agents TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.agent_assignments TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.agent_id_cards TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.agent_card_verifications TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.election_reports TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.candidate_vote_scores TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ec8a_documents TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.election_incidents TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.notifications TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.verification_records TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.election_audit_logs TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.media_vault_assets TO service_role;

ALTER TABLE public.election_reports
  DROP CONSTRAINT IF EXISTS election_reports_party_sum_eq_valid;

ALTER TABLE public.election_reports
  ADD CONSTRAINT election_reports_party_sum_eq_valid
  CHECK (danmaje_votes + opponent_votes + other_party_votes <= total_valid_votes);

INSERT INTO public.elections (id, title, constituency, election_type, election_date, status)
VALUES (
  'elec-2026-yabo-shagari',
  'Yabo / Shagari Federal Constituency General Election',
  'Yabo / Shagari Federal Constituency, Sokoto State',
  'House of Representatives',
  '2026-10-18',
  'ACTIVE'
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.political_parties (id, code, name, color_hex)
VALUES
  ('pty-apc', 'APC', 'All Progressives Congress', '#103C2E'),
  ('pty-pdp', 'PDP', 'Peoples Democratic Party', '#B91C1C'),
  ('pty-lp', 'LP', 'Labour Party', '#059669')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.candidates (id, election_id, party_id, party_code, full_name, is_primary_candidate)
VALUES
  ('cand-danmaje', 'elec-2026-yabo-shagari', 'pty-apc', 'APC', 'Hon. Umar Yusuf (Danmaje Yabo)', true),
  ('cand-opponent', 'elec-2026-yabo-shagari', 'pty-pdp', 'PDP', 'Main Challenger (PDP)', false),
  ('cand-others', 'elec-2026-yabo-shagari', 'pty-lp', 'OTHERS', 'Other Registered Parties', false)
ON CONFLICT (id) DO NOTHING;

COMMIT;

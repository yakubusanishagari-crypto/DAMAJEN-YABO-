-- ============================================================================
-- MIGRATION 0018:
--   NON-DESTRUCTIVE POLLING UNIT GIS COORDINATES & VERIFICATION METADATA
-- Danmaje Yabo Election Reporting Portal
--
-- SAFETY GUARANTEES:
--   1. Strictly additive (ALTER TABLE ... ADD COLUMN IF NOT EXISTS).
--   2. Does NOT delete, truncate, drop, or modify any existing polling units,
--      wards, LGAs, agents, assignments, election reports, incidents, or backups.
--   3. Existing polling units retain NULL latitude/longitude until verified
--      coordinates are entered by an authorized administrator. No coordinates
--      are fabricated or seeded.
--   4. Preserves existing RLS policies (public read; admin/service_role write)
--      and existing global_deleted_records + 41 global delete backup triggers.
--
-- EXECUTION POLICY:
--   Review and apply manually in Supabase SQL Editor. Do NOT execute
--   automatically against production without explicit approval.
-- ============================================================================

BEGIN;

ALTER TABLE public.polling_units
  ADD COLUMN IF NOT EXISTS latitude double precision,
  ADD COLUMN IF NOT EXISTS longitude double precision,
  ADD COLUMN IF NOT EXISTS coordinate_verified boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS coordinate_verified_at timestamptz,
  ADD COLUMN IF NOT EXISTS coordinate_source text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_polling_units_latitude_range'
      AND conrelid = 'public.polling_units'::regclass
  ) THEN
    ALTER TABLE public.polling_units
      ADD CONSTRAINT chk_polling_units_latitude_range
      CHECK (latitude IS NULL OR (latitude >= -90 AND latitude <= 90));
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_polling_units_longitude_range'
      AND conrelid = 'public.polling_units'::regclass
  ) THEN
    ALTER TABLE public.polling_units
      ADD CONSTRAINT chk_polling_units_longitude_range
      CHECK (longitude IS NULL OR (longitude >= -180 AND longitude <= 180));
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_polling_units_coordinate_pair'
      AND conrelid = 'public.polling_units'::regclass
  ) THEN
    ALTER TABLE public.polling_units
      ADD CONSTRAINT chk_polling_units_coordinate_pair
      CHECK ((latitude IS NULL AND longitude IS NULL) OR (latitude IS NOT NULL AND longitude IS NOT NULL));
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_polling_units_verified_requires_coords'
      AND conrelid = 'public.polling_units'::regclass
  ) THEN
    ALTER TABLE public.polling_units
      ADD CONSTRAINT chk_polling_units_verified_requires_coords
      CHECK (NOT coordinate_verified OR (latitude IS NOT NULL AND longitude IS NOT NULL));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_polling_units_verified_coords
  ON public.polling_units (lga_id, ward_id)
  WHERE coordinate_verified = true AND latitude IS NOT NULL AND longitude IS NOT NULL;

COMMENT ON COLUMN public.polling_units.latitude IS 'Verified WGS84 latitude (-90 to 90). NULL when unverified/missing.';
COMMENT ON COLUMN public.polling_units.longitude IS 'Verified WGS84 longitude (-180 to 180). NULL when unverified/missing.';
COMMENT ON COLUMN public.polling_units.coordinate_verified IS 'True only after authorized admin verification of physical polling unit coordinates.';
COMMENT ON COLUMN public.polling_units.coordinate_verified_at IS 'Timestamp when coordinates were last verified.';
COMMENT ON COLUMN public.polling_units.coordinate_source IS 'Optional verification source (e.g. Field GPS, INEC Gazetteer, Survey).';

COMMIT;

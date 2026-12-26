-- ============================================================================
-- 0010_verify_262_polling_units.sql
-- Danmaje Yabo Election Portal — READ-ONLY Production Verification Script
--
-- Run AFTER 0010_reconcile_262_polling_units.sql in Supabase SQL Editor.
-- This script performs NO writes, NO deletes, and NO schema changes.
-- ============================================================================

-- 1. Summary counts: official INEC dataset (33-*) vs legacy preserved records
SELECT
  count(*) AS total_rows_in_table,
  count(*) FILTER (WHERE code LIKE '33-%') AS official_total_expected_262,
  count(*) FILTER (WHERE code LIKE '33-14-%' AND lga_id = 'lga-shagari') AS official_shagari_expected_148,
  count(*) FILTER (WHERE code LIKE '33-23-%' AND lga_id = 'lga-yabo') AS official_yabo_expected_114,
  count(*) FILTER (WHERE code NOT LIKE '33-%') AS legacy_preserved_rows
FROM public.polling_units;

-- 2. Verify every polling unit belongs to a valid LGA and valid Ward in the same LGA
SELECT
  count(*) AS invalid_lga_or_ward_hierarchy_expected_0
FROM public.polling_units pu
LEFT JOIN public.lgas l ON l.id = pu.lga_id
LEFT JOIN public.wards w ON w.id = pu.ward_id
WHERE l.id IS NULL
   OR w.id IS NULL
   OR w.lga_id <> pu.lga_id;

-- 3. Duplicate polling unit codes check (expected: 0 rows)
SELECT code, count(*) AS dup_count
FROM public.polling_units
GROUP BY code
HAVING count(*) > 1;

-- 4. Duplicate polling unit IDs check (expected: 0 rows)
SELECT id, count(*) AS dup_count
FROM public.polling_units
GROUP BY id
HAVING count(*) > 1;

-- 5. Per-ward reconciliation breakdown (official INEC records)
SELECT
  pu.lga_name,
  pu.ward_id,
  pu.ward_name,
  count(*) AS official_pu_count
FROM public.polling_units pu
WHERE pu.code LIKE '33-%'
GROUP BY pu.lga_name, pu.ward_id, pu.ward_name
ORDER BY pu.lga_name, pu.ward_id;

-- 6. Toranka Ward example verification (33-23-04-001)
SELECT id, lga_id, lga_name, ward_id, ward_name, name, code, registered_voters
FROM public.polling_units
WHERE code = '33-23-04-001';

-- 7. Legacy non-INEC records and their dependent agent assignments (must stay valid!)
SELECT
  pu.id AS polling_unit_id,
  pu.lga_name,
  pu.ward_name,
  pu.name,
  pu.code,
  count(aa.id) AS dependent_assignment_count
FROM public.polling_units pu
LEFT JOIN public.agent_assignments aa ON aa.polling_unit_id = pu.id
WHERE pu.code NOT LIKE '33-%'
GROUP BY pu.id, pu.lga_name, pu.ward_name, pu.name, pu.code
ORDER BY pu.id;

-- 8. Existing agent_assignments integrity check (expected: 0 rows)
SELECT
  aa.id AS assignment_id,
  aa.agent_id,
  aa.election_id,
  aa.lga_id,
  aa.ward_id,
  aa.polling_unit_id,
  aa.status
FROM public.agent_assignments aa
LEFT JOIN public.polling_units pu ON pu.id = aa.polling_unit_id
LEFT JOIN public.wards w ON w.id = aa.ward_id
LEFT JOIN public.lgas l ON l.id = aa.lga_id
WHERE pu.id IS NULL
   OR w.id IS NULL
   OR l.id IS NULL
   OR pu.ward_id <> aa.ward_id
   OR pu.lga_id <> aa.lga_id;

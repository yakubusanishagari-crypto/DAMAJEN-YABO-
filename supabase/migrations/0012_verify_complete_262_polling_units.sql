-- ============================================================================
-- 0012_verify_complete_262_polling_units.sql
-- Danmaje Yabo Election Portal — Read-Only Production SQL Verification
--
-- TARGET SUPABASE PROJECT: nfnoeejwdtcrmynxffud
--
-- SAFE: 100% SELECT queries only. Zero writes, updates, or deletes.
-- RUN IN: Supabase Dashboard -> SQL Editor -> New Query -> Run
-- ============================================================================

-- 1. Official 262 Summary (Expected: Shagari=148, Yabo=114, Grand Total=262)
SELECT
  COUNT(*) FILTER (WHERE lga_id = 'lga-shagari' AND code LIKE '33-14-%') AS shagari_official_expected_148,
  COUNT(*) FILTER (WHERE lga_id = 'lga-yabo' AND code LIKE '33-23-%')    AS yabo_official_expected_114,
  COUNT(*) FILTER (WHERE code LIKE '33-14-%' OR code LIKE '33-23-%')     AS grand_total_expected_262,
  COUNT(*) FILTER (WHERE code NOT LIKE '33-14-%' AND code NOT LIKE '33-23-%') AS legacy_rows_preserved,
  COUNT(*) AS total_rows_in_table
FROM public.polling_units;

-- 2. Ward-by-Ward Breakdown Across All 20 Official Wards
WITH expected (lga_id, ra_prefix, ward_label, expected_count) AS (
  VALUES
    ('lga-shagari', '33-14-01-', 'Jaredi',      11),
    ('lga-shagari', '33-14-02-', 'Horo Birni',  10),
    ('lga-shagari', '33-14-03-', 'Dandin Mahe', 23),
    ('lga-shagari', '33-14-04-', 'Kambama',     10),
    ('lga-shagari', '33-14-05-', 'Gangam',      11),
    ('lga-shagari', '33-14-06-', 'Lambara',     18),
    ('lga-shagari', '33-14-07-', 'Shagari',     22),
    ('lga-shagari', '33-14-08-', 'Sanyinnawal', 16),
    ('lga-shagari', '33-14-09-', 'Kajiji',      15),
    ('lga-shagari', '33-14-10-', 'Mandera',     12),
    ('lga-yabo',    '33-23-01-', 'Fakka',       12),
    ('lga-yabo',    '33-23-02-', 'Bingaje',     11),
    ('lga-yabo',    '33-23-03-', 'Binji',        8),
    ('lga-yabo',    '33-23-04-', 'Torankawa',   11),
    ('lga-yabo',    '33-23-05-', 'Ruggar Iya',  13),
    ('lga-yabo',    '33-23-06-', 'Yabo A',      18),
    ('lga-yabo',    '33-23-07-', 'Yabo B',      16),
    ('lga-yabo',    '33-23-08-', 'Kilgori',      9),
    ('lga-yabo',    '33-23-09-', 'Birniruwa',    6),
    ('lga-yabo',    '33-23-10-', 'Bakale',      10)
)
SELECT
  e.lga_id,
  e.ra_prefix,
  e.ward_label,
  MAX(pu.ward_id) AS resolved_ward_id,
  MAX(pu.ward_name) AS resolved_ward_name,
  e.expected_count,
  COUNT(pu.id) AS actual_count,
  CASE WHEN COUNT(pu.id) = e.expected_count THEN 'PASS' ELSE 'FAIL' END AS status
FROM expected e
LEFT JOIN public.polling_units pu
  ON pu.lga_id = e.lga_id AND pu.code LIKE e.ra_prefix || '%'
GROUP BY e.lga_id, e.ra_prefix, e.ward_label, e.expected_count
ORDER BY e.lga_id, e.ra_prefix;

-- 3. Duplicate Codes Check (Expected: 0 rows)
SELECT code, COUNT(*) AS duplicate_count
FROM public.polling_units
GROUP BY code
HAVING COUNT(*) > 1;

-- 4. Foreign-Key & Hierarchy Integrity (Expected: all 0)
SELECT
  COUNT(*) FILTER (WHERE l.id IS NULL) AS missing_lga_refs_expected_0,
  COUNT(*) FILTER (WHERE w.id IS NULL) AS missing_ward_refs_expected_0,
  COUNT(*) FILTER (WHERE l.id IS NOT NULL AND w.id IS NOT NULL AND w.lga_id <> pu.lga_id) AS lga_ward_mismatches_expected_0
FROM public.polling_units pu
LEFT JOIN public.lgas l ON l.id = pu.lga_id
LEFT JOIN public.wards w ON w.id = pu.ward_id;

-- 5. Specific Toranka Bug Check (Yusuf Jago — 33-23-04-001)
SELECT
  pu.id,
  pu.lga_id,
  pu.lga_name,
  pu.ward_id,
  pu.ward_name,
  pu.name,
  pu.code,
  CASE
    WHEN pu.lga_id = 'lga-yabo'
     AND pu.code = '33-23-04-001'
     AND pu.name = 'TORAKAWA SHIYAR LELABA'
     AND w.lga_id = 'lga-yabo'
    THEN 'PASS'
    ELSE 'FAIL'
  END AS toranka_status
FROM public.polling_units pu
LEFT JOIN public.wards w ON w.id = pu.ward_id
WHERE pu.code = '33-23-04-001';

-- 6. Existing Valid Agent Assignments & Legacy Polling Unit Preservation Check
SELECT
  aa.id AS assignment_id,
  aa.agent_id,
  a.agent_name,
  a.status AS agent_status,
  aa.status AS assignment_status,
  aa.lga_id,
  aa.ward_id,
  aa.polling_unit_id,
  pu.name AS polling_unit_name,
  pu.code AS polling_unit_code,
  CASE WHEN pu.id IS NOT NULL AND a.id IS NOT NULL AND aa.lga_id = pu.lga_id AND aa.ward_id = pu.ward_id THEN 'PASS' ELSE 'FAIL' END AS integrity_status
FROM public.agent_assignments aa
LEFT JOIN public.polling_unit_agents a ON a.id = aa.agent_id
LEFT JOIN public.polling_units pu ON pu.id = aa.polling_unit_id
ORDER BY aa.created_at, aa.id;

-- 7. List All Foreign Keys Referencing public.polling_units
SELECT
  con.conname AS fk_name,
  src_nsp.nspname || '.' || src_rel.relname AS referencing_table,
  pg_get_constraintdef(con.oid) AS constraint_definition
FROM pg_constraint con
JOIN pg_class src_rel ON src_rel.oid = con.conrelid
JOIN pg_namespace src_nsp ON src_nsp.oid = src_rel.relnamespace
JOIN pg_class tgt_rel ON tgt_rel.oid = con.confrelid
JOIN pg_namespace tgt_nsp ON tgt_nsp.oid = tgt_rel.relnamespace
WHERE con.contype = 'f'
  AND tgt_nsp.nspname = 'public'
  AND tgt_rel.relname = 'polling_units'
ORDER BY referencing_table, fk_name;

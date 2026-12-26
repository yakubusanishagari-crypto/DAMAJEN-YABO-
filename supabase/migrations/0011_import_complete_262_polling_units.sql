-- ============================================================================
-- 0011_import_complete_262_polling_units.sql
-- Danmaje Yabo Election Portal — Complete 262 Polling Unit Production Import
--
-- TARGET SUPABASE PROJECT: nfnoeejwdtcrmynxffud
--
-- DATASET TOTALS (PROGRAMMATICALLY VALIDATED):
--   * Shagari LGA (lga-shagari, INEC 33-14): 148 polling units across 10 wards
--   * Yabo LGA    (lga-yabo,    INEC 33-23): 114 polling units across 10 wards
--   * GRAND TOTAL:                           262 polling units across 20 wards
--
-- SAFETY & NON-DESTRUCTIVE GUARANTEES:
--   1. Transactional: rolls back completely if ANY check or ward resolution fails.
--   2. Resolves every one of the 20 required wards dynamically from existing
--      public.wards rows — NEVER assumes ward IDs, NEVER guesses IDs, and
--      NEVER creates duplicate wards.
--   3. Fails loudly with the exact unresolved/ambiguous ward name(s) if any
--      required ward cannot be uniquely matched in public.wards.
--   4. Idempotent UPSERT keyed on public.polling_units.code:
--      - Preserves existing polling_units.id when code already exists.
--      - Preserves registered_voters when existing value > 0.
--      - Guards against deterministic ID collision on a different code.
--   5. Never deletes the 3 existing legacy polling_units records or touches
--      agent_assignments, polling_unit_agents, elections, or reports.
--   6. Never alters RLS policies, grants, auth users, or admin roles.
--   7. Never adds columns or inserts remark values.
--
-- RUN IN: Supabase Dashboard -> SQL Editor -> New Query -> Run
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. PRE-FLIGHT INSPECTION: Verify target LGAs exist in public.lgas
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_missing_lgas text;
BEGIN
  SELECT string_agg(req_lga, ', ' ORDER BY req_lga)
    INTO v_missing_lgas
  FROM unnest(ARRAY['lga-shagari', 'lga-yabo']) AS req_lga
  WHERE NOT EXISTS (SELECT 1 FROM public.lgas l WHERE l.id = req_lga);

  IF v_missing_lgas IS NOT NULL THEN
    RAISE EXCEPTION 'Aborting 0011: Required LGA ID(s) missing from public.lgas: %', v_missing_lgas;
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 2. DYNAMIC WARD RESOLUTION (NO HARDCODED ASSUMPTIONS, NO DUPLICATE WARDS)
--    Matches existing public.wards rows under the exact target lga_id.
--    Priority:
--      (a) exact canonical preferred ID (when present & under the same lga_id)
--      (b) exact normalized ward name match (case/quote/'ward' stripped)
--    Stops immediately if any ward resolves to 0 rows or >1 ambiguous rows.
-- ----------------------------------------------------------------------------
CREATE TEMP TABLE _required_wards_20 (
  lga_id text NOT NULL,
  ward_key text NOT NULL PRIMARY KEY,
  expected_count integer NOT NULL,
  preferred_id text NOT NULL,
  name_aliases text[] NOT NULL
) ON COMMIT DROP;

INSERT INTO _required_wards_20 (lga_id, ward_key, expected_count, preferred_id, name_aliases)
VALUES
  -- Shagari LGA (10 wards, 148 polling units)
  ('lga-shagari', 'Jaredi',      11, 'ward-shagari-6',  ARRAY['jaredi']),
  ('lga-shagari', 'Horo Birni',  10, 'ward-shagari-5',  ARRAY['horo birni']),
  ('lga-shagari', 'Dandin Mahe', 23, 'ward-shagari-3',  ARRAY['dandin mahe']),
  ('lga-shagari', 'Kambama',     10, 'ward-shagari-8',  ARRAY['kambama']),
  ('lga-shagari', 'Gangam',      11, 'ward-shagari-4',  ARRAY['gangam']),
  ('lga-shagari', 'Lambara',     18, 'ward-shagari-9',  ARRAY['lambara']),
  ('lga-shagari', 'Shagari',     22, 'ward-shagari-1',  ARRAY['shagari', 'shagari south']),
  ('lga-shagari', 'Sanyinnawal', 16, 'ward-shagari-11', ARRAY['sanyinnawal', 'sanyinna']),
  ('lga-shagari', 'Kajiji',      15, 'ward-shagari-7',  ARRAY['kajiji']),
  ('lga-shagari', 'Mandera',     12, 'ward-shagari-10', ARRAY['mandera']),
  -- Yabo LGA (10 wards, 114 polling units)
  ('lga-yabo', 'Fakka',          12, 'ward-yabo-6',     ARRAY['fakka']),
  ('lga-yabo', 'Bingaje',        11, 'ward-yabo-4',     ARRAY['bingaje']),
  ('lga-yabo', 'Binji',           8, 'ward-yabo-binji', ARRAY['binji']),
  ('lga-yabo', 'Torankawa',      11, 'ward-yabo-8',     ARRAY['torankawa', 'toranka']),
  ('lga-yabo', 'Ruggar Iya',     13, 'ward-yabo-7',     ARRAY['ruggar iya']),
  ('lga-yabo', 'Yabo A',         18, 'ward-yabo-a',     ARRAY['yabo a']),
  ('lga-yabo', 'Yabo B',         16, 'ward-yabo-b',     ARRAY['yabo b']),
  ('lga-yabo', 'Kilgori',         9, 'ward-yabo-3',     ARRAY['kilgori']),
  ('lga-yabo', 'Birniruwa',       6, 'ward-yabo-5',     ARRAY['birniruwa', 'birnin ruwa']),
  ('lga-yabo', 'Bakale',         10, 'ward-yabo-9',     ARRAY['bakale']);

CREATE TEMP TABLE _resolved_wards_20 (
  ward_key text PRIMARY KEY,
  lga_id text NOT NULL,
  lga_name text NOT NULL,
  ward_id text NOT NULL,
  ward_name text NOT NULL,
  expected_count integer NOT NULL
) ON COMMIT DROP;

DO $$
DECLARE
  rec record;
  v_match_id text;
  v_match_name text;
  v_lga_name text;
  v_match_count integer;
  v_unresolved text := '';
BEGIN
  FOR rec IN SELECT * FROM _required_wards_20 ORDER BY lga_id, ward_key LOOP
    SELECT l.name INTO v_lga_name FROM public.lgas l WHERE l.id = rec.lga_id;

    -- Strategy 1: Exact preferred ID under the same lga_id
    SELECT COUNT(*), MIN(w.id), MIN(w.name)
      INTO v_match_count, v_match_id, v_match_name
    FROM public.wards w
    WHERE w.lga_id = rec.lga_id
      AND w.id = rec.preferred_id;

    -- Strategy 2: Unique normalized ward name alias under the same lga_id
    IF v_match_count = 0 THEN
      SELECT COUNT(*), MIN(w.id), MIN(w.name)
        INTO v_match_count, v_match_id, v_match_name
      FROM public.wards w
      WHERE w.lga_id = rec.lga_id
        AND trim(
              regexp_replace(
                regexp_replace(
                  regexp_replace(lower(trim(w.name)), '[''"`]', '', 'g'),
                  '\s+ward$', '', 'i'
                ),
                '\s+', ' ', 'g'
              )
            ) = ANY(rec.name_aliases);
    END IF;

    IF v_match_count = 1 THEN
      INSERT INTO _resolved_wards_20 (ward_key, lga_id, lga_name, ward_id, ward_name, expected_count)
      VALUES (rec.ward_key, rec.lga_id, v_lga_name, v_match_id, v_match_name, rec.expected_count);
    ELSIF v_match_count = 0 THEN
      v_unresolved := v_unresolved || format(E'\n  - UNRESOLVED: %s (%s) — no matching row in public.wards', rec.ward_key, rec.lga_id);
    ELSE
      v_unresolved := v_unresolved || format(E'\n  - AMBIGUOUS (%s matches): %s (%s)', v_match_count, rec.ward_key, rec.lga_id);
    END IF;
  END LOOP;

  IF length(v_unresolved) > 0 THEN
    RAISE EXCEPTION 'Aborting 0011: Cannot safely resolve all 20 required wards in public.wards without guessing or creating duplicates:%', v_unresolved;
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 3. STAGING TABLE: EXACT 262 SUPPLIED POLLING UNITS (VERBATIM NAMES & CODES)
-- ----------------------------------------------------------------------------
CREATE TEMP TABLE _source_polling_units_262 (
  id text NOT NULL,
  lga_id text NOT NULL,
  ward_key text NOT NULL,
  name text NOT NULL,
  code text NOT NULL PRIMARY KEY,
  registered_voters integer NOT NULL DEFAULT 0
) ON COMMIT DROP;

INSERT INTO _source_polling_units_262 (id, lga_id, ward_key, name, code, registered_voters)
VALUES
  -- ======================== SHAGARI LGA (148 RECORDS) ========================
  ('pu-shagari-331401001', 'lga-shagari', 'Jaredi', 'JAREDI SHIYAR MAJIKIRA - M.P.S', '33-14-01-001', 0),
  ('pu-shagari-331401002', 'lga-shagari', 'Jaredi', 'JAREDI SHIYAR MAGAJI', '33-14-01-002', 0),
  ('pu-shagari-331401003', 'lga-shagari', 'Jaredi', 'TSAFARI', '33-14-01-003', 0),
  ('pu-shagari-331401004', 'lga-shagari', 'Jaredi', 'NAKUZU', '33-14-01-004', 0),
  ('pu-shagari-331401005', 'lga-shagari', 'Jaredi', 'RUNJIN BUZU', '33-14-01-005', 0),
  ('pu-shagari-331401006', 'lga-shagari', 'Jaredi', 'RUGGAR GAMAU', '33-14-01-006', 0),
  ('pu-shagari-331401007', 'lga-shagari', 'Jaredi', 'SIRE', '33-14-01-007', 0),
  ('pu-shagari-331401008', 'lga-shagari', 'Jaredi', 'RUGGAR TUDU', '33-14-01-008', 0),
  ('pu-shagari-331401009', 'lga-shagari', 'Jaredi', 'RUNTUWO', '33-14-01-009', 0),
  ('pu-shagari-331401010', 'lga-shagari', 'Jaredi', 'LUDI', '33-14-01-010', 0),
  ('pu-shagari-331401011', 'lga-shagari', 'Jaredi', 'RUGAR AYA DISPENSARY', '33-14-01-011', 0),
  ('pu-shagari-331402001', 'lga-shagari', 'Horo Birni', 'SHIYAR DANGALADIMA', '33-14-02-001', 0),
  ('pu-shagari-331402002', 'lga-shagari', 'Horo Birni', 'SHIYAR MAGAGI - KASUWA', '33-14-02-002', 0),
  ('pu-shagari-331402003', 'lga-shagari', 'Horo Birni', 'SHIYAR DIKKO - HORO PRI.SCHOOL', '33-14-02-003', 0),
  ('pu-shagari-331402004', 'lga-shagari', 'Horo Birni', 'HORO DANBARO SHIYAR WALI - SHIGAR WALI', '33-14-02-004', 0),
  ('pu-shagari-331402005', 'lga-shagari', 'Horo Birni', 'HORO DANBARO SHIYAR UBAN DAWAKI', '33-14-02-005', 0),
  ('pu-shagari-331402006', 'lga-shagari', 'Horo Birni', 'SABARA M.P.S', '33-14-02-006', 0),
  ('pu-shagari-331402007', 'lga-shagari', 'Horo Birni', 'RUGGAR YARA/DUSTE', '33-14-02-007', 0),
  ('pu-shagari-331402008', 'lga-shagari', 'Horo Birni', 'BIRI ZANGO', '33-14-02-008', 0),
  ('pu-shagari-331402009', 'lga-shagari', 'Horo Birni', 'KAURARE/KAURARE', '33-14-02-009', 0),
  ('pu-shagari-331402010', 'lga-shagari', 'Horo Birni', 'GIDAN AGIGGI', '33-14-02-010', 0),
  ('pu-shagari-331403001', 'lga-shagari', 'Dandin Mahe', 'SHIYAR MAGAJI MAMMAN/DANDIN MAHE', '33-14-03-001', 0),
  ('pu-shagari-331403002', 'lga-shagari', 'Dandin Mahe', 'SHIYAR MAGAJI BAWA', '33-14-03-002', 0),
  ('pu-shagari-331403003', 'lga-shagari', 'Dandin Mahe', 'SHIYAR GALADIMA', '33-14-03-003', 0),
  ('pu-shagari-331403004', 'lga-shagari', 'Dandin Mahe', 'HELMOWO / RUMBUKI', '33-14-03-004', 0),
  ('pu-shagari-331403005', 'lga-shagari', 'Dandin Mahe', 'R/AKALI / SESSEDA', '33-14-03-005', 0),
  ('pu-shagari-331403006', 'lga-shagari', 'Dandin Mahe', 'MABERA GIDAN SALAU', '33-14-03-006', 0),
  ('pu-shagari-331403007', 'lga-shagari', 'Dandin Mahe', 'RUGGAR MALAM', '33-14-03-007', 0),
  ('pu-shagari-331403008', 'lga-shagari', 'Dandin Mahe', 'KWACIYO / LAKATI', '33-14-03-008', 0),
  ('pu-shagari-331403009', 'lga-shagari', 'Dandin Mahe', 'GINGA KANWURI MAIDABO', '33-14-03-009', 0),
  ('pu-shagari-331403010', 'lga-shagari', 'Dandin Mahe', 'GINGA MPS', '33-14-03-010', 0),
  ('pu-shagari-331403011', 'lga-shagari', 'Dandin Mahe', 'ZANGO / KAURARE', '33-14-03-011', 0),
  ('pu-shagari-331403012', 'lga-shagari', 'Dandin Mahe', 'ASARARA', '33-14-03-012', 0),
  ('pu-shagari-331403013', 'lga-shagari', 'Dandin Mahe', 'RUGGAR MAGAJI/KAGAT', '33-14-03-013', 0),
  ('pu-shagari-331403014', 'lga-shagari', 'Dandin Mahe', 'GWANAI', '33-14-03-014', 0),
  ('pu-shagari-331403015', 'lga-shagari', 'Dandin Mahe', 'GWAMMANAN/RUGGAR YAMMA', '33-14-03-015', 0),
  ('pu-shagari-331403016', 'lga-shagari', 'Dandin Mahe', 'MANAJI/RUGGAR FAKO', '33-14-03-016', 0),
  ('pu-shagari-331403017', 'lga-shagari', 'Dandin Mahe', 'GIDAN MAGANA', '33-14-03-017', 0),
  ('pu-shagari-331403018', 'lga-shagari', 'Dandin Mahe', 'ILLELA/ERA', '33-14-03-018', 0),
  ('pu-shagari-331403019', 'lga-shagari', 'Dandin Mahe', '1- MAGAJI MODEL PRI. SCH.', '33-14-03-019', 0),
  ('pu-shagari-331403020', 'lga-shagari', 'Dandin Mahe', '2- NATIONAL PRI. HEALTH CARE', '33-14-03-020', 0),
  ('pu-shagari-331403021', 'lga-shagari', 'Dandin Mahe', 'SHIYAR MAGAJI BAWA ISLAMIYYA', '33-14-03-021', 0),
  ('pu-shagari-331403022', 'lga-shagari', 'Dandin Mahe', 'GOVERNMENT DAY SEC SCH', '33-14-03-022', 0),
  ('pu-shagari-331403023', 'lga-shagari', 'Dandin Mahe', 'M. GARI ALONG MABERA PATHWAY', '33-14-03-023', 0),
  ('pu-shagari-331404001', 'lga-shagari', 'Kambama', 'SABON GARI/SHIYAR MAGAJI - PRI.SCHOOL/SHIYAR MAGAJI KANBAMA', '33-14-04-001', 0),
  ('pu-shagari-331404002', 'lga-shagari', 'Kambama', 'SHIYAR DANGALADIMA - KANBAMA', '33-14-04-002', 0),
  ('pu-shagari-331404003', 'lga-shagari', 'Kambama', 'MAZOJI - MAGAJI', '33-14-04-003', 0),
  ('pu-shagari-331404004', 'lga-shagari', 'Kambama', 'SULLUBAWA', '33-14-04-004', 0),
  ('pu-shagari-331404005', 'lga-shagari', 'Kambama', 'RINAYE/SHIYAR TUDU', '33-14-04-005', 0),
  ('pu-shagari-331404006', 'lga-shagari', 'Kambama', 'RINAYE - SHIYAR HAKIMI', '33-14-04-006', 0),
  ('pu-shagari-331404007', 'lga-shagari', 'Kambama', 'TUDUN SAMBERU', '33-14-04-007', 0),
  ('pu-shagari-331404008', 'lga-shagari', 'Kambama', 'GIDAN HUSAINI', '33-14-04-008', 0),
  ('pu-shagari-331404009', 'lga-shagari', 'Kambama', 'GWARGAWO', '33-14-04-009', 0),
  ('pu-shagari-331404010', 'lga-shagari', 'Kambama', 'JUNIOR SEC. SCH. KAMBAMA', '33-14-04-010', 0),
  ('pu-shagari-331405001', 'lga-shagari', 'Gangam', 'GAMGAM - MODEL PRI.SCHOOL', '33-14-05-001', 0),
  ('pu-shagari-331405002', 'lga-shagari', 'Gangam', 'GAMGAM - BADI', '33-14-05-002', 0),
  ('pu-shagari-331405003', 'lga-shagari', 'Gangam', 'RUGGAR BUDA', '33-14-05-003', 0),
  ('pu-shagari-331405004', 'lga-shagari', 'Gangam', 'TAKALMAWA/TAKALMAWA', '33-14-05-004', 0),
  ('pu-shagari-331405005', 'lga-shagari', 'Gangam', 'LUNGU', '33-14-05-005', 0),
  ('pu-shagari-331405006', 'lga-shagari', 'Gangam', 'TUNGAR BARKI', '33-14-05-006', 0),
  ('pu-shagari-331405007', 'lga-shagari', 'Gangam', 'ASKE DODO', '33-14-05-007', 0),
  ('pu-shagari-331405008', 'lga-shagari', 'Gangam', 'BANGA HURDU', '33-14-05-008', 0),
  ('pu-shagari-331405009', 'lga-shagari', 'Gangam', 'YANDUN DAJI', '33-14-05-009', 0),
  ('pu-shagari-331405010', 'lga-shagari', 'Gangam', 'LOKOKA', '33-14-05-010', 0),
  ('pu-shagari-331405011', 'lga-shagari', 'Gangam', 'GANGAM DISPENSARY', '33-14-05-011', 0),
  ('pu-shagari-331406001', 'lga-shagari', 'Lambara', 'LAMBARA - MODEL PRI.SCHOOL', '33-14-06-001', 0),
  ('pu-shagari-331406002', 'lga-shagari', 'Lambara', 'LAMBARA - SHIYAR KOFAR', '33-14-06-002', 0),
  ('pu-shagari-331406003', 'lga-shagari', 'Lambara', 'ILLELA/KAURA - ILLELA DABORE', '33-14-06-003', 0),
  ('pu-shagari-331406004', 'lga-shagari', 'Lambara', 'DUWOJI / DALJAN - DUNDEJI', '33-14-06-004', 0),
  ('pu-shagari-331406005', 'lga-shagari', 'Lambara', 'GIDAN BAURA/ELA - ELA', '33-14-06-005', 0),
  ('pu-shagari-331406006', 'lga-shagari', 'Lambara', 'GIDAN S/YAKI BADIYAWA - BADIYAWA', '33-14-06-006', 0),
  ('pu-shagari-331406007', 'lga-shagari', 'Lambara', 'DORUWA - DORUWA', '33-14-06-007', 0),
  ('pu-shagari-331406008', 'lga-shagari', 'Lambara', 'GIDAN TUDU/GIDAN ARDO-SHIYAR ARDO', '33-14-06-008', 0),
  ('pu-shagari-331406009', 'lga-shagari', 'Lambara', 'BELA - BELA', '33-14-06-009', 0),
  ('pu-shagari-331406010', 'lga-shagari', 'Lambara', 'GIDAN MASHAYA - SHIYAR MASHAYAU', '33-14-06-010', 0),
  ('pu-shagari-331406011', 'lga-shagari', 'Lambara', 'GIDAN BUNGA/GARIN BUNGA', '33-14-06-011', 0),
  ('pu-shagari-331406012', 'lga-shagari', 'Lambara', 'GIDAN GAMBO - GARIN GIDAN GAMBO', '33-14-06-012', 0),
  ('pu-shagari-331406013', 'lga-shagari', 'Lambara', 'JANDUTSI - SHIYAR HAKIMI', '33-14-06-013', 0),
  ('pu-shagari-331406014', 'lga-shagari', 'Lambara', 'BAKYA - GARIN BAKYA', '33-14-06-014', 0),
  ('pu-shagari-331406015', 'lga-shagari', 'Lambara', 'GULORU - SHIYAR MAKERA', '33-14-06-015', 0),
  ('pu-shagari-331406016', 'lga-shagari', 'Lambara', 'LAMBARA PRIMARY HEALTH CARE', '33-14-06-016', 0),
  ('pu-shagari-331406017', 'lga-shagari', 'Lambara', 'JUNIOR SECONDARY SHOOL LAMBARA', '33-14-06-017', 0),
  ('pu-shagari-331406018', 'lga-shagari', 'Lambara', 'DORUWA PRIMARY SCHOOL', '33-14-06-018', 0),
  ('pu-shagari-331407001', 'lga-shagari', 'Shagari', 'SHIYAR MAGAJI - SHIYAR SHAGARI', '33-14-07-001', 0),
  ('pu-shagari-331407002', 'lga-shagari', 'Shagari', 'SHIYAR BIRNI - SHAGARI', '33-14-07-002', 0),
  ('pu-shagari-331407003', 'lga-shagari', 'Shagari', 'G.S.S SHAGARI', '33-14-07-003', 0),
  ('pu-shagari-331407004', 'lga-shagari', 'Shagari', 'CHOFAL', '33-14-07-004', 0),
  ('pu-shagari-331407005', 'lga-shagari', 'Shagari', 'KAURA/SHIYAR HAKIMI', '33-14-07-005', 0),
  ('pu-shagari-331407006', 'lga-shagari', 'Shagari', 'WANKE - MASALLACI', '33-14-07-006', 0),
  ('pu-shagari-331407007', 'lga-shagari', 'Shagari', 'WANKE - MAKERA', '33-14-07-007', 0),
  ('pu-shagari-331407008', 'lga-shagari', 'Shagari', 'MARAKE MODEL PRI.SCHOOL', '33-14-07-008', 0),
  ('pu-shagari-331407009', 'lga-shagari', 'Shagari', 'GADARA - SHIYAR HAKIMI', '33-14-07-009', 0),
  ('pu-shagari-331407010', 'lga-shagari', 'Shagari', 'HAURA - PRI.SCHOOL', '33-14-07-010', 0),
  ('pu-shagari-331407011', 'lga-shagari', 'Shagari', 'TUNGAR BAWA - SHIYAR HAKIMI', '33-14-07-011', 0),
  ('pu-shagari-331407012', 'lga-shagari', 'Shagari', 'JAN ZOMO', '33-14-07-012', 0),
  ('pu-shagari-331407013', 'lga-shagari', 'Shagari', 'SAGE - SAGE FILI', '33-14-07-013', 0),
  ('pu-shagari-331407014', 'lga-shagari', 'Shagari', 'SHAGARI J.S.S', '33-14-07-014', 0),
  ('pu-shagari-331407015', 'lga-shagari', 'Shagari', '1- LOCAL GOVT. EDU. AUTHORITY', '33-14-07-015', 0),
  ('pu-shagari-331407016', 'lga-shagari', 'Shagari', '30 HOUSES ESTATE', '33-14-07-016', 0),
  ('pu-shagari-331407017', 'lga-shagari', 'Shagari', '2-MAGAJI RUFA''I ISLAMIYYA SCH.', '33-14-07-017', 0),
  ('pu-shagari-331407018', 'lga-shagari', 'Shagari', '1-SHIYAR GEBE FILIN MALAM', '33-14-07-018', 0),
  ('pu-shagari-331407019', 'lga-shagari', 'Shagari', 'ILLELA PRIMARY SCHOOL', '33-14-07-019', 0),
  ('pu-shagari-331407020', 'lga-shagari', 'Shagari', 'TAKALAHIYA GIDAN TUDU', '33-14-07-020', 0),
  ('pu-shagari-331407021', 'lga-shagari', 'Shagari', 'WANKE PRIMARY SCHOOL', '33-14-07-021', 0),
  ('pu-shagari-331407022', 'lga-shagari', 'Shagari', '2-ZAMAU DANFILI', '33-14-07-022', 0),
  ('pu-shagari-331408001', 'lga-shagari', 'Sanyinnawal', 'SANYINNAWAL - SHIYAR YAMMA', '33-14-08-001', 0),
  ('pu-shagari-331408002', 'lga-shagari', 'Sanyinnawal', 'SANYINNAWAL/KANWURI', '33-14-08-002', 0),
  ('pu-shagari-331408003', 'lga-shagari', 'Sanyinnawal', 'SANYINNAWAL YARDUTSI', '33-14-08-003', 0),
  ('pu-shagari-331408004', 'lga-shagari', 'Sanyinnawal', 'RUNJIN KAKA', '33-14-08-004', 0),
  ('pu-shagari-331408005', 'lga-shagari', 'Sanyinnawal', 'KAROGA - SHIYAR HAKIMI', '33-14-08-005', 0),
  ('pu-shagari-331408006', 'lga-shagari', 'Sanyinnawal', 'TOFA - GARIN TOFA', '33-14-08-006', 0),
  ('pu-shagari-331408007', 'lga-shagari', 'Sanyinnawal', 'BADUKA/YOLA/NAHUCE', '33-14-08-007', 0),
  ('pu-shagari-331408008', 'lga-shagari', 'Sanyinnawal', 'KALANGU', '33-14-08-008', 0),
  ('pu-shagari-331408009', 'lga-shagari', 'Sanyinnawal', 'KAURARE/YAR-GUSAU', '33-14-08-009', 0),
  ('pu-shagari-331408010', 'lga-shagari', 'Sanyinnawal', 'BULANYAKI/KABAWA - KABAWA', '33-14-08-010', 0),
  ('pu-shagari-331408011', 'lga-shagari', 'Sanyinnawal', 'BULANYAKI - ZAMFARAWA', '33-14-08-011', 0),
  ('pu-shagari-331408012', 'lga-shagari', 'Sanyinnawal', 'BULANYAKI/MARINA', '33-14-08-012', 0),
  ('pu-shagari-331408013', 'lga-shagari', 'Sanyinnawal', 'KAROGA - PPRI.SCHOOL', '33-14-08-013', 0),
  ('pu-shagari-331408014', 'lga-shagari', 'Sanyinnawal', 'SHIYAR BAREBARI', '33-14-08-014', 0),
  ('pu-shagari-331408015', 'lga-shagari', 'Sanyinnawal', 'SHIYAR BARGAWA', '33-14-08-015', 0),
  ('pu-shagari-331408016', 'lga-shagari', 'Sanyinnawal', 'RUNJIN KAKA PRIMARY HEALTH CARE', '33-14-08-016', 0),
  ('pu-shagari-331409001', 'lga-shagari', 'Kajiji', 'KAJIJI - SHIYAR SANNA', '33-14-09-001', 0),
  ('pu-shagari-331409002', 'lga-shagari', 'Kajiji', 'KAJIJI - SHIYAR AJIYA GAMAGIRA', '33-14-09-002', 0),
  ('pu-shagari-331409003', 'lga-shagari', 'Kajiji', 'KAJIJI - SHIYAR AJIYA', '33-14-09-003', 0),
  ('pu-shagari-331409004', 'lga-shagari', 'Kajiji', 'KESOJE - SHIYAR HAKIMI', '33-14-09-004', 0),
  ('pu-shagari-331409005', 'lga-shagari', 'Kajiji', 'KESOJE - PRI.SCHOOL', '33-14-09-005', 0),
  ('pu-shagari-331409006', 'lga-shagari', 'Kajiji', 'AGGUR - SHIYAR HAKIMI', '33-14-09-006', 0),
  ('pu-shagari-331409007', 'lga-shagari', 'Kajiji', 'B / TUDUN SHIBKAU - SH HAKIMI', '33-14-09-007', 0),
  ('pu-shagari-331409008', 'lga-shagari', 'Kajiji', 'GIDAN DANGARA - GIDAN DANGARA', '33-14-09-008', 0),
  ('pu-shagari-331409009', 'lga-shagari', 'Kajiji', 'GIDAN DANGARA - SHIYAR HAKIMI', '33-14-09-009', 0),
  ('pu-shagari-331409010', 'lga-shagari', 'Kajiji', 'LAFIYAR BATURE - PRI.SCHOOL', '33-14-09-010', 0),
  ('pu-shagari-331409011', 'lga-shagari', 'Kajiji', 'BUSAWA TASHAR KAJIJI', '33-14-09-011', 0),
  ('pu-shagari-331409012', 'lga-shagari', 'Kajiji', 'ASARARA - SHIYAR HAKIMI', '33-14-09-012', 0),
  ('pu-shagari-331409013', 'lga-shagari', 'Kajiji', 'RUGGA PRI SCHOOL', '33-14-09-013', 0),
  ('pu-shagari-331409014', 'lga-shagari', 'Kajiji', 'KAJIJI-J.S.S', '33-14-09-014', 0),
  ('pu-shagari-331409015', 'lga-shagari', 'Kajiji', 'SHIYAR SANNA DISPENSARY', '33-14-09-015', 0),
  ('pu-shagari-331410001', 'lga-shagari', 'Mandera', 'MANDERA - SHIYAR AJIYA', '33-14-10-001', 0),
  ('pu-shagari-331410002', 'lga-shagari', 'Mandera', 'MANDERA - SHIYAR ZARUMAI', '33-14-10-002', 0),
  ('pu-shagari-331410003', 'lga-shagari', 'Mandera', 'HAUSARE - SHIYAR HAKIMI', '33-14-10-003', 0),
  ('pu-shagari-331410004', 'lga-shagari', 'Mandera', 'DARIN GURU - SHIYAR HAKIMI', '33-14-10-004', 0),
  ('pu-shagari-331410005', 'lga-shagari', 'Mandera', 'DARIN GURU - SHIYAR YAMMA', '33-14-10-005', 0),
  ('pu-shagari-331410006', 'lga-shagari', 'Mandera', 'GIDAN TUDU - SHIYAR GABAS', '33-14-10-006', 0),
  ('pu-shagari-331410007', 'lga-shagari', 'Mandera', 'GIDAN TUDU - SHIYAR SABINI BIRNI', '33-14-10-007', 0),
  ('pu-shagari-331410008', 'lga-shagari', 'Mandera', 'GIDAN BUHARI', '33-14-10-008', 0),
  ('pu-shagari-331410009', 'lga-shagari', 'Mandera', 'DARHAMAN', '33-14-10-009', 0),
  ('pu-shagari-331410010', 'lga-shagari', 'Mandera', 'SEBORE', '33-14-10-010', 0),
  ('pu-shagari-331410011', 'lga-shagari', 'Mandera', 'GIDAN GAYYA', '33-14-10-011', 0),
  ('pu-shagari-331410012', 'lga-shagari', 'Mandera', 'DARIN GURU MODEL PRI. SCH.', '33-14-10-012', 0),
  -- ========================= YABO LGA (114 RECORDS) ==========================
  ('pu-yabo-332301001', 'lga-yabo', 'Fakka', 'SHIYAR SARKIN BURMI FAKKA', '33-23-01-001', 0),
  ('pu-yabo-332301002', 'lga-yabo', 'Fakka', 'SHIYAR SABON GARI', '33-23-01-002', 0),
  ('pu-yabo-332301003', 'lga-yabo', 'Fakka', 'SHIYAR SHAMAKI', '33-23-01-003', 0),
  ('pu-yabo-332301004', 'lga-yabo', 'Fakka', 'RUGGAR KAYA', '33-23-01-004', 0),
  ('pu-yabo-332301005', 'lga-yabo', 'Fakka', 'SHIYAR FADA GUDUREGA/GUDUREGA', '33-23-01-005', 0),
  ('pu-yabo-332301006', 'lga-yabo', 'Fakka', 'SHIYAR AJIYA/GUDUREGA', '33-23-01-006', 0),
  ('pu-yabo-332301007', 'lga-yabo', 'Fakka', 'KOYO/KOYO/OLO BAWA/GIDAN HAMMADU', '33-23-01-007', 0),
  ('pu-yabo-332301008', 'lga-yabo', 'Fakka', 'BIRNI USMAN', '33-23-01-008', 0),
  ('pu-yabo-332301009', 'lga-yabo', 'Fakka', 'FAKKA/KWAK KWANAWA', '33-23-01-009', 0),
  ('pu-yabo-332301010', 'lga-yabo', 'Fakka', 'ASIBITIN FAKKA', '33-23-01-010', 0),
  ('pu-yabo-332301011', 'lga-yabo', 'Fakka', 'GIDAN RUWA SABON GARI FAKKA', '33-23-01-011', 0),
  ('pu-yabo-332301012', 'lga-yabo', 'Fakka', 'GUDUREGA PRIMARY SCHOOL', '33-23-01-012', 0),
  ('pu-yabo-332302001', 'lga-yabo', 'Bingaje', 'BENGAJE/TAGULE', '33-23-02-001', 0),
  ('pu-yabo-332302002', 'lga-yabo', 'Bingaje', 'LAMBOGEL/BUSA', '33-23-02-002', 0),
  ('pu-yabo-332302003', 'lga-yabo', 'Bingaje', 'DONO/JAKIRI', '33-23-02-003', 0),
  ('pu-yabo-332302004', 'lga-yabo', 'Bingaje', 'GWARGAWO/GWARGAWO FAIDAU KWAINO', '33-23-02-004', 0),
  ('pu-yabo-332302005', 'lga-yabo', 'Bingaje', 'LABAS/LABAS CHANCHAMA', '33-23-02-005', 0),
  ('pu-yabo-332302006', 'lga-yabo', 'Bingaje', 'SABARA K/GARI', '33-23-02-006', 0),
  ('pu-yabo-332302007', 'lga-yabo', 'Bingaje', 'ADIGA/MAKERA ADIGA', '33-23-02-007', 0),
  ('pu-yabo-332302008', 'lga-yabo', 'Bingaje', 'TAGULE PRI. SCHOOL', '33-23-02-008', 0),
  ('pu-yabo-332302009', 'lga-yabo', 'Bingaje', 'BUSA DANFILI', '33-23-02-009', 0),
  ('pu-yabo-332302010', 'lga-yabo', 'Bingaje', 'JAKIRI DAN FILI', '33-23-02-010', 0),
  ('pu-yabo-332302011', 'lga-yabo', 'Bingaje', 'RIJIYAR DONO', '33-23-02-011', 0),
  ('pu-yabo-332303001', 'lga-yabo', 'Binji', 'BINJI SHIYAR YABO', '33-23-03-001', 0),
  ('pu-yabo-332303002', 'lga-yabo', 'Binji', 'BINJI SHIYAR ALKALIJE', '33-23-03-002', 0),
  ('pu-yabo-332303003', 'lga-yabo', 'Binji', 'BIRNIN BULDI/SHIYAR HAKIMI BULDI', '33-23-03-003', 0),
  ('pu-yabo-332303004', 'lga-yabo', 'Binji', 'YAKANARE', '33-23-03-004', 0),
  ('pu-yabo-332303005', 'lga-yabo', 'Binji', 'KIBIYARE', '33-23-03-005', 0),
  ('pu-yabo-332303006', 'lga-yabo', 'Binji', 'TILEN GALABDU', '33-23-03-006', 0),
  ('pu-yabo-332303007', 'lga-yabo', 'Binji', 'JSS BINJI SHIYAR YABO', '33-23-03-007', 0),
  ('pu-yabo-332303008', 'lga-yabo', 'Binji', 'GYEBIN KWAYI SHIYAR ALKALEJI', '33-23-03-008', 0),
  ('pu-yabo-332304001', 'lga-yabo', 'Torankawa', 'TORAKAWA SHIYAR LELABA', '33-23-04-001', 0),
  ('pu-yabo-332304002', 'lga-yabo', 'Torankawa', 'SHIYAR GALADIMA TORANKAWA', '33-23-04-002', 0),
  ('pu-yabo-332304003', 'lga-yabo', 'Torankawa', 'GAMMA/GAMA/GAMA-GAMA', '33-23-04-003', 0),
  ('pu-yabo-332304004', 'lga-yabo', 'Torankawa', 'BUL-BULI/BUL-BULI', '33-23-04-004', 0),
  ('pu-yabo-332304005', 'lga-yabo', 'Torankawa', 'MUZA/KUREBU', '33-23-04-005', 0),
  ('pu-yabo-332304006', 'lga-yabo', 'Torankawa', 'DAGWARGA DIKKO/DAGWARGA DIKKO', '33-23-04-006', 0),
  ('pu-yabo-332304007', 'lga-yabo', 'Torankawa', 'DAGARGA/DAGWARGA UBANDAWAKI', '33-23-04-007', 0),
  ('pu-yabo-332304008', 'lga-yabo', 'Torankawa', 'BAWA BISA/GIDAN GAMJI', '33-23-04-008', 0),
  ('pu-yabo-332304009', 'lga-yabo', 'Torankawa', 'GELA TOFARKA', '33-23-04-009', 0),
  ('pu-yabo-332304010', 'lga-yabo', 'Torankawa', 'FILIN KWARA SHIYAR GALADIMA', '33-23-04-010', 0),
  ('pu-yabo-332304011', 'lga-yabo', 'Torankawa', 'SHIYAR LELABA RIJIYAR KANWURI', '33-23-04-011', 0),
  ('pu-yabo-332305001', 'lga-yabo', 'Ruggar Iya', 'RUGGAR IYA', '33-23-05-001', 0),
  ('pu-yabo-332305002', 'lga-yabo', 'Ruggar Iya', 'DANBALLO/DANBALLO', '33-23-05-002', 0),
  ('pu-yabo-332305003', 'lga-yabo', 'Ruggar Iya', 'DAGA SHIYAR MAGAJI MAIZANE', '33-23-05-003', 0),
  ('pu-yabo-332305004', 'lga-yabo', 'Ruggar Iya', 'YAR CERA', '33-23-05-004', 0),
  ('pu-yabo-332305005', 'lga-yabo', 'Ruggar Iya', 'MAGABCIN SARKI', '33-23-05-005', 0),
  ('pu-yabo-332305006', 'lga-yabo', 'Ruggar Iya', 'ZEZI/RUGALDU', '33-23-05-006', 0),
  ('pu-yabo-332305007', 'lga-yabo', 'Ruggar Iya', 'MUZURU GIDAN GALMA', '33-23-05-007', 0),
  ('pu-yabo-332305008', 'lga-yabo', 'Ruggar Iya', 'ZAMFARAWA/TSIRA MUDU', '33-23-05-008', 0),
  ('pu-yabo-332305009', 'lga-yabo', 'Ruggar Iya', 'RUGGAR GABASMAGABUN MARAFA', '33-23-05-009', 0),
  ('pu-yabo-332305010', 'lga-yabo', 'Ruggar Iya', 'GOMARA/KAURATABA KETARE', '33-23-05-010', 0),
  ('pu-yabo-332305011', 'lga-yabo', 'Ruggar Iya', 'RUGGAR KIJO', '33-23-05-011', 0),
  ('pu-yabo-332305012', 'lga-yabo', 'Ruggar Iya', 'RUGGA GABAS MPS', '33-23-05-012', 0),
  ('pu-yabo-332305013', 'lga-yabo', 'Ruggar Iya', 'ASIBITIN DAGAWA', '33-23-05-013', 0),
  ('pu-yabo-332306001', 'lga-yabo', 'Yabo A', 'SHIYAR FEGIN RAFI/S/FAWA', '33-23-06-001', 0),
  ('pu-yabo-332306002', 'lga-yabo', 'Yabo A', 'SHIYAR UBANDA WAKI/G/LIMAN', '33-23-06-002', 0),
  ('pu-yabo-332306003', 'lga-yabo', 'Yabo A', 'SHIYAR MAGAJI/G/S/MUZA', '33-23-06-003', 0),
  ('pu-yabo-332306004', 'lga-yabo', 'Yabo A', 'ADDAN/SHIYAR SARKIN DUTSE', '33-23-06-004', 0),
  ('pu-yabo-332306005', 'lga-yabo', 'Yabo A', 'MAZAREN GABAS/G/HAKIMI', '33-23-06-005', 0),
  ('pu-yabo-332306006', 'lga-yabo', 'Yabo A', 'BULLA GAS/P/S', '33-23-06-006', 0),
  ('pu-yabo-332306007', 'lga-yabo', 'Yabo A', 'BABBAN RUMJI PRY SCH', '33-23-06-007', 0),
  ('pu-yabo-332306008', 'lga-yabo', 'Yabo A', 'MAZAREN YAMMA/GARKAR HAKIMI', '33-23-06-008', 0),
  ('pu-yabo-332306009', 'lga-yabo', 'Yabo A', 'ADDAN SHIYAR HAKIMI', '33-23-06-009', 0),
  ('pu-yabo-332306010', 'lga-yabo', 'Yabo A', 'SHIYAR FEGIN RAFI/J.N.I P/S', '33-23-06-010', 0),
  ('pu-yabo-332306011', 'lga-yabo', 'Yabo A', 'MAGINA S/FAWA', '33-23-06-011', 0),
  ('pu-yabo-332306012', 'lga-yabo', 'Yabo A', 'FILIN DANKIHE S/FAWA', '33-23-06-012', 0),
  ('pu-yabo-332306013', 'lga-yabo', 'Yabo A', 'FILIN SHIYAR ALU DAN SARKI', '33-23-06-013', 0),
  ('pu-yabo-332306014', 'lga-yabo', 'Yabo A', 'FILIN AUDU OJO', '33-23-06-014', 0),
  ('pu-yabo-332306015', 'lga-yabo', 'Yabo A', 'SHIYAR GANDU S/MUZA', '33-23-06-015', 0),
  ('pu-yabo-332306016', 'lga-yabo', 'Yabo A', 'DAN FILI RUGGAR FAKO', '33-23-06-016', 0),
  ('pu-yabo-332306017', 'lga-yabo', 'Yabo A', 'GIDAN RUWA LOW COST', '33-23-06-017', 0),
  ('pu-yabo-332306018', 'lga-yabo', 'Yabo A', '2.MAGISTRATE COURT YABO', '33-23-06-018', 0),
  ('pu-yabo-332307001', 'lga-yabo', 'Yabo B', 'SHIYAR AJIYA/G/SARKIN KABI', '33-23-07-001', 0),
  ('pu-yabo-332307002', 'lga-yabo', 'Yabo B', 'SHIYAR WAMBAI WAMBAI P/S', '33-23-07-002', 0),
  ('pu-yabo-332307003', 'lga-yabo', 'Yabo B', 'BAICE/G/HAKIMI', '33-23-07-003', 0),
  ('pu-yabo-332307004', 'lga-yabo', 'Yabo B', 'BAICE/MASALLACI GABAS', '33-23-07-004', 0),
  ('pu-yabo-332307005', 'lga-yabo', 'Yabo B', 'BAWARE/GARKAR HAKIMI', '33-23-07-005', 0),
  ('pu-yabo-332307006', 'lga-yabo', 'Yabo B', 'KAURA/KAURA PRI.SCHOOL', '33-23-07-006', 0),
  ('pu-yabo-332307007', 'lga-yabo', 'Yabo B', 'SHIYAR AJIYA MPS YABO', '33-23-07-007', 0),
  ('pu-yabo-332307008', 'lga-yabo', 'Yabo B', 'SHIYAR HAKIMI/RUGGAR KAMBU/G/HAKIMI', '33-23-07-008', 0),
  ('pu-yabo-332307009', 'lga-yabo', 'Yabo B', 'DISTRICT HEAD OFFICE', '33-23-07-009', 0),
  ('pu-yabo-332307010', 'lga-yabo', 'Yabo B', 'S/GARIN WAMBAI (RIJIYAR KAFI TUTU)', '33-23-07-010', 0),
  ('pu-yabo-332307011', 'lga-yabo', 'Yabo B', 'SH. DAN FILI WAMBAI (RIJIYAR AUDI)', '33-23-07-011', 0),
  ('pu-yabo-332307012', 'lga-yabo', 'Yabo B', 'KUSAGA ISLAMIYA', '33-23-07-012', 0),
  ('pu-yabo-332307013', 'lga-yabo', 'Yabo B', 'T/LANDO (KUSA GA FANFON SOLAR)', '33-23-07-013', 0),
  ('pu-yabo-332307014', 'lga-yabo', 'Yabo B', 'FANFO GARKAR ZAYYANU LADAN', '33-23-07-014', 0),
  ('pu-yabo-332307015', 'lga-yabo', 'Yabo B', 'TASHAR MOTA YABO', '33-23-07-015', 0),
  ('pu-yabo-332307016', 'lga-yabo', 'Yabo B', 'MADAWAKI MPS YABO', '33-23-07-016', 0),
  ('pu-yabo-332308001', 'lga-yabo', 'Kilgori', 'NIZAMIYYA KILGORI', '33-23-08-001', 0),
  ('pu-yabo-332308002', 'lga-yabo', 'Kilgori', 'KILGORI/MODEL PRI.SCHOOL KILGORI', '33-23-08-002', 0),
  ('pu-yabo-332308003', 'lga-yabo', 'Kilgori', 'KWAIDAZADIKKO/KWAIDAZA MARAFA', '33-23-08-003', 0),
  ('pu-yabo-332308004', 'lga-yabo', 'Kilgori', 'DAGEL/KAURA DAGEL/MARAFA', '33-23-08-004', 0),
  ('pu-yabo-332308005', 'lga-yabo', 'Kilgori', 'ALKAIJE', '33-23-08-005', 0),
  ('pu-yabo-332308006', 'lga-yabo', 'Kilgori', 'ZAGE/KURINGA', '33-23-08-006', 0),
  ('pu-yabo-332308007', 'lga-yabo', 'Kilgori', 'KAURAR DAGEL MARAFA', '33-23-08-007', 0),
  ('pu-yabo-332308008', 'lga-yabo', 'Kilgori', 'KILGORI PHC RUGGAR GEBBE', '33-23-08-008', 0),
  ('pu-yabo-332308009', 'lga-yabo', 'Kilgori', 'RIJIYAR SABON GARI', '33-23-08-009', 0),
  ('pu-yabo-332309001', 'lga-yabo', 'Birniruwa', 'RUNGUMI/BIRNINRUWA/DAGOYI/RUNGUMI', '33-23-09-001', 0),
  ('pu-yabo-332309002', 'lga-yabo', 'Birniruwa', 'BIRNIN RUWA/DOGOYI/RUNGUMI', '33-23-09-002', 0),
  ('pu-yabo-332309003', 'lga-yabo', 'Birniruwa', 'GIDAN BASA/RINAYE/MANAWA', '33-23-09-003', 0),
  ('pu-yabo-332309004', 'lga-yabo', 'Birniruwa', 'KANFATARE', '33-23-09-004', 0),
  ('pu-yabo-332309005', 'lga-yabo', 'Birniruwa', 'BIRSAWA/DALIJEN', '33-23-09-005', 0),
  ('pu-yabo-332309006', 'lga-yabo', 'Birniruwa', 'KUMA TOYI BARADE/KUMATOYI MAIYAKI', '33-23-09-006', 0),
  ('pu-yabo-332310001', 'lga-yabo', 'Bakale', 'BAKALE/BAKALE/RUGGAR YAUTA/DORAI', '33-23-10-001', 0),
  ('pu-yabo-332310002', 'lga-yabo', 'Bakale', 'BAKALE/YAUTA/DORAI', '33-23-10-002', 0),
  ('pu-yabo-332310003', 'lga-yabo', 'Bakale', 'TUDUN BAKALE/TUDUN BAKALE', '33-23-10-003', 0),
  ('pu-yabo-332310004', 'lga-yabo', 'Bakale', 'TUDUN JADDA', '33-23-10-004', 0),
  ('pu-yabo-332310005', 'lga-yabo', 'Bakale', 'BAZAR/BAZAR', '33-23-10-005', 0),
  ('pu-yabo-332310006', 'lga-yabo', 'Bakale', 'SHABRA LOKOKO', '33-23-10-006', 0),
  ('pu-yabo-332310007', 'lga-yabo', 'Bakale', 'DAN CHEBODE/DAN CHEBODE', '33-23-10-007', 0),
  ('pu-yabo-332310008', 'lga-yabo', 'Bakale', 'GUN GUMA/GUNGUMA', '33-23-10-008', 0),
  ('pu-yabo-332310009', 'lga-yabo', 'Bakale', 'SHABRA MAGAJI', '33-23-10-009', 0),
  ('pu-yabo-332310010', 'lga-yabo', 'Bakale', 'BAKALE/DORAI', '33-23-10-010', 0);

-- ----------------------------------------------------------------------------
-- 4. PRE-IMPORT STAGING VALIDATION (COUNTS, UNIQUENESS, ID COLLISION CHECK)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_total integer;
  v_shagari integer;
  v_yabo integer;
  v_dup_codes integer;
  v_dup_ids integer;
  v_ward_mismatch text;
  v_id_collisions text;
  v_toranka_count integer;
BEGIN
  SELECT COUNT(*) INTO v_total FROM _source_polling_units_262;
  SELECT COUNT(*) INTO v_shagari FROM _source_polling_units_262 WHERE lga_id = 'lga-shagari' AND code LIKE '33-14-%';
  SELECT COUNT(*) INTO v_yabo FROM _source_polling_units_262 WHERE lga_id = 'lga-yabo' AND code LIKE '33-23-%';
  SELECT COUNT(*) INTO v_dup_codes FROM (SELECT code FROM _source_polling_units_262 GROUP BY code HAVING COUNT(*) > 1) d;
  SELECT COUNT(*) INTO v_dup_ids FROM (SELECT id FROM _source_polling_units_262 GROUP BY id HAVING COUNT(*) > 1) d;

  IF v_total <> 262 OR v_shagari <> 148 OR v_yabo <> 114 THEN
    RAISE EXCEPTION 'Aborting 0011: Staging count mismatch (total=%, shagari=%, yabo=%)', v_total, v_shagari, v_yabo;
  END IF;
  IF v_dup_codes > 0 OR v_dup_ids > 0 THEN
    RAISE EXCEPTION 'Aborting 0011: Duplicate staging keys (dup_codes=%, dup_ids=%)', v_dup_codes, v_dup_ids;
  END IF;

  SELECT string_agg(format('%s (got=%s, expected=%s)', rw.ward_key, COALESCE(sc.cnt, 0), rw.expected_count), ', ' ORDER BY rw.lga_id, rw.ward_key)
    INTO v_ward_mismatch
  FROM _resolved_wards_20 rw
  LEFT JOIN (
    SELECT ward_key, COUNT(*)::integer AS cnt
    FROM _source_polling_units_262
    GROUP BY ward_key
  ) sc ON sc.ward_key = rw.ward_key
  WHERE COALESCE(sc.cnt, 0) <> rw.expected_count;

  IF v_ward_mismatch IS NOT NULL THEN
    RAISE EXCEPTION 'Aborting 0011: Per-ward staging count mismatch: %', v_ward_mismatch;
  END IF;

  SELECT string_agg(format('%s (existing_code=%s, incoming_code=%s)', pu.id, pu.code, s.code), ', ')
    INTO v_id_collisions
  FROM public.polling_units pu
  JOIN _source_polling_units_262 s ON s.id = pu.id AND pu.code <> s.code;

  IF v_id_collisions IS NOT NULL THEN
    RAISE EXCEPTION 'Aborting 0011: Existing polling_units.id collision with different code: %', v_id_collisions;
  END IF;

  SELECT COUNT(*) INTO v_toranka_count
  FROM _source_polling_units_262
  WHERE code = '33-23-04-001'
    AND lga_id = 'lga-yabo'
    AND ward_key = 'Torankawa'
    AND name = 'TORAKAWA SHIYAR LELABA';

  IF v_toranka_count <> 1 THEN
    RAISE EXCEPTION 'Aborting 0011: Expected Toranka 33-23-04-001 missing or mismatched in staging.';
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 5. IDEMPOTENT UPSERT INTO public.polling_units
--    * Uses resolved existing public.wards.id and public.lgas.id
--    * Derives lga_name and ward_name directly from public.lgas / public.wards
--    * Preserves existing polling_units.id on code conflict (FK-safe!)
--    * Preserves existing registered_voters if > 0
--    * Never touches any other polling_units rows (legacy 3 rows stay intact)
-- ----------------------------------------------------------------------------
INSERT INTO public.polling_units (
  id,
  lga_id,
  ward_id,
  lga_name,
  ward_name,
  name,
  code,
  registered_voters
)
SELECT
  s.id,
  rw.lga_id,
  rw.ward_id,
  rw.lga_name,
  rw.ward_name,
  s.name,
  s.code,
  s.registered_voters
FROM _source_polling_units_262 s
JOIN _resolved_wards_20 rw ON rw.ward_key = s.ward_key AND rw.lga_id = s.lga_id
ORDER BY s.code
ON CONFLICT (code) DO UPDATE SET
  lga_id = EXCLUDED.lga_id,
  ward_id = EXCLUDED.ward_id,
  lga_name = EXCLUDED.lga_name,
  ward_name = EXCLUDED.ward_name,
  name = EXCLUDED.name,
  registered_voters = CASE
    WHEN public.polling_units.registered_voters > 0 THEN public.polling_units.registered_voters
    ELSE EXCLUDED.registered_voters
  END,
  updated_at = now();

-- ----------------------------------------------------------------------------
-- 6. POST-UPSERT IN-TRANSACTION ASSERTIONS (ROLLBACK ON ANY ANOMALY)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_official_total integer;
  v_official_shagari integer;
  v_official_yabo integer;
  v_bad_refs integer;
  v_toranka_ok integer;
BEGIN
  SELECT COUNT(*) INTO v_official_total
  FROM public.polling_units
  WHERE code LIKE '33-14-%' OR code LIKE '33-23-%';

  SELECT COUNT(*) INTO v_official_shagari
  FROM public.polling_units
  WHERE lga_id = 'lga-shagari' AND code LIKE '33-14-%';

  SELECT COUNT(*) INTO v_official_yabo
  FROM public.polling_units
  WHERE lga_id = 'lga-yabo' AND code LIKE '33-23-%';

  SELECT COUNT(*) INTO v_bad_refs
  FROM public.polling_units pu
  LEFT JOIN public.lgas l ON l.id = pu.lga_id
  LEFT JOIN public.wards w ON w.id = pu.ward_id
  WHERE l.id IS NULL OR w.id IS NULL OR w.lga_id <> pu.lga_id;

  SELECT COUNT(*) INTO v_toranka_ok
  FROM public.polling_units pu
  JOIN _resolved_wards_20 rw ON rw.ward_key = 'Torankawa'
  WHERE pu.code = '33-23-04-001'
    AND pu.lga_id = 'lga-yabo'
    AND pu.ward_id = rw.ward_id
    AND pu.name = 'TORAKAWA SHIYAR LELABA';

  IF v_official_total <> 262 OR v_official_shagari <> 148 OR v_official_yabo <> 114 THEN
    RAISE EXCEPTION 'Aborting 0011: Post-upsert official count mismatch (total=%, shagari=%, yabo=%)',
      v_official_total, v_official_shagari, v_official_yabo;
  END IF;
  IF v_bad_refs > 0 THEN
    RAISE EXCEPTION 'Aborting 0011: Detected % polling_units row(s) with missing or mismatched LGA/Ward FK.', v_bad_refs;
  END IF;
  IF v_toranka_ok <> 1 THEN
    RAISE EXCEPTION 'Aborting 0011: Post-upsert Toranka 33-23-04-001 verification failed.';
  END IF;
END $$;

COMMIT;

-- Post-commit quick summary (read-only)
SELECT
  lga_id,
  lga_name,
  COUNT(*) FILTER (WHERE code LIKE '33-14-%' OR code LIKE '33-23-%') AS official_262_count,
  COUNT(*) FILTER (WHERE code NOT LIKE '33-14-%' AND code NOT LIKE '33-23-%') AS legacy_preserved_count,
  COUNT(*) AS total_rows
FROM public.polling_units
GROUP BY lga_id, lga_name
ORDER BY lga_id;

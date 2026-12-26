-- ============================================================================
-- 0010_reconcile_262_polling_units.sql
-- Danmaje Yabo Election Portal — Idempotent Polling Unit Reconciliation
--
-- RECONCILES:
--   * Shagari LGA (lga-shagari): 148 verified INEC polling units
--   * Yabo LGA (lga-yabo):       114 verified INEC polling units
--   * Total official dataset:    262 verified INEC polling units
--
-- SAFETY GUARANTEES:
--   * Safe to run multiple times (idempotent INSERT ... ON CONFLICT DO UPDATE)
--   * Preserves existing polling_units.id values when code already matches
--   * Never deletes legacy polling_units referenced by agent_assignments
--   * Never modifies RLS policies, grants, auth users, or admin roles
--   * Derives lga_name and ward_name directly from public.lgas & public.wards
--   * Ensures 3 official Yabo INEC wards (ward-yabo-a, ward-yabo-b, ward-yabo-binji)
--     exist before inserting polling units
--
-- RUN IN: Supabase Dashboard -> SQL Editor -> New Query -> Run
-- ============================================================================

BEGIN;

-- 1. Ensure both canonical LGAs exist (never overwrites existing names/codes)
INSERT INTO public.lgas (id, state, name, code)
VALUES
  ('lga-yabo', 'Sokoto', 'Yabo', '01/05'),
  ('lga-shagari', 'Sokoto', 'Shagari', '01/06')
ON CONFLICT (id) DO NOTHING;

-- 2. Ensure all canonical Yabo & Shagari wards exist (never renames/deletes existing wards)
INSERT INTO public.wards (id, lga_id, lga_name, name, code)
VALUES
  -- Yabo LGA (10 portal wards + 3 official INEC RA wards)
  ('ward-yabo-1', 'lga-yabo', 'Yabo', 'Yabo Central Ward', '01/05/01'),
  ('ward-yabo-2', 'lga-yabo', 'Yabo', 'Kuchi Ward', '01/05/02'),
  ('ward-yabo-3', 'lga-yabo', 'Yabo', 'Kilgori Ward', '01/05/03'),
  ('ward-yabo-4', 'lga-yabo', 'Yabo', 'Bingaje Ward', '01/05/04'),
  ('ward-yabo-5', 'lga-yabo', 'Yabo', 'Birnin Ruwa Ward', '01/05/05'),
  ('ward-yabo-6', 'lga-yabo', 'Yabo', 'Fakka Ward', '01/05/06'),
  ('ward-yabo-7', 'lga-yabo', 'Yabo', 'Ruggar Iya Ward', '01/05/07'),
  ('ward-yabo-8', 'lga-yabo', 'Yabo', 'Toranka Ward', '01/05/08'),
  ('ward-yabo-9', 'lga-yabo', 'Yabo', 'Bakale Ward', '01/05/09'),
  ('ward-yabo-10', 'lga-yabo', 'Yabo', 'Muza Ward', '01/05/10'),
  ('ward-yabo-binji', 'lga-yabo', 'Yabo', 'Binji Ward', '01/05/03B'),
  ('ward-yabo-a', 'lga-yabo', 'Yabo', 'Yabo ''A'' Ward', '01/05/06A'),
  ('ward-yabo-b', 'lga-yabo', 'Yabo', 'Yabo ''B'' Ward', '01/05/07B'),
  -- Shagari LGA (12 portal wards)
  ('ward-shagari-1', 'lga-shagari', 'Shagari', 'Shagari South Ward', '01/06/01'),
  ('ward-shagari-2', 'lga-shagari', 'Shagari', 'Shagari North Ward', '01/06/02'),
  ('ward-shagari-3', 'lga-shagari', 'Shagari', 'Dandin Mahe Ward', '01/06/03'),
  ('ward-shagari-4', 'lga-shagari', 'Shagari', 'Gangam Ward', '01/06/04'),
  ('ward-shagari-5', 'lga-shagari', 'Shagari', 'Horo Birni Ward', '01/06/05'),
  ('ward-shagari-6', 'lga-shagari', 'Shagari', 'Jaredi Ward', '01/06/06'),
  ('ward-shagari-7', 'lga-shagari', 'Shagari', 'Kajiji Ward', '01/06/07'),
  ('ward-shagari-8', 'lga-shagari', 'Shagari', 'Kambama Ward', '01/06/08'),
  ('ward-shagari-9', 'lga-shagari', 'Shagari', 'Lambara Ward', '01/06/09'),
  ('ward-shagari-10', 'lga-shagari', 'Shagari', 'Mandera Ward', '01/06/10'),
  ('ward-shagari-11', 'lga-shagari', 'Shagari', 'Sanyinna Ward', '01/06/11'),
  ('ward-shagari-12', 'lga-shagari', 'Shagari', 'Shalla Ward', '01/06/12')
ON CONFLICT DO NOTHING;

-- 3. Guard: fail loudly if any required LGA or Ward is missing or mismatched
DO $$
DECLARE
  v_missing_wards text;
BEGIN
  SELECT string_agg(req_id, ', ' ORDER BY req_id)
    INTO v_missing_wards
  FROM unnest(ARRAY[
    'ward-yabo-1', 'ward-yabo-2', 'ward-yabo-3', 'ward-yabo-4', 'ward-yabo-5', 'ward-yabo-6', 'ward-yabo-7', 'ward-yabo-8', 'ward-yabo-9', 'ward-yabo-10', 'ward-yabo-binji', 'ward-yabo-a', 'ward-yabo-b', 'ward-shagari-1', 'ward-shagari-2', 'ward-shagari-3', 'ward-shagari-4', 'ward-shagari-5', 'ward-shagari-6', 'ward-shagari-7', 'ward-shagari-8', 'ward-shagari-9', 'ward-shagari-10', 'ward-shagari-11', 'ward-shagari-12'
  ]) AS req_id
  WHERE NOT EXISTS (SELECT 1 FROM public.wards w WHERE w.id = req_id);

  IF v_missing_wards IS NOT NULL THEN
    RAISE EXCEPTION 'Missing required ward IDs in public.wards: %', v_missing_wards;
  END IF;
END $$;

-- 4. Load the exact 262 verified polling units (148 Shagari + 114 Yabo) into a temp staging table
CREATE TEMP TABLE _official_polling_units_262 (
  id text NOT NULL,
  lga_id text NOT NULL,
  ward_id text NOT NULL,
  name text NOT NULL,
  code text NOT NULL PRIMARY KEY,
  registered_voters integer NOT NULL DEFAULT 0
) ON COMMIT DROP;

INSERT INTO _official_polling_units_262 (id, lga_id, ward_id, name, code, registered_voters)
VALUES
  -- ===================== YABO LGA (114 OFFICIAL RECORDS) =====================
  ('pu-yabo-332301001', 'lga-yabo', 'ward-yabo-6', 'SHIYAR SARKIN BURMI FAKKA', '33-23-01-001', 0),
  ('pu-yabo-332301002', 'lga-yabo', 'ward-yabo-6', 'SHIYAR SABON GARI', '33-23-01-002', 0),
  ('pu-yabo-332301003', 'lga-yabo', 'ward-yabo-6', 'SHIYAR SHAMAKI', '33-23-01-003', 0),
  ('pu-yabo-332301004', 'lga-yabo', 'ward-yabo-6', 'RUGGAR KAYA', '33-23-01-004', 0),
  ('pu-yabo-332301005', 'lga-yabo', 'ward-yabo-6', 'SHIYAR FADA GUDUREGA/GUDUREGA', '33-23-01-005', 0),
  ('pu-yabo-332301006', 'lga-yabo', 'ward-yabo-6', 'SHIYAR AJIYA/GUDUREGA', '33-23-01-006', 0),
  ('pu-yabo-332301007', 'lga-yabo', 'ward-yabo-6', 'KOYO/KOYO/OLO BAWA/GIDAN HAMMADU', '33-23-01-007', 0),
  ('pu-yabo-332301008', 'lga-yabo', 'ward-yabo-6', 'BIRNI USMAN', '33-23-01-008', 0),
  ('pu-yabo-332301009', 'lga-yabo', 'ward-yabo-6', 'FAKKA/KWAK KWANAWA', '33-23-01-009', 0),
  ('pu-yabo-332301010', 'lga-yabo', 'ward-yabo-6', 'ASIBITIN FAKKA', '33-23-01-010', 0),
  ('pu-yabo-332301011', 'lga-yabo', 'ward-yabo-6', 'GIDAN RUWA SABON GARI FAKKA', '33-23-01-011', 0),
  ('pu-yabo-332301012', 'lga-yabo', 'ward-yabo-6', 'GUDUREGA PRIMARY SCHOOL', '33-23-01-012', 0),
  ('pu-yabo-332302001', 'lga-yabo', 'ward-yabo-4', 'BENGAJE/TAGULE', '33-23-02-001', 0),
  ('pu-yabo-332302002', 'lga-yabo', 'ward-yabo-4', 'LAMBOGEL/BUSA', '33-23-02-002', 0),
  ('pu-yabo-332302003', 'lga-yabo', 'ward-yabo-4', 'DONO/JAKIRI', '33-23-02-003', 0),
  ('pu-yabo-332302004', 'lga-yabo', 'ward-yabo-4', 'GWARGAWO/GWARGAWO FAIDAU KWAINO', '33-23-02-004', 0),
  ('pu-yabo-332302005', 'lga-yabo', 'ward-yabo-4', 'LABAS/LABAS CHANCHAMA', '33-23-02-005', 0),
  ('pu-yabo-332302006', 'lga-yabo', 'ward-yabo-4', 'SABARA K/GARI', '33-23-02-006', 0),
  ('pu-yabo-332302007', 'lga-yabo', 'ward-yabo-4', 'ADIGA/MAKERA ADIGA', '33-23-02-007', 0),
  ('pu-yabo-332302008', 'lga-yabo', 'ward-yabo-4', 'TAGULE PRI. SCHOOL', '33-23-02-008', 0),
  ('pu-yabo-332302009', 'lga-yabo', 'ward-yabo-4', 'BUSA DANFILI', '33-23-02-009', 0),
  ('pu-yabo-332302010', 'lga-yabo', 'ward-yabo-4', 'JAKIRI DAN FILI', '33-23-02-010', 0),
  ('pu-yabo-332302011', 'lga-yabo', 'ward-yabo-4', 'RIJIYAR DONO', '33-23-02-011', 0),
  ('pu-yabo-332303001', 'lga-yabo', 'ward-yabo-binji', 'BINJI SHIYAR YABO', '33-23-03-001', 0),
  ('pu-yabo-332303002', 'lga-yabo', 'ward-yabo-binji', 'BINJI SHIYAR ALKALIJE', '33-23-03-002', 0),
  ('pu-yabo-332303003', 'lga-yabo', 'ward-yabo-binji', 'BIRNIN BULDI/SHIYAR HAKIMI BULDI', '33-23-03-003', 0),
  ('pu-yabo-332303004', 'lga-yabo', 'ward-yabo-binji', 'YAKANARE', '33-23-03-004', 0),
  ('pu-yabo-332303005', 'lga-yabo', 'ward-yabo-binji', 'KIBIYARE', '33-23-03-005', 0),
  ('pu-yabo-332303006', 'lga-yabo', 'ward-yabo-binji', 'TILEN GALABDU', '33-23-03-006', 0),
  ('pu-yabo-332303007', 'lga-yabo', 'ward-yabo-binji', 'JSS BINJI SHIYAR YABO', '33-23-03-007', 0),
  ('pu-yabo-332303008', 'lga-yabo', 'ward-yabo-binji', 'GYEBIN KWAYI SHIYAR ALKALEJI', '33-23-03-008', 0),
  ('pu-yabo-332304001', 'lga-yabo', 'ward-yabo-8', 'TORAKAWA SHIYAR LELABA', '33-23-04-001', 0),
  ('pu-yabo-332304002', 'lga-yabo', 'ward-yabo-8', 'SHIYAR GALADIMA TORANKAWA', '33-23-04-002', 0),
  ('pu-yabo-332304003', 'lga-yabo', 'ward-yabo-8', 'GAMMA/GAMA/GAMA-GAMA', '33-23-04-003', 0),
  ('pu-yabo-332304004', 'lga-yabo', 'ward-yabo-8', 'BUL-BULI/BUL-BULI', '33-23-04-004', 0),
  ('pu-yabo-332304005', 'lga-yabo', 'ward-yabo-8', 'MUZA/KUREBU', '33-23-04-005', 0),
  ('pu-yabo-332304006', 'lga-yabo', 'ward-yabo-8', 'DAGWARGA DIKKO/DAGWARGA DIKKO', '33-23-04-006', 0),
  ('pu-yabo-332304007', 'lga-yabo', 'ward-yabo-8', 'DAGARGA/DAGWARGA UBANDAWAKI', '33-23-04-007', 0),
  ('pu-yabo-332304008', 'lga-yabo', 'ward-yabo-8', 'BAWA BISA/GIDAN GAMJI', '33-23-04-008', 0),
  ('pu-yabo-332304009', 'lga-yabo', 'ward-yabo-8', 'GELA TOFARKA', '33-23-04-009', 0),
  ('pu-yabo-332304010', 'lga-yabo', 'ward-yabo-8', 'FILIN KWARA SHIYAR GALADIMA', '33-23-04-010', 0),
  ('pu-yabo-332304011', 'lga-yabo', 'ward-yabo-8', 'SHIYAR LELABA RIJIYAR KANWURI', '33-23-04-011', 0),
  ('pu-yabo-332305001', 'lga-yabo', 'ward-yabo-7', 'RUGGAR IYA', '33-23-05-001', 0),
  ('pu-yabo-332305002', 'lga-yabo', 'ward-yabo-7', 'DANBALLO/DANBALLO', '33-23-05-002', 0),
  ('pu-yabo-332305003', 'lga-yabo', 'ward-yabo-7', 'DAGA SHIYAR MAGAJI MAIZANE', '33-23-05-003', 0),
  ('pu-yabo-332305004', 'lga-yabo', 'ward-yabo-7', 'YAR CERA', '33-23-05-004', 0),
  ('pu-yabo-332305005', 'lga-yabo', 'ward-yabo-7', 'MAGABCIN SARKI', '33-23-05-005', 0),
  ('pu-yabo-332305006', 'lga-yabo', 'ward-yabo-7', 'ZEZI/RUGALDU', '33-23-05-006', 0),
  ('pu-yabo-332305007', 'lga-yabo', 'ward-yabo-7', 'MUZURU GIDAN GALMA', '33-23-05-007', 0),
  ('pu-yabo-332305008', 'lga-yabo', 'ward-yabo-7', 'ZAMFARAWA/TSIRA MUDU', '33-23-05-008', 0),
  ('pu-yabo-332305009', 'lga-yabo', 'ward-yabo-7', 'RUGGAR GABASMAGABUN MARAFA', '33-23-05-009', 0),
  ('pu-yabo-332305010', 'lga-yabo', 'ward-yabo-7', 'GOMARA/KAURATABA KETARE', '33-23-05-010', 0),
  ('pu-yabo-332305011', 'lga-yabo', 'ward-yabo-7', 'RUGGAR KIJO', '33-23-05-011', 0),
  ('pu-yabo-332305012', 'lga-yabo', 'ward-yabo-7', 'RUGGA GABAS MPS', '33-23-05-012', 0),
  ('pu-yabo-332305013', 'lga-yabo', 'ward-yabo-7', 'ASIBITIN DAGAWA', '33-23-05-013', 0),
  ('pu-yabo-332306001', 'lga-yabo', 'ward-yabo-a', 'SHIYAR FEGIN RAFI/S/FAWA', '33-23-06-001', 0),
  ('pu-yabo-332306002', 'lga-yabo', 'ward-yabo-a', 'SHIYAR UBANDA WAKI/G/LIMAN', '33-23-06-002', 0),
  ('pu-yabo-332306003', 'lga-yabo', 'ward-yabo-a', 'SHIYAR MAGAJI/G/S/MUZA', '33-23-06-003', 0),
  ('pu-yabo-332306004', 'lga-yabo', 'ward-yabo-a', 'ADDAN/SHIYAR SARKIN DUTSE', '33-23-06-004', 0),
  ('pu-yabo-332306005', 'lga-yabo', 'ward-yabo-a', 'MAZAREN GABAS/G/HAKIMI', '33-23-06-005', 0),
  ('pu-yabo-332306006', 'lga-yabo', 'ward-yabo-a', 'BULLA GAS/P/S', '33-23-06-006', 0),
  ('pu-yabo-332306007', 'lga-yabo', 'ward-yabo-a', 'BABBAN RUMJI PRY SCH', '33-23-06-007', 0),
  ('pu-yabo-332306008', 'lga-yabo', 'ward-yabo-a', 'MAZAREN YAMMA/GARKAR HAKIMI', '33-23-06-008', 0),
  ('pu-yabo-332306009', 'lga-yabo', 'ward-yabo-a', 'ADDAN SHIYAR HAKIMI', '33-23-06-009', 0),
  ('pu-yabo-332306010', 'lga-yabo', 'ward-yabo-a', 'SHIYAR FEGIN RAFI/J.N.I P/S', '33-23-06-010', 0),
  ('pu-yabo-332306011', 'lga-yabo', 'ward-yabo-a', 'MAGINA S/FAWA', '33-23-06-011', 0),
  ('pu-yabo-332306012', 'lga-yabo', 'ward-yabo-a', 'FILIN DANKIHE S/FAWA', '33-23-06-012', 0),
  ('pu-yabo-332306013', 'lga-yabo', 'ward-yabo-a', 'FILIN SHIYAR ALU DAN SARKI', '33-23-06-013', 0),
  ('pu-yabo-332306014', 'lga-yabo', 'ward-yabo-a', 'FILIN AUDU OJO', '33-23-06-014', 0),
  ('pu-yabo-332306015', 'lga-yabo', 'ward-yabo-a', 'SHIYAR GANDU S/MUZA', '33-23-06-015', 0),
  ('pu-yabo-332306016', 'lga-yabo', 'ward-yabo-a', 'DAN FILI RUGGAR FAKO', '33-23-06-016', 0),
  ('pu-yabo-332306017', 'lga-yabo', 'ward-yabo-a', 'GIDAN RUWA LOW COST', '33-23-06-017', 0),
  ('pu-yabo-332306018', 'lga-yabo', 'ward-yabo-a', '2.MAGISTRATE COURT YABO', '33-23-06-018', 0),
  ('pu-yabo-332307001', 'lga-yabo', 'ward-yabo-b', 'SHIYAR AJIYA/G/SARKIN KABI', '33-23-07-001', 0),
  ('pu-yabo-332307002', 'lga-yabo', 'ward-yabo-b', 'SHIYAR WAMBAI WAMBAI P/S', '33-23-07-002', 0),
  ('pu-yabo-332307003', 'lga-yabo', 'ward-yabo-b', 'BAICE/G/HAKIMI', '33-23-07-003', 0),
  ('pu-yabo-332307004', 'lga-yabo', 'ward-yabo-b', 'BAICE/MASALLACI GABAS', '33-23-07-004', 0),
  ('pu-yabo-332307005', 'lga-yabo', 'ward-yabo-b', 'BAWARE/GARKAR HAKIMI', '33-23-07-005', 0),
  ('pu-yabo-332307006', 'lga-yabo', 'ward-yabo-b', 'KAURA/KAURA PRI.SCHOOL', '33-23-07-006', 0),
  ('pu-yabo-332307007', 'lga-yabo', 'ward-yabo-b', 'SHIYAR AJIYA MPS YABO', '33-23-07-007', 0),
  ('pu-yabo-332307008', 'lga-yabo', 'ward-yabo-b', 'SHIYAR HAKIMI/RUGGAR KAMBU/G/HAKIMI', '33-23-07-008', 0),
  ('pu-yabo-332307009', 'lga-yabo', 'ward-yabo-b', 'DISTRICT HEAD OFFICE', '33-23-07-009', 0),
  ('pu-yabo-332307010', 'lga-yabo', 'ward-yabo-b', 'S/GARIN WAMBAI (RIJIYAR KAFI TUTU)', '33-23-07-010', 0),
  ('pu-yabo-332307011', 'lga-yabo', 'ward-yabo-b', 'SH. DAN FILI WAMBAI (RIJIYAR AUDI)', '33-23-07-011', 0),
  ('pu-yabo-332307012', 'lga-yabo', 'ward-yabo-b', 'KUSAGA ISLAMIYA', '33-23-07-012', 0),
  ('pu-yabo-332307013', 'lga-yabo', 'ward-yabo-b', 'T/LANDO (KUSA GA FANFON SOLAR)', '33-23-07-013', 0),
  ('pu-yabo-332307014', 'lga-yabo', 'ward-yabo-b', 'FANFO GARKAR ZAYYANU LADAN', '33-23-07-014', 0),
  ('pu-yabo-332307015', 'lga-yabo', 'ward-yabo-b', 'TASHAR MOTA YABO', '33-23-07-015', 0),
  ('pu-yabo-332307016', 'lga-yabo', 'ward-yabo-b', 'MADAWAKI MPS YABO', '33-23-07-016', 0),
  ('pu-yabo-332308001', 'lga-yabo', 'ward-yabo-3', 'NIZAMIYYA KILGORI', '33-23-08-001', 0),
  ('pu-yabo-332308002', 'lga-yabo', 'ward-yabo-3', 'KILGORI/MODEL PRI.SCHOOL KILGORI', '33-23-08-002', 0),
  ('pu-yabo-332308003', 'lga-yabo', 'ward-yabo-3', 'KWAIDAZADIKKO/KWAIDAZA MARAFA', '33-23-08-003', 0),
  ('pu-yabo-332308004', 'lga-yabo', 'ward-yabo-3', 'DAGEL/KAURA DAGEL/MARAFA', '33-23-08-004', 0),
  ('pu-yabo-332308005', 'lga-yabo', 'ward-yabo-3', 'ALKAIJE', '33-23-08-005', 0),
  ('pu-yabo-332308006', 'lga-yabo', 'ward-yabo-3', 'ZAGE/KURINGA', '33-23-08-006', 0),
  ('pu-yabo-332308007', 'lga-yabo', 'ward-yabo-3', 'KAURAR DAGEL MARAFA', '33-23-08-007', 0),
  ('pu-yabo-332308008', 'lga-yabo', 'ward-yabo-3', 'KILGORI PHC RUGGAR GEBBE', '33-23-08-008', 0),
  ('pu-yabo-332308009', 'lga-yabo', 'ward-yabo-3', 'RIJIYAR SABON GARI', '33-23-08-009', 0),
  ('pu-yabo-332309001', 'lga-yabo', 'ward-yabo-5', 'RUNGUMI/BIRNINRUWA/DAGOYI/RUNGUMI', '33-23-09-001', 0),
  ('pu-yabo-332309002', 'lga-yabo', 'ward-yabo-5', 'BIRNIN RUWA/DOGOYI/RUNGUMI', '33-23-09-002', 0),
  ('pu-yabo-332309003', 'lga-yabo', 'ward-yabo-5', 'GIDAN BASA/RINAYE/MANAWA', '33-23-09-003', 0),
  ('pu-yabo-332309004', 'lga-yabo', 'ward-yabo-5', 'KANFATARE', '33-23-09-004', 0),
  ('pu-yabo-332309005', 'lga-yabo', 'ward-yabo-5', 'BIRSAWA/DALIJEN', '33-23-09-005', 0),
  ('pu-yabo-332309006', 'lga-yabo', 'ward-yabo-5', 'KUMA TOYI BARADE/KUMATOYI MAIYAKI', '33-23-09-006', 0),
  ('pu-yabo-332310001', 'lga-yabo', 'ward-yabo-9', 'BAKALE/BAKALE/RUGGAR YAUTA/DORAI', '33-23-10-001', 0),
  ('pu-yabo-332310002', 'lga-yabo', 'ward-yabo-9', 'BAKALE/YAUTA/DORAI', '33-23-10-002', 0),
  ('pu-yabo-332310003', 'lga-yabo', 'ward-yabo-9', 'TUDUN BAKALE/TUDUN BAKALE', '33-23-10-003', 0),
  ('pu-yabo-332310004', 'lga-yabo', 'ward-yabo-9', 'TUDUN JADDA', '33-23-10-004', 0),
  ('pu-yabo-332310005', 'lga-yabo', 'ward-yabo-9', 'BAZAR/BAZAR', '33-23-10-005', 0),
  ('pu-yabo-332310006', 'lga-yabo', 'ward-yabo-9', 'SHABRA LOKOKO', '33-23-10-006', 0),
  ('pu-yabo-332310007', 'lga-yabo', 'ward-yabo-9', 'DAN CHEBODE/DAN CHEBODE', '33-23-10-007', 0),
  ('pu-yabo-332310008', 'lga-yabo', 'ward-yabo-9', 'GUN GUMA/GUNGUMA', '33-23-10-008', 0),
  ('pu-yabo-332310009', 'lga-yabo', 'ward-yabo-9', 'SHABRA MAGAJI', '33-23-10-009', 0),
  ('pu-yabo-332310010', 'lga-yabo', 'ward-yabo-9', 'BAKALE/DORAI', '33-23-10-010', 0),
  -- ==================== SHAGARI LGA (148 OFFICIAL RECORDS) ===================
  ('pu-shagari-331401001', 'lga-shagari', 'ward-shagari-6', 'JAREDI SHIYAR MAJIKIRA – M.P.S', '33-14-01-001', 0),
  ('pu-shagari-331401002', 'lga-shagari', 'ward-shagari-6', 'JAREDI SHIYAR MAGAJI', '33-14-01-002', 0),
  ('pu-shagari-331401003', 'lga-shagari', 'ward-shagari-6', 'TSAFARI', '33-14-01-003', 0),
  ('pu-shagari-331401004', 'lga-shagari', 'ward-shagari-6', 'NAKUZU', '33-14-01-004', 0),
  ('pu-shagari-331401005', 'lga-shagari', 'ward-shagari-6', 'RUNJIN BUZU', '33-14-01-005', 0),
  ('pu-shagari-331401006', 'lga-shagari', 'ward-shagari-6', 'RUGGAR GAMAU', '33-14-01-006', 0),
  ('pu-shagari-331401007', 'lga-shagari', 'ward-shagari-6', 'SIRE', '33-14-01-007', 0),
  ('pu-shagari-331401008', 'lga-shagari', 'ward-shagari-6', 'RUGGAR TUDU', '33-14-01-008', 0),
  ('pu-shagari-331401009', 'lga-shagari', 'ward-shagari-6', 'RUNTUWO', '33-14-01-009', 0),
  ('pu-shagari-331401010', 'lga-shagari', 'ward-shagari-6', 'LUDI', '33-14-01-010', 0),
  ('pu-shagari-331401011', 'lga-shagari', 'ward-shagari-6', 'RUGAR AYA DISPENSARY', '33-14-01-011', 0),
  ('pu-shagari-331402001', 'lga-shagari', 'ward-shagari-5', 'SHIYAR DANGALADIMA', '33-14-02-001', 0),
  ('pu-shagari-331402002', 'lga-shagari', 'ward-shagari-5', 'SHIYAR MAGAGI – KASUWA', '33-14-02-002', 0),
  ('pu-shagari-331402003', 'lga-shagari', 'ward-shagari-5', 'SHIYAR DIKKO – HORO PRI.SCHOOL', '33-14-02-003', 0),
  ('pu-shagari-331402004', 'lga-shagari', 'ward-shagari-5', 'HORO DANBARO SHIYAR WALI – SHIGAR WALI', '33-14-02-004', 0),
  ('pu-shagari-331402005', 'lga-shagari', 'ward-shagari-5', 'HORO DANBARO SHIYAR UBAN DAWAKI', '33-14-02-005', 0),
  ('pu-shagari-331402006', 'lga-shagari', 'ward-shagari-5', 'SABARA M.P.S', '33-14-02-006', 0),
  ('pu-shagari-331402007', 'lga-shagari', 'ward-shagari-5', 'RUGGAR YARA/DUSTE', '33-14-02-007', 0),
  ('pu-shagari-331402008', 'lga-shagari', 'ward-shagari-5', 'BIRI ZANGO', '33-14-02-008', 0),
  ('pu-shagari-331402009', 'lga-shagari', 'ward-shagari-5', 'KAURARE/KAURARE', '33-14-02-009', 0),
  ('pu-shagari-331402010', 'lga-shagari', 'ward-shagari-5', 'GIDAN AGIGGI', '33-14-02-010', 0),
  ('pu-shagari-331403001', 'lga-shagari', 'ward-shagari-3', 'SHIYAR MAGAJI MAMMAN/DANDIN MAHE', '33-14-03-001', 0),
  ('pu-shagari-331403002', 'lga-shagari', 'ward-shagari-3', 'SHIYAR MAGAJI BAWA', '33-14-03-002', 0),
  ('pu-shagari-331403003', 'lga-shagari', 'ward-shagari-3', 'SHIYAR GALADIMA', '33-14-03-003', 0),
  ('pu-shagari-331403004', 'lga-shagari', 'ward-shagari-3', 'HELMOWO / RUMBUKI', '33-14-03-004', 0),
  ('pu-shagari-331403005', 'lga-shagari', 'ward-shagari-3', 'R/AKALI / SESSEDA', '33-14-03-005', 0),
  ('pu-shagari-331403006', 'lga-shagari', 'ward-shagari-3', 'MABERA GIDAN SALAU', '33-14-03-006', 0),
  ('pu-shagari-331403007', 'lga-shagari', 'ward-shagari-3', 'RUGGAR MALAM', '33-14-03-007', 0),
  ('pu-shagari-331403008', 'lga-shagari', 'ward-shagari-3', 'KWACIYO / LAKATI', '33-14-03-008', 0),
  ('pu-shagari-331403009', 'lga-shagari', 'ward-shagari-3', 'GINGA KANWURI MAIDABO', '33-14-03-009', 0),
  ('pu-shagari-331403010', 'lga-shagari', 'ward-shagari-3', 'GINGA MPS', '33-14-03-010', 0),
  ('pu-shagari-331403011', 'lga-shagari', 'ward-shagari-3', 'ZANGO / KAURARE', '33-14-03-011', 0),
  ('pu-shagari-331403012', 'lga-shagari', 'ward-shagari-3', 'ASARARA', '33-14-03-012', 0),
  ('pu-shagari-331403013', 'lga-shagari', 'ward-shagari-3', 'RUGGAR MAGAJI/KAGAT', '33-14-03-013', 0),
  ('pu-shagari-331403014', 'lga-shagari', 'ward-shagari-3', 'GWANAI', '33-14-03-014', 0),
  ('pu-shagari-331403015', 'lga-shagari', 'ward-shagari-3', 'GWAMMANAN/RUGGAR YAMMA', '33-14-03-015', 0),
  ('pu-shagari-331403016', 'lga-shagari', 'ward-shagari-3', 'MANAJI/RUGGAR FAKO', '33-14-03-016', 0),
  ('pu-shagari-331403017', 'lga-shagari', 'ward-shagari-3', 'GIDAN MAGANA', '33-14-03-017', 0),
  ('pu-shagari-331403018', 'lga-shagari', 'ward-shagari-3', 'ILLELA/ERA', '33-14-03-018', 0),
  ('pu-shagari-331403019', 'lga-shagari', 'ward-shagari-3', '1- MAGAJI MODEL PRI. SCH.', '33-14-03-019', 0),
  ('pu-shagari-331403020', 'lga-shagari', 'ward-shagari-3', '2- NATIONAL PRI. HEALTH CARE', '33-14-03-020', 0),
  ('pu-shagari-331403021', 'lga-shagari', 'ward-shagari-3', 'SHIYAR MAGAJI BAWA ISLAMIYYA', '33-14-03-021', 0),
  ('pu-shagari-331403022', 'lga-shagari', 'ward-shagari-3', 'GOVERNMENT DAY SEC SCH', '33-14-03-022', 0),
  ('pu-shagari-331403023', 'lga-shagari', 'ward-shagari-3', 'M. GARI ALONG MABERA PATHWAY', '33-14-03-023', 0),
  ('pu-shagari-331404001', 'lga-shagari', 'ward-shagari-8', 'SABON GARI/SHIYAR MAGAJI – PRI.SCHOOL/SHIYAR MAGAJI KANBAMA', '33-14-04-001', 0),
  ('pu-shagari-331404002', 'lga-shagari', 'ward-shagari-8', 'SHIYAR DANGALADIMA – KANBAMA', '33-14-04-002', 0),
  ('pu-shagari-331404003', 'lga-shagari', 'ward-shagari-8', 'MAZOJI – MAGAJI', '33-14-04-003', 0),
  ('pu-shagari-331404004', 'lga-shagari', 'ward-shagari-8', 'SULLUBAWA', '33-14-04-004', 0),
  ('pu-shagari-331404005', 'lga-shagari', 'ward-shagari-8', 'RINAYE/SHIYAR TUDU', '33-14-04-005', 0),
  ('pu-shagari-331404006', 'lga-shagari', 'ward-shagari-8', 'RINAYE – SHIYAR HAKIMI', '33-14-04-006', 0),
  ('pu-shagari-331404007', 'lga-shagari', 'ward-shagari-8', 'TUDUN SAMBERU', '33-14-04-007', 0),
  ('pu-shagari-331404008', 'lga-shagari', 'ward-shagari-8', 'GIDAN HUSAINI', '33-14-04-008', 0),
  ('pu-shagari-331404009', 'lga-shagari', 'ward-shagari-8', 'GWARGAWO', '33-14-04-009', 0),
  ('pu-shagari-331404010', 'lga-shagari', 'ward-shagari-8', 'JUNIOR SEC. SCH. KAMBAMA', '33-14-04-010', 0),
  ('pu-shagari-331405001', 'lga-shagari', 'ward-shagari-4', 'GAMGAM – MODEL PRI.SCHOOL', '33-14-05-001', 0),
  ('pu-shagari-331405002', 'lga-shagari', 'ward-shagari-4', 'GAMGAM – BADI', '33-14-05-002', 0),
  ('pu-shagari-331405003', 'lga-shagari', 'ward-shagari-4', 'RUGGAR BUDA', '33-14-05-003', 0),
  ('pu-shagari-331405004', 'lga-shagari', 'ward-shagari-4', 'TAKALMAWA/TAKALMAWA', '33-14-05-004', 0),
  ('pu-shagari-331405005', 'lga-shagari', 'ward-shagari-4', 'LUNGU', '33-14-05-005', 0),
  ('pu-shagari-331405006', 'lga-shagari', 'ward-shagari-4', 'TUNGAR BARKI', '33-14-05-006', 0),
  ('pu-shagari-331405007', 'lga-shagari', 'ward-shagari-4', 'ASKE DODO', '33-14-05-007', 0),
  ('pu-shagari-331405008', 'lga-shagari', 'ward-shagari-4', 'BANGA HURDU', '33-14-05-008', 0),
  ('pu-shagari-331405009', 'lga-shagari', 'ward-shagari-4', 'YANDUN DAJI', '33-14-05-009', 0),
  ('pu-shagari-331405010', 'lga-shagari', 'ward-shagari-4', 'LOKOKA', '33-14-05-010', 0),
  ('pu-shagari-331405011', 'lga-shagari', 'ward-shagari-4', 'GANGAM DISPENSARY', '33-14-05-011', 0),
  ('pu-shagari-331406001', 'lga-shagari', 'ward-shagari-9', 'LAMBARA – MODEL PRI.SCHOOL', '33-14-06-001', 0),
  ('pu-shagari-331406002', 'lga-shagari', 'ward-shagari-9', 'LAMBARA – SHIYAR KOFAR', '33-14-06-002', 0),
  ('pu-shagari-331406003', 'lga-shagari', 'ward-shagari-9', 'ILLELA/KAURA – ILLELA DABORE', '33-14-06-003', 0),
  ('pu-shagari-331406004', 'lga-shagari', 'ward-shagari-9', 'DUWOJI / DALJAN – DUNDEJI', '33-14-06-004', 0),
  ('pu-shagari-331406005', 'lga-shagari', 'ward-shagari-9', 'GIDAN BAURA/ELA – ELA', '33-14-06-005', 0),
  ('pu-shagari-331406006', 'lga-shagari', 'ward-shagari-9', 'GIDAN S/YAKI BADIYAWA – BADIYAWA', '33-14-06-006', 0),
  ('pu-shagari-331406007', 'lga-shagari', 'ward-shagari-9', 'DORUWA – DORUWA', '33-14-06-007', 0),
  ('pu-shagari-331406008', 'lga-shagari', 'ward-shagari-9', 'GIDAN TUDU/GIDAN ARDO-SHIYAR ARDO', '33-14-06-008', 0),
  ('pu-shagari-331406009', 'lga-shagari', 'ward-shagari-9', 'BELA – BELA', '33-14-06-009', 0),
  ('pu-shagari-331406010', 'lga-shagari', 'ward-shagari-9', 'GIDAN MASHAYA – SHIYAR MASHAYAU', '33-14-06-010', 0),
  ('pu-shagari-331406011', 'lga-shagari', 'ward-shagari-9', 'GIDAN BUNGA/ GARIN BUNGA', '33-14-06-011', 0),
  ('pu-shagari-331406012', 'lga-shagari', 'ward-shagari-9', 'GIDAN GAMBO – GARIN GIDAN GAMBO', '33-14-06-012', 0),
  ('pu-shagari-331406013', 'lga-shagari', 'ward-shagari-9', 'JANDUTSI – SHIYAR HAKIMI', '33-14-06-013', 0),
  ('pu-shagari-331406014', 'lga-shagari', 'ward-shagari-9', 'BAKYA – GARIN BAKYA', '33-14-06-014', 0),
  ('pu-shagari-331406015', 'lga-shagari', 'ward-shagari-9', 'GULORU – SHIYAR MAKERA', '33-14-06-015', 0),
  ('pu-shagari-331406016', 'lga-shagari', 'ward-shagari-9', 'LAMBARA PRIMARY HEALTH CARE', '33-14-06-016', 0),
  ('pu-shagari-331406017', 'lga-shagari', 'ward-shagari-9', 'JUNIOR SECONDARY SHOOL LAMBARA', '33-14-06-017', 0),
  ('pu-shagari-331406018', 'lga-shagari', 'ward-shagari-9', 'DORUWA PRIMARY SCHOOL', '33-14-06-018', 0),
  ('pu-shagari-331407001', 'lga-shagari', 'ward-shagari-1', 'SHIYAR MAGAJI – SHIYAR SHAGARI', '33-14-07-001', 0),
  ('pu-shagari-331407002', 'lga-shagari', 'ward-shagari-1', 'SHIYAR BIRNI – SHAGARI', '33-14-07-002', 0),
  ('pu-shagari-331407003', 'lga-shagari', 'ward-shagari-1', 'G.S.S SHAGARI', '33-14-07-003', 0),
  ('pu-shagari-331407004', 'lga-shagari', 'ward-shagari-1', 'CHOFAL', '33-14-07-004', 0),
  ('pu-shagari-331407005', 'lga-shagari', 'ward-shagari-1', 'KAURA/SHIYAR HAKIMI', '33-14-07-005', 0),
  ('pu-shagari-331407006', 'lga-shagari', 'ward-shagari-1', 'WANKE – MASALLACI', '33-14-07-006', 0),
  ('pu-shagari-331407007', 'lga-shagari', 'ward-shagari-1', 'WANKE – MAKERA', '33-14-07-007', 0),
  ('pu-shagari-331407008', 'lga-shagari', 'ward-shagari-1', 'MARAKE MODEL PRI.SCHOOL', '33-14-07-008', 0),
  ('pu-shagari-331407009', 'lga-shagari', 'ward-shagari-1', 'GADARA – SHIYAR HAKIMI', '33-14-07-009', 0),
  ('pu-shagari-331407010', 'lga-shagari', 'ward-shagari-1', 'HAURA – PRI.SCHOOL', '33-14-07-010', 0),
  ('pu-shagari-331407011', 'lga-shagari', 'ward-shagari-1', 'TUNGAR BAWA – SHIYAR HAKIMI', '33-14-07-011', 0),
  ('pu-shagari-331407012', 'lga-shagari', 'ward-shagari-1', 'JAN ZOMO', '33-14-07-012', 0),
  ('pu-shagari-331407013', 'lga-shagari', 'ward-shagari-1', 'SAGE – SAGE FILI', '33-14-07-013', 0),
  ('pu-shagari-331407014', 'lga-shagari', 'ward-shagari-1', 'SHAGARI J.S.S', '33-14-07-014', 0),
  ('pu-shagari-331407015', 'lga-shagari', 'ward-shagari-1', '1- LOCAL GOVT. EDU. AUTHORITY', '33-14-07-015', 0),
  ('pu-shagari-331407016', 'lga-shagari', 'ward-shagari-1', '30 HOUSES ESTATE', '33-14-07-016', 0),
  ('pu-shagari-331407017', 'lga-shagari', 'ward-shagari-1', '2-MAGAJI RUFA’I ISLAMIYYA SCH.', '33-14-07-017', 0),
  ('pu-shagari-331407018', 'lga-shagari', 'ward-shagari-1', '1-SHIYAR GEBE FILIN MALAM', '33-14-07-018', 0),
  ('pu-shagari-331407019', 'lga-shagari', 'ward-shagari-1', 'ILLELA PRIMARY SCHOOL', '33-14-07-019', 0),
  ('pu-shagari-331407020', 'lga-shagari', 'ward-shagari-1', 'TAKALAHIYA GIDAN TUDU', '33-14-07-020', 0),
  ('pu-shagari-331407021', 'lga-shagari', 'ward-shagari-1', 'WANKE PRIMARY SCHOOL', '33-14-07-021', 0),
  ('pu-shagari-331407022', 'lga-shagari', 'ward-shagari-1', '2- ZAMAU DANFILI', '33-14-07-022', 0),
  ('pu-shagari-331408001', 'lga-shagari', 'ward-shagari-11', 'SANYINNAWAL – SHIYAR YAMMA', '33-14-08-001', 0),
  ('pu-shagari-331408002', 'lga-shagari', 'ward-shagari-11', 'SANYINNAWAL/KANWURI', '33-14-08-002', 0),
  ('pu-shagari-331408003', 'lga-shagari', 'ward-shagari-11', 'SANYINNAWAL YARDUTSI', '33-14-08-003', 0),
  ('pu-shagari-331408004', 'lga-shagari', 'ward-shagari-11', 'RUNJIN KAKA', '33-14-08-004', 0),
  ('pu-shagari-331408005', 'lga-shagari', 'ward-shagari-11', 'KAROGA – SHIYAR HAKIMI', '33-14-08-005', 0),
  ('pu-shagari-331408006', 'lga-shagari', 'ward-shagari-11', 'TOFA – GARIN TOFA', '33-14-08-006', 0),
  ('pu-shagari-331408007', 'lga-shagari', 'ward-shagari-11', 'BADUKA/YOLA/NAHUCE', '33-14-08-007', 0),
  ('pu-shagari-331408008', 'lga-shagari', 'ward-shagari-11', 'KALANGU', '33-14-08-008', 0),
  ('pu-shagari-331408009', 'lga-shagari', 'ward-shagari-11', 'KAURARE/YAR-GUSAU', '33-14-08-009', 0),
  ('pu-shagari-331408010', 'lga-shagari', 'ward-shagari-11', 'BULANYAKI/KABAWA – KABAWA', '33-14-08-010', 0),
  ('pu-shagari-331408011', 'lga-shagari', 'ward-shagari-11', 'BULANYAKI – ZAMFARAWA', '33-14-08-011', 0),
  ('pu-shagari-331408012', 'lga-shagari', 'ward-shagari-11', 'BULANYAKI/MARINA', '33-14-08-012', 0),
  ('pu-shagari-331408013', 'lga-shagari', 'ward-shagari-11', 'KAROGA – PPRI.SCHOOL', '33-14-08-013', 0),
  ('pu-shagari-331408014', 'lga-shagari', 'ward-shagari-11', 'SHIYAR BAREBARI', '33-14-08-014', 0),
  ('pu-shagari-331408015', 'lga-shagari', 'ward-shagari-11', 'SHIYAR BARGAWA', '33-14-08-015', 0),
  ('pu-shagari-331408016', 'lga-shagari', 'ward-shagari-11', 'RUNJIN KAKA PRIMARY HEALTH CARE', '33-14-08-016', 0),
  ('pu-shagari-331409001', 'lga-shagari', 'ward-shagari-7', 'KAJIJI – SHIYAR SANNA', '33-14-09-001', 0),
  ('pu-shagari-331409002', 'lga-shagari', 'ward-shagari-7', 'KAJIJI – SHIYAR AJIYA GAMAGIRA', '33-14-09-002', 0),
  ('pu-shagari-331409003', 'lga-shagari', 'ward-shagari-7', 'KAJIJI – SHIYAR AJIYA', '33-14-09-003', 0),
  ('pu-shagari-331409004', 'lga-shagari', 'ward-shagari-7', 'KESOJE – SHIYAR HAKIMI', '33-14-09-004', 0),
  ('pu-shagari-331409005', 'lga-shagari', 'ward-shagari-7', 'KESOJE – PRI.SCHOOL', '33-14-09-005', 0),
  ('pu-shagari-331409006', 'lga-shagari', 'ward-shagari-7', 'AGGUR – SHIYAR HAKIMI', '33-14-09-006', 0),
  ('pu-shagari-331409007', 'lga-shagari', 'ward-shagari-7', 'B / TUDUN SHIBKAU – SH HAKIMI', '33-14-09-007', 0),
  ('pu-shagari-331409008', 'lga-shagari', 'ward-shagari-7', 'GIDAN DANGARA – GIDAN DANGARA', '33-14-09-008', 0),
  ('pu-shagari-331409009', 'lga-shagari', 'ward-shagari-7', 'GIDAN DANGARA -SHIYAR HAKIMI', '33-14-09-009', 0),
  ('pu-shagari-331409010', 'lga-shagari', 'ward-shagari-7', 'LAFIYAR BATURE – PRI.SCHOOL', '33-14-09-010', 0),
  ('pu-shagari-331409011', 'lga-shagari', 'ward-shagari-7', 'BUSAWA TASHAR KAJIJI', '33-14-09-011', 0),
  ('pu-shagari-331409012', 'lga-shagari', 'ward-shagari-7', 'ASARARA – SHIYAR HAKIMI', '33-14-09-012', 0),
  ('pu-shagari-331409013', 'lga-shagari', 'ward-shagari-7', 'RUGGA PRI SCHOOL', '33-14-09-013', 0),
  ('pu-shagari-331409014', 'lga-shagari', 'ward-shagari-7', 'KAJIJI-J.S.S', '33-14-09-014', 0),
  ('pu-shagari-331409015', 'lga-shagari', 'ward-shagari-7', 'SHIYAR SANNA DISPENSARY', '33-14-09-015', 0),
  ('pu-shagari-331410001', 'lga-shagari', 'ward-shagari-10', 'MANDERA – SHIYAR AJIYA', '33-14-10-001', 0),
  ('pu-shagari-331410002', 'lga-shagari', 'ward-shagari-10', 'MANDERA – SHIYAR ZARUMAI', '33-14-10-002', 0),
  ('pu-shagari-331410003', 'lga-shagari', 'ward-shagari-10', 'HAUSARE – SHIYAR HAKIMI', '33-14-10-003', 0),
  ('pu-shagari-331410004', 'lga-shagari', 'ward-shagari-10', 'DARIN GURU – SHIYAR HAKIMI', '33-14-10-004', 0),
  ('pu-shagari-331410005', 'lga-shagari', 'ward-shagari-10', 'DARIN GURU – SHIYAR YAMMA', '33-14-10-005', 0),
  ('pu-shagari-331410006', 'lga-shagari', 'ward-shagari-10', 'GIDAN TUDU – SHIYAR GABAS', '33-14-10-006', 0),
  ('pu-shagari-331410007', 'lga-shagari', 'ward-shagari-10', 'GIDAN TUDU – SHIYAR SABINI BIRNI', '33-14-10-007', 0),
  ('pu-shagari-331410008', 'lga-shagari', 'ward-shagari-10', 'GIDAN BUHARI', '33-14-10-008', 0),
  ('pu-shagari-331410009', 'lga-shagari', 'ward-shagari-10', 'DARHAMAN', '33-14-10-009', 0),
  ('pu-shagari-331410010', 'lga-shagari', 'ward-shagari-10', 'SEBORE', '33-14-10-010', 0),
  ('pu-shagari-331410011', 'lga-shagari', 'ward-shagari-10', 'GIDAN GAYYA', '33-14-10-011', 0),
  ('pu-shagari-331410012', 'lga-shagari', 'ward-shagari-10', 'DARIN GURU MODEL PRI. SCH.', '33-14-10-012', 0);

-- 5. Idempotent upsert into public.polling_units
--    * Derives lga_name from public.lgas and ward_name from public.wards (prevents quote/alias drift)
--    * On conflict by official INEC code: updates mapping/name while PRESERVING existing id
--    * Preserves any existing registered_voters > 0 already verified in production
--    * Does NOT delete legacy records referenced by agent_assignments
INSERT INTO public.polling_units (id, lga_id, ward_id, lga_name, ward_name, name, code, registered_voters)
SELECT
  s.id,
  l.id AS lga_id,
  w.id AS ward_id,
  l.name AS lga_name,
  w.name AS ward_name,
  s.name,
  s.code,
  s.registered_voters
FROM _official_polling_units_262 s
JOIN public.lgas l ON l.id = s.lga_id
JOIN public.wards w ON w.id = s.ward_id AND w.lga_id = l.id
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

-- 6. Post-migration integrity assertions (rolls back entire transaction if any check fails)
DO $$
DECLARE
  v_official_total integer;
  v_official_yabo integer;
  v_official_shagari integer;
  v_bad_hierarchy integer;
  v_dup_codes integer;
BEGIN
  SELECT count(*) INTO v_official_total FROM public.polling_units WHERE code LIKE '33-%';
  SELECT count(*) INTO v_official_yabo FROM public.polling_units WHERE code LIKE '33-23-%' AND lga_id = 'lga-yabo';
  SELECT count(*) INTO v_official_shagari FROM public.polling_units WHERE code LIKE '33-14-%' AND lga_id = 'lga-shagari';
  SELECT count(*) INTO v_bad_hierarchy
    FROM public.polling_units pu
    LEFT JOIN public.wards w ON w.id = pu.ward_id
    WHERE w.id IS NULL OR w.lga_id <> pu.lga_id;
  SELECT count(*) INTO v_dup_codes FROM (
    SELECT code FROM public.polling_units GROUP BY code HAVING count(*) > 1
  ) d;

  IF v_official_total <> 262 THEN
    RAISE EXCEPTION 'Expected 262 official INEC polling units (33-%%), found %', v_official_total;
  END IF;
  IF v_official_yabo <> 114 THEN
    RAISE EXCEPTION 'Expected 114 official Yabo polling units, found %', v_official_yabo;
  END IF;
  IF v_official_shagari <> 148 THEN
    RAISE EXCEPTION 'Expected 148 official Shagari polling units, found %', v_official_shagari;
  END IF;
  IF v_bad_hierarchy > 0 THEN
    RAISE EXCEPTION 'Detected % polling unit(s) with invalid ward/LGA relationship', v_bad_hierarchy;
  END IF;
  IF v_dup_codes > 0 THEN
    RAISE EXCEPTION 'Detected % duplicate polling unit code(s)', v_dup_codes;
  END IF;
END $$;

COMMIT;

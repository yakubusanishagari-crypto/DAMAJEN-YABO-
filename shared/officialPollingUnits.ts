import type { PollingUnitRecord } from '../src/types.ts';

export interface RawPuDefinition {
  wardKey: string;
  code: string;
  name: string;
  remark: string;
}

export const RAW_SHAGARI_POLLING_UNITS: RawPuDefinition[] = [
  // RA 01 — Jaredi Ward (11)
  { wardKey: 'Jaredi', code: '33-14-01-001', name: 'JAREDI SHIYAR MAJIKIRA – M.P.S', remark: 'EXISTING' },
  { wardKey: 'Jaredi', code: '33-14-01-002', name: 'JAREDI SHIYAR MAGAJI', remark: 'EXISTING' },
  { wardKey: 'Jaredi', code: '33-14-01-003', name: 'TSAFARI', remark: 'EXISTING' },
  { wardKey: 'Jaredi', code: '33-14-01-004', name: 'NAKUZU', remark: 'EXISTING' },
  { wardKey: 'Jaredi', code: '33-14-01-005', name: 'RUNJIN BUZU', remark: 'EXISTING' },
  { wardKey: 'Jaredi', code: '33-14-01-006', name: 'RUGGAR GAMAU', remark: 'EXISTING' },
  { wardKey: 'Jaredi', code: '33-14-01-007', name: 'SIRE', remark: 'EXISTING' },
  { wardKey: 'Jaredi', code: '33-14-01-008', name: 'RUGGAR TUDU', remark: 'EXISTING' },
  { wardKey: 'Jaredi', code: '33-14-01-009', name: 'RUNTUWO', remark: 'EXISTING' },
  { wardKey: 'Jaredi', code: '33-14-01-010', name: 'LUDI', remark: 'EXISTING' },
  { wardKey: 'Jaredi', code: '33-14-01-011', name: 'RUGAR AYA DISPENSARY', remark: 'NEW' },

  // RA 02 — Horo Birni Ward (10)
  { wardKey: 'Horo Birni', code: '33-14-02-001', name: 'SHIYAR DANGALADIMA', remark: 'EXISTING' },
  { wardKey: 'Horo Birni', code: '33-14-02-002', name: 'SHIYAR MAGAGI – KASUWA', remark: 'EXISTING' },
  { wardKey: 'Horo Birni', code: '33-14-02-003', name: 'SHIYAR DIKKO – HORO PRI.SCHOOL', remark: 'EXISTING' },
  { wardKey: 'Horo Birni', code: '33-14-02-004', name: 'HORO DANBARO SHIYAR WALI – SHIGAR WALI', remark: 'EXISTING' },
  { wardKey: 'Horo Birni', code: '33-14-02-005', name: 'HORO DANBARO SHIYAR UBAN DAWAKI', remark: 'EXISTING' },
  { wardKey: 'Horo Birni', code: '33-14-02-006', name: 'SABARA M.P.S', remark: 'EXISTING' },
  { wardKey: 'Horo Birni', code: '33-14-02-007', name: 'RUGGAR YARA/DUSTE', remark: 'EXISTING' },
  { wardKey: 'Horo Birni', code: '33-14-02-008', name: 'BIRI ZANGO', remark: 'EXISTING' },
  { wardKey: 'Horo Birni', code: '33-14-02-009', name: 'KAURARE/KAURARE', remark: 'EXISTING' },
  { wardKey: 'Horo Birni', code: '33-14-02-010', name: 'GIDAN AGIGGI', remark: 'EXISTING' },

  // RA 03 — Dandin Mahe Ward (23)
  { wardKey: 'Dandin Mahe', code: '33-14-03-001', name: 'SHIYAR MAGAJI MAMMAN/DANDIN MAHE', remark: 'EXISTING' },
  { wardKey: 'Dandin Mahe', code: '33-14-03-002', name: 'SHIYAR MAGAJI BAWA', remark: 'EXISTING' },
  { wardKey: 'Dandin Mahe', code: '33-14-03-003', name: 'SHIYAR GALADIMA', remark: 'EXISTING' },
  { wardKey: 'Dandin Mahe', code: '33-14-03-004', name: 'HELMOWO / RUMBUKI', remark: 'EXISTING' },
  { wardKey: 'Dandin Mahe', code: '33-14-03-005', name: 'R/AKALI / SESSEDA', remark: 'EXISTING' },
  { wardKey: 'Dandin Mahe', code: '33-14-03-006', name: 'MABERA GIDAN SALAU', remark: 'EXISTING' },
  { wardKey: 'Dandin Mahe', code: '33-14-03-007', name: 'RUGGAR MALAM', remark: 'EXISTING' },
  { wardKey: 'Dandin Mahe', code: '33-14-03-008', name: 'KWACIYO / LAKATI', remark: 'EXISTING' },
  { wardKey: 'Dandin Mahe', code: '33-14-03-009', name: 'GINGA KANWURI MAIDABO', remark: 'EXISTING' },
  { wardKey: 'Dandin Mahe', code: '33-14-03-010', name: 'GINGA MPS', remark: 'EXISTING' },
  { wardKey: 'Dandin Mahe', code: '33-14-03-011', name: 'ZANGO / KAURARE', remark: 'EXISTING' },
  { wardKey: 'Dandin Mahe', code: '33-14-03-012', name: 'ASARARA', remark: 'EXISTING' },
  { wardKey: 'Dandin Mahe', code: '33-14-03-013', name: 'RUGGAR MAGAJI/KAGAT', remark: 'EXISTING' },
  { wardKey: 'Dandin Mahe', code: '33-14-03-014', name: 'GWANAI', remark: 'EXISTING' },
  { wardKey: 'Dandin Mahe', code: '33-14-03-015', name: 'GWAMMANAN/RUGGAR YAMMA', remark: 'EXISTING' },
  { wardKey: 'Dandin Mahe', code: '33-14-03-016', name: 'MANAJI/RUGGAR FAKO', remark: 'EXISTING' },
  { wardKey: 'Dandin Mahe', code: '33-14-03-017', name: 'GIDAN MAGANA', remark: 'EXISTING' },
  { wardKey: 'Dandin Mahe', code: '33-14-03-018', name: 'ILLELA/ERA', remark: 'EXISTING' },
  { wardKey: 'Dandin Mahe', code: '33-14-03-019', name: '1- MAGAJI MODEL PRI. SCH.', remark: 'NEW' },
  { wardKey: 'Dandin Mahe', code: '33-14-03-020', name: '2- NATIONAL PRI. HEALTH CARE', remark: 'NEW' },
  { wardKey: 'Dandin Mahe', code: '33-14-03-021', name: 'SHIYAR MAGAJI BAWA ISLAMIYYA', remark: 'NEW' },
  { wardKey: 'Dandin Mahe', code: '33-14-03-022', name: 'GOVERNMENT DAY SEC SCH', remark: 'NEW' },
  { wardKey: 'Dandin Mahe', code: '33-14-03-023', name: 'M. GARI ALONG MABERA PATHWAY', remark: 'NEW' },

  // RA 04 — Kambama Ward (10)
  { wardKey: 'Kambama', code: '33-14-04-001', name: 'SABON GARI/SHIYAR MAGAJI – PRI.SCHOOL/SHIYAR MAGAJI KANBAMA', remark: 'EXISTING' },
  { wardKey: 'Kambama', code: '33-14-04-002', name: 'SHIYAR DANGALADIMA – KANBAMA', remark: 'EXISTING' },
  { wardKey: 'Kambama', code: '33-14-04-003', name: 'MAZOJI – MAGAJI', remark: 'EXISTING' },
  { wardKey: 'Kambama', code: '33-14-04-004', name: 'SULLUBAWA', remark: 'EXISTING' },
  { wardKey: 'Kambama', code: '33-14-04-005', name: 'RINAYE/SHIYAR TUDU', remark: 'EXISTING' },
  { wardKey: 'Kambama', code: '33-14-04-006', name: 'RINAYE – SHIYAR HAKIMI', remark: 'EXISTING' },
  { wardKey: 'Kambama', code: '33-14-04-007', name: 'TUDUN SAMBERU', remark: 'EXISTING' },
  { wardKey: 'Kambama', code: '33-14-04-008', name: 'GIDAN HUSAINI', remark: 'EXISTING' },
  { wardKey: 'Kambama', code: '33-14-04-009', name: 'GWARGAWO', remark: 'EXISTING' },
  { wardKey: 'Kambama', code: '33-14-04-010', name: 'JUNIOR SEC. SCH. KAMBAMA', remark: 'NEW' },

  // RA 05 — Gangam Ward (11)
  { wardKey: 'Gangam', code: '33-14-05-001', name: 'GAMGAM – MODEL PRI.SCHOOL', remark: 'EXISTING' },
  { wardKey: 'Gangam', code: '33-14-05-002', name: 'GAMGAM – BADI', remark: 'EXISTING' },
  { wardKey: 'Gangam', code: '33-14-05-003', name: 'RUGGAR BUDA', remark: 'EXISTING' },
  { wardKey: 'Gangam', code: '33-14-05-004', name: 'TAKALMAWA/TAKALMAWA', remark: 'EXISTING' },
  { wardKey: 'Gangam', code: '33-14-05-005', name: 'LUNGU', remark: 'EXISTING' },
  { wardKey: 'Gangam', code: '33-14-05-006', name: 'TUNGAR BARKI', remark: 'EXISTING' },
  { wardKey: 'Gangam', code: '33-14-05-007', name: 'ASKE DODO', remark: 'EXISTING' },
  { wardKey: 'Gangam', code: '33-14-05-008', name: 'BANGA HURDU', remark: 'EXISTING' },
  { wardKey: 'Gangam', code: '33-14-05-009', name: 'YANDUN DAJI', remark: 'EXISTING' },
  { wardKey: 'Gangam', code: '33-14-05-010', name: 'LOKOKA', remark: 'EXISTING' },
  { wardKey: 'Gangam', code: '33-14-05-011', name: 'GANGAM DISPENSARY', remark: 'NEW' },

  // RA 06 — Lambara Ward (18)
  { wardKey: 'Lambara', code: '33-14-06-001', name: 'LAMBARA – MODEL PRI.SCHOOL', remark: 'EXISTING' },
  { wardKey: 'Lambara', code: '33-14-06-002', name: 'LAMBARA – SHIYAR KOFAR', remark: 'EXISTING' },
  { wardKey: 'Lambara', code: '33-14-06-003', name: 'ILLELA/KAURA – ILLELA DABORE', remark: 'EXISTING' },
  { wardKey: 'Lambara', code: '33-14-06-004', name: 'DUWOJI / DALJAN – DUNDEJI', remark: 'EXISTING' },
  { wardKey: 'Lambara', code: '33-14-06-005', name: 'GIDAN BAURA/ELA – ELA', remark: 'EXISTING' },
  { wardKey: 'Lambara', code: '33-14-06-006', name: 'GIDAN S/YAKI BADIYAWA – BADIYAWA', remark: 'EXISTING' },
  { wardKey: 'Lambara', code: '33-14-06-007', name: 'DORUWA – DORUWA', remark: 'EXISTING' },
  { wardKey: 'Lambara', code: '33-14-06-008', name: 'GIDAN TUDU/GIDAN ARDO-SHIYAR ARDO', remark: 'EXISTING' },
  { wardKey: 'Lambara', code: '33-14-06-009', name: 'BELA – BELA', remark: 'EXISTING' },
  { wardKey: 'Lambara', code: '33-14-06-010', name: 'GIDAN MASHAYA – SHIYAR MASHAYAU', remark: 'EXISTING' },
  { wardKey: 'Lambara', code: '33-14-06-011', name: 'GIDAN BUNGA/ GARIN BUNGA', remark: 'EXISTING' },
  { wardKey: 'Lambara', code: '33-14-06-012', name: 'GIDAN GAMBO – GARIN GIDAN GAMBO', remark: 'EXISTING' },
  { wardKey: 'Lambara', code: '33-14-06-013', name: 'JANDUTSI – SHIYAR HAKIMI', remark: 'EXISTING' },
  { wardKey: 'Lambara', code: '33-14-06-014', name: 'BAKYA – GARIN BAKYA', remark: 'EXISTING' },
  { wardKey: 'Lambara', code: '33-14-06-015', name: 'GULORU – SHIYAR MAKERA', remark: 'EXISTING' },
  { wardKey: 'Lambara', code: '33-14-06-016', name: 'LAMBARA PRIMARY HEALTH CARE', remark: 'NEW' },
  { wardKey: 'Lambara', code: '33-14-06-017', name: 'JUNIOR SECONDARY SHOOL LAMBARA', remark: 'NEW' },
  { wardKey: 'Lambara', code: '33-14-06-018', name: 'DORUWA PRIMARY SCHOOL', remark: 'NEW' },

  // RA 07 — Shagari Ward (22)
  { wardKey: 'Shagari', code: '33-14-07-001', name: 'SHIYAR MAGAJI – SHIYAR SHAGARI', remark: 'EXISTING' },
  { wardKey: 'Shagari', code: '33-14-07-002', name: 'SHIYAR BIRNI – SHAGARI', remark: 'EXISTING' },
  { wardKey: 'Shagari', code: '33-14-07-003', name: 'G.S.S SHAGARI', remark: 'EXISTING' },
  { wardKey: 'Shagari', code: '33-14-07-004', name: 'CHOFAL', remark: 'EXISTING' },
  { wardKey: 'Shagari', code: '33-14-07-005', name: 'KAURA/SHIYAR HAKIMI', remark: 'EXISTING' },
  { wardKey: 'Shagari', code: '33-14-07-006', name: 'WANKE – MASALLACI', remark: 'EXISTING' },
  { wardKey: 'Shagari', code: '33-14-07-007', name: 'WANKE – MAKERA', remark: 'EXISTING' },
  { wardKey: 'Shagari', code: '33-14-07-008', name: 'MARAKE MODEL PRI.SCHOOL', remark: 'EXISTING' },
  { wardKey: 'Shagari', code: '33-14-07-009', name: 'GADARA – SHIYAR HAKIMI', remark: 'EXISTING' },
  { wardKey: 'Shagari', code: '33-14-07-010', name: 'HAURA – PRI.SCHOOL', remark: 'EXISTING' },
  { wardKey: 'Shagari', code: '33-14-07-011', name: 'TUNGAR BAWA – SHIYAR HAKIMI', remark: 'EXISTING' },
  { wardKey: 'Shagari', code: '33-14-07-012', name: 'JAN ZOMO', remark: 'EXISTING' },
  { wardKey: 'Shagari', code: '33-14-07-013', name: 'SAGE – SAGE FILI', remark: 'EXISTING' },
  { wardKey: 'Shagari', code: '33-14-07-014', name: 'SHAGARI J.S.S', remark: 'EXISTING' },
  { wardKey: 'Shagari', code: '33-14-07-015', name: '1- LOCAL GOVT. EDU. AUTHORITY', remark: 'NEW' },
  { wardKey: 'Shagari', code: '33-14-07-016', name: '30 HOUSES ESTATE', remark: 'NEW' },
  { wardKey: 'Shagari', code: '33-14-07-017', name: '2-MAGAJI RUFA’I ISLAMIYYA SCH.', remark: 'NEW' },
  { wardKey: 'Shagari', code: '33-14-07-018', name: '1-SHIYAR GEBE FILIN MALAM', remark: 'NEW' },
  { wardKey: 'Shagari', code: '33-14-07-019', name: 'ILLELA PRIMARY SCHOOL', remark: 'NEW' },
  { wardKey: 'Shagari', code: '33-14-07-020', name: 'TAKALAHIYA GIDAN TUDU', remark: 'NEW' },
  { wardKey: 'Shagari', code: '33-14-07-021', name: 'WANKE PRIMARY SCHOOL', remark: 'NEW' },
  { wardKey: 'Shagari', code: '33-14-07-022', name: '2- ZAMAU DANFILI', remark: 'NEW' },

  // RA 08 — Sanyinnawal Ward (16)
  { wardKey: 'Sanyinnawal', code: '33-14-08-001', name: 'SANYINNAWAL – SHIYAR YAMMA', remark: 'EXISTING' },
  { wardKey: 'Sanyinnawal', code: '33-14-08-002', name: 'SANYINNAWAL/KANWURI', remark: 'EXISTING' },
  { wardKey: 'Sanyinnawal', code: '33-14-08-003', name: 'SANYINNAWAL YARDUTSI', remark: 'EXISTING' },
  { wardKey: 'Sanyinnawal', code: '33-14-08-004', name: 'RUNJIN KAKA', remark: 'EXISTING' },
  { wardKey: 'Sanyinnawal', code: '33-14-08-005', name: 'KAROGA – SHIYAR HAKIMI', remark: 'EXISTING' },
  { wardKey: 'Sanyinnawal', code: '33-14-08-006', name: 'TOFA – GARIN TOFA', remark: 'EXISTING' },
  { wardKey: 'Sanyinnawal', code: '33-14-08-007', name: 'BADUKA/YOLA/NAHUCE', remark: 'EXISTING' },
  { wardKey: 'Sanyinnawal', code: '33-14-08-008', name: 'KALANGU', remark: 'EXISTING' },
  { wardKey: 'Sanyinnawal', code: '33-14-08-009', name: 'KAURARE/YAR-GUSAU', remark: 'EXISTING' },
  { wardKey: 'Sanyinnawal', code: '33-14-08-010', name: 'BULANYAKI/KABAWA – KABAWA', remark: 'EXISTING' },
  { wardKey: 'Sanyinnawal', code: '33-14-08-011', name: 'BULANYAKI – ZAMFARAWA', remark: 'EXISTING' },
  { wardKey: 'Sanyinnawal', code: '33-14-08-012', name: 'BULANYAKI/MARINA', remark: 'EXISTING' },
  { wardKey: 'Sanyinnawal', code: '33-14-08-013', name: 'KAROGA – PPRI.SCHOOL', remark: 'EXISTING' },
  { wardKey: 'Sanyinnawal', code: '33-14-08-014', name: 'SHIYAR BAREBARI', remark: 'NEW' },
  { wardKey: 'Sanyinnawal', code: '33-14-08-015', name: 'SHIYAR BARGAWA', remark: 'NEW' },
  { wardKey: 'Sanyinnawal', code: '33-14-08-016', name: 'RUNJIN KAKA PRIMARY HEALTH CARE', remark: 'NEW' },

  // RA 09 — Kajiji Ward (15)
  { wardKey: 'Kajiji', code: '33-14-09-001', name: 'KAJIJI – SHIYAR SANNA', remark: 'EXISTING' },
  { wardKey: 'Kajiji', code: '33-14-09-002', name: 'KAJIJI – SHIYAR AJIYA GAMAGIRA', remark: 'EXISTING' },
  { wardKey: 'Kajiji', code: '33-14-09-003', name: 'KAJIJI – SHIYAR AJIYA', remark: 'EXISTING' },
  { wardKey: 'Kajiji', code: '33-14-09-004', name: 'KESOJE – SHIYAR HAKIMI', remark: 'EXISTING' },
  { wardKey: 'Kajiji', code: '33-14-09-005', name: 'KESOJE – PRI.SCHOOL', remark: 'EXISTING' },
  { wardKey: 'Kajiji', code: '33-14-09-006', name: 'AGGUR – SHIYAR HAKIMI', remark: 'EXISTING' },
  { wardKey: 'Kajiji', code: '33-14-09-007', name: 'B / TUDUN SHIBKAU – SH HAKIMI', remark: 'EXISTING' },
  { wardKey: 'Kajiji', code: '33-14-09-008', name: 'GIDAN DANGARA – GIDAN DANGARA', remark: 'EXISTING' },
  { wardKey: 'Kajiji', code: '33-14-09-009', name: 'GIDAN DANGARA -SHIYAR HAKIMI', remark: 'EXISTING' },
  { wardKey: 'Kajiji', code: '33-14-09-010', name: 'LAFIYAR BATURE – PRI.SCHOOL', remark: 'EXISTING' },
  { wardKey: 'Kajiji', code: '33-14-09-011', name: 'BUSAWA TASHAR KAJIJI', remark: 'EXISTING' },
  { wardKey: 'Kajiji', code: '33-14-09-012', name: 'ASARARA – SHIYAR HAKIMI', remark: 'EXISTING' },
  { wardKey: 'Kajiji', code: '33-14-09-013', name: 'RUGGA PRI SCHOOL', remark: 'EXISTING' },
  { wardKey: 'Kajiji', code: '33-14-09-014', name: 'KAJIJI-J.S.S', remark: 'EXISTING' },
  { wardKey: 'Kajiji', code: '33-14-09-015', name: 'SHIYAR SANNA DISPENSARY', remark: 'NEW' },

  // RA 10 — Mandera Ward (12)
  { wardKey: 'Mandera', code: '33-14-10-001', name: 'MANDERA – SHIYAR AJIYA', remark: 'EXISTING' },
  { wardKey: 'Mandera', code: '33-14-10-002', name: 'MANDERA – SHIYAR ZARUMAI', remark: 'EXISTING' },
  { wardKey: 'Mandera', code: '33-14-10-003', name: 'HAUSARE – SHIYAR HAKIMI', remark: 'EXISTING' },
  { wardKey: 'Mandera', code: '33-14-10-004', name: 'DARIN GURU – SHIYAR HAKIMI', remark: 'EXISTING' },
  { wardKey: 'Mandera', code: '33-14-10-005', name: 'DARIN GURU – SHIYAR YAMMA', remark: 'EXISTING' },
  { wardKey: 'Mandera', code: '33-14-10-006', name: 'GIDAN TUDU – SHIYAR GABAS', remark: 'EXISTING' },
  { wardKey: 'Mandera', code: '33-14-10-007', name: 'GIDAN TUDU – SHIYAR SABINI BIRNI', remark: 'EXISTING' },
  { wardKey: 'Mandera', code: '33-14-10-008', name: 'GIDAN BUHARI', remark: 'EXISTING' },
  { wardKey: 'Mandera', code: '33-14-10-009', name: 'DARHAMAN', remark: 'EXISTING' },
  { wardKey: 'Mandera', code: '33-14-10-010', name: 'SEBORE', remark: 'EXISTING' },
  { wardKey: 'Mandera', code: '33-14-10-011', name: 'GIDAN GAYYA', remark: 'EXISTING' },
  { wardKey: 'Mandera', code: '33-14-10-012', name: 'DARIN GURU MODEL PRI. SCH.', remark: 'NEW' },
];

export const RAW_YABO_POLLING_UNITS: RawPuDefinition[] = [
  // RA 01 — Fakka (12)
  { wardKey: 'Fakka', code: '33-23-01-001', name: 'SHIYAR SARKIN BURMI FAKKA', remark: 'EXISTING' },
  { wardKey: 'Fakka', code: '33-23-01-002', name: 'SHIYAR SABON GARI', remark: 'EXISTING' },
  { wardKey: 'Fakka', code: '33-23-01-003', name: 'SHIYAR SHAMAKI', remark: 'EXISTING' },
  { wardKey: 'Fakka', code: '33-23-01-004', name: 'RUGGAR KAYA', remark: 'EXISTING' },
  { wardKey: 'Fakka', code: '33-23-01-005', name: 'SHIYAR FADA GUDUREGA/GUDUREGA', remark: 'EXISTING' },
  { wardKey: 'Fakka', code: '33-23-01-006', name: 'SHIYAR AJIYA/GUDUREGA', remark: 'EXISTING' },
  { wardKey: 'Fakka', code: '33-23-01-007', name: 'KOYO/KOYO/OLO BAWA/GIDAN HAMMADU', remark: 'EXISTING' },
  { wardKey: 'Fakka', code: '33-23-01-008', name: 'BIRNI USMAN', remark: 'EXISTING' },
  { wardKey: 'Fakka', code: '33-23-01-009', name: 'FAKKA/KWAK KWANAWA', remark: 'EXISTING' },
  { wardKey: 'Fakka', code: '33-23-01-010', name: 'ASIBITIN FAKKA', remark: 'NEW' },
  { wardKey: 'Fakka', code: '33-23-01-011', name: 'GIDAN RUWA SABON GARI FAKKA', remark: 'NEW' },
  { wardKey: 'Fakka', code: '33-23-01-012', name: 'GUDUREGA PRIMARY SCHOOL', remark: 'NEW' },

  // RA 02 — Bingaje (11)
  { wardKey: 'Bingaje', code: '33-23-02-001', name: 'BENGAJE/TAGULE', remark: 'EXISTING' },
  { wardKey: 'Bingaje', code: '33-23-02-002', name: 'LAMBOGEL/BUSA', remark: 'EXISTING' },
  { wardKey: 'Bingaje', code: '33-23-02-003', name: 'DONO/JAKIRI', remark: 'EXISTING' },
  { wardKey: 'Bingaje', code: '33-23-02-004', name: 'GWARGAWO/GWARGAWO FAIDAU KWAINO', remark: 'EXISTING' },
  { wardKey: 'Bingaje', code: '33-23-02-005', name: 'LABAS/LABAS CHANCHAMA', remark: 'EXISTING' },
  { wardKey: 'Bingaje', code: '33-23-02-006', name: 'SABARA K/GARI', remark: 'EXISTING' },
  { wardKey: 'Bingaje', code: '33-23-02-007', name: 'ADIGA/MAKERA ADIGA', remark: 'EXISTING' },
  { wardKey: 'Bingaje', code: '33-23-02-008', name: 'TAGULE PRI. SCHOOL', remark: 'NEW' },
  { wardKey: 'Bingaje', code: '33-23-02-009', name: 'BUSA DANFILI', remark: 'NEW' },
  { wardKey: 'Bingaje', code: '33-23-02-010', name: 'JAKIRI DAN FILI', remark: 'NEW' },
  { wardKey: 'Bingaje', code: '33-23-02-011', name: 'RIJIYAR DONO', remark: 'NEW' },

  // RA 03 — Binji (8)
  { wardKey: 'Binji', code: '33-23-03-001', name: 'BINJI SHIYAR YABO', remark: 'EXISTING' },
  { wardKey: 'Binji', code: '33-23-03-002', name: 'BINJI SHIYAR ALKALIJE', remark: 'EXISTING' },
  { wardKey: 'Binji', code: '33-23-03-003', name: 'BIRNIN BULDI/SHIYAR HAKIMI BULDI', remark: 'EXISTING' },
  { wardKey: 'Binji', code: '33-23-03-004', name: 'YAKANARE', remark: 'EXISTING' },
  { wardKey: 'Binji', code: '33-23-03-005', name: 'KIBIYARE', remark: 'EXISTING' },
  { wardKey: 'Binji', code: '33-23-03-006', name: 'TILEN GALABDU', remark: 'EXISTING' },
  { wardKey: 'Binji', code: '33-23-03-007', name: 'JSS BINJI SHIYAR YABO', remark: 'NEW' },
  { wardKey: 'Binji', code: '33-23-03-008', name: 'GYEBIN KWAYI SHIYAR ALKALEJI', remark: 'NEW' },

  // RA 04 — Torankawa (11)
  { wardKey: 'Torankawa', code: '33-23-04-001', name: 'TORAKAWA SHIYAR LELABA', remark: 'EXISTING' },
  { wardKey: 'Torankawa', code: '33-23-04-002', name: 'SHIYAR GALADIMA TORANKAWA', remark: 'EXISTING' },
  { wardKey: 'Torankawa', code: '33-23-04-003', name: 'GAMMA/GAMA/GAMA-GAMA', remark: 'EXISTING' },
  { wardKey: 'Torankawa', code: '33-23-04-004', name: 'BUL-BULI/BUL-BULI', remark: 'EXISTING' },
  { wardKey: 'Torankawa', code: '33-23-04-005', name: 'MUZA/KUREBU', remark: 'EXISTING' },
  { wardKey: 'Torankawa', code: '33-23-04-006', name: 'DAGWARGA DIKKO/DAGWARGA DIKKO', remark: 'EXISTING' },
  { wardKey: 'Torankawa', code: '33-23-04-007', name: 'DAGARGA/DAGWARGA UBANDAWAKI', remark: 'EXISTING' },
  { wardKey: 'Torankawa', code: '33-23-04-008', name: 'BAWA BISA/GIDAN GAMJI', remark: 'EXISTING' },
  { wardKey: 'Torankawa', code: '33-23-04-009', name: 'GELA TOFARKA', remark: 'EXISTING' },
  { wardKey: 'Torankawa', code: '33-23-04-010', name: 'FILIN KWARA SHIYAR GALADIMA', remark: 'NEW' },
  { wardKey: 'Torankawa', code: '33-23-04-011', name: 'SHIYAR LELABA RIJIYAR KANWURI', remark: 'NEW' },

  // RA 05 — Ruggar Iya (13)
  { wardKey: 'Ruggar Iya', code: '33-23-05-001', name: 'RUGGAR IYA', remark: 'EXISTING' },
  { wardKey: 'Ruggar Iya', code: '33-23-05-002', name: 'DANBALLO/DANBALLO', remark: 'EXISTING' },
  { wardKey: 'Ruggar Iya', code: '33-23-05-003', name: 'DAGA SHIYAR MAGAJI MAIZANE', remark: 'EXISTING' },
  { wardKey: 'Ruggar Iya', code: '33-23-05-004', name: 'YAR CERA', remark: 'EXISTING' },
  { wardKey: 'Ruggar Iya', code: '33-23-05-005', name: 'MAGABCIN SARKI', remark: 'EXISTING' },
  { wardKey: 'Ruggar Iya', code: '33-23-05-006', name: 'ZEZI/RUGALDU', remark: 'EXISTING' },
  { wardKey: 'Ruggar Iya', code: '33-23-05-007', name: 'MUZURU GIDAN GALMA', remark: 'EXISTING' },
  { wardKey: 'Ruggar Iya', code: '33-23-05-008', name: 'ZAMFARAWA/TSIRA MUDU', remark: 'EXISTING' },
  { wardKey: 'Ruggar Iya', code: '33-23-05-009', name: 'RUGGAR GABASMAGABUN MARAFA', remark: 'EXISTING' },
  { wardKey: 'Ruggar Iya', code: '33-23-05-010', name: 'GOMARA/KAURATABA KETARE', remark: 'EXISTING' },
  { wardKey: 'Ruggar Iya', code: '33-23-05-011', name: 'RUGGAR KIJO', remark: 'EXISTING' },
  { wardKey: 'Ruggar Iya', code: '33-23-05-012', name: 'RUGGA GABAS MPS', remark: 'NEW' },
  { wardKey: 'Ruggar Iya', code: '33-23-05-013', name: 'ASIBITIN DAGAWA', remark: 'NEW' },

  // RA 06 — Yabo 'A' (18)
  { wardKey: 'Yabo A', code: '33-23-06-001', name: 'SHIYAR FEGIN RAFI/S/FAWA', remark: 'EXISTING' },
  { wardKey: 'Yabo A', code: '33-23-06-002', name: 'SHIYAR UBANDA WAKI/G/LIMAN', remark: 'EXISTING' },
  { wardKey: 'Yabo A', code: '33-23-06-003', name: 'SHIYAR MAGAJI/G/S/MUZA', remark: 'EXISTING' },
  { wardKey: 'Yabo A', code: '33-23-06-004', name: 'ADDAN/SHIYAR SARKIN DUTSE', remark: 'EXISTING' },
  { wardKey: 'Yabo A', code: '33-23-06-005', name: 'MAZAREN GABAS/G/HAKIMI', remark: 'EXISTING' },
  { wardKey: 'Yabo A', code: '33-23-06-006', name: 'BULLA GAS/P/S', remark: 'EXISTING' },
  { wardKey: 'Yabo A', code: '33-23-06-007', name: 'BABBAN RUMJI PRY SCH', remark: 'EXISTING' },
  { wardKey: 'Yabo A', code: '33-23-06-008', name: 'MAZAREN YAMMA/GARKAR HAKIMI', remark: 'EXISTING' },
  { wardKey: 'Yabo A', code: '33-23-06-009', name: 'ADDAN SHIYAR HAKIMI', remark: 'EXISTING' },
  { wardKey: 'Yabo A', code: '33-23-06-010', name: 'SHIYAR FEGIN RAFI/J.N.I P/S', remark: 'EXISTING' },
  { wardKey: 'Yabo A', code: '33-23-06-011', name: 'MAGINA S/FAWA', remark: 'NEW' },
  { wardKey: 'Yabo A', code: '33-23-06-012', name: 'FILIN DANKIHE S/FAWA', remark: 'NEW' },
  { wardKey: 'Yabo A', code: '33-23-06-013', name: 'FILIN SHIYAR ALU DAN SARKI', remark: 'NEW' },
  { wardKey: 'Yabo A', code: '33-23-06-014', name: 'FILIN AUDU OJO', remark: 'NEW' },
  { wardKey: 'Yabo A', code: '33-23-06-015', name: 'SHIYAR GANDU S/MUZA', remark: 'NEW' },
  { wardKey: 'Yabo A', code: '33-23-06-016', name: 'DAN FILI RUGGAR FAKO', remark: 'NEW' },
  { wardKey: 'Yabo A', code: '33-23-06-017', name: 'GIDAN RUWA LOW COST', remark: 'NEW' },
  { wardKey: 'Yabo A', code: '33-23-06-018', name: '2.MAGISTRATE COURT YABO', remark: 'NEW' },

  // RA 07 — Yabo 'B' (16)
  { wardKey: 'Yabo B', code: '33-23-07-001', name: 'SHIYAR AJIYA/G/SARKIN KABI', remark: 'EXISTING' },
  { wardKey: 'Yabo B', code: '33-23-07-002', name: 'SHIYAR WAMBAI WAMBAI P/S', remark: 'EXISTING' },
  { wardKey: 'Yabo B', code: '33-23-07-003', name: 'BAICE/G/HAKIMI', remark: 'EXISTING' },
  { wardKey: 'Yabo B', code: '33-23-07-004', name: 'BAICE/MASALLACI GABAS', remark: 'EXISTING' },
  { wardKey: 'Yabo B', code: '33-23-07-005', name: 'BAWARE/GARKAR HAKIMI', remark: 'EXISTING' },
  { wardKey: 'Yabo B', code: '33-23-07-006', name: 'KAURA/KAURA PRI.SCHOOL', remark: 'EXISTING' },
  { wardKey: 'Yabo B', code: '33-23-07-007', name: 'SHIYAR AJIYA MPS YABO', remark: 'EXISTING' },
  { wardKey: 'Yabo B', code: '33-23-07-008', name: 'SHIYAR HAKIMI/RUGGAR KAMBU/G/HAKIMI', remark: 'EXISTING' },
  { wardKey: 'Yabo B', code: '33-23-07-009', name: 'DISTRICT HEAD OFFICE', remark: 'NEW' },
  { wardKey: 'Yabo B', code: '33-23-07-010', name: 'S/GARIN WAMBAI (RIJIYAR KAFI TUTU)', remark: 'NEW' },
  { wardKey: 'Yabo B', code: '33-23-07-011', name: 'SH. DAN FILI WAMBAI (RIJIYAR AUDI)', remark: 'NEW' },
  { wardKey: 'Yabo B', code: '33-23-07-012', name: 'KUSAGA ISLAMIYA', remark: 'NEW' },
  { wardKey: 'Yabo B', code: '33-23-07-013', name: 'T/LANDO (KUSA GA FANFON SOLAR)', remark: 'NEW' },
  { wardKey: 'Yabo B', code: '33-23-07-014', name: 'FANFO GARKAR ZAYYANU LADAN', remark: 'NEW' },
  { wardKey: 'Yabo B', code: '33-23-07-015', name: 'TASHAR MOTA YABO', remark: 'NEW' },
  { wardKey: 'Yabo B', code: '33-23-07-016', name: 'MADAWAKI MPS YABO', remark: 'NEW' },

  // RA 08 — Kilgori (9)
  { wardKey: 'Kilgori', code: '33-23-08-001', name: 'NIZAMIYYA KILGORI', remark: 'EXISTING' },
  { wardKey: 'Kilgori', code: '33-23-08-002', name: 'KILGORI/MODEL PRI.SCHOOL KILGORI', remark: 'EXISTING' },
  { wardKey: 'Kilgori', code: '33-23-08-003', name: 'KWAIDAZADIKKO/KWAIDAZA MARAFA', remark: 'EXISTING' },
  { wardKey: 'Kilgori', code: '33-23-08-004', name: 'DAGEL/KAURA DAGEL/MARAFA', remark: 'EXISTING' },
  { wardKey: 'Kilgori', code: '33-23-08-005', name: 'ALKAIJE', remark: 'EXISTING' },
  { wardKey: 'Kilgori', code: '33-23-08-006', name: 'ZAGE/KURINGA', remark: 'EXISTING' },
  { wardKey: 'Kilgori', code: '33-23-08-007', name: 'KAURAR DAGEL MARAFA', remark: 'NEW' },
  { wardKey: 'Kilgori', code: '33-23-08-008', name: 'KILGORI PHC RUGGAR GEBBE', remark: 'NEW' },
  { wardKey: 'Kilgori', code: '33-23-08-009', name: 'RIJIYAR SABON GARI', remark: 'NEW' },

  // RA 09 — Birniruwa (6)
  { wardKey: 'Birniruwa', code: '33-23-09-001', name: 'RUNGUMI/BIRNINRUWA/DAGOYI/RUNGUMI', remark: 'EXISTING' },
  { wardKey: 'Birniruwa', code: '33-23-09-002', name: 'BIRNIN RUWA/DOGOYI/RUNGUMI', remark: 'EXISTING' },
  { wardKey: 'Birniruwa', code: '33-23-09-003', name: 'GIDAN BASA/RINAYE/MANAWA', remark: 'EXISTING' },
  { wardKey: 'Birniruwa', code: '33-23-09-004', name: 'KANFATARE', remark: 'EXISTING' },
  { wardKey: 'Birniruwa', code: '33-23-09-005', name: 'BIRSAWA/DALIJEN', remark: 'EXISTING' },
  { wardKey: 'Birniruwa', code: '33-23-09-006', name: 'KUMA TOYI BARADE/KUMATOYI MAIYAKI', remark: 'EXISTING' },

  // RA 10 — Bakale (10)
  { wardKey: 'Bakale', code: '33-23-10-001', name: 'BAKALE/BAKALE/RUGGAR YAUTA/DORAI', remark: 'EXISTING' },
  { wardKey: 'Bakale', code: '33-23-10-002', name: 'BAKALE/YAUTA/DORAI', remark: 'EXISTING' },
  { wardKey: 'Bakale', code: '33-23-10-003', name: 'TUDUN BAKALE/TUDUN BAKALE', remark: 'EXISTING' },
  { wardKey: 'Bakale', code: '33-23-10-004', name: 'TUDUN JADDA', remark: 'EXISTING' },
  { wardKey: 'Bakale', code: '33-23-10-005', name: 'BAZAR/BAZAR', remark: 'EXISTING' },
  { wardKey: 'Bakale', code: '33-23-10-006', name: 'SHABRA LOKOKO', remark: 'EXISTING' },
  { wardKey: 'Bakale', code: '33-23-10-007', name: 'DAN CHEBODE/DAN CHEBODE', remark: 'EXISTING' },
  { wardKey: 'Bakale', code: '33-23-10-008', name: 'GUN GUMA/GUNGUMA', remark: 'NOT SPECIFIED' },
  { wardKey: 'Bakale', code: '33-23-10-009', name: 'SHABRA MAGAJI', remark: 'EXISTING' },
  { wardKey: 'Bakale', code: '33-23-10-010', name: 'BAKALE/DORAI', remark: 'EXISTING' },
];

export const SHAGARI_WARD_META_MAP: Record<string, { wardId: string; wardName: string }> = {
  'Jaredi': { wardId: 'ward-shagari-6', wardName: 'Jaredi Ward' },
  'Horo Birni': { wardId: 'ward-shagari-5', wardName: 'Horo Birni Ward' },
  'Dandin Mahe': { wardId: 'ward-shagari-3', wardName: 'Dandin Mahe Ward' },
  'Kambama': { wardId: 'ward-shagari-8', wardName: 'Kambama Ward' },
  'Gangam': { wardId: 'ward-shagari-4', wardName: 'Gangam Ward' },
  'Lambara': { wardId: 'ward-shagari-9', wardName: 'Lambara Ward' },
  'Shagari': { wardId: 'ward-shagari-1', wardName: 'Shagari South Ward' },
  'Sanyinnawal': { wardId: 'ward-shagari-11', wardName: 'Sanyinna Ward' },
  'Kajiji': { wardId: 'ward-shagari-7', wardName: 'Kajiji Ward' },
  'Mandera': { wardId: 'ward-shagari-10', wardName: 'Mandera Ward' },
};

export const YABO_WARD_META_MAP: Record<string, { wardId: string; wardName: string }> = {
  'Fakka': { wardId: 'ward-yabo-6', wardName: 'Fakka Ward' },
  'Bingaje': { wardId: 'ward-yabo-4', wardName: 'Bingaje Ward' },
  'Binji': { wardId: 'ward-yabo-binji', wardName: 'Binji Ward' },
  'Torankawa': { wardId: 'ward-yabo-8', wardName: 'Toranka Ward' },
  'Ruggar Iya': { wardId: 'ward-yabo-7', wardName: 'Ruggar Iya Ward' },
  'Yabo A': { wardId: 'ward-yabo-a', wardName: "Yabo 'A' Ward" },
  'Yabo B': { wardId: 'ward-yabo-b', wardName: "Yabo 'B' Ward" },
  'Kilgori': { wardId: 'ward-yabo-3', wardName: 'Kilgori Ward' },
  'Birniruwa': { wardId: 'ward-yabo-5', wardName: 'Birnin Ruwa Ward' },
  'Bakale': { wardId: 'ward-yabo-9', wardName: 'Bakale Ward' },
};

export function buildOfficialPollingUnitRecords(): PollingUnitRecord[] {
  const list: PollingUnitRecord[] = [];
  const nowIso = '2026-12-26T00:00:00.000Z';

  for (const item of RAW_YABO_POLLING_UNITS) {
    const meta = YABO_WARD_META_MAP[item.wardKey];
    if (!meta) continue;
    list.push({
      id: `pu-yabo-${item.code.replace(/[\/\-\.]/g, '')}`,
      lgaId: 'lga-yabo',
      lgaName: 'Yabo',
      wardId: meta.wardId,
      wardName: meta.wardName,
      name: item.name,
      code: item.code,
      registeredVoters: 0,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
  }

  for (const item of RAW_SHAGARI_POLLING_UNITS) {
    const meta = SHAGARI_WARD_META_MAP[item.wardKey];
    if (!meta) continue;
    list.push({
      id: `pu-shagari-${item.code.replace(/[\/\-\.]/g, '')}`,
      lgaId: 'lga-shagari',
      lgaName: 'Shagari',
      wardId: meta.wardId,
      wardName: meta.wardName,
      name: item.name,
      code: item.code,
      registeredVoters: 0,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
  }

  return list;
}

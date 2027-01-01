import type { LgaRecord, PollingUnitRecord, WardRecord } from '../src/types.ts';

export const OFFICIAL_LGAS_CATALOG: LgaRecord[] = [
  { id: 'lga-yabo', state: 'Sokoto', name: 'Yabo', code: '01/05', status: 'ACTIVE' },
  { id: 'lga-shagari', state: 'Sokoto', name: 'Shagari', code: '01/06', status: 'ACTIVE' },
];

export const YABO_OFFICIAL_WARDS: string[] = [
  'Fakka Ward',
  'Bingaje Ward',
  'Binji Ward',
  'Torankawa Ward',
  'Ruggar Iya Ward',
  "Yabo 'A' Ward",
  "Yabo 'B' Ward",
  'Kilgori Ward',
  'Birnin Ruwa Ward',
  'Bakale Ward',
];

export const SHAGARI_OFFICIAL_WARDS: string[] = [
  'Jaredi Ward',
  'Horo Birni Ward',
  'Dandin Mahe Ward',
  'Kambama Ward',
  'Gangam Ward',
  'Lambara Ward',
  'Shagari Ward',
  'Sanyinnawal Ward',
  'Kajiji Ward',
  'Mandera Ward',
];

const YABO_WARD_CATALOG_ENTRIES: Array<{ id: string; name: string; code: string }> = [
  { id: 'ward-yabo-6', name: 'Fakka Ward', code: '01/05/01' },
  { id: 'ward-yabo-4', name: 'Bingaje Ward', code: '01/05/02' },
  { id: 'ward-yabo-binji', name: 'Binji Ward', code: '01/05/03' },
  { id: 'ward-yabo-8', name: 'Torankawa Ward', code: '01/05/04' },
  { id: 'ward-yabo-7', name: 'Ruggar Iya Ward', code: '01/05/05' },
  { id: 'ward-yabo-a', name: "Yabo 'A' Ward", code: '01/05/06' },
  { id: 'ward-yabo-b', name: "Yabo 'B' Ward", code: '01/05/07' },
  { id: 'ward-yabo-3', name: 'Kilgori Ward', code: '01/05/08' },
  { id: 'ward-yabo-5', name: 'Birnin Ruwa Ward', code: '01/05/09' },
  { id: 'ward-yabo-9', name: 'Bakale Ward', code: '01/05/10' },
];

const SHAGARI_WARD_CATALOG_ENTRIES: Array<{ id: string; name: string; code: string }> = [
  { id: 'ward-shagari-6', name: 'Jaredi Ward', code: '01/06/01' },
  { id: 'ward-shagari-5', name: 'Horo Birni Ward', code: '01/06/02' },
  { id: 'ward-shagari-3', name: 'Dandin Mahe Ward', code: '01/06/03' },
  { id: 'ward-shagari-8', name: 'Kambama Ward', code: '01/06/04' },
  { id: 'ward-shagari-4', name: 'Gangam Ward', code: '01/06/05' },
  { id: 'ward-shagari-9', name: 'Lambara Ward', code: '01/06/06' },
  { id: 'ward-shagari-1', name: 'Shagari Ward', code: '01/06/07' },
  { id: 'ward-shagari-11', name: 'Sanyinnawal Ward', code: '01/06/08' },
  { id: 'ward-shagari-7', name: 'Kajiji Ward', code: '01/06/09' },
  { id: 'ward-shagari-10', name: 'Mandera Ward', code: '01/06/10' },
];

export const OFFICIAL_WARDS_CATALOG: WardRecord[] = [
  ...YABO_WARD_CATALOG_ENTRIES.map((w) => ({
    id: w.id,
    lgaId: 'lga-yabo',
    lgaName: 'Yabo',
    name: w.name,
    code: w.code,
    status: 'ACTIVE',
  })),
  ...SHAGARI_WARD_CATALOG_ENTRIES.map((w) => ({
    id: w.id,
    lgaId: 'lga-shagari',
    lgaName: 'Shagari',
    name: w.name,
    code: w.code,
    status: 'ACTIVE',
  })),
];

export function normalizeLocationText(value: string | undefined | null): string {
  return (value || '')
    .trim()
    .toLowerCase()
    .replace(/[\u2010-\u2015]+/g, '-')
    .replace(/\s+/g, ' ');
}

export function normalizeWardKey(value: string | undefined | null): string {
  const norm = normalizeLocationText(value).replace(/['"`]/g, '').replace(/\s+ward$/, '').trim();
  if (norm === 'torankawa') return 'toranka';
  if (norm === 'birniruwa') return 'birnin ruwa';
  if (norm === 'sanyinna') return 'sanyinnawal';
  return norm;
}

export interface LgaLike {
  id: string;
  name: string;
  code?: string;
}

export interface WardLike {
  id: string;
  lgaId: string;
  lgaName?: string;
  name: string;
  code?: string;
}

export interface PollingUnitLike {
  id: string;
  lgaId: string;
  wardId: string;
  lgaName?: string;
  wardName?: string;
  name: string;
  code: string;
}

export type ConstituencyFailure = {
  ok: false;
  status: number;
  code: string;
  error: string;
};

function matchesLgaToken(lga: LgaLike, token: string): boolean {
  const norm = normalizeLocationText(token);
  if (!norm) return false;
  return (
    normalizeLocationText(lga.id) === norm ||
    normalizeLocationText(lga.name) === norm ||
    normalizeLocationText(lga.code) === norm
  );
}

function findMatchingWardsInList<W extends WardLike>(
  wardInput: string,
  candidates: W[]
): W[] {
  const norm = normalizeLocationText(wardInput);
  if (!norm) return [];
  const exact = candidates.filter(
    (w) =>
      normalizeLocationText(w.id) === norm ||
      normalizeLocationText(w.name) === norm ||
      normalizeLocationText(w.code) === norm
  );
  if (exact.length > 0) return exact;

  const key = normalizeWardKey(wardInput);
  if (!key) return [];
  return candidates.filter((w) => normalizeWardKey(w.name) === key);
}

export function resolveCanonicalLga<L extends LgaLike>(
  input: { lgaId?: string; localGovernment?: string },
  lgas: L[]
): { ok: true; lga: L } | ConstituencyFailure {
  const reqId = (input.lgaId || '').trim();
  const reqName = (input.localGovernment || '').trim();

  if (reqId) {
    const byId = lgas.find((l) => l.id === reqId);
    if (!byId) {
      return {
        ok: false,
        status: 400,
        code: 'LGA_NOT_FOUND',
        error: `Selected Local Government Area ID "${reqId}" does not exist in the official constituency catalog.`,
      };
    }
    if (reqName && !matchesLgaToken(byId, reqName)) {
      return {
        ok: false,
        status: 400,
        code: 'LGA_MISMATCH',
        error: `Local Government mismatch: LGA ID "${reqId}" is "${byId.name}", not "${reqName}".`,
      };
    }
    return { ok: true, lga: byId };
  }

  if (!reqName) {
    return {
      ok: false,
      status: 400,
      code: 'LGA_REQUIRED',
      error: 'A valid Local Government Area (Yabo or Shagari) is required.',
    };
  }

  const matched = lgas.filter((l) => matchesLgaToken(l, reqName));
  if (matched.length === 0) {
    return {
      ok: false,
      status: 400,
      code: 'LGA_NOT_FOUND',
      error: `Local Government "${reqName}" is not a valid constituency LGA. Select Yabo or Shagari.`,
    };
  }
  if (matched.length > 1) {
    return {
      ok: false,
      status: 400,
      code: 'AMBIGUOUS_LGA',
      error: `Multiple LGAs matched "${reqName}". Select the exact Local Government Area.`,
    };
  }

  return { ok: true, lga: matched[0] };
}

export function resolveCanonicalWard<L extends LgaLike, W extends WardLike>(
  input: {
    lgaId?: string;
    localGovernment?: string;
    wardId?: string;
    ward?: string;
  },
  lgas: L[],
  wards: W[]
): { ok: true; lga: L; ward: W } | ConstituencyFailure {
  const hasLgaInput = Boolean((input.lgaId || '').trim() || (input.localGovernment || '').trim());
  let resolvedLga: L | undefined;

  if (hasLgaInput) {
    const lgaRes = resolveCanonicalLga(
      { lgaId: input.lgaId, localGovernment: input.localGovernment },
      lgas
    );
    if (!lgaRes.ok) return lgaRes;
    resolvedLga = lgaRes.lga;
  }

  const reqWardId = (input.wardId || '').trim();
  const reqWardName = (input.ward || '').trim();

  if (reqWardId) {
    const byId = wards.find((w) => w.id === reqWardId);
    if (!byId) {
      return {
        ok: false,
        status: 400,
        code: 'WARD_NOT_FOUND',
        error: `Selected Ward ID "${reqWardId}" does not exist in the official wards table.`,
      };
    }
    const parentLga = lgas.find((l) => l.id === byId.lgaId);
    if (!parentLga) {
      return {
        ok: false,
        status: 400,
        code: 'WARD_LGA_INVALID',
        error: `Ward "${byId.name}" (${byId.id}) references missing LGA "${byId.lgaId}".`,
      };
    }
    if (resolvedLga && parentLga.id !== resolvedLga.id) {
      return {
        ok: false,
        status: 400,
        code: 'WARD_LGA_MISMATCH',
        error: `Ward "${byId.name}" belongs to ${parentLga.name} LGA, not ${resolvedLga.name} LGA.`,
      };
    }
    if (reqWardName) {
      const lgaWards = wards.filter((w) => w.lgaId === parentLga.id);
      const nameMatched = findMatchingWardsInList(reqWardName, lgaWards);
      if (!nameMatched.some((w) => w.id === byId.id)) {
        return {
          ok: false,
          status: 400,
          code: 'WARD_NAME_MISMATCH',
          error: `Ward name mismatch: Ward ID "${byId.id}" is "${byId.name}", not "${reqWardName}".`,
        };
      }
    }
    return { ok: true, lga: resolvedLga || parentLga, ward: byId };
  }

  if (!resolvedLga) {
    return {
      ok: false,
      status: 400,
      code: 'LGA_REQUIRED',
      error: 'A valid Local Government Area (Yabo or Shagari) is required to validate the Ward.',
    };
  }

  if (!reqWardName) {
    return {
      ok: false,
      status: 400,
      code: 'WARD_REQUIRED',
      error: `Please select a valid Ward within ${resolvedLga.name} LGA.`,
    };
  }

  const wardsInLga = wards.filter((w) => w.lgaId === resolvedLga!.id);
  const matchesInLga = findMatchingWardsInList(reqWardName, wardsInLga);
  if (matchesInLga.length === 1) {
    return { ok: true, lga: resolvedLga, ward: matchesInLga[0] };
  }
  if (matchesInLga.length > 1) {
    return {
      ok: false,
      status: 400,
      code: 'AMBIGUOUS_WARD',
      error: `Ward "${reqWardName}" matched multiple wards in ${resolvedLga.name}. Select the exact Ward from the list.`,
    };
  }

  const otherMatches = findMatchingWardsInList(
    reqWardName,
    wards.filter((w) => w.lgaId !== resolvedLga!.id)
  );
  if (otherMatches.length > 0) {
    const otherOwner = lgas.find((l) => l.id === otherMatches[0].lgaId);
    return {
      ok: false,
      status: 400,
      code: 'WARD_LGA_MISMATCH',
      error: `Ward "${otherMatches[0].name}" belongs to ${otherOwner?.name || otherMatches[0].lgaName || otherMatches[0].lgaId} LGA, not ${resolvedLga.name} LGA.`,
    };
  }

  return {
    ok: false,
    status: 400,
    code: 'WARD_NOT_FOUND',
    error: `Ward "${reqWardName}" does not belong to ${resolvedLga.name} LGA or does not exist in the official constituency catalog.`,
  };
}

export function resolveCanonicalPollingUnit<
  L extends LgaLike,
  W extends WardLike,
  P extends PollingUnitLike
>(
  input: {
    pollingUnitId?: string;
    lgaId?: string;
    localGovernment?: string;
    wardId?: string;
    ward?: string;
    pollingUnitName?: string;
    pollingUnitCode?: string;
  },
  lgas: L[],
  wards: W[],
  pollingUnits: P[]
): { ok: true; lga: L; ward: W; pollingUnit: P } | ConstituencyFailure {
  const reqPuId = (input.pollingUnitId || '').trim();
  const hasLgaInput = Boolean((input.lgaId || '').trim() || (input.localGovernment || '').trim());
  const hasWardInput = Boolean((input.wardId || '').trim() || (input.ward || '').trim());

  let requestedLga: L | undefined;
  let requestedWard: W | undefined;

  if (hasWardInput) {
    const wardRes = resolveCanonicalWard(
      {
        lgaId: input.lgaId,
        localGovernment: input.localGovernment,
        wardId: input.wardId,
        ward: input.ward,
      },
      lgas,
      wards
    );
    if (!wardRes.ok) return wardRes;
    requestedLga = wardRes.lga;
    requestedWard = wardRes.ward;
  } else if (hasLgaInput) {
    const lgaRes = resolveCanonicalLga(
      { lgaId: input.lgaId, localGovernment: input.localGovernment },
      lgas
    );
    if (!lgaRes.ok) return lgaRes;
    requestedLga = lgaRes.lga;
  }

  const reqPuCode = normalizeLocationText(input.pollingUnitCode);
  const reqPuName = normalizeLocationText(input.pollingUnitName);

  let matchedPu: P | undefined;

  if (reqPuId) {
    matchedPu = pollingUnits.find((pu) => pu.id === reqPuId);
    if (!matchedPu) {
      return {
        ok: false,
        status: 400,
        code: 'POLLING_UNIT_NOT_FOUND',
        error: `Selected polling unit ID "${reqPuId}" does not exist in the official polling_units table. Select a valid existing polling unit before assigning.`,
      };
    }
  } else {
    if (pollingUnits.length === 0) {
      return {
        ok: false,
        status: 400,
        code: 'POLLING_UNIT_REGISTRY_EMPTY',
        error:
          'No official polling unit records currently exist in the Supabase polling_units table. Import or create the real polling units first before approving and assigning an agent.',
      };
    }

    const candidates = pollingUnits.filter((pu) => {
      if (requestedLga && pu.lgaId !== requestedLga.id) return false;
      if (requestedWard && pu.wardId !== requestedWard.id) return false;
      if (reqPuCode && normalizeLocationText(pu.code) !== reqPuCode) return false;
      if (reqPuName && normalizeLocationText(pu.name) !== reqPuName) return false;
      return true;
    });

    if (candidates.length === 0) {
      return {
        ok: false,
        status: 400,
        code: 'POLLING_UNIT_NOT_FOUND',
        error: `No existing polling unit in polling_units matches LGA="${requestedLga?.name || input.localGovernment || ''}", Ward="${requestedWard?.name || input.ward || ''}", Code="${input.pollingUnitCode || ''}", Name="${input.pollingUnitName || ''}". Verify the official polling unit record and select its real ID before approving.`,
      };
    }
    if (candidates.length > 1) {
      return {
        ok: false,
        status: 400,
        code: 'AMBIGUOUS_POLLING_UNIT',
        error:
          'Multiple official polling units matched those details. Please select the exact polling unit record from the dropdown before approving.',
      };
    }
    matchedPu = candidates[0];
  }

  const lgaRec = lgas.find((l) => l.id === matchedPu!.lgaId);
  const wardRec = wards.find((w) => w.id === matchedPu!.wardId);

  if (!lgaRec) {
    return {
      ok: false,
      status: 400,
      code: 'POLLING_UNIT_LGA_INVALID',
      error: `Polling unit "${matchedPu.id}" references missing LGA "${matchedPu.lgaId}".`,
    };
  }
  if (!wardRec) {
    return {
      ok: false,
      status: 400,
      code: 'POLLING_UNIT_WARD_INVALID',
      error: `Polling unit "${matchedPu.id}" references missing Ward "${matchedPu.wardId}".`,
    };
  }
  if (wardRec.lgaId !== lgaRec.id) {
    const trueLga = lgas.find((l) => l.id === wardRec.lgaId);
    return {
      ok: false,
      status: 400,
      code: 'POLLING_UNIT_HIERARCHY_CORRUPT',
      error: `Polling unit "${matchedPu.name}" (${matchedPu.id}) has inconsistent hierarchy: ward "${wardRec.name}" belongs to ${trueLga?.name || wardRec.lgaId}, not ${lgaRec.name}.`,
    };
  }

  if (requestedLga && lgaRec.id !== requestedLga.id) {
    return {
      ok: false,
      status: 400,
      code: 'POLLING_UNIT_LGA_MISMATCH',
      error: `Polling unit "${matchedPu.name}" (${matchedPu.code}) belongs to ${lgaRec.name} LGA, not ${requestedLga.name} LGA.`,
    };
  }

  if (requestedWard && wardRec.id !== requestedWard.id) {
    return {
      ok: false,
      status: 400,
      code: 'POLLING_UNIT_WARD_MISMATCH',
      error: `Polling unit "${matchedPu.name}" (${matchedPu.code}) belongs to ${wardRec.name}, not ${requestedWard.name}.`,
    };
  }

  if (reqPuCode && normalizeLocationText(matchedPu.code) !== reqPuCode) {
    return {
      ok: false,
      status: 400,
      code: 'POLLING_UNIT_CODE_MISMATCH',
      error: `Polling unit code mismatch: selected record "${matchedPu.id}" has code "${matchedPu.code}", not "${input.pollingUnitCode}".`,
    };
  }

  if (reqPuName && normalizeLocationText(matchedPu.name) !== reqPuName) {
    return {
      ok: false,
      status: 400,
      code: 'POLLING_UNIT_NAME_MISMATCH',
      error: `Polling unit name mismatch: selected record "${matchedPu.id}" is "${matchedPu.name}", not "${input.pollingUnitName}".`,
    };
  }

  return { ok: true, lga: lgaRec, ward: wardRec, pollingUnit: matchedPu };
}

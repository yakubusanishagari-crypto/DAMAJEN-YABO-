export type CoordinateWorkflowStatus =
  | 'NO_COORDINATES'
  | 'COORDINATES_SUBMITTED'
  | 'VERIFIED';

export type GpsAccuracyLevel = 'good' | 'fair' | 'poor' | 'unusable';

export interface GpsCaptureReading {
  latitude: number;
  longitude: number;
  accuracy: number;
  timestamp: string;
}

export type GpsCaptureErrorCode =
  | 'PERMISSION_DENIED'
  | 'POSITION_UNAVAILABLE'
  | 'TIMEOUT'
  | 'UNSUPPORTED'
  | 'INVALID_READING';

export interface GpsCaptureFailure {
  code: GpsCaptureErrorCode;
  message: string;
}

export type GpsCaptureResult =
  | { ok: true; reading: GpsCaptureReading; accuracyLevel: GpsAccuracyLevel; warning: string | null }
  | { ok: false; error: GpsCaptureFailure };

export interface CoordinateValidationResult {
  valid: boolean;
  latitude: number | null;
  longitude: number | null;
  error: string | null;
}

export interface GpsCoverageStats {
  totalPollingUnits: number;
  unitsWithCoordinates: number;
  verifiedUnits: number;
  pendingVerification: number;
  unitsWithoutCoordinates: number;
  coordinateCoveragePercent: number;
  verificationCompletionPercent: number;
}

export function isFiniteLatLngPair(
  lat: unknown,
  lng: unknown
): lat is number {
  if (lat === null || lat === undefined || lng === null || lng === undefined) return false;
  if (typeof lat === 'boolean' || typeof lng === 'boolean') return false;
  if (typeof lat === 'string' && lat.trim() === '') return false;
  if (typeof lng === 'string' && lng.trim() === '') return false;
  const latNum = Number(lat);
  const lngNum = Number(lng);
  return (
    Number.isFinite(latNum) &&
    Number.isFinite(lngNum) &&
    latNum >= -90 &&
    latNum <= 90 &&
    lngNum >= -180 &&
    lngNum <= 180
  );
}

export function validateCoordinatePair(
  rawLat: unknown,
  rawLng: unknown
): CoordinateValidationResult {
  const latMissing =
    rawLat === undefined ||
    rawLat === null ||
    (typeof rawLat === 'string' && rawLat.trim() === '');
  const lngMissing =
    rawLng === undefined ||
    rawLng === null ||
    (typeof rawLng === 'string' && rawLng.trim() === '');

  if (latMissing && lngMissing) {
    return { valid: false, latitude: null, longitude: null, error: 'Both latitude and longitude are required.' };
  }
  if (latMissing) {
    return { valid: false, latitude: null, longitude: null, error: 'Latitude is required when longitude is provided.' };
  }
  if (lngMissing) {
    return { valid: false, latitude: null, longitude: null, error: 'Longitude is required when latitude is provided.' };
  }
  if (typeof rawLat === 'boolean' || typeof rawLng === 'boolean') {
    return { valid: false, latitude: null, longitude: null, error: 'Latitude and longitude must be valid numbers.' };
  }

  const latNum = Number(rawLat);
  const lngNum = Number(rawLng);

  if (!Number.isFinite(latNum)) {
    return { valid: false, latitude: null, longitude: null, error: 'Latitude must be a valid finite number.' };
  }
  if (!Number.isFinite(lngNum)) {
    return { valid: false, latitude: null, longitude: null, error: 'Longitude must be a valid finite number.' };
  }
  if (latNum < -90 || latNum > 90) {
    return { valid: false, latitude: null, longitude: null, error: 'Latitude must be between -90 and 90.' };
  }
  if (lngNum < -180 || lngNum > 180) {
    return { valid: false, latitude: null, longitude: null, error: 'Longitude must be between -180 and 180.' };
  }

  return {
    valid: true,
    latitude: Number(latNum.toFixed(6)),
    longitude: Number(lngNum.toFixed(6)),
    error: null,
  };
}

export function classifyCoordinateWorkflowStatus(
  latitude: number | null | undefined,
  longitude: number | null | undefined,
  coordinateVerified: boolean | null | undefined
): CoordinateWorkflowStatus {
  const hasPair = isFiniteLatLngPair(latitude, longitude);
  if (!hasPair) return 'NO_COORDINATES';
  return coordinateVerified === true ? 'VERIFIED' : 'COORDINATES_SUBMITTED';
}

export function isOutsideSokotoRegion(latitude: number, longitude: number): boolean {
  return latitude < 11.5 || latitude > 14.2 || longitude < 3.5 || longitude > 7.0;
}

export function assessGpsAccuracy(accuracyMeters: number): {
  level: GpsAccuracyLevel;
  warning: string | null;
} {
  if (!Number.isFinite(accuracyMeters) || accuracyMeters < 0) {
    return {
      level: 'unusable',
      warning: 'Invalid GPS accuracy reported by device. Move to open sky and recapture.',
    };
  }
  if (accuracyMeters > 200) {
    return {
      level: 'unusable',
      warning: `GPS accuracy is very poor (±${Math.round(accuracyMeters)}m). Move outdoors with a clear sky view and recapture before verifying.`,
    };
  }
  if (accuracyMeters > 50) {
    return {
      level: 'poor',
      warning: `GPS accuracy is poor (±${Math.round(accuracyMeters)}m). Recapture closer to the polling unit entrance for better precision.`,
    };
  }
  if (accuracyMeters > 15) {
    return {
      level: 'fair',
      warning: `Moderate GPS accuracy (±${Math.round(accuracyMeters)}m). Confirm the preview pin sits on the polling unit.`,
    };
  }
  return { level: 'good', warning: null };
}

export function computeGpsCoverageStats(
  units: ReadonlyArray<{
    latitude: number | null | undefined;
    longitude: number | null | undefined;
    coordinateVerified: boolean | null | undefined;
  }>
): GpsCoverageStats {
  const totalPollingUnits = units.length;
  let unitsWithCoordinates = 0;
  let verifiedUnits = 0;
  let pendingVerification = 0;
  let unitsWithoutCoordinates = 0;

  for (const unit of units) {
    const status = classifyCoordinateWorkflowStatus(
      unit.latitude,
      unit.longitude,
      unit.coordinateVerified
    );
    if (status === 'VERIFIED') {
      unitsWithCoordinates += 1;
      verifiedUnits += 1;
    } else if (status === 'COORDINATES_SUBMITTED') {
      unitsWithCoordinates += 1;
      pendingVerification += 1;
    } else {
      unitsWithoutCoordinates += 1;
    }
  }

  const coordinateCoveragePercent =
    totalPollingUnits > 0 ? Number(((unitsWithCoordinates / totalPollingUnits) * 100).toFixed(1)) : 0;
  const verificationCompletionPercent =
    totalPollingUnits > 0 ? Number(((verifiedUnits / totalPollingUnits) * 100).toFixed(1)) : 0;

  return {
    totalPollingUnits,
    unitsWithCoordinates,
    verifiedUnits,
    pendingVerification,
    unitsWithoutCoordinates,
    coordinateCoveragePercent,
    verificationCompletionPercent,
  };
}

interface GeolocationLike {
  getCurrentPosition: (
    success: (pos: {
      coords: { latitude: number; longitude: number; accuracy: number };
      timestamp: number;
    }) => void,
    error: (err: { code: number; message?: string }) => void,
    options?: PositionOptions
  ) => void;
}

export async function captureDeviceGps(options?: {
  geolocation?: GeolocationLike | null;
  timeoutMs?: number;
  maximumAgeMs?: number;
}): Promise<GpsCaptureResult> {
  const geo =
    options && 'geolocation' in options
      ? options.geolocation
      : typeof navigator !== 'undefined' && navigator.geolocation
        ? navigator.geolocation
        : null;

  if (!geo || typeof geo.getCurrentPosition !== 'function') {
    return {
      ok: false,
      error: {
        code: 'UNSUPPORTED',
        message: 'Device GPS / Geolocation API is unavailable in this browser or device.',
      },
    };
  }

  return new Promise<GpsCaptureResult>((resolve) => {
    geo.getCurrentPosition(
      (pos) => {
        const rawLat = pos?.coords?.latitude;
        const rawLng = pos?.coords?.longitude;
        const rawAccuracy = pos?.coords?.accuracy;
        const pair = validateCoordinatePair(rawLat, rawLng);
        if (!pair.valid || pair.latitude === null || pair.longitude === null) {
          resolve({
            ok: false,
            error: {
              code: 'INVALID_READING',
              message: pair.error || 'Device returned an invalid GPS coordinate reading.',
            },
          });
          return;
        }
        if (typeof rawAccuracy !== 'number' || !Number.isFinite(rawAccuracy) || rawAccuracy < 0) {
          resolve({
            ok: false,
            error: {
              code: 'INVALID_READING',
              message: 'Device returned an invalid GPS accuracy reading.',
            },
          });
          return;
        }
        const accuracy = Number(rawAccuracy.toFixed(1));
        const { level, warning } = assessGpsAccuracy(accuracy);
        const tsMs =
          typeof pos.timestamp === 'number' && Number.isFinite(pos.timestamp)
            ? pos.timestamp
            : Date.now();
        resolve({
          ok: true,
          reading: {
            latitude: pair.latitude,
            longitude: pair.longitude,
            accuracy,
            timestamp: new Date(tsMs).toISOString(),
          },
          accuracyLevel: level,
          warning,
        });
      },
      (err) => {
        const code = err?.code;
        if (code === 1) {
          resolve({
            ok: false,
            error: {
              code: 'PERMISSION_DENIED',
              message:
                'Location permission was denied. Enable location access in your browser settings to capture GPS coordinates.',
            },
          });
          return;
        }
        if (code === 3) {
          resolve({
            ok: false,
            error: {
              code: 'TIMEOUT',
              message:
                'GPS signal timed out before a position could be acquired. Move to an open area and try again.',
            },
          });
          return;
        }
        resolve({
          ok: false,
          error: {
            code: 'POSITION_UNAVAILABLE',
            message:
              err?.message?.trim() ||
              'GPS position is currently unavailable. Check device location services and try again.',
          },
        });
      },
      {
        enableHighAccuracy: true,
        timeout: options?.timeoutMs ?? 15000,
        maximumAge: options?.maximumAgeMs ?? 0,
      }
    );
  });
}

export function escapeCsvCell(value: string | number | boolean | null | undefined): string {
  const raw = value === null || value === undefined ? '' : String(value);
  if (/[",\r\n]/.test(raw)) {
    return `"${raw.replace(/"/g, '""')}"`;
  }
  return raw;
}

export function parseCsvRecords(csvText: string): string[][] {
  const text = csvText.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i += 1;
      row.push(field);
      field = '';
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
    } else if (ch === '\n') {
      row.push(field);
      field = '';
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }

  row.push(field);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  return rows;
}

export interface CsvPollingUnitRef {
  id: string;
  code: string;
  lgaName: string;
  wardName: string;
  name: string;
  latitude: number | null;
  longitude: number | null;
  coordinateVerified: boolean;
  coordinateSource: string | null;
}

export interface CsvImportPreviewRow {
  rowNumber: number;
  pollingUnitId: string;
  code: string;
  lgaName: string;
  wardName: string;
  name: string;
  previousLatitude: number | null;
  previousLongitude: number | null;
  previousVerified: boolean;
  newLatitude: number;
  newLongitude: number;
  coordinateSource: string;
  overwritesVerified: boolean;
  regionWarning: string | null;
}

export interface CsvImportRowError {
  rowNumber: number;
  identifier: string;
  reason: string;
}

export interface CsvImportPreviewResult {
  totalRows: number;
  validRows: CsvImportPreviewRow[];
  errors: CsvImportRowError[];
  overwriteVerifiedCount: number;
  duplicateCount: number;
  unknownIdCount: number;
}

export function generatePollingUnitsCsv(units: ReadonlyArray<CsvPollingUnitRef>): string {
  const header = [
    'id',
    'code',
    'lga_name',
    'ward_name',
    'name',
    'latitude',
    'longitude',
    'coordinate_verified',
    'coordinate_source',
  ].join(',');
  const lines = units.map((u) =>
    [
      u.id,
      u.code,
      u.lgaName,
      u.wardName,
      u.name,
      u.latitude ?? '',
      u.longitude ?? '',
      u.coordinateVerified ? 'true' : 'false',
      u.coordinateSource ?? '',
    ]
      .map(escapeCsvCell)
      .join(',')
  );
  return [header, ...lines].join('\r\n');
}

function normalizeHeader(h: string): string {
  return h.trim().toLowerCase().replace(/[\s-]+/g, '_');
}

export function parseAndValidateCoordinateCsv(
  csvText: string,
  pollingUnits: ReadonlyArray<CsvPollingUnitRef>,
  defaultSource = 'CSV Field Import'
): CsvImportPreviewResult {
  const records = parseCsvRecords(csvText || '');
  if (records.length < 2) {
    return {
      totalRows: 0,
      validRows: [],
      errors: [{ rowNumber: 1, identifier: 'FILE', reason: 'CSV must contain a header row and at least one data row.' }],
      overwriteVerifiedCount: 0,
      duplicateCount: 0,
      unknownIdCount: 0,
    };
  }

  const headers = records[0].map(normalizeHeader);
  const colIdx = (...candidates: string[]): number => {
    for (const c of candidates) {
      const idx = headers.indexOf(c);
      if (idx >= 0) return idx;
    }
    return -1;
  };

  const idIdx = colIdx('id', 'polling_unit_id', 'pu_id');
  const codeIdx = colIdx('code', 'polling_unit_code', 'pu_code');
  const latIdx = colIdx('latitude', 'lat');
  const lngIdx = colIdx('longitude', 'lng', 'lon', 'long');
  const sourceIdx = colIdx('coordinate_source', 'source');

  if (idIdx < 0 && codeIdx < 0) {
    return {
      totalRows: records.length - 1,
      validRows: [],
      errors: [
        {
          rowNumber: 1,
          identifier: 'HEADER',
          reason: 'CSV header must include either "id" or "code" (or "polling_unit_id" / "polling_unit_code").',
        },
      ],
      overwriteVerifiedCount: 0,
      duplicateCount: 0,
      unknownIdCount: 0,
    };
  }

  if (latIdx < 0 || lngIdx < 0) {
    return {
      totalRows: records.length - 1,
      validRows: [],
      errors: [
        {
          rowNumber: 1,
          identifier: 'HEADER',
          reason: 'CSV header must include both "latitude" and "longitude" columns.',
        },
      ],
      overwriteVerifiedCount: 0,
      duplicateCount: 0,
      unknownIdCount: 0,
    };
  }

  const byId = new Map<string, CsvPollingUnitRef>();
  const byCode = new Map<string, CsvPollingUnitRef>();
  for (const pu of pollingUnits) {
    byId.set(pu.id.trim().toLowerCase(), pu);
    byCode.set(pu.code.trim().toLowerCase(), pu);
  }

  const seenUnitIds = new Set<string>();
  const validRows: CsvImportPreviewRow[] = [];
  const errors: CsvImportRowError[] = [];
  let duplicateCount = 0;
  let unknownIdCount = 0;
  let overwriteVerifiedCount = 0;

  for (let i = 1; i < records.length; i++) {
    const row = records[i];
    const rowNumber = i + 1;
    const rawId = idIdx >= 0 ? String(row[idIdx] ?? '').trim() : '';
    const rawCode = codeIdx >= 0 ? String(row[codeIdx] ?? '').trim() : '';
    const identifier = rawId || rawCode || `(Row ${rowNumber})`;

    if (!rawId && !rawCode) {
      errors.push({
        rowNumber,
        identifier,
        reason: 'Missing polling unit ID or code.',
      });
      unknownIdCount += 1;
      continue;
    }

    const matchById = rawId ? byId.get(rawId.toLowerCase()) : undefined;
    const matchByCode = rawCode ? byCode.get(rawCode.toLowerCase()) : undefined;

    if (rawId && !matchById) {
      errors.push({
        rowNumber,
        identifier: rawId,
        reason: `Unknown polling unit ID "${rawId}". No matching record exists in public.polling_units.`,
      });
      unknownIdCount += 1;
      continue;
    }

    if (rawCode && !matchByCode) {
      errors.push({
        rowNumber,
        identifier: rawCode,
        reason: `Unknown polling unit code "${rawCode}". No matching record exists in public.polling_units.`,
      });
      unknownIdCount += 1;
      continue;
    }

    if (matchById && matchByCode && matchById.id !== matchByCode.id) {
      errors.push({
        rowNumber,
        identifier: `${rawId} / ${rawCode}`,
        reason: `Conflicting polling unit ID "${rawId}" and code "${rawCode}" refer to different records.`,
      });
      unknownIdCount += 1;
      continue;
    }

    const unit = matchById || matchByCode!;
    if (seenUnitIds.has(unit.id)) {
      errors.push({
        rowNumber,
        identifier: `${unit.id} (${unit.code})`,
        reason: `Duplicate entry for polling unit "${unit.name}" (${unit.code}) in CSV file.`,
      });
      duplicateCount += 1;
      continue;
    }
    seenUnitIds.add(unit.id);

    const rawLat = String(row[latIdx] ?? '').trim();
    const rawLng = String(row[lngIdx] ?? '').trim();
    const validated = validateCoordinatePair(rawLat, rawLng);
    if (!validated.valid || validated.latitude === null || validated.longitude === null) {
      errors.push({
        rowNumber,
        identifier: `${unit.id} (${unit.code})`,
        reason: validated.error || 'Invalid coordinate pair.',
      });
      continue;
    }

    const rawSource = sourceIdx >= 0 ? String(row[sourceIdx] ?? '').trim() : '';
    const sourceText = (rawSource || defaultSource).slice(0, 120);
    const overwritesVerified = unit.coordinateVerified === true;
    if (overwritesVerified) overwriteVerifiedCount += 1;

    validRows.push({
      rowNumber,
      pollingUnitId: unit.id,
      code: unit.code,
      lgaName: unit.lgaName,
      wardName: unit.wardName,
      name: unit.name,
      previousLatitude: unit.latitude,
      previousLongitude: unit.longitude,
      previousVerified: unit.coordinateVerified,
      newLatitude: validated.latitude,
      newLongitude: validated.longitude,
      coordinateSource: sourceText,
      overwritesVerified,
      regionWarning: isOutsideSokotoRegion(validated.latitude, validated.longitude)
        ? 'Outside typical Sokoto / Yabo-Shagari bounds'
        : null,
    });
  }

  return {
    totalRows: records.length - 1,
    validRows,
    errors,
    overwriteVerifiedCount,
    duplicateCount,
    unknownIdCount,
  };
}

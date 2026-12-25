import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Check, ChevronDown, Mail, MapPin, Search, X } from 'lucide-react';
import type { LgaRecord, PollingUnitRecord, WardRecord } from '../types';

export interface ConstituencyLocationValue {
  lgaId: string;
  localGovernment: string;
  wardId: string;
  ward: string;
  pollingUnitId: string;
  pollingUnitName: string;
  pollingUnitCode: string;
}

interface SearchableOption {
  value: string;
  label: string;
  sublabel?: string;
  searchText?: string;
}

interface SearchableSelectProps {
  id?: string;
  label: string;
  required?: boolean;
  value: string;
  placeholder: string;
  searchPlaceholder?: string;
  options: SearchableOption[];
  disabled?: boolean;
  emptyMessage?: string;
  onSelect: (value: string) => void;
  onClear?: () => void;
}

export const OFFICIAL_LGAS_FALLBACK: LgaRecord[] = [
  { id: 'lga-yabo', state: 'Sokoto', name: 'Yabo', code: '01/05', status: 'ACTIVE' },
  { id: 'lga-shagari', state: 'Sokoto', name: 'Shagari', code: '01/06', status: 'ACTIVE' }
];

export const OFFICIAL_WARDS_FALLBACK: WardRecord[] = [
  // Yabo LGA — 10 official wards
  { id: 'ward-yabo-1', lgaId: 'lga-yabo', lgaName: 'Yabo', name: 'Yabo Central Ward', code: '01/05/01', status: 'ACTIVE' },
  { id: 'ward-yabo-2', lgaId: 'lga-yabo', lgaName: 'Yabo', name: 'Kuchi Ward', code: '01/05/02', status: 'ACTIVE' },
  { id: 'ward-yabo-3', lgaId: 'lga-yabo', lgaName: 'Yabo', name: 'Kilgori Ward', code: '01/05/03', status: 'ACTIVE' },
  { id: 'ward-yabo-4', lgaId: 'lga-yabo', lgaName: 'Yabo', name: 'Bingaje Ward', code: '01/05/04', status: 'ACTIVE' },
  { id: 'ward-yabo-5', lgaId: 'lga-yabo', lgaName: 'Yabo', name: 'Birnin Ruwa Ward', code: '01/05/05', status: 'ACTIVE' },
  { id: 'ward-yabo-6', lgaId: 'lga-yabo', lgaName: 'Yabo', name: 'Fakka Ward', code: '01/05/06', status: 'ACTIVE' },
  { id: 'ward-yabo-7', lgaId: 'lga-yabo', lgaName: 'Yabo', name: 'Ruggar Iya Ward', code: '01/05/07', status: 'ACTIVE' },
  { id: 'ward-yabo-8', lgaId: 'lga-yabo', lgaName: 'Yabo', name: 'Toranka Ward', code: '01/05/08', status: 'ACTIVE' },
  { id: 'ward-yabo-9', lgaId: 'lga-yabo', lgaName: 'Yabo', name: 'Bakale Ward', code: '01/05/09', status: 'ACTIVE' },
  { id: 'ward-yabo-10', lgaId: 'lga-yabo', lgaName: 'Yabo', name: 'Muza Ward', code: '01/05/10', status: 'ACTIVE' },
  // Shagari LGA — 12 official wards
  { id: 'ward-shagari-1', lgaId: 'lga-shagari', lgaName: 'Shagari', name: 'Shagari South Ward', code: '01/06/01', status: 'ACTIVE' },
  { id: 'ward-shagari-2', lgaId: 'lga-shagari', lgaName: 'Shagari', name: 'Shagari North Ward', code: '01/06/02', status: 'ACTIVE' },
  { id: 'ward-shagari-3', lgaId: 'lga-shagari', lgaName: 'Shagari', name: 'Dandin Mahe Ward', code: '01/06/03', status: 'ACTIVE' },
  { id: 'ward-shagari-4', lgaId: 'lga-shagari', lgaName: 'Shagari', name: 'Gangam Ward', code: '01/06/04', status: 'ACTIVE' },
  { id: 'ward-shagari-5', lgaId: 'lga-shagari', lgaName: 'Shagari', name: 'Horo Birni Ward', code: '01/06/05', status: 'ACTIVE' },
  { id: 'ward-shagari-6', lgaId: 'lga-shagari', lgaName: 'Shagari', name: 'Jaredi Ward', code: '01/06/06', status: 'ACTIVE' },
  { id: 'ward-shagari-7', lgaId: 'lga-shagari', lgaName: 'Shagari', name: 'Kajiji Ward', code: '01/06/07', status: 'ACTIVE' },
  { id: 'ward-shagari-8', lgaId: 'lga-shagari', lgaName: 'Shagari', name: 'Kambama Ward', code: '01/06/08', status: 'ACTIVE' },
  { id: 'ward-shagari-9', lgaId: 'lga-shagari', lgaName: 'Shagari', name: 'Lambara Ward', code: '01/06/09', status: 'ACTIVE' },
  { id: 'ward-shagari-10', lgaId: 'lga-shagari', lgaName: 'Shagari', name: 'Mandera Ward', code: '01/06/10', status: 'ACTIVE' },
  { id: 'ward-shagari-11', lgaId: 'lga-shagari', lgaName: 'Shagari', name: 'Sanyinna Ward', code: '01/06/11', status: 'ACTIVE' },
  { id: 'ward-shagari-12', lgaId: 'lga-shagari', lgaName: 'Shagari', name: 'Shalla Ward', code: '01/06/12', status: 'ACTIVE' }
];

function normalizeName(input: string | undefined | null): string {
  return (input || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function normalizeWardKey(input: string | undefined | null): string {
  return normalizeName(input).replace(/\s+ward$/, '');
}

const SearchableSelect: React.FC<SearchableSelectProps> = ({
  id,
  label,
  required,
  value,
  placeholder,
  searchPlaceholder = 'Type to search...',
  options,
  disabled,
  emptyMessage = 'No matching options found.',
  onSelect,
  onClear
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const wrapperRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => searchRef.current?.focus(), 20);
    const handleClickOutside = (event: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node)) {
        setOpen(false);
        setQuery('');
      }
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        setQuery('');
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((opt) => {
      const hay = `${opt.label} ${opt.sublabel || ''} ${opt.searchText || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [options, query]);

  const selectedOption = options.find((o) => o.value === value);

  return (
    <div ref={wrapperRef} className="relative">
      <label
        htmlFor={id}
        className="font-bold text-[#103C2E] uppercase block mb-1 text-[11px] tracking-wide"
      >
        {label} {required ? '*' : ''}
      </label>

      <div className="relative flex items-center">
        <button
          id={id}
          type="button"
          disabled={disabled}
          aria-haspopup="listbox"
          aria-expanded={open}
          onClick={() => {
            if (!disabled) setOpen((prev) => !prev);
          }}
          className={`w-full px-3.5 py-2.5 pr-10 bg-stone-50 border rounded-xl text-left text-xs transition flex items-center justify-between gap-2 ${
            disabled
              ? 'border-stone-200 text-stone-400 cursor-not-allowed opacity-70'
              : open
              ? 'border-[#103C2E] ring-2 ring-[#103C2E]/15 bg-white cursor-pointer'
              : 'border-stone-200 hover:border-[#103C2E]/50 cursor-pointer'
          }`}
        >
          <span className={`truncate ${selectedOption ? 'text-stone-900 font-semibold' : 'text-stone-400'}`}>
            {selectedOption ? selectedOption.label : placeholder}
          </span>
        </button>

        {selectedOption && onClear && !disabled && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onClear();
            }}
            className="absolute right-7 p-1 text-stone-400 hover:text-stone-700 cursor-pointer"
            aria-label={`Clear ${label}`}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}

        <ChevronDown
          className={`w-4 h-4 text-stone-400 absolute right-3 pointer-events-none transition-transform ${
            open ? 'rotate-180 text-[#103C2E]' : ''
          }`}
        />
      </div>

      {open && !disabled && (
        <div className="absolute left-0 right-0 mt-1.5 z-40 bg-white border border-stone-200 rounded-xl shadow-xl overflow-hidden">
          <div className="p-2 border-b border-stone-100 bg-stone-50 flex items-center gap-2">
            <Search className="w-3.5 h-3.5 text-stone-400 shrink-0" />
            <input
              ref={searchRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  if (filtered.length > 0) {
                    onSelect(filtered[0].value);
                    setOpen(false);
                    setQuery('');
                  }
                }
              }}
              placeholder={searchPlaceholder}
              className="w-full bg-transparent text-xs text-stone-900 placeholder:text-stone-400 focus:outline-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="text-stone-400 hover:text-stone-700 cursor-pointer"
                aria-label="Clear search"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <ul role="listbox" className="max-h-56 overflow-y-auto divide-y divide-stone-50">
            {filtered.length === 0 ? (
              <li className="px-3.5 py-3 text-xs text-stone-500 text-center">{emptyMessage}</li>
            ) : (
              filtered.map((opt) => {
                const isSelected = opt.value === value;
                return (
                  <li key={opt.value}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      onClick={() => {
                        onSelect(opt.value);
                        setOpen(false);
                        setQuery('');
                      }}
                      className={`w-full px-3.5 py-2.5 text-left text-xs flex items-center justify-between gap-2 transition cursor-pointer ${
                        isSelected
                          ? 'bg-emerald-50 text-[#103C2E] font-bold'
                          : 'text-stone-700 hover:bg-stone-50'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="truncate">{opt.label}</div>
                        {opt.sublabel && (
                          <div className="text-[10px] font-mono text-stone-500 truncate">{opt.sublabel}</div>
                        )}
                      </div>
                      {isSelected && <Check className="w-3.5 h-3.5 text-emerald-700 shrink-0" />}
                    </button>
                  </li>
                );
              })
            )}
          </ul>
        </div>
      )}
    </div>
  );
};

interface Props {
  lgas?: LgaRecord[];
  wards?: WardRecord[];
  pollingUnits?: PollingUnitRecord[];
  value: ConstituencyLocationValue;
  onChange: (next: ConstituencyLocationValue) => void;
  mode: 'registration' | 'admin-assign';
  required?: boolean;
  adminContactEmail?: string;
}

export const ConstituencyLocationSelector: React.FC<Props> = ({
  lgas,
  wards,
  pollingUnits = [],
  value,
  onChange,
  mode,
  required = true,
  adminContactEmail = 'contact@danmayeyabo.gov.ng'
}) => {
  // Always use real Supabase LGA/Ward records when loaded; fall back to the exact official catalog only for LGA/Ward names.
  // Never invent polling units, codes, or synthetic polling unit IDs.
  const effectiveLgas = useMemo(
    () => (lgas && lgas.length > 0 ? lgas : OFFICIAL_LGAS_FALLBACK),
    [lgas]
  );

  const effectiveWards = useMemo(
    () => (wards && wards.length > 0 ? wards : OFFICIAL_WARDS_FALLBACK),
    [wards]
  );

  const selectedLga = useMemo(() => {
    if (value.lgaId) {
      const byId = effectiveLgas.find((l) => l.id === value.lgaId);
      if (byId) return byId;
    }
    if (value.localGovernment) {
      return effectiveLgas.find((l) => normalizeName(l.name) === normalizeName(value.localGovernment));
    }
    return undefined;
  }, [effectiveLgas, value.lgaId, value.localGovernment]);

  const filteredWards = useMemo(() => {
    if (!selectedLga) return [];
    return effectiveWards.filter(
      (w) =>
        w.lgaId === selectedLga.id ||
        normalizeName(w.lgaName) === normalizeName(selectedLga.name)
    );
  }, [effectiveWards, selectedLga]);

  const selectedWard = useMemo(() => {
    if (!selectedLga) return undefined;
    if (value.wardId) {
      const byId = filteredWards.find((w) => w.id === value.wardId);
      if (byId) return byId;
    }
    if (value.ward) {
      return filteredWards.find(
        (w) =>
          normalizeName(w.name) === normalizeName(value.ward) ||
          normalizeWardKey(w.name) === normalizeWardKey(value.ward)
      );
    }
    return undefined;
  }, [filteredWards, selectedLga, value.wardId, value.ward]);

  const filteredPollingUnits = useMemo(() => {
    if (!selectedLga || !selectedWard) return [];
    return pollingUnits.filter((pu) => {
      const lgaMatches =
        pu.lgaId === selectedLga.id ||
        normalizeName(pu.lgaName) === normalizeName(selectedLga.name);
      if (!lgaMatches) return false;
      const wardMatches =
        pu.wardId === selectedWard.id ||
        normalizeName(pu.wardName) === normalizeName(selectedWard.name) ||
        normalizeWardKey(pu.wardName) === normalizeWardKey(selectedWard.name);
      return wardMatches;
    });
  }, [pollingUnits, selectedLga, selectedWard]);

  const lgaOptions: SearchableOption[] = useMemo(
    () =>
      effectiveLgas.map((l) => ({
        value: l.id,
        label: l.name,
        sublabel: l.code ? `INEC Code: ${l.code}` : undefined,
        searchText: `${l.state || ''} ${l.code || ''}`
      })),
    [effectiveLgas]
  );

  const wardOptions: SearchableOption[] = useMemo(
    () =>
      filteredWards.map((w) => ({
        value: w.id,
        label: w.name,
        sublabel: w.code ? `Ward Code: ${w.code}` : undefined,
        searchText: `${w.lgaName} ${w.code || ''}`
      })),
    [filteredWards]
  );

  const pollingUnitOptions: SearchableOption[] = useMemo(
    () =>
      filteredPollingUnits.map((pu) => ({
        value: pu.id,
        label: pu.name,
        sublabel: `INEC Code: ${pu.code}`,
        searchText: `${pu.code} ${pu.wardName} ${pu.lgaName}`
      })),
    [filteredPollingUnits]
  );

  const handleLgaChange = (lgaId: string) => {
    const nextLga = effectiveLgas.find((l) => l.id === lgaId);
    onChange({
      lgaId: nextLga?.id || '',
      localGovernment: nextLga?.name || '',
      wardId: '',
      ward: '',
      pollingUnitId: '',
      pollingUnitName: '',
      pollingUnitCode: ''
    });
  };

  const handleWardChange = (wardId: string) => {
    const nextWard = filteredWards.find((w) => w.id === wardId);
    onChange({
      lgaId: selectedLga?.id || value.lgaId,
      localGovernment: selectedLga?.name || value.localGovernment,
      wardId: nextWard?.id || '',
      ward: nextWard?.name || '',
      pollingUnitId: '',
      pollingUnitName: '',
      pollingUnitCode: ''
    });
  };

  const handlePollingUnitChange = (puId: string) => {
    const nextPu = filteredPollingUnits.find((p) => p.id === puId);
    if (!nextPu) {
      onChange({
        ...value,
        lgaId: selectedLga?.id || value.lgaId,
        localGovernment: selectedLga?.name || value.localGovernment,
        wardId: selectedWard?.id || value.wardId,
        ward: selectedWard?.name || value.ward,
        pollingUnitId: '',
        pollingUnitName: '',
        pollingUnitCode: ''
      });
      return;
    }
    onChange({
      lgaId: selectedLga?.id || nextPu.lgaId,
      localGovernment: selectedLga?.name || nextPu.lgaName,
      wardId: selectedWard?.id || nextPu.wardId,
      ward: selectedWard?.name || nextPu.wardName,
      pollingUnitId: nextPu.id,
      pollingUnitName: nextPu.name,
      pollingUnitCode: nextPu.code
    });
  };

  const hasSelectedWard = Boolean(selectedLga && selectedWard);
  const wardHasVerifiedPus = filteredPollingUnits.length > 0;

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <SearchableSelect
          id={`${mode}-lga-select`}
          label="Local Government Area"
          required={required}
          value={selectedLga?.id || ''}
          placeholder="Select Local Government Area"
          searchPlaceholder="Search Yabo or Shagari..."
          options={lgaOptions}
          emptyMessage="No matching LGA found."
          onSelect={handleLgaChange}
        />

        <SearchableSelect
          id={`${mode}-ward-select`}
          label="Ward"
          required={required}
          disabled={!selectedLga}
          value={selectedWard?.id || ''}
          placeholder={selectedLga ? `Select ${selectedLga.name} ward (${filteredWards.length})` : 'Select LGA first'}
          searchPlaceholder={selectedLga ? `Search ${selectedLga.name} wards...` : 'Select LGA first'}
          options={wardOptions}
          emptyMessage="No matching ward in this LGA."
          onSelect={handleWardChange}
        />
      </div>

      {hasSelectedWard && wardHasVerifiedPus && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <SearchableSelect
            id={`${mode}-pu-select`}
            label={mode === 'admin-assign' ? 'Verified Official Polling Unit' : 'Polling Unit (Verified Registry)'}
            required={mode === 'admin-assign'}
            value={filteredPollingUnits.some((p) => p.id === value.pollingUnitId) ? value.pollingUnitId : ''}
            placeholder={`Select polling unit in ${selectedWard?.name}`}
            searchPlaceholder="Search polling unit name or code..."
            options={pollingUnitOptions}
            emptyMessage="No matching polling unit found."
            onSelect={handlePollingUnitChange}
            onClear={() => handlePollingUnitChange('')}
          />

          <div>
            <label className="font-bold text-[#103C2E] uppercase block mb-1 text-[11px] tracking-wide">
              INEC Polling Unit Code
            </label>
            <input
              type="text"
              readOnly={Boolean(value.pollingUnitId)}
              value={value.pollingUnitCode}
              onChange={(e) => onChange({ ...value, pollingUnitCode: e.target.value })}
              placeholder={value.pollingUnitId ? '' : 'Auto-filled from selected PU'}
              className={`w-full px-3.5 py-2.5 border border-stone-200 rounded-xl text-xs font-mono ${
                value.pollingUnitId ? 'bg-emerald-50/70 text-[#103C2E] font-semibold' : 'bg-stone-50 text-stone-700'
              }`}
            />
          </div>
        </div>
      )}

      {hasSelectedWard && !wardHasVerifiedPus && (
        <div className="space-y-3">
          <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-950 text-[11px] leading-relaxed flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <strong className="block font-bold">
                No verified polling unit records found in database for {selectedWard?.name} ({selectedLga?.name} LGA).
              </strong>
              <p>
                {mode === 'admin-assign'
                  ? 'Assignment requires selecting an existing record from the Supabase polling_units table. No synthetic polling unit ID will be created.'
                  : 'You may enter your polling unit name below for manual verification during admin review, or contact the administrator to add your ward polling unit.'}
              </p>
              <a
                href={`mailto:${adminContactEmail}?subject=${encodeURIComponent(
                  `Polling Unit Verification Request — ${selectedLga?.name} / ${selectedWard?.name}`
                )}`}
                className="inline-flex items-center gap-1 font-bold text-[#103C2E] underline hover:text-emerald-800"
              >
                <Mail className="w-3 h-3" />
                <span>Contact Administrator ({adminContactEmail})</span>
              </a>
            </div>
          </div>

          {mode === 'registration' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="font-bold text-[#103C2E] uppercase block mb-1 text-[11px] tracking-wide">
                  Requested Polling Unit Name *
                </label>
                <div className="relative">
                  <MapPin className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    required={required}
                    value={value.pollingUnitName}
                    onChange={(e) =>
                      onChange({
                        ...value,
                        pollingUnitId: '',
                        pollingUnitName: e.target.value
                      })
                    }
                    placeholder="Enter exact polling unit name for admin review"
                    className="w-full pl-9 pr-3.5 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs"
                  />
                </div>
              </div>
              <div>
                <label className="font-bold text-[#103C2E] uppercase block mb-1 text-[11px] tracking-wide">
                  Polling Unit Code (Optional)
                </label>
                <input
                  type="text"
                  value={value.pollingUnitCode}
                  onChange={(e) => onChange({ ...value, pollingUnitCode: e.target.value })}
                  placeholder="Optional INEC code for review"
                  className="w-full px-3.5 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs font-mono"
                />
              </div>
            </div>
          )}
        </div>
      )}

      {!hasSelectedWard && (
        <p className="text-[11px] text-stone-500">
          Select a Local Government Area and Ward to view verified polling units for assignment.
        </p>
      )}
    </div>
  );
};

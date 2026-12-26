import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Check, ChevronDown, Loader2, Mail, RefreshCw, Search, X } from 'lucide-react';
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

import {
  normalizeLocationText,
  resolveCanonicalWard,
} from '../../shared/constituency.ts';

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
  loading?: boolean;
  loadError?: string | null;
  onRetryLoad?: () => void;
}

export const ConstituencyLocationSelector: React.FC<Props> = ({
  lgas,
  wards,
  pollingUnits = [],
  value,
  onChange,
  mode,
  required = true,
  adminContactEmail = 'contact@danmayeyabo.gov.ng',
  loading = false,
  loadError = null,
  onRetryLoad
}) => {
  // Strictly database-driven: only use real LGA/Ward/PollingUnit records returned from the API/Supabase.
  // Never invent polling units, codes, or synthetic polling unit IDs, and never fall back to hardcoded PU arrays.
  const effectiveLgas = useMemo(() => (Array.isArray(lgas) ? lgas : []), [lgas]);
  const effectiveWards = useMemo(() => (Array.isArray(wards) ? wards : []), [wards]);

  const selectedLga = useMemo(() => {
    if (value.lgaId) {
      return effectiveLgas.find((l) => l.id === value.lgaId);
    }
    if (mode === 'admin-assign' && value.localGovernment) {
      return effectiveLgas.find(
        (l) => normalizeLocationText(l.name) === normalizeLocationText(value.localGovernment)
      );
    }
    return undefined;
  }, [effectiveLgas, mode, value.lgaId, value.localGovernment]);

  const filteredWards = useMemo(() => {
    if (!selectedLga) return [];
    return effectiveWards
      .filter((w) => w.lgaId === selectedLga.id)
      .sort((a, b) => (a.code || a.name).localeCompare(b.code || b.name, undefined, { numeric: true }));
  }, [effectiveWards, selectedLga]);

  const selectedWard = useMemo(() => {
    if (!selectedLga) return undefined;
    if (value.wardId) {
      return filteredWards.find((w) => w.id === value.wardId);
    }
    if (mode === 'admin-assign' && value.ward) {
      const resolved = resolveCanonicalWard(
        {
          lgaId: selectedLga.id,
          localGovernment: selectedLga.name,
          ward: value.ward,
        },
        effectiveLgas,
        filteredWards
      );
      if (resolved.ok) return resolved.ward;
    }
    return undefined;
  }, [effectiveLgas, filteredWards, mode, selectedLga, value.wardId, value.ward]);

  const filteredPollingUnits = useMemo(() => {
    if (!selectedLga || !selectedWard) return [];
    return pollingUnits
      .filter((pu) => pu.lgaId === selectedLga.id && pu.wardId === selectedWard.id)
      .sort((a, b) => (a.code || a.name).localeCompare(b.code || b.name, undefined, { numeric: true }));
  }, [pollingUnits, selectedLga, selectedWard]);

  // Prevent stale cross-LGA or cross-Ward wardId/pollingUnitId from ever remaining selected in parent state
  useEffect(() => {
    if (loading || Boolean(loadError)) return;
    if (value.wardId && effectiveWards.length > 0 && !selectedWard) {
      onChange({
        lgaId: selectedLga?.id || '',
        localGovernment: selectedLga?.name || '',
        wardId: '',
        ward: '',
        pollingUnitId: '',
        pollingUnitName: '',
        pollingUnitCode: '',
      });
      return;
    }
    if (!value.pollingUnitId) return;
    const isStillValid =
      Boolean(selectedLga && selectedWard) &&
      filteredPollingUnits.some((pu) => pu.id === value.pollingUnitId);
    if (!isStillValid) {
      onChange({
        ...value,
        pollingUnitId: '',
        pollingUnitName: '',
        pollingUnitCode: '',
      });
    }
  }, [loading, loadError, effectiveWards.length, selectedLga, selectedWard, filteredPollingUnits, value, onChange]);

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
        label: `${pu.name} — ${pu.code}`,
        sublabel: `${pu.wardName} • ${pu.lgaName}`,
        searchText: `${pu.name} ${pu.code} ${pu.wardName} ${pu.lgaName}`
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
  const catalogUnavailable = Boolean(loadError);

  return (
    <div className="space-y-3">
      {loading && (
        <div className="p-3 rounded-xl bg-stone-50 border border-stone-200 text-stone-600 text-[11px] flex items-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin text-[#103C2E] shrink-0" />
          <span>Loading official LGAs, wards, and polling units from database...</span>
        </div>
      )}

      {loadError && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 text-[11px] leading-relaxed flex items-start justify-between gap-3">
          <div className="flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" />
            <div>
              <strong className="block font-bold">Unable to load polling unit directory from database</strong>
              <span>{loadError}</span>
            </div>
          </div>
          {onRetryLoad && (
            <button
              type="button"
              onClick={onRetryLoad}
              className="shrink-0 inline-flex items-center gap-1 bg-white border border-rose-300 hover:bg-rose-100 text-rose-900 px-2.5 py-1.5 rounded-lg font-bold text-[10px] uppercase cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" />
              <span>Retry</span>
            </button>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <SearchableSelect
          id={`${mode}-lga-select`}
          label="Local Government Area"
          required={required}
          disabled={loading || catalogUnavailable || effectiveLgas.length === 0}
          value={selectedLga?.id || ''}
          placeholder={
            loading
              ? 'Loading LGAs...'
              : catalogUnavailable
              ? 'Database unavailable'
              : effectiveLgas.length === 0
              ? 'No LGAs found in database'
              : 'Select Local Government Area'
          }
          searchPlaceholder="Search Yabo or Shagari..."
          options={lgaOptions}
          emptyMessage="No matching LGA found in database."
          onSelect={handleLgaChange}
        />

        <SearchableSelect
          id={`${mode}-ward-select`}
          label="Ward"
          required={required}
          disabled={loading || catalogUnavailable || !selectedLga || filteredWards.length === 0}
          value={selectedWard?.id || ''}
          placeholder={
            catalogUnavailable
              ? 'Database unavailable'
              : !selectedLga
              ? 'Select LGA first'
              : loading
              ? 'Loading wards...'
              : filteredWards.length === 0
              ? `No wards found for ${selectedLga.name}`
              : `Select ${selectedLga.name} ward (${filteredWards.length})`
          }
          searchPlaceholder={selectedLga ? `Search ${selectedLga.name} wards...` : 'Select LGA first'}
          options={wardOptions}
          emptyMessage={
            selectedLga && filteredWards.length === 0
              ? `No wards found in database for ${selectedLga.name} LGA.`
              : 'No matching ward in this LGA.'
          }
          onSelect={handleWardChange}
        />
      </div>

      {!loading && !loadError && selectedLga && filteredWards.length === 0 && (
        <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-950 text-[11px] leading-relaxed flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          <span>
            No ward records were returned from the database for <strong>{selectedLga.name} LGA</strong>.
          </span>
        </div>
      )}

      {hasSelectedWard && wardHasVerifiedPus && !loadError && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <SearchableSelect
            id={`${mode}-pu-select`}
            label={mode === 'admin-assign' ? 'Verified Official Polling Unit' : 'Polling Unit (Official Registry)'}
            required={required}
            disabled={loading || catalogUnavailable}
            value={filteredPollingUnits.some((p) => p.id === value.pollingUnitId) ? value.pollingUnitId : ''}
            placeholder={`Select polling unit in ${selectedWard?.name} (${filteredPollingUnits.length})`}
            searchPlaceholder="Search polling unit name or INEC code..."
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
              readOnly
              value={value.pollingUnitId ? value.pollingUnitCode : ''}
              placeholder="Auto-filled from selected polling unit"
              className={`w-full px-3.5 py-2.5 border border-stone-200 rounded-xl text-xs font-mono cursor-not-allowed ${
                value.pollingUnitId ? 'bg-emerald-50/70 text-[#103C2E] font-semibold' : 'bg-stone-100 text-stone-500'
              }`}
            />
          </div>
        </div>
      )}

      {hasSelectedWard && !wardHasVerifiedPus && !loading && !loadError && (
        <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-950 text-[11px] leading-relaxed flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <strong className="block font-bold">
              No verified polling unit records found in database for {selectedWard?.name} ({selectedLga?.name} LGA).
            </strong>
            <p>
              Manual polling unit entry is disabled. Both registration and approval require selecting an existing verified record from the Supabase <span className="font-mono font-semibold">polling_units</span> table.
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-0.5">
              <a
                href={`mailto:${adminContactEmail}?subject=${encodeURIComponent(
                  `Polling Unit Verification Request — ${selectedLga?.name} / ${selectedWard?.name}`
                )}`}
                className="inline-flex items-center gap-1 font-bold text-[#103C2E] underline hover:text-emerald-800"
              >
                <Mail className="w-3 h-3" />
                <span>Contact Administrator ({adminContactEmail})</span>
              </a>
              {onRetryLoad && (
                <button
                  type="button"
                  onClick={onRetryLoad}
                  className="inline-flex items-center gap-1 font-bold text-amber-900 underline hover:text-amber-700 cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Refresh Directory</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {!hasSelectedWard && !loading && !loadError && effectiveLgas.length > 0 && (
        <p className="text-[11px] text-stone-500">
          Select a Local Government Area and Ward to load official polling units from the database.
        </p>
      )}
    </div>
  );
};

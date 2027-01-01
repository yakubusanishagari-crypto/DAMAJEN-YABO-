import React from 'react';
import { Check, Layers, ShieldAlert, X } from 'lucide-react';
import { MAP_LAYER_OPTIONS, type MapBaseLayerId } from '../../utils/mapLayers';
import type { GisOverlayState } from './types';

interface Props {
  baseLayer: MapBaseLayerId;
  onSelectBaseLayer: (id: MapBaseLayerId) => void;
  overlays: GisOverlayState;
  onToggleOverlay: (key: keyof GisOverlayState) => void;
  onClose: () => void;
}

export const MapLayerSelector: React.FC<Props> = ({
  baseLayer,
  onSelectBaseLayer,
  overlays,
  onToggleOverlay,
  onClose,
}) => {
  return (
    <div
      className="bg-white/95 backdrop-blur-md rounded-2xl border border-stone-200/90 shadow-2xl w-[min(92vw,360px)] max-h-[74dvh] flex flex-col overflow-hidden text-[#242824]"
      role="dialog"
      aria-label="Map Layers and GIS Overlays"
    >
      <div className="px-4 py-3 border-b border-stone-200 flex items-center justify-between bg-[#FAF9F5]">
        <div className="flex items-center gap-2">
          <Layers className="w-4 h-4 text-[#103C2E]" />
          <h4 className="font-['Manrope'] font-bold text-xs text-[#103C2E]">
            Map Engine &amp; GIS Overlays
          </h4>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-stone-500 hover:bg-stone-200/70 hover:text-stone-900 cursor-pointer"
          aria-label="Close layer panel"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="overflow-y-auto p-3.5 space-y-4">
        {/* Visual Preview Base Layer Grid */}
        <div className="space-y-2">
          <div className="text-[11px] font-bold text-stone-500 tracking-wide">
            Base Map Imagery (7 Licensed Providers)
          </div>
          <div className="grid grid-cols-2 gap-2">
            {MAP_LAYER_OPTIONS.map((opt) => {
              const active = baseLayer === opt.id;
              const p = opt.previewPalette;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onSelectBaseLayer(opt.id)}
                  className={`group text-left rounded-xl border p-2 transition cursor-pointer flex flex-col gap-1.5 min-h-[44px] ${
                    active
                      ? 'border-[#103C2E] bg-emerald-50/70 ring-1 ring-[#103C2E]'
                      : 'border-stone-200 bg-white hover:border-stone-300 hover:bg-stone-50'
                  }`}
                >
                  {/* Visual Map Swatch Preview */}
                  <div
                    className="relative w-full h-11 rounded-lg overflow-hidden border border-black/10"
                    style={{ backgroundColor: p.base }}
                  >
                    <svg
                      viewBox="0 0 120 44"
                      className="w-full h-full block"
                      aria-hidden="true"
                    >
                      <rect x="0" y="0" width="120" height="44" fill={p.base} />
                      <path
                        d="M0 30 Q35 16 70 28 T120 20 L120 44 L0 44 Z"
                        fill={p.secondary}
                        opacity="0.82"
                      />
                      <path
                        d="M0 10 C30 14, 48 6, 82 14 S110 26, 120 22"
                        stroke={p.water}
                        strokeWidth="4.5"
                        fill="none"
                        opacity="0.8"
                      />
                      <path
                        d="M10 42 L52 4 M22 24 L115 32 M64 0 L86 44"
                        stroke={p.roads}
                        strokeWidth={opt.id === 'hybrid' ? '2.2' : '1.8'}
                        strokeLinecap="round"
                        opacity="0.9"
                      />
                      <circle cx="48" cy="24" r="3" fill="#059669" stroke="#fff" strokeWidth="1" />
                      <circle cx="78" cy="18" r="2.8" fill="#D97706" stroke="#fff" strokeWidth="1" />
                    </svg>
                    {active && (
                      <span className="absolute top-1.5 right-1.5 w-5 h-5 rounded-full bg-[#103C2E] text-white flex items-center justify-center shadow">
                        <Check className="w-3 h-3" />
                      </span>
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-[#103C2E] truncate">
                      {opt.shortLabel}
                    </div>
                    <div className="text-[10px] text-stone-500 line-clamp-1">
                      {opt.description}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Spatial & Analytical GIS Overlays */}
        <div className="space-y-2 pt-3 border-t border-stone-200">
          <div className="text-[11px] font-bold text-stone-500 tracking-wide">
            Analytical GIS Overlays
          </div>
          <div className="space-y-1.5 text-xs">
            {[
              {
                key: 'densityHeatmap' as const,
                label: 'Polling Unit Density Heat Layer',
                hint: 'Highlights geographic concentration across plotted units',
              },
              {
                key: 'gpsCoverageRings' as const,
                label: 'GPS Accuracy & Field Coverage Rings',
                hint: 'Displays measured GPS precision & verified/pending buffers',
              },
              {
                key: 'wardSpatialHulls' as const,
                label: 'Ward Spatial Envelopes (Observed Points)',
                hint: 'Convex hulls strictly enclosing plotted ward units',
              },
              {
                key: 'lgaSpatialHulls' as const,
                label: 'LGA Spatial Envelopes (Yabo & Shagari)',
                hint: 'Spatial bounds computed strictly from plotted coordinates',
              },
              {
                key: 'showCompass' as const,
                label: 'North Indicator & Coordinate HUD',
                hint: 'Displays True North rose & live pointer coordinates',
              },
            ].map((item) => (
              <label
                key={item.key}
                className="flex items-start gap-2.5 p-2 rounded-xl border border-stone-200 bg-stone-50/70 hover:bg-stone-100/70 cursor-pointer transition"
              >
                <input
                  type="checkbox"
                  checked={overlays[item.key]}
                  onChange={() => onToggleOverlay(item.key)}
                  className="mt-0.5 rounded border-stone-300 text-[#103C2E] focus:ring-[#103C2E]"
                />
                <div className="min-w-0">
                  <div className="font-semibold text-[#103C2E] leading-tight">
                    {item.label}
                  </div>
                  <div className="text-[10px] text-stone-500 leading-snug mt-0.5">
                    {item.hint}
                  </div>
                </div>
              </label>
            ))}
          </div>

          <div className="flex items-start gap-2 p-2.5 rounded-xl bg-stone-100 border border-stone-200 text-[10px] text-stone-600 leading-relaxed">
            <ShieldAlert className="w-3.5 h-3.5 text-[#103C2E] shrink-0 mt-0.5" />
            <span>
              Ward and LGA overlays are computed strictly from plotted database coordinates. No artificial administrative polygons are fabricated.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};

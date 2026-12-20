import React from 'react';
import { X } from 'lucide-react';
import { StoredUploadRecord, VaultAssetKind } from '../../utils/apiSync';
import { AdminMediaStorageVault } from './AdminMediaStorageVault';

interface Props {
  isOpen: boolean;
  title?: string;
  allowedKinds?: VaultAssetKind[];
  defaultFolder?: string;
  onClose: () => void;
  onSelectAsset: (asset: StoredUploadRecord) => void;
}

export const VaultAssetPickerModal: React.FC<Props> = ({
  isOpen,
  title = 'Choose or Upload from Storage Vault',
  allowedKinds,
  defaultFolder = 'General Archive',
  onClose,
  onSelectAsset
}) => {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[65] bg-black/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6">
      <div className="bg-[#FAF9F5] rounded-2xl max-w-6xl w-full max-h-[92vh] flex flex-col overflow-hidden border border-[#C6A15B]/60 shadow-2xl">
        <div className="px-5 py-3.5 bg-[#103C2E] text-white flex items-center justify-between gap-3 shrink-0">
          <div>
            <h4 className="font-['Manrope'] font-bold text-sm sm:text-base">{title}</h4>
            <p className="text-[11px] text-emerald-100/80">
              Select an existing permanently stored file or upload a new one directly to your storage vault.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
            aria-label="Close storage vault picker"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="overflow-y-auto p-4 sm:p-5 flex-1">
          <AdminMediaStorageVault
            allowedKinds={allowedKinds}
            defaultFolder={defaultFolder}
            defaultVisibility="public"
            onSelectAsset={(asset) => {
              onSelectAsset(asset);
              onClose();
            }}
          />
        </div>
      </div>
    </div>
  );
};

import React, { useEffect, useState } from 'react';
import { Download, Share2, Smartphone } from 'lucide-react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export const PWAInstallButton: React.FC = () => {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIOS, setIsIOS] = useState(false);
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  useEffect(() => {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsInstalled(isStandalone);

    const userAgent = window.navigator.userAgent.toLowerCase();
    const isIOSDevice = /iphone|ipad|ipod/.test(userAgent);
    setIsIOS(isIOSDevice);

    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    window.addEventListener('appinstalled', handleInstalled);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
      window.removeEventListener('appinstalled', handleInstalled);
    };
  }, []);

  if (isInstalled) return null;

  const handleInstallClick = async () => {
    if (!deferredPrompt) return;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      setDeferredPrompt(null);
    }
  };

  if (isIOS) {
    return (
      <>
        <button
          onClick={() => setShowIOSGuide(true)}
          className="flex items-center gap-2 bg-[#D4AF37] hover:bg-[#C6A15B] text-[#09291F] px-3.5 py-1.5 rounded-xl text-xs font-black uppercase tracking-wider shadow-sm transition cursor-pointer border border-[#E5C16C]"
        >
          <Smartphone className="w-3.5 h-3.5" />
          <span>Install App</span>
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4">
            <div className="w-full max-w-sm rounded-3xl bg-white p-6 shadow-2xl border-2 border-[#103C2E] space-y-4 text-stone-800">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-emerald-100 text-[#103C2E] flex items-center justify-center shrink-0">
                  <Share2 className="w-5 h-5" />
                </div>
                <div>
                  <h4 className="font-['Manrope'] font-bold text-base text-[#103C2E]">Install on iPhone / iPad</h4>
                  <p className="text-[11px] text-stone-500">Official PWA Home Screen Installation</p>
                </div>
              </div>
              <ol className="text-xs text-stone-600 space-y-2 list-decimal list-inside font-medium">
                <li>Tap the <strong>Share</strong> button in your Safari browser toolbar.</li>
                <li>Scroll down the menu and tap <strong>Add to Home Screen</strong>.</li>
                <li>Tap <strong>Add</strong> at the top right to complete installation.</li>
              </ol>
              <button
                onClick={() => setShowIOSGuide(false)}
                className="w-full bg-[#103C2E] hover:bg-[#09291F] text-white py-2.5 rounded-xl text-xs font-bold uppercase cursor-pointer"
              >
                Got It
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  if (!deferredPrompt) return null;

  return (
    <button
      onClick={() => void handleInstallClick()}
      className="flex items-center gap-2 bg-[#D4AF37] hover:bg-[#C6A15B] text-[#09291F] px-3.5 py-1.5 rounded-xl text-xs font-black uppercase tracking-wider shadow-sm transition cursor-pointer border border-[#E5C16C]"
    >
      <Download className="w-3.5 h-3.5" />
      <span>Install App</span>
    </button>
  );
};

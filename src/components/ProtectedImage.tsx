import React, { useEffect, useState } from 'react';
import { adminFetch } from '../utils/adminAuth';
import { agentFetch } from '../utils/electionApi';

interface ProtectedImageProps extends React.ImgHTMLAttributes<HTMLImageElement> {
  src?: string;
  viewerRole?: 'agent' | 'admin';
  fallbackText?: string;
}

/**
 * Renders images stored behind authenticated `/api/files/:id` endpoints by fetching
 * them with the active Bearer token (agent or admin) and binding an ObjectURL.
 * Public URLs, static paths (`/official_logo.png`), and `data:`/`blob:` URIs render directly.
 */
export const ProtectedImage: React.FC<ProtectedImageProps> = ({
  src,
  viewerRole = 'agent',
  fallbackText,
  alt = '',
  className = '',
  ...rest
}) => {
  const [resolvedSrc, setResolvedSrc] = useState<string>('');
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    setFailed(false);

    if (!src) {
      setResolvedSrc('');
      return;
    }

    if (!src.startsWith('/api/files/')) {
      setResolvedSrc(src);
      return;
    }

    const fetcher = viewerRole === 'admin' ? adminFetch : agentFetch;
    fetcher(src)
      .then(async (res) => {
        if (!res.ok) throw new Error('Unable to load protected file');
        return res.blob();
      })
      .then((blob) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setResolvedSrc(objectUrl);
      })
      .catch(() => {
        if (!active) return;
        setFailed(true);
        setResolvedSrc('');
      });

    return () => {
      active = false;
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [src, viewerRole]);

  if (!src || failed || !resolvedSrc) {
    if (fallbackText) {
      return (
        <div className={`flex items-center justify-center bg-stone-100 text-stone-400 text-xs font-bold ${className}`}>
          {fallbackText}
        </div>
      );
    }
    return null;
  }

  return <img src={resolvedSrc} alt={alt} className={className} {...rest} />;
};

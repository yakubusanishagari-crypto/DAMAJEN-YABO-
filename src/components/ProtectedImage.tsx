import React, { useEffect, useState } from 'react';
import { adminFetch } from '../utils/adminAuth';
import { agentFetch } from '../utils/electionApi';
import { persistentStorage } from '../utils/persistentStorage';

interface ProtectedImageProps extends React.ImgHTMLAttributes<HTMLImageElement> {
  src?: string;
  viewerRole?: 'agent' | 'admin';
  fallbackText?: string;
}

/**
 * Renders images stored behind authenticated `/api/files/:id` endpoints by resolving
 * cached IndexedDB blobs first, then fetching with the active Bearer token (and caching locally),
 * and finally falling back to any persisted cloud URL.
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
    setFailed(false);

    if (!src) {
      setResolvedSrc('');
      return;
    }

    if (!src.includes('/api/files/')) {
      setResolvedSrc(src);
      return;
    }

    const fetcher = viewerRole === 'admin' ? adminFetch : agentFetch;
    persistentStorage
      .resolvePersistentMediaUrl(src, { fetcher })
      .then((resolved) => {
        if (!active) return;
        if (!resolved) {
          setFailed(true);
          setResolvedSrc('');
        } else {
          setResolvedSrc(resolved);
        }
      })
      .catch(() => {
        if (!active) return;
        setFailed(true);
        setResolvedSrc('');
      });

    return () => {
      active = false;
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

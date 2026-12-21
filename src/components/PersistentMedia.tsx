import React, { useEffect, useState } from 'react';
import { adminFetch } from '../utils/adminAuth';
import { agentFetch } from '../utils/electionApi';
import { extractUploadIdFromUrl, persistentStorage } from '../utils/persistentStorage';

export function useResolvedMediaUrl(
  rawUrl?: string,
  authRole: 'public' | 'agent' | 'admin' = 'public'
): string {
  const [resolved, setResolved] = useState<string>(() => {
    if (!rawUrl) return '';
    return rawUrl.includes('/api/files/') ? '' : rawUrl;
  });

  useEffect(() => {
    let active = true;
    if (!rawUrl) {
      setResolved('');
      return;
    }

    if (!rawUrl.includes('/api/files/')) {
      setResolved(rawUrl);
      return;
    }

    const fetcher =
      authRole === 'admin'
        ? adminFetch
        : authRole === 'agent'
        ? agentFetch
        : undefined;

    persistentStorage
      .resolvePersistentMediaUrl(rawUrl, fetcher ? { fetcher } : undefined)
      .then((nextUrl) => {
        if (!active) return;
        setResolved(nextUrl || rawUrl);
      })
      .catch(() => {
        if (!active) return;
        setResolved(rawUrl);
      });

    return () => {
      active = false;
    };
  }, [rawUrl, authRole]);

  return resolved;
}

interface PersistentImgProps extends React.ImgHTMLAttributes<HTMLImageElement> {
  src?: string;
  authRole?: 'public' | 'agent' | 'admin';
  fallbackSrc?: string;
}

export const PersistentImg: React.FC<PersistentImgProps> = ({
  src,
  authRole = 'public',
  fallbackSrc = '/official_logo.png',
  onError,
  alt = '',
  ...rest
}) => {
  const resolved = useResolvedMediaUrl(src, authRole);
  const [errored, setErrored] = useState(false);

  useEffect(() => {
    setErrored(false);
  }, [src, resolved]);

  const effectiveSrc = errored ? fallbackSrc : resolved || (!src?.includes('/api/files/') ? src : fallbackSrc);

  return (
    <img
      src={effectiveSrc}
      alt={alt}
      onError={(e) => {
        if (!errored && fallbackSrc && effectiveSrc !== fallbackSrc) {
          setErrored(true);
        }
        onError?.(e);
      }}
      {...rest}
    />
  );
};

interface PersistentVideoProps extends React.VideoHTMLAttributes<HTMLVideoElement> {
  src?: string;
  poster?: string;
  authRole?: 'public' | 'agent' | 'admin';
}

export const PersistentVideo: React.FC<PersistentVideoProps> = ({
  src,
  poster,
  authRole = 'public',
  children,
  ...rest
}) => {
  const resolvedSrc = useResolvedMediaUrl(src, authRole);
  const resolvedPoster = useResolvedMediaUrl(poster, authRole);

  if (!resolvedSrc) {
    return null;
  }

  return (
    <video src={resolvedSrc} poster={resolvedPoster || undefined} {...rest}>
      {children}
    </video>
  );
};

export async function openPersistentDocument(
  rawUrl: string,
  fileName = 'document.pdf',
  authRole: 'public' | 'agent' | 'admin' = 'public'
): Promise<void> {
  if (!rawUrl) return;
  const uploadId = extractUploadIdFromUrl(rawUrl);
  if (uploadId) {
    const fetcher =
      authRole === 'admin'
        ? adminFetch
        : authRole === 'agent'
        ? agentFetch
        : undefined;
    const blob = await persistentStorage.getVaultBlob(uploadId);
    const resolvedUrl = blob
      ? URL.createObjectURL(blob)
      : await persistentStorage.resolvePersistentMediaUrl(rawUrl, fetcher ? { fetcher } : undefined);

    if (resolvedUrl) {
      const a = document.createElement('a');
      a.href = resolvedUrl;
      a.download = fileName;
      a.rel = 'noopener noreferrer';
      document.body.appendChild(a);
      a.click();
      a.remove();
      if (blob) {
        setTimeout(() => URL.revokeObjectURL(resolvedUrl), 15000);
      }
      return;
    }
  }

  const a = document.createElement('a');
  a.href = rawUrl;
  a.download = fileName;
  a.rel = 'noopener noreferrer';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

import React, { useEffect, useState } from 'react';
import { Cloud, CloudOff } from 'lucide-react';
import {
  fetchAuthenticatedDriveBlob,
  getInMemoryDriveToken,
  subscribeDriveSession,
} from '../lib/googleDriveService';

interface AuthenticatedDriveImageProps {
  businessId: string;
  driveFileId?: string;
  fallbackDataUrl?: string;
  alt: string;
  className?: string;
}

/**
 * Displays a client image securely from Google Drive via the authenticated backend
 * proxy (`/api/drive/file/:fileId?businessId=...`), gracefully falling back to
 * legacy base64 `fallbackDataUrl` when Drive is not connected in the current session.
 */
export const AuthenticatedDriveImage: React.FC<AuthenticatedDriveImageProps> = ({
  businessId,
  driveFileId,
  fallbackDataUrl,
  alt,
  className = 'w-full h-full object-cover',
}) => {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [driveActive, setDriveActive] = useState<boolean>(() => Boolean(getInMemoryDriveToken()));
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    return subscribeDriveSession((snap) => {
      setDriveActive(snap.hasActiveToken);
    });
  }, []);

  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;

    if (!driveFileId || !driveActive) {
      setObjectUrl(null);
      setLoadError(false);
      return;
    }

    (async () => {
      try {
        const { blob } = await fetchAuthenticatedDriveBlob(businessId, driveFileId, false);
        if (!active) return;
        createdUrl = URL.createObjectURL(blob);
        setObjectUrl(createdUrl);
        setLoadError(false);
      } catch {
        if (active) {
          setObjectUrl(null);
          setLoadError(true);
        }
      }
    })();

    return () => {
      active = false;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [businessId, driveFileId, driveActive]);

  const src = objectUrl || fallbackDataUrl;
  if (src) {
    return <img src={src} alt={alt} className={className} />;
  }

  return (
    <div
      className={`flex flex-col items-center justify-center bg-slate-100 dark:bg-slate-900 text-slate-400 text-[10px] p-2 text-center ${className}`}
    >
      {driveFileId ? (
        <>
          {loadError ? <CloudOff className="w-4 h-4 mb-1" /> : <Cloud className="w-4 h-4 mb-1" />}
          <span>{driveActive ? 'Loading Drive asset...' : 'Connect Drive to view'}</span>
        </>
      ) : (
        <span>No preview</span>
      )}
    </div>
  );
};

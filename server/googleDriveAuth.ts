import type { NextFunction, Response } from 'express';
import type { AuthenticatedRequest } from './authMiddleware.ts';

export const ORBIT_HAUS_DRIVE_CONFIG = {
  organizationId: 'the-orbit-haus',
  expectedOwnerEmail: 'thegreatwallofthailand@gmail.com',
  rootFolderId: '19fkoToJKbSAEB9iwunmE9WNnAcXVvdmZ',
  rootFolderUrl: 'https://drive.google.com/drive/folders/19fkoToJKbSAEB9iwunmE9WNnAcXVvdmZ',
  requiredScopes: [
    'https://www.googleapis.com/auth/drive.file',
    'https://www.googleapis.com/auth/drive.metadata.readonly',
  ],
  tokenStorageMode: 'client_memory_session_only' as const,
};

export interface DriveAuthenticatedRequest extends AuthenticatedRequest {
  driveAccessToken?: string;
}

const VALID_OAUTH_TOKEN_RE = /^[a-zA-Z0-9._\-~+/=]{20,2048}$/;

export function extractDriveAccessToken(req: DriveAuthenticatedRequest): string | null {
  const raw = req.headers['x-drive-access-token'];
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || !VALID_OAUTH_TOKEN_RE.test(trimmed)) return null;
  return trimmed;
}

/**
 * Middleware verifying a short-lived Google Drive OAuth access token was supplied
 * via the dedicated X-Drive-Access-Token header (never logged, never stored in
 * browser-readable Firestore or insecure server RAM vaults).
 */
export function requireDriveAccessToken(
  req: DriveAuthenticatedRequest,
  res: Response,
  next: NextFunction,
): void {
  const token = extractDriveAccessToken(req);
  if (!token) {
    res.status(428).json({
      error:
        'Google Drive session token missing or expired. Reconnect Google Drive in the Orbit Haus Admin Console to continue.',
      code: 'DRIVE_REAUTH_REQUIRED',
    });
    return;
  }
  req.driveAccessToken = token;
  next();
}

export interface DriveAccountAboutInfo {
  emailAddress: string;
  displayName: string;
  matchesExpectedOwner: boolean;
  storageQuota: {
    limitBytes: number;
    usageBytes: number;
    usageInDriveBytes: number;
    usageInDriveTrashBytes: number;
    percentUsed: number;
    warningLevel: 'ok' | 'warning' | 'critical';
  };
}

export async function fetchDriveAccountAbout(accessToken: string): Promise<DriveAccountAboutInfo> {
  const resp = await fetch(
    'https://www.googleapis.com/drive/v3/about?fields=user(emailAddress,displayName),storageQuota(limit,usage,usageInDrive,usageInDriveTrash)',
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
    },
  );

  if (resp.status === 401 || resp.status === 403) {
    const errBody = await resp.text().catch(() => '');
    const err = new Error(
      resp.status === 401
        ? 'Google Drive access token expired or revoked. Please reconnect Google Drive.'
        : `Google Drive API permission denied (${errBody.slice(0, 180)}).`,
    );
    (err as Error & { code?: string; statusCode?: number }).code = 'DRIVE_REAUTH_REQUIRED';
    (err as Error & { statusCode?: number }).statusCode = resp.status;
    throw err;
  }

  if (!resp.ok) {
    throw new Error(`Google Drive account check failed with HTTP ${resp.status}.`);
  }

  const data = (await resp.json()) as {
    user?: { emailAddress?: string; displayName?: string };
    storageQuota?: {
      limit?: string;
      usage?: string;
      usageInDrive?: string;
      usageInDriveTrash?: string;
    };
  };

  const emailAddress = (data.user?.emailAddress || '').trim();
  const displayName = (data.user?.displayName || emailAddress || 'Google Drive Account').trim();
  const limitBytes = Number(data.storageQuota?.limit || 0);
  const usageBytes = Number(data.storageQuota?.usage || 0);
  const usageInDriveBytes = Number(data.storageQuota?.usageInDrive || 0);
  const usageInDriveTrashBytes = Number(data.storageQuota?.usageInDriveTrash || 0);
  const percentUsed =
    limitBytes > 0 ? Math.min(100, Number(((usageBytes / limitBytes) * 100).toFixed(1))) : 0;
  const warningLevel: 'ok' | 'warning' | 'critical' =
    percentUsed >= 90 ? 'critical' : percentUsed >= 75 ? 'warning' : 'ok';

  return {
    emailAddress,
    displayName,
    matchesExpectedOwner:
      emailAddress.toLowerCase() === ORBIT_HAUS_DRIVE_CONFIG.expectedOwnerEmail.toLowerCase(),
    storageQuota: {
      limitBytes,
      usageBytes,
      usageInDriveBytes,
      usageInDriveTrashBytes,
      percentUsed,
      warningLevel,
    },
  };
}

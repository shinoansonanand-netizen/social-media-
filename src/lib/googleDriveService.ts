import { getApps, initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  getAuth,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import { auth, authFetch } from './firebase';
import { getDriveConfig, saveDriveConfig } from './firestoreService';
import { ORBIT_HAUS_ORG, type DriveConfigDoc } from '../types';

export const DRIVE_REQUIRED_SCOPES = [
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/drive.metadata.readonly',
] as const;

export interface DriveQuotaInfo {
  limitBytes: number;
  usageBytes: number;
  usageInDriveBytes: number;
  usageInDriveTrashBytes: number;
  percentUsed: number;
  warningLevel: 'ok' | 'warning' | 'critical';
}

export interface DriveSessionSnapshot {
  hasActiveToken: boolean;
  connectedEmail: string | null;
  displayName: string | null;
  matchesExpectedOwner: boolean;
  expiresAt: number | null;
  rootFolderVerified: boolean;
  rootFolderName: string;
  rootFolderMessage?: string;
  storageQuota: DriveQuotaInfo | null;
  lastError: string | null;
}

export interface DriveStatusApiResponse {
  connected: boolean;
  organizationId: string;
  expectedOwnerEmail: string;
  connectedEmail: string;
  displayName: string;
  matchesExpectedOwner: boolean;
  rootFolderId: string;
  rootFolderUrl: string;
  rootFolderVerified: boolean;
  rootFolderName: string;
  rootFolderMessage?: string;
  storageQuota: DriveQuotaInfo;
  fileSizeLimitsBytes: Record<string, number>;
  tokenStorageMode: string;
}

// ============================================================================
// STRICT IN-MEMORY-ONLY DRIVE OAUTH TOKEN STATE
// Never persisted in localStorage, sessionStorage, cookies, or Firestore.
// ============================================================================

let memoryAccessToken: string | null = null;
let sessionState: DriveSessionSnapshot = {
  hasActiveToken: false,
  connectedEmail: null,
  displayName: null,
  matchesExpectedOwner: false,
  expiresAt: null,
  rootFolderVerified: false,
  rootFolderName: 'SocialPulse AI',
  storageQuota: null,
  lastError: null,
};

const listeners = new Set<(snap: DriveSessionSnapshot) => void>();

function emitState() {
  const copy: DriveSessionSnapshot = { ...sessionState };
  for (const fn of listeners) {
    try {
      fn(copy);
    } catch {
      // ignore subscriber render errors
    }
  }
}

export function subscribeDriveSession(listener: (snap: DriveSessionSnapshot) => void): () => void {
  listeners.add(listener);
  listener({ ...sessionState });
  return () => {
    listeners.delete(listener);
  };
}

export function getDriveSessionSnapshot(): DriveSessionSnapshot {
  if (memoryAccessToken && sessionState.expiresAt && Date.now() >= sessionState.expiresAt) {
    clearDriveSession('Google Drive session token expired (~60 min). Click Reconnect Google Drive.');
  }
  return { ...sessionState };
}

export function getInMemoryDriveToken(): string | null {
  if (!memoryAccessToken) return null;
  if (sessionState.expiresAt && Date.now() >= sessionState.expiresAt) {
    clearDriveSession('Google Drive session token expired (~60 min). Click Reconnect Google Drive.');
    return null;
  }
  return memoryAccessToken;
}

export function clearDriveSession(reason?: string) {
  memoryAccessToken = null;
  sessionState = {
    ...sessionState,
    hasActiveToken: false,
    expiresAt: null,
    lastError: reason || null,
  };
  emitState();
}

// Automatically clear in-memory Drive token whenever the main SocialPulse AI Firebase user signs out
onAuthStateChanged(auth, (user) => {
  if (!user && memoryAccessToken) {
    clearDriveSession();
  }
});

/**
 * Secondary isolated Firebase Auth app strictly for obtaining a Google Drive
 * OAuth access token for `thegreatwallofthailand@gmail.com` WITHOUT replacing
 * or signing out the main SocialPulse AI owner session (`shinoansonanand@gmail.com`).
 */
function getDriveOAuthAuth() {
  const existing = getApps().find((a) => a.name === 'orbit-drive-oauth');
  const driveApp = existing || initializeApp(firebaseConfig, 'orbit-drive-oauth');
  return getAuth(driveApp);
}

/**
 * Authenticated fetch helper attaching BOTH the Firebase ID token (Authorization)
 * and the short-lived in-memory Google Drive access token (X-Drive-Access-Token).
 */
export async function driveAuthFetch(
  input: string,
  init: RequestInit = {},
): Promise<Response> {
  const token = getInMemoryDriveToken();
  if (!token) {
    throw new Error(
      'Google Drive is not connected in this browser session. Connect Google Drive in the Orbit Haus Admin Console.',
    );
  }
  const headers = new Headers(init.headers);
  headers.set('X-Drive-Access-Token', token);

  const resp = await authFetch(input, { ...init, headers });
  if (resp.status === 428) {
    clearDriveSession('Google Drive access token expired or was revoked. Please reconnect Google Drive.');
  }
  return resp;
}

/**
 * Connects Google Drive via popup OAuth using the secondary Firebase Auth instance.
 * Preserves the main Super Admin session while authorizing the dedicated Drive owner account.
 */
export async function connectGoogleDriveOAuth(actorEmail?: string): Promise<DriveStatusApiResponse> {
  const driveAuth = getDriveOAuthAuth();
  const provider = new GoogleAuthProvider();
  for (const scope of DRIVE_REQUIRED_SCOPES) {
    provider.addScope(scope);
  }
  provider.setCustomParameters({
    prompt: 'select_account consent',
    login_hint: ORBIT_HAUS_ORG.driveOwnerEmail,
  });

  const result = await signInWithPopup(driveAuth, provider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  const accessToken = credential?.accessToken || null;

  // Immediately clear secondary Firebase Auth state so no secondary user lingers in browser storage
  await signOut(driveAuth).catch(() => {});

  if (!accessToken) {
    throw new Error(
      'Google OAuth completed but did not return a Google Drive access token. Ensure Drive scopes were approved.',
    );
  }

  // Google OAuth access tokens typically live 3600s; use 55 min conservative window
  memoryAccessToken = accessToken;
  sessionState = {
    ...sessionState,
    hasActiveToken: true,
    expiresAt: Date.now() + 55 * 60 * 1000,
    lastError: null,
  };
  emitState();

  const status = await refreshDriveStatus(actorEmail);
  return status;
}

export async function refreshDriveStatus(actorEmail?: string): Promise<DriveStatusApiResponse> {
  const resp = await driveAuthFetch('/api/drive/status', { method: 'GET' });
  const data = (await resp.json().catch(() => ({}))) as DriveStatusApiResponse & { error?: string };
  if (!resp.ok) {
    const errMsg = data.error || `Drive status check failed (HTTP ${resp.status}).`;
    sessionState = { ...sessionState, lastError: errMsg };
    emitState();
    throw new Error(errMsg);
  }

  sessionState = {
    ...sessionState,
    hasActiveToken: true,
    connectedEmail: data.connectedEmail,
    displayName: data.displayName,
    matchesExpectedOwner: data.matchesExpectedOwner,
    rootFolderVerified: data.rootFolderVerified,
    rootFolderName: data.rootFolderName || 'SocialPulse AI',
    rootFolderMessage: data.rootFolderMessage,
    storageQuota: data.storageQuota,
    lastError: null,
  };
  emitState();

  // Persist non-secret connection & quota metadata if Super Admin is signed in
  try {
    const existingCfg = await getDriveConfig();
    await saveDriveConfig({
      ...existingCfg,
      connectedEmail: data.connectedEmail,
      rootFolderName: data.rootFolderName || existingCfg.rootFolderName || 'SocialPulse AI',
      rootFolderVerified: data.rootFolderVerified,
      status: 'connected',
      lastVerifiedAt: new Date().toISOString(),
      lastQuotaBytes: data.storageQuota?.usageBytes || 0,
      lastQuotaLimitBytes: data.storageQuota?.limitBytes || 0,
      updatedByEmail: actorEmail || existingCfg.updatedByEmail,
    });
  } catch {
    // Non-blocking if non-Super-Admin reads status
  }

  return data;
}

export async function disconnectGoogleDriveOAuth(actorEmail?: string): Promise<void> {
  clearDriveSession();
  try {
    const existingCfg = await getDriveConfig();
    await saveDriveConfig({
      ...existingCfg,
      status: 'disconnected',
      updatedByEmail: actorEmail || existingCfg.updatedByEmail,
    });
  } catch {
    // Non-blocking
  }
}

// ============================================================================
// GOOGLE PICKER API (NO DEVELOPER KEY, IFRAME-SAFE ORIGIN)
// ============================================================================

let gapiLoaderPromise: Promise<void> | null = null;

function loadGooglePickerApi(): Promise<void> {
  if (gapiLoaderPromise) return gapiLoaderPromise;
  gapiLoaderPromise = new Promise((resolve, reject) => {
    const win = window as unknown as {
      gapi?: { load: (lib: string, cb: () => void) => void };
      google?: { picker?: unknown };
    };
    if (win.google?.picker) {
      resolve();
      return;
    }
    const existingScript = document.querySelector<HTMLScriptElement>(
      'script[src="https://apis.google.com/js/api.js"]',
    );
    const onScriptReady = () => {
      const g = (window as unknown as { gapi?: { load: (lib: string, opts: unknown) => void } })
        .gapi;
      if (!g) {
        reject(new Error('Google API script loaded without gapi namespace.'));
        return;
      }
      g.load('picker', {
        callback: () => resolve(),
        onerror: () => reject(new Error('Failed to load Google Picker library.')),
      });
    };

    if (existingScript) {
      if (win.gapi) {
        onScriptReady();
      } else {
        existingScript.addEventListener('load', onScriptReady, { once: true });
      }
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://apis.google.com/js/api.js';
    script.async = true;
    script.defer = true;
    script.onload = onScriptReady;
    script.onerror = () => {
      gapiLoaderPromise = null;
      reject(new Error('Failed to load https://apis.google.com/js/api.js'));
    };
    document.head.appendChild(script);
  });
  return gapiLoaderPromise;
}

/**
 * Opens Google Picker configured for folder selection (drive.file authorization grant).
 * Follows AI Studio Workspace Integration rules: NO developer key + ancestorOrigins origin.
 */
export async function openDriveRootFolderPicker(): Promise<{ id: string; name: string } | null> {
  const accessToken = getInMemoryDriveToken();
  if (!accessToken) {
    throw new Error('Connect Google Drive first before opening the folder picker.');
  }

  await loadGooglePickerApi();

  const googlePicker = (
    window as unknown as {
      google?: {
        picker?: {
          DocsView: new (viewId: string) => {
            setSelectFolderEnabled: (v: boolean) => unknown;
            setIncludeFolders: (v: boolean) => unknown;
            setMimeTypes: (m: string) => unknown;
          };
          ViewId: { FOLDERS: string };
          PickerBuilder: new () => {
            addView: (v: unknown) => unknown;
            setAppId?: (appId: string) => unknown;
            setOAuthToken: (t: string) => unknown;
            setOrigin: (o: string) => unknown;
            setTitle: (t: string) => unknown;
            setCallback: (cb: (data: Record<string, unknown>) => void) => unknown;
            build: () => { setVisible: (v: boolean) => void };
          };
          Action: { PICKED: string; CANCEL: string };
          Response: { ACTION: string; DOCUMENTS: string };
          Document: { ID: string; NAME: string };
        };
      };
    }
  ).google?.picker;

  if (!googlePicker) {
    throw new Error('Google Picker failed to initialize.');
  }

  return new Promise((resolve) => {
    const view = new googlePicker.DocsView(googlePicker.ViewId.FOLDERS);
    view.setSelectFolderEnabled(true);
    view.setIncludeFolders(true);
    view.setMimeTypes('application/vnd.google-apps.folder');

    const loc = window.location as Location & { ancestorOrigins?: DOMStringList };
    const pickerOrigin =
      loc.ancestorOrigins && loc.ancestorOrigins.length > 0
        ? loc.ancestorOrigins[loc.ancestorOrigins.length - 1]
        : window.location.origin;

    const builder = new googlePicker.PickerBuilder();
    builder.addView(view);
    if (firebaseConfig.messagingSenderId && typeof builder.setAppId === 'function') {
      builder.setAppId(firebaseConfig.messagingSenderId);
    }
    builder.setOAuthToken(accessToken);
    builder.setOrigin(pickerOrigin);
    builder.setTitle('Select the "SocialPulse AI" Root Folder');
    builder.setCallback((data: Record<string, unknown>) => {
      const action = data[googlePicker.Response.ACTION];
      if (action === googlePicker.Action.PICKED) {
        const docs = data[googlePicker.Response.DOCUMENTS] as Array<Record<string, unknown>> | undefined;
        const picked = docs?.[0];
        if (picked) {
          resolve({
            id: String(picked[googlePicker.Document.ID] || ''),
            name: String(picked[googlePicker.Document.NAME] || 'SocialPulse AI'),
          });
          return;
        }
      }
      if (action === googlePicker.Action.CANCEL) {
        resolve(null);
      }
    });

    const picker = builder.build();
    picker.setVisible(true);
  });
}

/**
 * Verifies the exact configured root folder ID (`19fkoToJKbSAEB9iwunmE9WNnAcXVvdmZ`)
 * and creates/reuses System + Clients folder tree on Google Drive, persisting IDs in Firestore.
 */
export async function verifyDriveRootAndSystemFolders(
  folderId?: string,
  actorEmail?: string,
): Promise<DriveConfigDoc> {
  const existing = await getDriveConfig();
  const resp = await driveAuthFetch('/api/drive/verify-root', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      folderId: folderId || ORBIT_HAUS_ORG.driveRootFolderId,
      existingSystemFolders: {
        systemFolderId: existing.systemFolderId,
        migrationLogsFolderId: existing.migrationLogsFolderId,
        auditExportsFolderId: existing.auditExportsFolderId,
        backupsFolderId: existing.backupsFolderId,
        clientsFolderId: existing.clientsFolderId,
      },
    }),
  });

  const data = (await resp.json().catch(() => ({}))) as {
    verified?: boolean;
    error?: string;
    connectedEmail?: string;
    matchesExpectedOwner?: boolean;
    storageQuota?: DriveQuotaInfo;
    folders?: {
      rootFolderId: string;
      rootFolderName: string;
      systemFolderId: string;
      migrationLogsFolderId: string;
      auditExportsFolderId: string;
      backupsFolderId: string;
      clientsFolderId: string;
    };
  };

  if (!resp.ok || !data.verified || !data.folders) {
    throw new Error(data.error || 'Failed to verify SocialPulse AI root folder.');
  }

  const saved = await saveDriveConfig({
    organizationId: ORBIT_HAUS_ORG.id,
    expectedOwnerEmail: ORBIT_HAUS_ORG.driveOwnerEmail,
    connectedEmail: data.connectedEmail || sessionState.connectedEmail || '',
    rootFolderId: data.folders.rootFolderId,
    rootFolderUrl: ORBIT_HAUS_ORG.driveRootFolderUrl,
    rootFolderName: data.folders.rootFolderName,
    rootFolderVerified: true,
    systemFolderId: data.folders.systemFolderId,
    migrationLogsFolderId: data.folders.migrationLogsFolderId,
    auditExportsFolderId: data.folders.auditExportsFolderId,
    backupsFolderId: data.folders.backupsFolderId,
    clientsFolderId: data.folders.clientsFolderId,
    status: 'connected',
    lastVerifiedAt: new Date().toISOString(),
    lastQuotaBytes: data.storageQuota?.usageBytes || 0,
    lastQuotaLimitBytes: data.storageQuota?.limitBytes || 0,
    updatedByEmail: actorEmail || existing.updatedByEmail,
  });

  sessionState = {
    ...sessionState,
    rootFolderVerified: true,
    rootFolderName: data.folders.rootFolderName,
    rootFolderMessage: undefined,
    connectedEmail: data.connectedEmail || sessionState.connectedEmail,
    matchesExpectedOwner: data.matchesExpectedOwner ?? sessionState.matchesExpectedOwner,
    storageQuota: data.storageQuota || sessionState.storageQuota,
    lastError: null,
  };
  emitState();

  return saved;
}

// ============================================================================
// AUTHENTICATED PRIVATE FILE DELIVERY HELPERS (ZERO PUBLIC DRIVE LINKS)
// ============================================================================

export async function fetchAuthenticatedDriveBlob(
  businessId: string,
  driveFileId: string,
  download = false,
): Promise<{ blob: Blob; contentType: string; fileName: string }> {
  const qs = new URLSearchParams({ businessId });
  if (download) qs.set('download', '1');
  const resp = await driveAuthFetch(
    `/api/drive/file/${encodeURIComponent(driveFileId)}?${qs.toString()}`,
    { method: 'GET' },
  );
  if (!resp.ok) {
    const errJson = (await resp.json().catch(() => ({}))) as { error?: string };
    throw new Error(errJson.error || `Unable to load private Drive file (HTTP ${resp.status}).`);
  }
  const blob = await resp.blob();
  const contentType = resp.headers.get('content-type') || blob.type || 'application/octet-stream';
  const disposition = resp.headers.get('content-disposition') || '';
  const match = /filename="([^"]+)"/.exec(disposition);
  const fileName = match?.[1] || `asset-${driveFileId}`;
  return { blob, contentType, fileName };
}

export async function downloadAuthenticatedDriveFile(
  businessId: string,
  driveFileId: string,
  fallbackFileName?: string,
): Promise<void> {
  const { blob, fileName } = await fetchAuthenticatedDriveBlob(businessId, driveFileId, true);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fallbackFileName || fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export async function listDriveFolderFilesViaApi(
  folderId: string,
): Promise<
  Array<{
    id: string;
    name: string;
    mimeType: string;
    size: number;
    modifiedTime?: string;
    createdTime?: string;
  }>
> {
  const resp = await driveAuthFetch(`/api/drive/folder/${encodeURIComponent(folderId)}/files`, {
    method: 'GET',
  });
  const data = (await resp.json().catch(() => ({}))) as {
    files?: Array<{
      id: string;
      name: string;
      mimeType: string;
      size: number;
      modifiedTime?: string;
      createdTime?: string;
    }>;
    error?: string;
  };
  if (!resp.ok) {
    throw new Error(data.error || 'Failed to list Google Drive folder files.');
  }
  return data.files || [];
}

export function formatBytes(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val >= 10 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

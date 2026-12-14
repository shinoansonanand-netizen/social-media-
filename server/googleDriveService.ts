import crypto from 'node:crypto';
import { ORBIT_HAUS_DRIVE_CONFIG } from './googleDriveAuth.ts';

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER_MIME = 'application/vnd.google-apps.folder';

export const CLIENT_SUBFOLDER_KEYS = {
  brandAssets: 'Brand Assets',
  brandGuidelines: 'Brand Guidelines',
  products: 'Products',
  services: 'Services',
  generatedImages: 'Generated Images',
  carousels: 'Carousels',
  stories: 'Stories',
  videos: 'Videos',
  audio: 'Audio',
  subtitles: 'Subtitles',
  campaigns: 'Campaigns',
  reports: 'Reports',
  exports: 'Exports',
} as const;

export type ClientSubfolderKey = keyof typeof CLIENT_SUBFOLDER_KEYS;

export interface SystemFolderMap {
  rootFolderId: string;
  rootFolderName: string;
  systemFolderId: string;
  migrationLogsFolderId: string;
  auditExportsFolderId: string;
  backupsFolderId: string;
  clientsFolderId: string;
}

export interface ClientFolderMap {
  businessId: string;
  clientRootFolderId: string;
  brandAssets: string;
  brandGuidelines: string;
  products: string;
  services: string;
  generatedImages: string;
  carousels: string;
  stories: string;
  videos: string;
  audio: string;
  subtitles: string;
  campaigns: string;
  reports: string;
  exports: string;
}

export interface DriveFileMetadata {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  md5Checksum?: string;
  parents?: string[];
  trashed?: boolean;
  createdTime?: string;
  modifiedTime?: string;
  appProperties?: Record<string, string>;
}

const DRIVE_ID_RE = /^[a-zA-Z0-9_\-]{6,128}$/;

export function isValidDriveId(id: string): boolean {
  return typeof id === 'string' && DRIVE_ID_RE.test(id.trim());
}

function escapeDriveQueryLiteral(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

async function sleep(ms: number) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function driveFetchWithRetry(
  url: string,
  init: RequestInit,
  maxAttempts = 3,
): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const resp = await fetch(url, init);
      if (resp.status === 401) {
        const err = new Error('Google Drive access token expired. Please reconnect Google Drive.');
        (err as Error & { code?: string; statusCode?: number }).code = 'DRIVE_REAUTH_REQUIRED';
        (err as Error & { statusCode?: number }).statusCode = 401;
        throw err;
      }
      if ((resp.status === 429 || resp.status >= 500) && attempt < maxAttempts) {
        await sleep(300 * Math.pow(2, attempt - 1));
        continue;
      }
      return resp;
    } catch (err) {
      lastError = err;
      if ((err as { code?: string })?.code === 'DRIVE_REAUTH_REQUIRED' || attempt >= maxAttempts) {
        throw err;
      }
      await sleep(300 * Math.pow(2, attempt - 1));
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Google Drive request failed.');
}

export async function getDriveFileMetadata(
  accessToken: string,
  fileId: string,
): Promise<DriveFileMetadata | null> {
  if (!isValidDriveId(fileId)) return null;
  const resp = await driveFetchWithRetry(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?fields=id,name,mimeType,size,md5Checksum,parents,trashed,createdTime,modifiedTime,appProperties`,
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
    },
  );
  if (resp.status === 404) return null;
  if (!resp.ok) {
    const text = await resp.text().catch(() => '');
    throw new Error(`Drive metadata lookup failed (${resp.status}): ${text.slice(0, 180)}`);
  }
  const raw = (await resp.json()) as Record<string, unknown>;
  return {
    id: String(raw['id'] || fileId),
    name: String(raw['name'] || ''),
    mimeType: String(raw['mimeType'] || ''),
    size: Number(raw['size'] || 0),
    md5Checksum: typeof raw['md5Checksum'] === 'string' ? raw['md5Checksum'] : undefined,
    parents: Array.isArray(raw['parents']) ? (raw['parents'] as string[]) : undefined,
    trashed: Boolean(raw['trashed']),
    createdTime: typeof raw['createdTime'] === 'string' ? raw['createdTime'] : undefined,
    modifiedTime: typeof raw['modifiedTime'] === 'string' ? raw['modifiedTime'] : undefined,
    appProperties:
      raw['appProperties'] && typeof raw['appProperties'] === 'object'
        ? (raw['appProperties'] as Record<string, string>)
        : undefined,
  };
}

export async function verifyRootFolder(
  accessToken: string,
  folderId: string,
): Promise<{ verified: boolean; folderName?: string; reason?: string }> {
  if (folderId.trim() !== ORBIT_HAUS_DRIVE_CONFIG.rootFolderId) {
    return {
      verified: false,
      reason: `Selected folder ID (${folderId}) does not match the configured SocialPulse AI root folder (${ORBIT_HAUS_DRIVE_CONFIG.rootFolderId}).`,
    };
  }
  const meta = await getDriveFileMetadata(accessToken, folderId);
  if (!meta) {
    return {
      verified: false,
      reason:
        'Configured root folder was not accessible with the current drive.file authorization. Select the SocialPulse AI folder using Google Picker to grant access.',
    };
  }
  if (meta.trashed) {
    return { verified: false, reason: 'The SocialPulse AI root folder is currently in Trash.' };
  }
  if (meta.mimeType !== FOLDER_MIME) {
    return { verified: false, reason: 'Selected item is not a Google Drive folder.' };
  }
  return { verified: true, folderName: meta.name || 'SocialPulse AI' };
}

export async function findOrCreateFolder(
  accessToken: string,
  folderName: string,
  parentFolderId: string,
  existingFolderId?: string,
  appProperties?: Record<string, string>,
): Promise<string> {
  // 1. Reuse existing known folder ID if still valid & non-trashed
  if (existingFolderId && isValidDriveId(existingFolderId)) {
    const existing = await getDriveFileMetadata(accessToken, existingFolderId);
    if (existing && !existing.trashed && existing.mimeType === FOLDER_MIME) {
      return existing.id;
    }
  }

  // 2. Search within parent folder to prevent duplicates across reconnects
  const q = [
    `name = '${escapeDriveQueryLiteral(folderName)}'`,
    `'${escapeDriveQueryLiteral(parentFolderId)}' in parents`,
    `mimeType = '${FOLDER_MIME}'`,
    `trashed = false`,
  ].join(' and ');

  const searchResp = await driveFetchWithRetry(
    `${DRIVE_API_BASE}/files?q=${encodeURIComponent(q)}&fields=files(id,name)&pageSize=5`,
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
    },
  );
  if (searchResp.ok) {
    const searchJson = (await searchResp.json()) as { files?: Array<{ id: string }> };
    if (searchJson.files && searchJson.files.length > 0 && searchJson.files[0]?.id) {
      return searchJson.files[0].id;
    }
  }

  // 3. Create new private folder inside parent (never shared publicly)
  const createResp = await driveFetchWithRetry(`${DRIVE_API_BASE}/files?fields=id,name`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name: folderName,
      mimeType: FOLDER_MIME,
      parents: [parentFolderId],
      ...(appProperties ? { appProperties } : {}),
    }),
  });
  if (!createResp.ok) {
    const errText = await createResp.text().catch(() => '');
    if (
      (createResp.status === 403 || createResp.status === 404) &&
      parentFolderId === ORBIT_HAUS_DRIVE_CONFIG.rootFolderId
    ) {
      throw new Error(
        `Google Drive denied creating "${folderName}" inside the configured root folder (${parentFolderId}) under the drive.file scope (HTTP ${createResp.status}). Click "Select Root Folder (Google Picker)" and pick the "SocialPulse AI" folder once to grant write access.`,
      );
    }
    throw new Error(`Failed to create Drive folder "${folderName}" (${createResp.status}): ${errText.slice(0, 180)}`);
  }
  const created = (await createResp.json()) as { id: string };
  return created.id;
}

export async function ensureSystemFolderStructure(
  accessToken: string,
  existing?: Partial<SystemFolderMap>,
): Promise<SystemFolderMap> {
  const rootId = ORBIT_HAUS_DRIVE_CONFIG.rootFolderId;
  const rootCheck = await verifyRootFolder(accessToken, rootId);
  if (!rootCheck.verified) {
    throw new Error(rootCheck.reason || 'Root folder verification failed.');
  }

  const systemFolderId = await findOrCreateFolder(
    accessToken,
    'System',
    rootId,
    existing?.systemFolderId,
    { orbitHausScope: 'system' },
  );
  const clientsFolderId = await findOrCreateFolder(
    accessToken,
    'Clients',
    rootId,
    existing?.clientsFolderId,
    { orbitHausScope: 'clients' },
  );

  const [migrationLogsFolderId, auditExportsFolderId, backupsFolderId] = await Promise.all([
    findOrCreateFolder(accessToken, 'Migration Logs', systemFolderId, existing?.migrationLogsFolderId),
    findOrCreateFolder(accessToken, 'Audit Exports', systemFolderId, existing?.auditExportsFolderId),
    findOrCreateFolder(accessToken, 'Backups', systemFolderId, existing?.backupsFolderId),
  ]);

  return {
    rootFolderId: rootId,
    rootFolderName: rootCheck.folderName || 'SocialPulse AI',
    systemFolderId,
    migrationLogsFolderId,
    auditExportsFolderId,
    backupsFolderId,
    clientsFolderId,
  };
}

export async function ensureClientFolderTree(
  accessToken: string,
  clientsFolderId: string,
  businessId: string,
  existing?: Partial<ClientFolderMap>,
): Promise<ClientFolderMap> {
  const clientRootFolderId = await findOrCreateFolder(
    accessToken,
    businessId,
    clientsFolderId,
    existing?.clientRootFolderId,
    { orbitHausBusinessId: businessId },
  );

  const entries = Object.entries(CLIENT_SUBFOLDER_KEYS) as Array<[ClientSubfolderKey, string]>;
  const resolvedPairs = await Promise.all(
    entries.map(async ([key, label]) => {
      const id = await findOrCreateFolder(
        accessToken,
        label,
        clientRootFolderId,
        existing?.[key],
        { orbitHausBusinessId: businessId, orbitHausSubfolder: key },
      );
      return [key, id] as const;
    }),
  );

  const result: Record<string, string> = {
    businessId,
    clientRootFolderId,
  };
  for (const [k, id] of resolvedPairs) {
    result[k] = id;
  }
  return result as unknown as ClientFolderMap;
}

export async function findDuplicateByChecksum(
  accessToken: string,
  folderId: string,
  sha256: string,
): Promise<DriveFileMetadata | null> {
  if (!sha256) return null;
  const q = [
    `'${escapeDriveQueryLiteral(folderId)}' in parents`,
    `appProperties has { key='orbitSha256' and value='${escapeDriveQueryLiteral(sha256)}' }`,
    `trashed = false`,
  ].join(' and ');

  const resp = await driveFetchWithRetry(
    `${DRIVE_API_BASE}/files?q=${encodeURIComponent(q)}&fields=files(id,name,mimeType,size,md5Checksum,parents,createdTime,modifiedTime,appProperties)&pageSize=1`,
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
    },
  );
  if (!resp.ok) return null;
  const json = (await resp.json()) as { files?: Array<Record<string, unknown>> };
  const first = json.files?.[0];
  if (!first?.['id']) return null;
  return {
    id: String(first['id']),
    name: String(first['name'] || ''),
    mimeType: String(first['mimeType'] || ''),
    size: Number(first['size'] || 0),
    md5Checksum: typeof first['md5Checksum'] === 'string' ? first['md5Checksum'] : undefined,
    parents: Array.isArray(first['parents']) ? (first['parents'] as string[]) : undefined,
    createdTime: typeof first['createdTime'] === 'string' ? first['createdTime'] : undefined,
    modifiedTime: typeof first['modifiedTime'] === 'string' ? first['modifiedTime'] : undefined,
  };
}

export async function uploadBufferToDrive(params: {
  accessToken: string;
  folderId: string;
  fileName: string;
  mimeType: string;
  buffer: Buffer;
  businessId: string;
  sha256?: string;
  assetType?: string;
  deduplicateByChecksum?: boolean;
}): Promise<{ file: DriveFileMetadata; deduplicated: boolean }> {
  const {
    accessToken,
    folderId,
    fileName,
    mimeType,
    buffer,
    businessId,
    sha256,
    assetType,
    deduplicateByChecksum = true,
  } = params;

  if (deduplicateByChecksum && sha256) {
    const existing = await findDuplicateByChecksum(accessToken, folderId, sha256);
    if (existing) {
      return { file: existing, deduplicated: true };
    }
  }

  const appProperties: Record<string, string> = {
    orbitOrgId: ORBIT_HAUS_DRIVE_CONFIG.organizationId,
    orbitBusinessId: businessId,
    ...(assetType ? { orbitAssetType: assetType.slice(0, 60) } : {}),
    ...(sha256 ? { orbitSha256: sha256 } : {}),
  };

  // Use resumable upload protocol for files > 4 MB
  if (buffer.length > 4 * 1024 * 1024) {
    const sessionUri = await initiateResumableUploadSession({
      accessToken,
      folderId,
      fileName,
      mimeType,
      totalSize: buffer.length,
      appProperties,
    });
    const uploaded = await uploadChunksToResumableSession(sessionUri, buffer, mimeType);
    return { file: uploaded, deduplicated: false };
  }

  // Standard multipart upload for <= 4 MB files
  const boundary = `orbit_haus_${crypto.randomBytes(12).toString('hex')}`;
  const metadataPart = JSON.stringify({
    name: fileName,
    parents: [folderId],
    appProperties,
  });

  const prefix = Buffer.from(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadataPart}\r\n--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`,
    'utf8',
  );
  const suffix = Buffer.from(`\r\n--${boundary}--`, 'utf8');
  const body = Buffer.concat([prefix, buffer, suffix]);

  const resp = await driveFetchWithRetry(
    `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id,name,mimeType,size,md5Checksum,parents,createdTime,modifiedTime,appProperties`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
        'Content-Length': String(body.length),
      },
      body,
    },
  );

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`Drive upload failed (${resp.status}): ${errText.slice(0, 220)}`);
  }

  const raw = (await resp.json()) as Record<string, unknown>;
  return {
    file: {
      id: String(raw['id']),
      name: String(raw['name'] || fileName),
      mimeType: String(raw['mimeType'] || mimeType),
      size: Number(raw['size'] || buffer.length),
      md5Checksum: typeof raw['md5Checksum'] === 'string' ? raw['md5Checksum'] : undefined,
      parents: Array.isArray(raw['parents']) ? (raw['parents'] as string[]) : [folderId],
      createdTime: typeof raw['createdTime'] === 'string' ? raw['createdTime'] : undefined,
      modifiedTime: typeof raw['modifiedTime'] === 'string' ? raw['modifiedTime'] : undefined,
    },
    deduplicated: false,
  };
}

export async function initiateResumableUploadSession(params: {
  accessToken: string;
  folderId: string;
  fileName: string;
  mimeType: string;
  totalSize: number;
  appProperties?: Record<string, string>;
}): Promise<string> {
  const resp = await driveFetchWithRetry(
    `${DRIVE_UPLOAD_BASE}/files?uploadType=resumable&fields=id,name,mimeType,size,md5Checksum,parents,createdTime,modifiedTime`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': params.mimeType,
        'X-Upload-Content-Length': String(params.totalSize),
      },
      body: JSON.stringify({
        name: params.fileName,
        parents: [params.folderId],
        ...(params.appProperties ? { appProperties: params.appProperties } : {}),
      }),
    },
  );
  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`Failed to initiate resumable Drive upload (${resp.status}): ${errText.slice(0, 200)}`);
  }
  const location = resp.headers.get('location');
  if (!location) {
    throw new Error('Google Drive did not return a resumable upload session URI.');
  }
  return location;
}

export async function uploadChunksToResumableSession(
  sessionUri: string,
  buffer: Buffer,
  mimeType: string,
  chunkSizeBytes = 2 * 1024 * 1024, // multiple of 256 KiB required by Drive API
): Promise<DriveFileMetadata> {
  const total = buffer.length;
  let offset = 0;

  while (offset < total) {
    const end = Math.min(offset + chunkSizeBytes, total);
    const chunk = buffer.subarray(offset, end);
    const resp = await driveFetchWithRetry(sessionUri, {
      method: 'PUT',
      headers: {
        'Content-Type': mimeType,
        'Content-Length': String(chunk.length),
        'Content-Range': `bytes ${offset}-${end - 1}/${total}`,
      },
      body: new Uint8Array(chunk),
    });

    if (resp.status === 308) {
      const rangeHeader = resp.headers.get('range');
      if (rangeHeader) {
        const m = /bytes=0-(\d+)/.exec(rangeHeader);
        offset = m ? Number(m[1]) + 1 : end;
      } else {
        offset = end;
      }
      continue;
    }

    if (resp.ok) {
      const raw = (await resp.json()) as Record<string, unknown>;
      return {
        id: String(raw['id']),
        name: String(raw['name'] || ''),
        mimeType: String(raw['mimeType'] || mimeType),
        size: Number(raw['size'] || total),
        md5Checksum: typeof raw['md5Checksum'] === 'string' ? raw['md5Checksum'] : undefined,
        parents: Array.isArray(raw['parents']) ? (raw['parents'] as string[]) : undefined,
        createdTime: typeof raw['createdTime'] === 'string' ? raw['createdTime'] : undefined,
        modifiedTime: typeof raw['modifiedTime'] === 'string' ? raw['modifiedTime'] : undefined,
      };
    }

    const errText = await resp.text().catch(() => '');
    throw new Error(`Resumable Drive upload chunk failed (${resp.status}): ${errText.slice(0, 200)}`);
  }

  throw new Error('Resumable Drive upload ended without completion metadata.');
}

export async function uploadSingleResumableChunk(params: {
  sessionUri: string;
  chunk: Buffer;
  offset: number;
  totalSize: number;
  mimeType: string;
}): Promise<{ complete: boolean; nextOffset?: number; file?: DriveFileMetadata }> {
  // Validate sessionUri strictly targets Google Drive upload host (SSRF protection)
  let parsed: URL;
  try {
    parsed = new URL(params.sessionUri);
  } catch {
    throw new Error('Invalid resumable upload session URI.');
  }
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'www.googleapis.com' || !parsed.pathname.startsWith('/upload/drive/v3/')) {
    throw new Error('Resumable upload URI must target official Google Drive upload endpoint.');
  }

  const end = params.offset + params.chunk.length;
  const resp = await driveFetchWithRetry(params.sessionUri, {
    method: 'PUT',
    headers: {
      'Content-Type': params.mimeType,
      'Content-Length': String(params.chunk.length),
      'Content-Range': `bytes ${params.offset}-${end - 1}/${params.totalSize}`,
    },
    body: new Uint8Array(params.chunk),
  });

  if (resp.status === 308) {
    const rangeHeader = resp.headers.get('range');
    const m = rangeHeader ? /bytes=0-(\d+)/.exec(rangeHeader) : null;
    return { complete: false, nextOffset: m ? Number(m[1]) + 1 : end };
  }

  if (resp.ok) {
    const raw = (await resp.json()) as Record<string, unknown>;
    return {
      complete: true,
      file: {
        id: String(raw['id']),
        name: String(raw['name'] || ''),
        mimeType: String(raw['mimeType'] || params.mimeType),
        size: Number(raw['size'] || params.totalSize),
        md5Checksum: typeof raw['md5Checksum'] === 'string' ? raw['md5Checksum'] : undefined,
        parents: Array.isArray(raw['parents']) ? (raw['parents'] as string[]) : undefined,
        createdTime: typeof raw['createdTime'] === 'string' ? raw['createdTime'] : undefined,
        modifiedTime: typeof raw['modifiedTime'] === 'string' ? raw['modifiedTime'] : undefined,
      },
    };
  }

  const errText = await resp.text().catch(() => '');
  throw new Error(`Resumable upload chunk failed (${resp.status}): ${errText.slice(0, 200)}`);
}

export async function listDriveFolderFiles(
  accessToken: string,
  folderId: string,
  pageSize = 50,
): Promise<DriveFileMetadata[]> {
  if (!isValidDriveId(folderId)) return [];
  const q = `'${escapeDriveQueryLiteral(folderId)}' in parents and trashed = false`;
  const resp = await driveFetchWithRetry(
    `${DRIVE_API_BASE}/files?q=${encodeURIComponent(q)}&fields=files(id,name,mimeType,size,md5Checksum,parents,createdTime,modifiedTime,appProperties)&orderBy=modifiedTime desc&pageSize=${Math.min(100, Math.max(1, pageSize))}`,
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
    },
  );
  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`Failed to list Drive folder (${resp.status}): ${errText.slice(0, 180)}`);
  }
  const json = (await resp.json()) as { files?: Array<Record<string, unknown>> };
  return (json.files || []).map((f) => ({
    id: String(f['id'] || ''),
    name: String(f['name'] || ''),
    mimeType: String(f['mimeType'] || ''),
    size: Number(f['size'] || 0),
    md5Checksum: typeof f['md5Checksum'] === 'string' ? f['md5Checksum'] : undefined,
    parents: Array.isArray(f['parents']) ? (f['parents'] as string[]) : undefined,
    createdTime: typeof f['createdTime'] === 'string' ? f['createdTime'] : undefined,
    modifiedTime: typeof f['modifiedTime'] === 'string' ? f['modifiedTime'] : undefined,
    appProperties:
      f['appProperties'] && typeof f['appProperties'] === 'object'
        ? (f['appProperties'] as Record<string, string>)
        : undefined,
  }));
}

export async function fetchDriveFileContent(
  accessToken: string,
  fileId: string,
  rangeHeader?: string,
): Promise<Response> {
  if (!isValidDriveId(fileId)) {
    throw new Error('Invalid Drive file ID.');
  }
  const headers: Record<string, string> = {
    Authorization: `Bearer ${accessToken}`,
  };
  if (rangeHeader && /^bytes=\d*-\d*$/.test(rangeHeader.trim())) {
    headers['Range'] = rangeHeader.trim();
  }
  return driveFetchWithRetry(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?alt=media`,
    { headers },
  );
}

export async function deleteDriveFile(accessToken: string, fileId: string): Promise<void> {
  if (!isValidDriveId(fileId)) {
    throw new Error('Invalid Drive file ID.');
  }
  const resp = await driveFetchWithRetry(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}`,
    {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  );
  if (!resp.ok && resp.status !== 404) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`Failed to delete Drive file (${resp.status}): ${errText.slice(0, 180)}`);
  }
}

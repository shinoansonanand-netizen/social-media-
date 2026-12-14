import {
  getClientDriveFolders,
  getDriveConfig,
  saveClientDriveFolders,
  saveDriveConfig,
} from './firestoreService';
import { driveAuthFetch } from './googleDriveService';
import type { ClientAssetType, ClientDriveFolderMap } from '../types';

export type DriveSubfolderCategory =
  | 'brandAssets'
  | 'brandGuidelines'
  | 'products'
  | 'services'
  | 'generatedImages'
  | 'carousels'
  | 'stories'
  | 'videos'
  | 'audio'
  | 'subtitles'
  | 'campaigns'
  | 'reports'
  | 'exports';

const sessionFolderCache = new Map<string, ClientDriveFolderMap>();

export function mapClientAssetTypeToSubfolder(assetType: ClientAssetType): DriveSubfolderCategory {
  switch (assetType) {
    case 'brand_guideline':
      return 'brandGuidelines';
    case 'product_photo':
      return 'products';
    case 'service_photo':
      return 'services';
    case 'business_video':
      return 'videos';
    case 'logo':
    case 'reference_image':
    case 'marketing_material':
    default:
      return 'brandAssets';
  }
}

export function clearClientFolderCache(businessId?: string) {
  if (businessId) {
    sessionFolderCache.delete(businessId);
  } else {
    sessionFolderCache.clear();
  }
}

/**
 * Ensures the isolated Google Drive folder hierarchy exists for a specific client project:
 * SocialPulse AI/Clients/{businessId}/{13 subfolders}
 * Prevents duplicate folders by checking session cache -> Firestore -> Drive query before creating.
 */
export async function ensureClientDriveFolderMap(
  businessId: string,
  ownerId: string,
  forceRefresh = false,
): Promise<ClientDriveFolderMap> {
  if (!forceRefresh) {
    const cached = sessionFolderCache.get(businessId);
    if (cached) return cached;
  }

  const storedMap = await getClientDriveFolders(businessId);
  if (storedMap && !forceRefresh) {
    sessionFolderCache.set(businessId, storedMap);
    return storedMap;
  }

  const driveCfg = await getDriveConfig();
  const resp = await driveAuthFetch('/api/drive/ensure-client-folders', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      businessId,
      clientsFolderId: driveCfg.clientsFolderId,
      existingMap: storedMap
        ? {
            clientRootFolderId: storedMap.clientRootFolderId,
            brandAssets: storedMap.brandAssets,
            brandGuidelines: storedMap.brandGuidelines,
            products: storedMap.products,
            services: storedMap.services,
            generatedImages: storedMap.generatedImages,
            carousels: storedMap.carousels,
            stories: storedMap.stories,
            videos: storedMap.videos,
            audio: storedMap.audio,
            subtitles: storedMap.subtitles,
            campaigns: storedMap.campaigns,
            reports: storedMap.reports,
            exports: storedMap.exports,
          }
        : undefined,
    }),
  });

  const data = (await resp.json().catch(() => ({}))) as {
    clientsFolderId?: string;
    folderMap?: Omit<ClientDriveFolderMap, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>;
    error?: string;
  };

  if (!resp.ok || !data.folderMap) {
    throw new Error(data.error || 'Failed to initialize client Google Drive folders.');
  }

  // Persist clientsFolderId on driveConfig if missing (best effort, Super Admin only)
  if (data.clientsFolderId && !driveCfg.clientsFolderId) {
    saveDriveConfig({
      ...driveCfg,
      clientsFolderId: data.clientsFolderId,
      rootFolderVerified: true,
      status: 'connected',
    }).catch(() => {});
  }

  const saved = await saveClientDriveFolders(businessId, {
    ...data.folderMap,
    ownerId,
  });

  sessionFolderCache.set(businessId, saved);
  return saved;
}

export async function resolveClientSubfolderId(
  businessId: string,
  ownerId: string,
  category: DriveSubfolderCategory,
): Promise<string> {
  const map = await ensureClientDriveFolderMap(businessId, ownerId);
  return map[category];
}

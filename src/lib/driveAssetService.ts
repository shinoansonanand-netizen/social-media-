import JSZip from 'jszip';
import { authFetch } from './firebase';
import {
  listClientAssets,
  listGeneratedPosts,
  saveMigrationJob,
  updateBusinessWorkspace,
  updateClientAsset,
  updateGeneratedPost,
} from './firestoreService';
import { driveAuthFetch } from './googleDriveService';
import {
  ensureClientDriveFolderMap,
  mapClientAssetTypeToSubfolder,
  resolveClientSubfolderId,
  type DriveSubfolderCategory,
} from './driveFolderService';
import {
  ORBIT_HAUS_ORG,
  type AssetMigrationStatus,
  type Business,
  type ClientAssetType,
  type DriveMigrationJob,
} from '../types';

export interface DriveUploadResult {
  driveFileId: string;
  driveFolderId: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  sha256?: string;
  deduplicated?: boolean;
  extractedText?: string;
  extractionMeta?: {
    characterCount: number;
    pageCount?: number;
    method: string;
    truncated: boolean;
  };
}

export interface DocumentExtractionApiResponse {
  fileName: string;
  mimeType: string;
  fileSize: number;
  sha256?: string;
  extractedText: string;
  characterCount: number;
  pageCount?: number;
  method: 'unpdf' | 'mammoth' | 'utf8_text' | 'unsupported';
  truncated: boolean;
}

const DIRECT_UPLOAD_THRESHOLD_BYTES = 3.5 * 1024 * 1024; // 3.5 MB -> chunked resumable above this
const RESUMABLE_CHUNK_BYTES = 2 * 1024 * 1024; // 2 MB (exact multiple of 256 KiB required by Google Drive)

export async function blobToBase64(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

export function dataUrlToBlob(dataUrl: string): { blob: Blob; mimeType: string; extension: string } {
  const match = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(dataUrl.trim());
  if (!match) {
    throw new Error('Invalid base64 data URL format.');
  }
  const mimeType = (match[1] || 'application/octet-stream').toLowerCase();
  const isBase64 = Boolean(match[2]);
  const rawPayload = match[3] || '';
  let bytes: Uint8Array;
  if (isBase64) {
    const bin = atob(rawPayload);
    bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
  } else {
    bytes = new TextEncoder().encode(decodeURIComponent(rawPayload));
  }

  const extMap: Record<string, string> = {
    'image/png': '.png',
    'image/jpeg': '.jpg',
    'image/webp': '.webp',
    'application/pdf': '.pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
    'text/plain': '.txt',
    'video/webm': '.webm',
    'video/mp4': '.mp4',
    'audio/wav': '.wav',
  };
  const extension = extMap[mimeType] || '.png';
  const arrayBuffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  return { blob: new Blob([arrayBuffer], { type: mimeType }), mimeType, extension };
}

/**
 * Extracts real readable text from PDF (unpdf), DOCX (mammoth), or TXT/SRT/VTT via backend API.
 * Works regardless of whether Google Drive is currently connected.
 */
export async function extractDocumentTextViaServer(
  businessId: string,
  file: File | Blob,
  fileName: string,
  mimeType?: string,
): Promise<DocumentExtractionApiResponse> {
  const contentBase64 = await blobToBase64(file);
  const resp = await authFetch('/api/documents/extract', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      businessId,
      fileName,
      mimeType: mimeType || file.type || 'application/octet-stream',
      contentBase64,
    }),
  });
  const data = (await resp.json().catch(() => ({}))) as DocumentExtractionApiResponse & {
    error?: string;
  };
  if (!resp.ok) {
    throw new Error(data.error || `Document text extraction failed (HTTP ${resp.status}).`);
  }
  return data;
}

/**
 * Uploads any validated Blob/File into the client's isolated Google Drive subfolder.
 * Automatically uses chunked resumable upload with progress & retry for files > 3.5 MB.
 */
export async function uploadBlobToClientDrive(params: {
  businessId: string;
  ownerId: string;
  subfolder: DriveSubfolderCategory;
  blob: Blob;
  fileName: string;
  mimeType?: string;
  assetType?: string;
  extractText?: boolean;
  deduplicateByChecksum?: boolean;
  onProgress?: (percent: number) => void;
}): Promise<DriveUploadResult> {
  const {
    businessId,
    ownerId,
    subfolder,
    blob,
    fileName,
    assetType,
    extractText = false,
    deduplicateByChecksum = true,
    onProgress,
  } = params;
  const mimeType = params.mimeType || blob.type || 'application/octet-stream';
  const folderId = await resolveClientSubfolderId(businessId, ownerId, subfolder);

  if (blob.size <= DIRECT_UPLOAD_THRESHOLD_BYTES) {
    onProgress?.(20);
    const contentBase64 = await blobToBase64(blob);
    onProgress?.(55);
    const resp = await driveAuthFetch('/api/drive/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        businessId,
        folderId,
        fileName,
        mimeType,
        assetType,
        contentBase64,
        extractText,
        deduplicateByChecksum,
      }),
    });
    const data = (await resp.json().catch(() => ({}))) as {
      file?: { id: string; name: string; mimeType: string; size: number };
      deduplicated?: boolean;
      sha256?: string;
      canonicalMime?: string;
      sanitizedFileName?: string;
      fileSize?: number;
      extractedText?: string;
      extractionMeta?: DriveUploadResult['extractionMeta'];
      error?: string;
    };
    if (!resp.ok || !data.file) {
      throw new Error(data.error || `Google Drive upload failed (HTTP ${resp.status}).`);
    }
    onProgress?.(100);
    return {
      driveFileId: data.file.id,
      driveFolderId: folderId,
      fileName: data.sanitizedFileName || data.file.name || fileName,
      mimeType: data.canonicalMime || data.file.mimeType || mimeType,
      fileSize: data.fileSize || data.file.size || blob.size,
      sha256: data.sha256,
      deduplicated: data.deduplicated,
      extractedText: data.extractedText,
      extractionMeta: data.extractionMeta,
    };
  }

  // Large file (> 3.5 MB): Chunked resumable upload with progress & per-chunk retry
  onProgress?.(5);
  const initResp = await driveAuthFetch('/api/drive/upload-resumable/init', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      businessId,
      folderId,
      fileName,
      mimeType,
      totalSize: blob.size,
      assetType,
    }),
  });
  const initData = (await initResp.json().catch(() => ({}))) as {
    sessionUri?: string;
    sanitizedFileName?: string;
    canonicalMime?: string;
    error?: string;
  };
  if (!initResp.ok || !initData.sessionUri) {
    throw new Error(initData.error || 'Failed to initiate resumable Google Drive upload.');
  }

  const sessionUri = initData.sessionUri;
  const canonicalMime = initData.canonicalMime || mimeType;
  const sanitizedFileName = initData.sanitizedFileName || fileName;
  const totalSize = blob.size;
  let offset = 0;

  while (offset < totalSize) {
    const end = Math.min(offset + RESUMABLE_CHUNK_BYTES, totalSize);
    const chunkBuf = await blob.slice(offset, end).arrayBuffer();

    let attempt = 0;
    let chunkResult: {
      complete?: boolean;
      nextOffset?: number;
      file?: { id: string; name: string; mimeType: string; size: number };
      error?: string;
    } | null = null;

    while (attempt < 3) {
      attempt += 1;
      const chunkResp = await driveAuthFetch(
        `/api/drive/upload-resumable/chunk?businessId=${encodeURIComponent(businessId)}`,
        {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/octet-stream',
            'X-Business-Id': businessId,
            'X-Upload-Session-Uri': sessionUri,
            'X-Upload-Offset': String(offset),
            'X-Upload-Total-Size': String(totalSize),
            'X-Upload-Mime-Type': canonicalMime,
            'X-Upload-File-Name': encodeURIComponent(sanitizedFileName),
          },
          body: chunkBuf,
        },
      );
      const parsed = (await chunkResp.json().catch(() => ({}))) as {
        complete?: boolean;
        nextOffset?: number;
        file?: { id: string; name: string; mimeType: string; size: number };
        error?: string;
      };
      if (chunkResp.ok) {
        chunkResult = parsed;
        break;
      }
      if (chunkResp.status === 428 || chunkResp.status === 400 || chunkResp.status === 403 || attempt >= 3) {
        throw new Error(parsed.error || `Resumable upload chunk failed (HTTP ${chunkResp.status}).`);
      }
      await new Promise((r) => setTimeout(r, 500 * attempt));
    }

    if (chunkResult?.complete && chunkResult.file) {
      onProgress?.(100);
      return {
        driveFileId: chunkResult.file.id,
        driveFolderId: folderId,
        fileName: sanitizedFileName,
        mimeType: canonicalMime,
        fileSize: chunkResult.file.size || totalSize,
      };
    }

    offset = typeof chunkResult?.nextOffset === 'number' ? chunkResult.nextOffset : end;
    onProgress?.(Math.min(98, Math.round((offset / totalSize) * 100)));
  }

  throw new Error('Resumable upload finished without receiving Google Drive file confirmation.');
}

/**
 * Uploads a carousel slide deck in exact order to `Carousels/` AND builds + uploads a ZIP archive to `Exports/`.
 */
export async function uploadCarouselSlidesAndZipToDrive(params: {
  businessId: string;
  ownerId: string;
  baseSlug: string;
  slides: Array<{ slideNumber: number; blob: Blob }>;
  onProgress?: (percent: number, label: string) => void;
}): Promise<{
  slideDriveFileIds: string[];
  zipDriveFileId: string;
  zipFileName: string;
  zipBlob: Blob;
}> {
  const { businessId, ownerId, baseSlug, slides, onProgress } = params;
  const ordered = [...slides].sort((a, b) => a.slideNumber - b.slideNumber);
  const zip = new JSZip();
  const slideDriveFileIds: string[] = [];

  for (let i = 0; i < ordered.length; i++) {
    const item = ordered[i];
    const padded = String(item.slideNumber).padStart(2, '0');
    const slideName = `${baseSlug}-slide-${padded}.png`;
    zip.file(slideName, item.blob);

    onProgress?.(
      Math.round(((i + 0.5) / (ordered.length + 1)) * 100),
      `Uploading slide ${i + 1} of ${ordered.length} to Google Drive...`,
    );
    const uploaded = await uploadBlobToClientDrive({
      businessId,
      ownerId,
      subfolder: 'carousels',
      blob: item.blob,
      fileName: slideName,
      mimeType: 'image/png',
      assetType: 'carousel_slide',
    });
    slideDriveFileIds.push(uploaded.driveFileId);
  }

  onProgress?.(90, 'Bundling Carousel ZIP archive and uploading to Exports/...');
  const zipBlob = await zip.generateAsync({ type: 'blob' });
  const zipFileName = `${baseSlug}-carousel-pack.zip`;
  const zipUploaded = await uploadBlobToClientDrive({
    businessId,
    ownerId,
    subfolder: 'exports',
    blob: zipBlob,
    fileName: zipFileName,
    mimeType: 'application/zip',
    assetType: 'carousel_zip',
  });

  onProgress?.(100, 'Carousel slides & ZIP archived to Google Drive.');
  return {
    slideDriveFileIds,
    zipDriveFileId: zipUploaded.driveFileId,
    zipFileName: zipUploaded.fileName,
    zipBlob,
  };
}

/**
 * Builds a client-side Carousel ZIP directly for immediate download even if Drive isn't connected.
 */
export async function buildCarouselZipBlob(
  baseSlug: string,
  slides: Array<{ slideNumber: number; blob: Blob }>,
): Promise<{ zipBlob: Blob; zipFileName: string }> {
  const ordered = [...slides].sort((a, b) => a.slideNumber - b.slideNumber);
  const zip = new JSZip();
  for (const item of ordered) {
    const padded = String(item.slideNumber).padStart(2, '0');
    zip.file(`${baseSlug}-slide-${padded}.png`, item.blob);
  }
  const zipBlob = await zip.generateAsync({ type: 'blob' });
  return { zipBlob, zipFileName: `${baseSlug}-carousel-pack.zip` };
}

/**
 * Uploads a rendered Video Studio bundle (WebM video + optional WAV voiceover + SRT subtitles)
 * to the client's isolated Videos/, Audio/, and Subtitles/ Drive folders.
 */
export async function uploadVideoBundleToDrive(params: {
  businessId: string;
  ownerId: string;
  baseSlug: string;
  videoBlob: Blob;
  voiceOverWavBlob?: Blob | null;
  subtitlesSrt?: string;
  onProgress?: (percent: number, stage: string) => void;
}): Promise<{
  videoDriveFileId: string;
  videoFileName: string;
  videoMimeType: string;
  videoFileSize: number;
  audioDriveFileId?: string;
  audioFileName?: string;
  subtitleDriveFileId?: string;
  subtitleFileName?: string;
}> {
  const { businessId, ownerId, baseSlug, videoBlob, voiceOverWavBlob, subtitlesSrt, onProgress } =
    params;

  onProgress?.(5, 'Uploading rendered video to Google Drive (Videos/)...');
  const videoRes = await uploadBlobToClientDrive({
    businessId,
    ownerId,
    subfolder: 'videos',
    blob: videoBlob,
    fileName: `${baseSlug}.webm`,
    mimeType: videoBlob.type?.includes('mp4') ? 'video/mp4' : 'video/webm',
    assetType: 'generated_video',
    onProgress: (p) => onProgress?.(Math.round(p * 0.75), `Uploading video (${p}%)...`),
  });

  let audioDriveFileId: string | undefined;
  let audioFileName: string | undefined;
  if (voiceOverWavBlob && voiceOverWavBlob.size > 0) {
    onProgress?.(82, 'Uploading AI voice-over track to Audio/...');
    const audioRes = await uploadBlobToClientDrive({
      businessId,
      ownerId,
      subfolder: 'audio',
      blob: voiceOverWavBlob,
      fileName: `${baseSlug}-voiceover.wav`,
      mimeType: 'audio/wav',
      assetType: 'generated_audio',
    });
    audioDriveFileId = audioRes.driveFileId;
    audioFileName = audioRes.fileName;
  }

  let subtitleDriveFileId: string | undefined;
  let subtitleFileName: string | undefined;
  if (subtitlesSrt && subtitlesSrt.trim().length > 0) {
    onProgress?.(92, 'Uploading SRT subtitles to Subtitles/...');
    const srtBlob = new Blob([subtitlesSrt], { type: 'application/x-subrip' });
    const srtRes = await uploadBlobToClientDrive({
      businessId,
      ownerId,
      subfolder: 'subtitles',
      blob: srtBlob,
      fileName: `${baseSlug}.srt`,
      mimeType: 'application/x-subrip',
      assetType: 'generated_subtitles',
    });
    subtitleDriveFileId = srtRes.driveFileId;
    subtitleFileName = srtRes.fileName;
  }

  onProgress?.(100, 'Video bundle stored securely in Google Drive.');
  return {
    videoDriveFileId: videoRes.driveFileId,
    videoFileName: videoRes.fileName,
    videoMimeType: videoRes.mimeType,
    videoFileSize: videoRes.fileSize,
    audioDriveFileId,
    audioFileName,
    subtitleDriveFileId,
    subtitleFileName,
  };
}

export async function verifyClientDriveFile(
  businessId: string,
  fileId: string,
): Promise<{ exists: boolean; file?: { id: string; name: string; size: number } }> {
  const resp = await driveAuthFetch('/api/drive/verify-file', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessId, fileId }),
  });
  const data = (await resp.json().catch(() => ({}))) as {
    exists?: boolean;
    file?: { id: string; name: string; size: number };
  };
  return { exists: Boolean(resp.ok && data.exists), file: data.file };
}

export async function deleteClientDriveFile(businessId: string, fileId: string): Promise<void> {
  const resp = await driveAuthFetch(
    `/api/drive/file/${encodeURIComponent(fileId)}?businessId=${encodeURIComponent(businessId)}`,
    { method: 'DELETE' },
  );
  if (!resp.ok) {
    const data = (await resp.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error || `Failed to delete file from Google Drive (HTTP ${resp.status}).`);
  }
}

// ============================================================================
// BASE64-TO-GOOGLE-DRIVE TWO-STAGE SAFE MIGRATION ENGINE
// ============================================================================

export type MigrationItemKind = 'business_logo' | 'client_asset' | 'generated_post';

export interface Base64MigrationCandidate {
  key: string;
  businessId: string;
  businessName: string;
  kind: MigrationItemKind;
  recordId: string;
  label: string;
  subfolder: DriveSubfolderCategory;
  assetType?: ClientAssetType | string;
  dataUrl: string;
  approximateBytes: number;
  existingDriveFileId?: string;
  migrationStatus: AssetMigrationStatus;
}

export interface MigrationScanReport {
  scannedClients: number;
  totalWithBase64: number;
  legacyPendingCount: number;
  migratedOrVerifiedWithLegacyCopyCount: number;
  alreadyCleanedCount: number;
  estimatedFirestoreBytes: number;
  candidates: Base64MigrationCandidate[];
}

export async function scanBase64AssetsAcrossClients(
  businesses: Business[],
): Promise<MigrationScanReport> {
  const candidates: Base64MigrationCandidate[] = [];
  let alreadyCleanedCount = 0;

  for (const biz of businesses) {
    // 1. Business logoDataUrl
    if (biz.logoDataUrl && biz.logoDataUrl.startsWith('data:')) {
      candidates.push({
        key: `${biz.id}:logo`,
        businessId: biz.id,
        businessName: biz.name,
        kind: 'business_logo',
        recordId: biz.id,
        label: `${biz.name} Brand Logo`,
        subfolder: 'brandAssets',
        assetType: 'logo',
        dataUrl: biz.logoDataUrl,
        approximateBytes: Math.round(biz.logoDataUrl.length * 0.75),
        existingDriveFileId: biz.logoDriveFileId,
        migrationStatus:
          biz.logoMigrationStatus || (biz.logoDriveFileId ? 'migrated' : 'legacy'),
      });
    } else if (biz.logoDriveFileId && biz.logoMigrationStatus === 'cleaned') {
      alreadyCleanedCount += 1;
    }

    // 2. ClientBrandAssets
    try {
      const assets = await listClientAssets(biz.id);
      for (const a of assets) {
        if (a.dataUrl && a.dataUrl.startsWith('data:')) {
          candidates.push({
            key: `${biz.id}:asset:${a.id}`,
            businessId: biz.id,
            businessName: biz.name,
            kind: 'client_asset',
            recordId: a.id,
            label: a.name || `Asset ${a.id}`,
            subfolder: mapClientAssetTypeToSubfolder(a.assetType),
            assetType: a.assetType,
            dataUrl: a.dataUrl,
            approximateBytes: Math.round(a.dataUrl.length * 0.75),
            existingDriveFileId: a.driveFileId,
            migrationStatus: a.migrationStatus || (a.driveFileId ? 'migrated' : 'legacy'),
          });
        } else if (a.driveFileId && a.migrationStatus === 'cleaned') {
          alreadyCleanedCount += 1;
        }
      }
    } catch {
      // Skip inaccessible client subcollections
    }

    // 3. GeneratedPosts customImageDataUrl
    try {
      const posts = await listGeneratedPosts(biz.id);
      for (const p of posts) {
        if (p.customImageDataUrl && p.customImageDataUrl.startsWith('data:')) {
          candidates.push({
            key: `${biz.id}:post:${p.id}`,
            businessId: biz.id,
            businessName: biz.name,
            kind: 'generated_post',
            recordId: p.id,
            label: p.title || `Post ${p.id}`,
            subfolder: p.contentType === 'story' ? 'stories' : 'generatedImages',
            assetType: p.contentType,
            dataUrl: p.customImageDataUrl,
            approximateBytes: Math.round(p.customImageDataUrl.length * 0.75),
            existingDriveFileId: p.renderedImageDriveFileId,
            migrationStatus:
              p.migrationStatus || (p.renderedImageDriveFileId ? 'migrated' : 'legacy'),
          });
        } else if (p.renderedImageDriveFileId && p.migrationStatus === 'cleaned') {
          alreadyCleanedCount += 1;
        }
      }
    } catch {
      // Skip inaccessible client subcollections
    }
  }

  const legacyPendingCount = candidates.filter(
    (c) => !c.existingDriveFileId || c.migrationStatus === 'legacy' || c.migrationStatus === 'failed',
  ).length;
  const migratedOrVerifiedWithLegacyCopyCount = candidates.filter(
    (c) => Boolean(c.existingDriveFileId) && (c.migrationStatus === 'migrated' || c.migrationStatus === 'verified'),
  ).length;
  const estimatedFirestoreBytes = candidates.reduce((s, c) => s + c.dataUrl.length, 0);

  return {
    scannedClients: businesses.length,
    totalWithBase64: candidates.length,
    legacyPendingCount,
    migratedOrVerifiedWithLegacyCopyCount,
    alreadyCleanedCount,
    estimatedFirestoreBytes,
    candidates,
  };
}

/**
 * STAGE 1 MIGRATION:
 * Decodes each legacy base64 asset, ensures client Drive folder tree, uploads with SHA-256 deduplication,
 * verifies the uploaded file exists on Google Drive, and writes Drive metadata to Firestore
 * WHILE PRESERVING the original base64 field until Stage 2 verified cleanup is explicitly confirmed.
 * Supports pause/resume via `shouldPause()` callback.
 */
export async function runBase64MigrationBatch(params: {
  candidates: Base64MigrationCandidate[];
  ownerId: string;
  actorEmail: string;
  resumeFromJob?: DriveMigrationJob | null;
  shouldPause: () => boolean;
  onJobUpdate: (job: DriveMigrationJob) => void;
}): Promise<DriveMigrationJob> {
  const { candidates, ownerId, actorEmail, resumeFromJob, shouldPause, onJobUpdate } = params;
  const jobId = resumeFromJob?.id || `mig_${Date.now()}`;
  const job: DriveMigrationJob = {
    id: jobId,
    organizationId: ORBIT_HAUS_ORG.id,
    status: 'running',
    totalCandidates: candidates.length,
    processedCount: resumeFromJob?.processedCount || 0,
    migratedCount: resumeFromJob?.migratedCount || 0,
    verifiedCount: resumeFromJob?.verifiedCount || 0,
    skippedCount: resumeFromJob?.skippedCount || 0,
    failedCount: resumeFromJob?.failedCount || 0,
    cleanedCount: resumeFromJob?.cleanedCount || 0,
    lastProcessedKey: resumeFromJob?.lastProcessedKey,
    startedByEmail: actorEmail,
    notes: 'Stage 1: Uploading & verifying assets in Google Drive (original base64 preserved).',
    errors: [...(resumeFromJob?.errors || [])],
    startedAt: resumeFromJob?.startedAt || new Date().toISOString(),
  };

  await saveMigrationJob(jobId, job);
  onJobUpdate({ ...job });

  // Resume from last processed key if resuming a paused job
  let startIndex = 0;
  if (resumeFromJob?.lastProcessedKey) {
    const idx = candidates.findIndex((c) => c.key === resumeFromJob.lastProcessedKey);
    if (idx >= 0) startIndex = idx + 1;
  }

  for (let i = startIndex; i < candidates.length; i++) {
    if (shouldPause()) {
      job.status = 'paused';
      job.notes = `Paused safely after ${job.processedCount} of ${job.totalCandidates} items. Click Resume to continue.`;
      await saveMigrationJob(jobId, job);
      onJobUpdate({ ...job });
      return job;
    }

    const item = candidates[i];
    try {
      // Skip items already verified in Google Drive (prevent duplicate uploads)
      if (item.existingDriveFileId && (item.migrationStatus === 'verified' || item.migrationStatus === 'migrated')) {
        const check = await verifyClientDriveFile(item.businessId, item.existingDriveFileId);
        if (check.exists) {
          if (item.migrationStatus !== 'verified') {
            if (item.kind === 'business_logo') {
              await updateBusinessWorkspace(item.businessId, { logoMigrationStatus: 'verified' });
            } else if (item.kind === 'client_asset') {
              await updateClientAsset(item.businessId, item.recordId, { migrationStatus: 'verified' });
            } else {
              await updateGeneratedPost(item.businessId, item.recordId, { migrationStatus: 'verified' });
            }
          }
          job.skippedCount += 1;
          job.verifiedCount += 1;
          job.processedCount += 1;
          job.lastProcessedKey = item.key;
          onJobUpdate({ ...job });
          continue;
        }
      }

      await ensureClientDriveFolderMap(item.businessId, ownerId);
      const { blob, mimeType, extension } = dataUrlToBlob(item.dataUrl);
      const safeLabel = item.label.replace(/[^a-zA-Z0-9_\-]+/g, '_').slice(0, 60) || 'asset';
      const fileName = `${safeLabel}_${item.recordId.slice(0, 8)}${extension}`;

      const uploaded = await uploadBlobToClientDrive({
        businessId: item.businessId,
        ownerId,
        subfolder: item.subfolder,
        blob,
        fileName,
        mimeType,
        assetType: String(item.assetType || item.kind),
        deduplicateByChecksum: true,
      });

      // Verify uploaded file is readable & belongs to this client before updating Firestore
      const verify = await verifyClientDriveFile(item.businessId, uploaded.driveFileId);
      if (!verify.exists) {
        throw new Error('Uploaded Drive file failed post-upload verification check.');
      }

      // Update Firestore metadata while preserving original base64 for zero-data-loss rollback!
      if (item.kind === 'business_logo') {
        await updateBusinessWorkspace(item.businessId, {
          logoDriveFileId: uploaded.driveFileId,
          logoDriveFileName: uploaded.fileName,
          logoDriveMimeType: uploaded.mimeType,
          logoMigrationStatus: 'verified',
        });
      } else if (item.kind === 'client_asset') {
        await updateClientAsset(item.businessId, item.recordId, {
          driveFileId: uploaded.driveFileId,
          driveFolderId: uploaded.driveFolderId,
          driveFileName: uploaded.fileName,
          fileSize: uploaded.fileSize,
          checksumSha256: uploaded.sha256,
          storageProvider: 'google_drive',
          migrationStatus: 'verified',
        });
      } else {
        await updateGeneratedPost(item.businessId, item.recordId, {
          renderedImageDriveFileId: uploaded.driveFileId,
          renderedImageFileName: uploaded.fileName,
          renderedImageSize: uploaded.fileSize,
          storageProvider: 'google_drive',
          migrationStatus: 'verified',
        });
      }

      job.migratedCount += 1;
      job.verifiedCount += 1;
      job.processedCount += 1;
      job.lastProcessedKey = item.key;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Migration error';
      job.failedCount += 1;
      job.processedCount += 1;
      job.lastProcessedKey = item.key;
      job.errors = [...(job.errors || []), `${item.businessName} / ${item.label}: ${msg}`].slice(-25);
    }

    await saveMigrationJob(jobId, job);
    onJobUpdate({ ...job });
  }

  job.status = job.failedCount > 0 && job.migratedCount === 0 ? 'failed' : 'completed';
  job.completedAt = new Date().toISOString();
  job.notes = `Completed Stage 1: ${job.migratedCount} migrated, ${job.verifiedCount} verified, ${job.skippedCount} skipped, ${job.failedCount} failed. Original base64 copies remain preserved until explicit cleanup.`;
  await saveMigrationJob(jobId, job);
  onJobUpdate({ ...job });
  return job;
}

/**
 * STAGE 2 OPTIONAL CLEANUP (ONLY after explicit Super Admin confirmation):
 * Re-verifies every Drive file immediately before clearing the legacy Firestore base64 string,
 * reducing Firestore document size without risking data loss.
 */
export async function cleanupVerifiedBase64Assets(params: {
  candidates: Base64MigrationCandidate[];
  actorEmail: string;
  onProgress?: (cleaned: number, total: number) => void;
}): Promise<{ cleanedCount: number; skippedUnverifiedCount: number; errors: string[] }> {
  const eligible = params.candidates.filter(
    (c) => Boolean(c.existingDriveFileId) && (c.migrationStatus === 'verified' || c.migrationStatus === 'migrated'),
  );
  let cleanedCount = 0;
  let skippedUnverifiedCount = 0;
  const errors: string[] = [];

  for (let i = 0; i < eligible.length; i++) {
    const item = eligible[i];
    try {
      const check = await verifyClientDriveFile(item.businessId, item.existingDriveFileId!);
      if (!check.exists) {
        skippedUnverifiedCount += 1;
        errors.push(`Skipped ${item.label}: Drive file ${item.existingDriveFileId} did not pass live verification.`);
        continue;
      }

      if (item.kind === 'business_logo') {
        await updateBusinessWorkspace(item.businessId, {
          logoDataUrl: '',
          logoMigrationStatus: 'cleaned',
        });
      } else if (item.kind === 'client_asset') {
        await updateClientAsset(item.businessId, item.recordId, {
          dataUrl: '',
          migrationStatus: 'cleaned',
        });
      } else {
        await updateGeneratedPost(item.businessId, item.recordId, {
          customImageDataUrl: '',
          migrationStatus: 'cleaned',
        });
      }
      cleanedCount += 1;
    } catch (err) {
      errors.push(`${item.label}: ${err instanceof Error ? err.message : 'Cleanup error'}`);
    }
    params.onProgress?.(cleanedCount, eligible.length);
  }

  const jobId = `cleanup_${Date.now()}`;
  await saveMigrationJob(jobId, {
    organizationId: ORBIT_HAUS_ORG.id,
    status: 'completed',
    totalCandidates: eligible.length,
    processedCount: eligible.length,
    migratedCount: 0,
    verifiedCount: cleanedCount,
    skippedCount: skippedUnverifiedCount,
    failedCount: errors.length,
    cleanedCount,
    startedByEmail: params.actorEmail,
    notes: `Stage 2 Verified Cleanup: cleared ${cleanedCount} verified legacy base64 fields after live Drive checks.`,
    errors: errors.slice(0, 25),
    startedAt: new Date().toISOString(),
    completedAt: new Date().toISOString(),
  });

  return { cleanedCount, skippedUnverifiedCount, errors };
}

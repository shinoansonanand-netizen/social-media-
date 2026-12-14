import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileText,
  HardDrive,
  ImagePlus,
  Loader2,
  Palette,
  RefreshCw,
  Save,
  Sparkles,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
import { AuthenticatedDriveImage } from '../components/AuthenticatedDriveImage';
import {
  deleteClientDriveFile,
  extractDocumentTextViaServer,
  uploadBlobToClientDrive,
} from '../lib/driveAssetService';
import { mapClientAssetTypeToSubfolder } from '../lib/driveFolderService';
import { authFetch } from '../lib/firebase';
import {
  createClientAsset,
  deleteClientAsset,
  saveClientBrandProfile,
  updateBusinessWorkspace,
} from '../lib/firestoreService';
import {
  downloadAuthenticatedDriveFile,
  formatBytes,
  subscribeDriveSession,
  type DriveSessionSnapshot,
} from '../lib/googleDriveService';
import { compressImageToDataUrl, readTextFileExcerpt } from '../lib/imageUploadUtils';
import type {
  AnalyticsSnapshot,
  Business,
  ClientAsset,
  ClientAssetType,
  ClientBrandProfile,
  SocialPost,
} from '../types';

const ASSET_TYPE_OPTIONS: { value: ClientAssetType; label: string }[] = [
  { value: 'logo', label: 'Business Logo' },
  { value: 'product_photo', label: 'Product Photo' },
  { value: 'service_photo', label: 'Service Photo' },
  { value: 'reference_image', label: 'Visual Reference Image' },
  { value: 'brand_guideline', label: 'Brand Guideline / PDF / Doc' },
  { value: 'marketing_material', label: 'Marketing Material / Flyer' },
  { value: 'business_video', label: 'Business Video Reference' },
];

const TYPOGRAPHY_OPTIONS = [
  'Modern Geometric Sans',
  'Editorial Luxury Serif',
  'Clean Minimal Grotesk',
  'Bold Contemporary Display',
  'Technical Monospace Accent',
];

const VISUAL_STYLE_OPTIONS = [
  'Clean Editorial & High-Contrast',
  'Warm Lifestyle & Authentic',
  'Bold Commercial & Promotional',
  'Luxury Minimalist & Monochrome',
  'Vibrant Energetic & Youthful',
  'Corporate Executive & Structured',
];

function isExtractableDocument(file: File): boolean {
  const lower = file.name.toLowerCase();
  const mime = (file.type || '').toLowerCase();
  return (
    mime === 'application/pdf' ||
    mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    mime.startsWith('text/') ||
    lower.endsWith('.pdf') ||
    lower.endsWith('.docx') ||
    lower.endsWith('.txt') ||
    lower.endsWith('.md') ||
    lower.endsWith('.srt') ||
    lower.endsWith('.vtt')
  );
}

interface BrandProfileViewProps {
  business: Business;
  ownerId: string;
  brandProfile: ClientBrandProfile | null;
  assets: ClientAsset[];
  posts: SocialPost[];
  snapshots: AnalyticsSnapshot[];
  onBusinessUpdated: (patch: Partial<Business>) => void;
  onBrandProfileSaved: (profile: ClientBrandProfile) => void;
  onAssetAdded: (asset: ClientAsset) => void;
  onAssetDeleted: (assetId: string) => void;
}

export function BrandProfileView({
  business,
  ownerId,
  brandProfile,
  assets,
  posts,
  snapshots,
  onBusinessUpdated,
  onBrandProfileSaved,
  onAssetAdded,
  onAssetDeleted,
}: BrandProfileViewProps) {
  const [primaryColor, setPrimaryColor] = useState(business.primaryColor || '#6D28D9');
  const [secondaryColor, setSecondaryColor] = useState(business.secondaryColor || '#0F172A');
  const [typographyPreference, setTypographyPreference] = useState(
    business.typographyPreference || 'Modern Geometric Sans',
  );
  const [visualStyle, setVisualStyle] = useState(
    business.visualStyle || 'Clean Editorial & High-Contrast',
  );
  const [brandTone, setBrandTone] = useState(
    business.brandTone || 'Clear, insightful, and trustworthy',
  );
  const [brandGuidelinesNotes, setBrandGuidelinesNotes] = useState(
    business.brandGuidelinesNotes || '',
  );
  const [logoDataUrl, setLogoDataUrl] = useState(business.logoDataUrl || '');

  const [driveSession, setDriveSession] = useState<DriveSessionSnapshot | null>(null);
  const [savingBrand, setSavingBrand] = useState(false);
  const [brandSavedMsg, setBrandSavedMsg] = useState<string | null>(null);

  const [assetType, setAssetType] = useState<ClientAssetType>('product_photo');
  const [assetName, setAssetName] = useState('');
  const [assetNotes, setAssetNotes] = useState('');
  const [uploadingAsset, setUploadingAsset] = useState(false);
  const [uploadProgressPct, setUploadProgressPct] = useState<number>(0);
  const [uploadStatusText, setUploadStatusText] = useState<string>('');
  const [deletingAssetId, setDeletingAssetId] = useState<string | null>(null);
  const [assetPendingDelete, setAssetPendingDelete] = useState<ClientAsset | null>(null);
  const [deleteAlsoFromDrive, setDeleteAlsoFromDrive] = useState(true);
  const [downloadingAssetId, setDownloadingAssetId] = useState<string | null>(null);

  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => subscribeDriveSession(setDriveSession), []);

  useEffect(() => {
    setPrimaryColor(business.primaryColor || '#6D28D9');
    setSecondaryColor(business.secondaryColor || '#0F172A');
    setTypographyPreference(business.typographyPreference || 'Modern Geometric Sans');
    setVisualStyle(business.visualStyle || 'Clean Editorial & High-Contrast');
    setBrandTone(business.brandTone || 'Clear, insightful, and trustworthy');
    setBrandGuidelinesNotes(business.brandGuidelinesNotes || '');
    setLogoDataUrl(business.logoDataUrl || '');
  }, [business]);

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setBrandSavedMsg(null);
    try {
      const compressed = await compressImageToDataUrl(file, {
        maxDimension: 420,
        maxBytes: 155_000,
        quality: 0.85,
      });
      setLogoDataUrl(compressed.dataUrl);

      const patch: Partial<Business> = { logoDataUrl: compressed.dataUrl };

      if (driveSession?.hasActiveToken) {
        try {
          const uploaded = await uploadBlobToClientDrive({
            businessId: business.id,
            ownerId,
            subfolder: 'brandAssets',
            blob: file,
            fileName: `logo-${file.name}`,
            mimeType: file.type || 'image/png',
            assetType: 'logo',
          });
          patch.logoDriveFileId = uploaded.driveFileId;
          patch.logoDriveFileName = uploaded.fileName;
          patch.logoDriveMimeType = uploaded.mimeType;
          patch.logoMigrationStatus = 'verified';
        } catch (driveErr) {
          console.warn('Logo Drive upload skipped, using local preview:', driveErr);
        }
      }

      await updateBusinessWorkspace(business.id, patch);
      onBusinessUpdated(patch);
      setBrandSavedMsg(
        patch.logoDriveFileId
          ? 'Logo stored privately in Google Drive (BrandAssets/) and applied to client brand system.'
          : 'Logo uploaded and applied to client brand system (connect Google Drive in Admin Console for permanent Drive storage).',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to upload logo.');
    }
  };

  const handleSaveBrandIdentity = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingBrand(true);
    setError(null);
    setBrandSavedMsg(null);
    try {
      const patch: Partial<Business> = {
        primaryColor,
        secondaryColor,
        typographyPreference,
        visualStyle,
        brandTone,
        brandGuidelinesNotes,
        logoDataUrl,
      };
      await updateBusinessWorkspace(business.id, patch);
      onBusinessUpdated(patch);
      setBrandSavedMsg('Brand identity saved to client workspace.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save brand identity.');
    } finally {
      setSavingBrand(false);
    }
  };

  const handleAssetUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingAsset(true);
    setUploadProgressPct(10);
    setUploadStatusText('Validating file...');
    setError(null);
    setBrandSavedMsg(null);
    try {
      let dataUrl = '';
      let notes = assetNotes.trim();
      let extractedText = '';
      let driveFileId: string | undefined;
      let driveFolderId: string | undefined;
      let driveFileName: string | undefined;
      let checksumSha256: string | undefined;
      let storageProvider: 'google_drive' | 'legacy_base64' = 'legacy_base64';
      let migrationStatus: 'legacy' | 'verified' = 'legacy';
      const mimeType = file.type || 'application/octet-stream';

      // 1. Real server-side PDF / DOCX / TXT text extraction (works even if Drive is disconnected)
      if (isExtractableDocument(file)) {
        setUploadProgressPct(25);
        setUploadStatusText('Extracting document text (PDF / DOCX / TXT)...');
        try {
          const extracted = await extractDocumentTextViaServer(
            business.id,
            file,
            file.name,
            mimeType,
          );
          if (extracted.extractedText) {
            extractedText = extracted.extractedText;
            const summaryTag = `${extracted.characterCount.toLocaleString()} chars extracted via ${extracted.method}${extracted.pageCount ? ` (${extracted.pageCount} pages)` : ''}`;
            notes = [notes, summaryTag].filter(Boolean).join(' — ').slice(0, 600);
          }
        } catch (extractErr) {
          if (mimeType.startsWith('text/') || file.name.endsWith('.md') || file.name.endsWith('.txt')) {
            const excerpt = await readTextFileExcerpt(file, 1200);
            extractedText = excerpt;
            notes = [notes, excerpt.slice(0, 450)].filter(Boolean).join(' — ').slice(0, 600);
          } else {
            throw extractErr;
          }
        }
      }

      // 2. Upload full original asset to isolated client Google Drive folder when connected
      if (driveSession?.hasActiveToken) {
        setUploadProgressPct(45);
        setUploadStatusText('Uploading to private Google Drive folder...');
        const subfolder = mapClientAssetTypeToSubfolder(assetType);
        const uploaded = await uploadBlobToClientDrive({
          businessId: business.id,
          ownerId,
          subfolder,
          blob: file,
          fileName: file.name,
          mimeType,
          assetType,
          extractText: false,
          onProgress: (pct) => {
            setUploadProgressPct(45 + Math.round(pct * 0.45));
            setUploadStatusText(`Uploading to Google Drive (${pct}%)...`);
          },
        });
        driveFileId = uploaded.driveFileId;
        driveFolderId = uploaded.driveFolderId;
        driveFileName = uploaded.fileName;
        checksumSha256 = uploaded.sha256;
        storageProvider = 'google_drive';
        migrationStatus = 'verified';
      }

      // 3. Create lightweight compressed preview for canvas compositing (or legacy fallback when Drive offline)
      if (mimeType.startsWith('image/')) {
        setUploadProgressPct(92);
        setUploadStatusText('Generating canvas preview...');
        const compressed = await compressImageToDataUrl(file, {
          maxDimension: driveFileId ? 640 : 960,
          maxBytes: driveFileId ? 140_000 : 260_000,
          quality: driveFileId ? 0.75 : 0.8,
        });
        dataUrl = compressed.dataUrl;
      } else if (!notes) {
        notes = `Uploaded file: ${file.name} (${formatBytes(file.size)})`;
      }

      const created = await createClientAsset(business.id, {
        name: (assetName.trim() || file.name).slice(0, 160),
        assetType,
        mimeType,
        dataUrl,
        notes,
        extractedText: extractedText || undefined,
        driveFileId,
        driveFolderId,
        driveFileName,
        fileSize: file.size,
        checksumSha256,
        storageProvider,
        migrationStatus,
        ownerId,
      });

      onAssetAdded(created);
      if (assetType === 'logo' && (dataUrl || driveFileId)) {
        if (dataUrl) setLogoDataUrl(dataUrl);
        const logoPatch: Partial<Business> = {
          ...(dataUrl ? { logoDataUrl: dataUrl } : {}),
          ...(driveFileId
            ? {
                logoDriveFileId: driveFileId,
                logoDriveFileName: driveFileName || file.name,
                logoDriveMimeType: mimeType,
                logoMigrationStatus: 'verified' as const,
              }
            : {}),
        };
        await updateBusinessWorkspace(business.id, logoPatch);
        onBusinessUpdated(logoPatch);
      }
      setAssetName('');
      setAssetNotes('');
      setBrandSavedMsg(
        driveFileId
          ? `Saved "${created.name}" (${formatBytes(file.size)}) privately in Google Drive${extractedText ? ` with ${extractedText.length.toLocaleString()} chars extracted for AI Brand Learning.` : '.'}`
          : `Saved "${created.name}" to workspace${extractedText ? ` with ${extractedText.length.toLocaleString()} chars extracted for AI Brand Learning.` : ' (Drive offline — stored as legacy preview).'}`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to upload client asset.');
    } finally {
      setUploadingAsset(false);
      setUploadProgressPct(0);
      setUploadStatusText('');
      e.target.value = '';
    }
  };

  const handleConfirmDeleteAsset = async () => {
    if (!assetPendingDelete) return;
    const target = assetPendingDelete;
    setDeletingAssetId(target.id);
    setError(null);
    try {
      if (deleteAlsoFromDrive && target.driveFileId && driveSession?.hasActiveToken) {
        await deleteClientDriveFile(business.id, target.driveFileId);
      }
      await deleteClientAsset(business.id, target.id);
      onAssetDeleted(target.id);
      setAssetPendingDelete(null);
      setBrandSavedMsg(
        deleteAlsoFromDrive && target.driveFileId && driveSession?.hasActiveToken
          ? `Deleted "${target.name}" from workspace and Google Drive.`
          : `Deleted "${target.name}" from workspace metadata.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove asset.');
    } finally {
      setDeletingAssetId(null);
    }
  };

  const handleDownloadAsset = async (asset: ClientAsset) => {
    if (!asset.driveFileId) return;
    setDownloadingAssetId(asset.id);
    setError(null);
    try {
      await downloadAuthenticatedDriveFile(
        business.id,
        asset.driveFileId,
        asset.driveFileName || asset.name,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to download private Drive file.');
    } finally {
      setDownloadingAssetId(null);
    }
  };

  const handleRunBrandAnalysis = async () => {
    setAnalyzing(true);
    setError(null);
    try {
      const totalReach = snapshots.reduce((s, x) => s + (x.reach || 0), 0);
      const totalEngagement = snapshots.reduce((s, x) => s + (x.engagement || 0), 0);
      const res = await authFetch('/api/ai/brand-analysis', {
        method: 'POST',
        body: JSON.stringify({
          businessId: business.id,
          business: {
            id: business.id,
            name: business.name,
            category: business.category,
            description: business.description,
            website: business.website,
            location: business.location,
            productsAndServices: business.productsAndServices,
            uniqueSellingPoints: business.uniqueSellingPoints,
            targetAudience: business.targetAudience,
            mainCompetitors: business.mainCompetitors,
            marketingObjectives: business.marketingObjectives,
            brandTone,
            primaryColor,
            secondaryColor,
            typographyPreference,
            visualStyle,
            brandGuidelinesNotes,
          },
          assets: assets.map((a) => ({
            name: a.name,
            assetType: a.assetType,
            notes: [a.notes, a.extractedText ? `Extracted Document Text: ${a.extractedText}` : '']
              .filter(Boolean)
              .join('\n')
              .slice(0, 3900),
          })),
          existingPostsSummary: posts.slice(0, 10).map((p) => ({
            platform: p.platform,
            title: p.title,
            format: p.format,
            engagementRate: p.engagementRate,
          })),
          analyticsSummary: {
            snapshotCount: snapshots.length,
            totalReach,
            totalEngagement,
            demoMode: business.demoMode,
          },
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'AI Brand Analysis failed');

      const saved = await saveClientBrandProfile(business.id, {
        brandSummary: json.brandSummary || '',
        brandPersonality: Array.isArray(json.brandPersonality) ? json.brandPersonality : [],
        positioningStatement: json.positioningStatement || '',
        audiencePersona: json.audiencePersona || '',
        coreOfferings: Array.isArray(json.coreOfferings) ? json.coreOfferings : [],
        messagingPillars: Array.isArray(json.messagingPillars) ? json.messagingPillars : [],
        visualDirectionRules: json.visualDirectionRules || '',
        contentThemes: Array.isArray(json.contentThemes) ? json.contentThemes : [],
        competitiveDifferentiators: Array.isArray(json.competitiveDifferentiators)
          ? json.competitiveDifferentiators
          : [],
        dosAndDonts: {
          dos: Array.isArray(json.dosAndDonts?.dos) ? json.dosAndDonts.dos : [],
          donts: Array.isArray(json.dosAndDonts?.donts) ? json.dosAndDonts.donts : [],
        },
        analyzedAssetCount: assets.length,
        analyzedAt: new Date().toISOString(),
        ownerId,
      });
      onBrandProfileSaved(saved);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to complete AI Brand Analysis.');
    } finally {
      setAnalyzing(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900 dark:text-white tracking-tight">
            Brand Identity & AI Brand Learning Engine
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Configure {business.name}&apos;s visual system, upload product &amp; brand assets, and
            train a persistent Brand Knowledge Profile used by the Content Factory and Video Studio.
          </p>
        </div>
        <button
          type="button"
          onClick={handleRunBrandAnalysis}
          disabled={analyzing}
          className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-violet-600 hover:bg-violet-700 rounded-lg transition-colors disabled:opacity-60 whitespace-nowrap shrink-0"
        >
          {analyzing ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <Sparkles className="w-4 h-4" />
          )}
          {analyzing
            ? 'Analyzing Brand Assets...'
            : brandProfile
              ? 'Refresh AI Brand Analysis'
              : 'Run AI Brand Analysis'}
        </button>
      </div>

      {error && (
        <div className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}
      {brandSavedMsg && (
        <div className="p-3.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300">
          {brandSavedMsg}
        </div>
      )}

      {/* Top Grid: Brand Identity Form + Client Asset Library */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Brand Identity Controls */}
        <form
          onSubmit={handleSaveBrandIdentity}
          className="xl:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Palette className="w-4 h-4 text-violet-600 dark:text-violet-400" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Brand Visual & Voice System
              </h3>
            </div>
            <button
              type="submit"
              disabled={savingBrand}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 dark:bg-violet-600 hover:bg-slate-800 dark:hover:bg-violet-700 rounded-lg disabled:opacity-60"
            >
              <Save className="w-3.5 h-3.5" />
              {savingBrand ? 'Saving...' : 'Save Identity'}
            </button>
          </div>

          {/* Logo Upload */}
          <div className="flex items-center gap-4 p-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            <div className="w-16 h-16 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 flex items-center justify-center overflow-hidden shrink-0">
              {business.logoDriveFileId || logoDataUrl ? (
                <AuthenticatedDriveImage
                  businessId={business.id}
                  driveFileId={business.logoDriveFileId}
                  fallbackDataUrl={logoDataUrl}
                  alt={`${business.name} logo`}
                  className="w-full h-full object-contain p-1"
                />
              ) : (
                <span className="text-lg font-bold text-slate-400">
                  {business.name.slice(0, 2).toUpperCase()}
                </span>
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <p className="text-xs font-semibold text-slate-900 dark:text-white">Business Logo</p>
                {business.logoDriveFileId && (
                  <span className="inline-flex items-center gap-1 text-[10px] font-medium text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-900 px-1.5 py-0.5 rounded">
                    <HardDrive className="w-2.5 h-2.5" />
                    Google Drive
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Automatically composited onto AI graphic designs and motion videos.
              </p>
              <label className="mt-2 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-violet-700 dark:text-violet-300 bg-violet-50 dark:bg-violet-950/50 hover:bg-violet-100 dark:hover:bg-violet-950 rounded-md cursor-pointer transition-colors">
                <Upload className="w-3.5 h-3.5" />
                Upload Logo (PNG / JPG)
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleLogoUpload}
                  className="sr-only"
                />
              </label>
            </div>
          </div>

          {/* Brand Colors */}
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Primary Brand Colour
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={primaryColor}
                  onChange={(e) => setPrimaryColor(e.target.value)}
                  className="w-10 h-10 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent cursor-pointer shrink-0"
                />
                <input
                  type="text"
                  value={primaryColor}
                  onChange={(e) => setPrimaryColor(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Secondary Brand Colour
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={secondaryColor}
                  onChange={(e) => setSecondaryColor(e.target.value)}
                  className="w-10 h-10 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent cursor-pointer shrink-0"
                />
                <input
                  type="text"
                  value={secondaryColor}
                  onChange={(e) => setSecondaryColor(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>
          </div>

          {/* Typography & Visual Style */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Typography Preference
              </label>
              <select
                value={typographyPreference}
                onChange={(e) => setTypographyPreference(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              >
                {TYPOGRAPHY_OPTIONS.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Visual Style Direction
              </label>
              <select
                value={visualStyle}
                onChange={(e) => setVisualStyle(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              >
                {VISUAL_STYLE_OPTIONS.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Brand Tone & Communication Guidelines
            </label>
            <input
              type="text"
              value={brandTone}
              onChange={(e) => setBrandTone(e.target.value)}
              placeholder="e.g., Confident, empathetic, jargon-free, results-driven"
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Brand Guidelines & Messaging Notes
            </label>
            <textarea
              rows={3}
              value={brandGuidelinesNotes}
              onChange={(e) => setBrandGuidelinesNotes(e.target.value)}
              placeholder="Paste key copy rules, compliance disclaimers, forbidden phrases, or seasonal campaign cues..."
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            />
          </div>
        </form>

        {/* Client Asset Library */}
        <div className="xl:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div className="flex items-center gap-2">
              <ImagePlus className="w-4 h-4 text-violet-600 dark:text-violet-400" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Client Media & Reference Asset Library
              </h3>
            </div>
            <div className="flex items-center gap-2">
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium border ${
                  driveSession?.hasActiveToken
                    ? 'text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900'
                    : 'text-slate-600 dark:text-slate-400 bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700'
                }`}
              >
                <HardDrive className="w-3 h-3" />
                {driveSession?.hasActiveToken ? 'Google Drive Active' : 'Drive Offline (Fallback)'}
              </span>
              <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {assets.length} uploaded
              </span>
            </div>
          </div>

          {/* Upload Form */}
          <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3 mb-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <select
                value={assetType}
                onChange={(e) => setAssetType(e.target.value as ClientAssetType)}
                className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
              >
                {ASSET_TYPE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={assetName}
                onChange={(e) => setAssetName(e.target.value)}
                placeholder="Asset label (optional)"
                className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
              />
            </div>
            <input
              type="text"
              value={assetNotes}
              onChange={(e) => setAssetNotes(e.target.value)}
              placeholder="Context for AI (e.g., Signature summer menu dish, hero SaaS dashboard shot)..."
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
            />
            <label className="w-full flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-violet-700 dark:text-violet-300 bg-white dark:bg-slate-900 border border-dashed border-violet-300 dark:border-violet-700 rounded-lg hover:bg-violet-50 dark:hover:bg-violet-950/30 cursor-pointer transition-colors">
              {uploadingAsset ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Upload className="w-4 h-4" />
              )}
              {uploadingAsset
                ? uploadStatusText || 'Uploading & Processing Asset...'
                : 'Select Photo, Brand PDF / DOCX / TXT, or Video File'}
              <input
                type="file"
                accept="image/*,.txt,.md,.pdf,.docx,.srt,.vtt,video/*"
                onChange={handleAssetUpload}
                disabled={uploadingAsset}
                className="sr-only"
              />
            </label>
            {uploadingAsset && uploadProgressPct > 0 && (
              <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-violet-600 transition-all duration-200"
                  style={{ width: `${uploadProgressPct}%` }}
                />
              </div>
            )}
          </div>

          {/* Asset Grid */}
          {assets.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center py-8 px-4 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
              <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                No client assets uploaded yet
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 max-w-xs">
                Upload product photos, reference shots, or PDF/DOCX brand guidelines so generated
                visuals and AI Brand Analysis use real client assets.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-[340px] overflow-y-auto pr-1">
              {assets.map((asset) => {
                const isImage = asset.mimeType?.startsWith('image/') || Boolean(asset.dataUrl);
                return (
                  <div
                    key={asset.id}
                    className="flex items-start gap-3 p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60"
                  >
                    {isImage ? (
                      <AuthenticatedDriveImage
                        businessId={business.id}
                        driveFileId={asset.driveFileId}
                        fallbackDataUrl={asset.dataUrl}
                        alt={asset.name}
                        className="w-14 h-14 rounded-md object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                      />
                    ) : (
                      <div className="w-14 h-14 rounded-md bg-slate-200 dark:bg-slate-800 flex flex-col items-center justify-center text-[10px] font-semibold text-slate-600 dark:text-slate-300 shrink-0 uppercase">
                        <FileText className="w-4 h-4 mb-0.5 text-violet-600 dark:text-violet-400" />
                        {asset.mimeType?.includes('pdf')
                          ? 'PDF'
                          : asset.mimeType?.includes('word')
                            ? 'DOCX'
                            : asset.assetType.slice(0, 4)}
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {asset.name}
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                        <span className="text-[11px] text-violet-600 dark:text-violet-400 capitalize">
                          {asset.assetType.replace(/_/g, ' ')}
                        </span>
                        {asset.fileSize ? (
                          <span className="text-[10px] text-slate-400 tabular-nums">
                            · {formatBytes(asset.fileSize)}
                          </span>
                        ) : null}
                      </div>
                      <div className="flex flex-wrap items-center gap-1 mt-1">
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${
                            asset.driveFileId
                              ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                              : 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300'
                          }`}
                        >
                          {asset.driveFileId ? 'Google Drive' : 'Legacy Base64'}
                        </span>
                        {asset.extractedText && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded font-medium bg-violet-50 dark:bg-violet-950/40 text-violet-700 dark:text-violet-300">
                            Text Extracted
                          </span>
                        )}
                      </div>
                      {asset.notes && (
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2 mt-1">
                          {asset.notes}
                        </p>
                      )}
                    </div>
                    <div className="flex flex-col gap-1 shrink-0">
                      {asset.driveFileId && driveSession?.hasActiveToken && (
                        <button
                          type="button"
                          onClick={() => handleDownloadAsset(asset)}
                          disabled={downloadingAssetId === asset.id}
                          title="Download private file from Google Drive"
                          className="p-1 text-slate-400 hover:text-violet-600 dark:hover:text-violet-400 transition-colors"
                        >
                          {downloadingAssetId === asset.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Download className="w-3.5 h-3.5" />
                          )}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setDeleteAlsoFromDrive(Boolean(asset.driveFileId));
                          setAssetPendingDelete(asset);
                        }}
                        disabled={deletingAssetId === asset.id}
                        title="Delete asset"
                        className="p-1 text-slate-400 hover:text-red-600 dark:hover:text-red-400 transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Mandatory Confirmation Dialog for Asset Deletion */}
      {assetPendingDelete && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-start gap-3">
              <div className="p-2 rounded-lg bg-red-50 dark:bg-red-950/50 text-red-600 dark:text-red-400 shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Confirm Asset Deletion
                </h4>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                  You are about to remove{' '}
                  <span className="font-semibold text-slate-900 dark:text-white">
                    {assetPendingDelete.name}
                  </span>{' '}
                  from {business.name}. This action cannot be undone.
                </p>
              </div>
            </div>

            {assetPendingDelete.driveFileId && (
              <label className="flex items-start gap-2 p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={deleteAlsoFromDrive}
                  onChange={(e) => setDeleteAlsoFromDrive(e.target.checked)}
                  disabled={!driveSession?.hasActiveToken}
                  className="mt-0.5 rounded border-slate-300 text-red-600 focus:ring-red-500"
                />
                <span>
                  Also permanently delete the stored file from Google Drive
                  {!driveSession?.hasActiveToken && (
                    <span className="block text-[11px] text-amber-600 dark:text-amber-400 mt-0.5">
                      Google Drive is currently disconnected; only the Firestore record will be
                      removed unless you reconnect Drive first.
                    </span>
                  )}
                </span>
              </label>
            )}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setAssetPendingDelete(null)}
                disabled={Boolean(deletingAssetId)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteAsset}
                disabled={Boolean(deletingAssetId)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg disabled:opacity-60"
              >
                {deletingAssetId ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" />
                )}
                Confirm Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Persistent Brand Knowledge Profile Output */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">
              Persistent Brand Knowledge Profile
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {brandProfile
                ? `Last trained ${new Date(brandProfile.analyzedAt).toLocaleString()} across ${brandProfile.analyzedAssetCount ?? assets.length} client assets. Automatically injected into Content Factory, Video Studio, Calendar, and AI Marketing Manager.`
                : 'Run AI Brand Analysis above to distill this client’s positioning, pillars, visual rules, and Do’s & Don’ts into persistent brand memory.'}
            </p>
          </div>
          {brandProfile && (
            <button
              type="button"
              onClick={handleRunBrandAnalysis}
              disabled={analyzing}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${analyzing ? 'animate-spin' : ''}`} />
              Re-Analyze
            </button>
          )}
        </div>

        {!brandProfile ? (
          <div className="py-10 text-center">
            <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
              No Brand Knowledge Profile generated yet for {business.name}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-lg mx-auto">
              Click &quot;Run AI Brand Analysis&quot; to analyze {business.name}&apos;s business
              profile, colors, tone, uploaded assets, and historical post signals.
            </p>
          </div>
        ) : (
          <div className="pt-5 space-y-6">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="space-y-2">
                <p className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                  Executive Brand Summary
                </p>
                <p className="text-sm text-slate-800 dark:text-slate-200 leading-relaxed">
                  {brandProfile.brandSummary}
                </p>
              </div>
              <div className="space-y-2">
                <p className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                  Positioning Statement
                </p>
                <p className="text-sm text-slate-800 dark:text-slate-200 leading-relaxed">
                  {brandProfile.positioningStatement}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6 pt-2 border-t border-slate-100 dark:border-slate-800">
              <div>
                <p className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-2">
                  Target Audience Persona
                </p>
                <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                  {brandProfile.audiencePersona}
                </p>
              </div>
              <div>
                <p className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-2">
                  Messaging Pillars
                </p>
                <ul className="space-y-1.5 text-xs text-slate-700 dark:text-slate-300">
                  {brandProfile.messagingPillars.map((p, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <span className="text-violet-600 dark:text-violet-400 font-bold">•</span>
                      <span>{p}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <p className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-2">
                  Visual Direction Rules
                </p>
                <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                  {brandProfile.visualDirectionRules}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6 pt-2 border-t border-slate-100 dark:border-slate-800">
              <div>
                <p className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-2">
                  Core Offerings & Themes
                </p>
                <div className="space-y-1 text-xs text-slate-700 dark:text-slate-300">
                  {brandProfile.contentThemes.slice(0, 6).map((t, idx) => (
                    <div key={idx}>• {t}</div>
                  ))}
                </div>
              </div>
              <div>
                <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 uppercase tracking-wider mb-2 flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Brand Do&apos;s
                </p>
                <ul className="space-y-1.5 text-xs text-slate-700 dark:text-slate-300">
                  {brandProfile.dosAndDonts.dos.map((d, idx) => (
                    <li key={idx}>• {d}</li>
                  ))}
                </ul>
              </div>
              <div>
                <p className="text-xs font-semibold text-red-600 dark:text-red-400 uppercase tracking-wider mb-2 flex items-center gap-1.5">
                  <XCircle className="w-3.5 h-3.5" />
                  Brand Don&apos;ts
                </p>
                <ul className="space-y-1.5 text-xs text-slate-700 dark:text-slate-300">
                  {brandProfile.dosAndDonts.donts.map((d, idx) => (
                    <li key={idx}>• {d}</li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

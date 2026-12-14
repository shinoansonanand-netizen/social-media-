import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  HardDrive,
  ImagePlus,
  Layers,
  Loader2,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  buildCarouselZipBlob,
  dataUrlToBlob,
  deleteClientDriveFile,
  uploadBlobToClientDrive,
  uploadCarouselSlidesAndZipToDrive,
} from '../lib/driveAssetService';
import { authFetch } from '../lib/firebase';
import {
  renderCarouselSlideToDataUrl,
  renderPostDesignToDataUrl,
} from '../lib/designRenderer';
import {
  createGeneratedPost,
  deleteGeneratedPost,
  updateGeneratedPost,
} from '../lib/firestoreService';
import {
  downloadAuthenticatedDriveFile,
  formatBytes,
  subscribeDriveSession,
  type DriveSessionSnapshot,
} from '../lib/googleDriveService';
import { compressImageToDataUrl, downloadBlob, downloadDataUrl } from '../lib/imageUploadUtils';
import {
  APPROVAL_STATUS_LABELS,
  DIMENSION_PRESETS,
  PLATFORM_META,
  type AutomationSettings,
  type Business,
  type ClientAsset,
  type ClientBrandProfile,
  type ContentCategory,
  type DesignLayoutTemplate,
  type DimensionPreset,
  type GeneratedPost,
  type MultiCaptionSet,
  type PostDesignSpec,
  type SocialPlatform,
} from '../types';

const SUBTYPES_BY_CATEGORY: Record<ContentCategory, string[]> = {
  static_post: [
    'Promotional Post',
    'Product Advertisement',
    'Educational Tip',
    'Festival / Seasonal Greeting',
    'Customer Testimonial',
    'Before & After Spotlight',
    'Limited-Time Offer Poster',
    'Event Announcement',
  ],
  carousel: [
    'Educational Carousel (5 Slides)',
    'Step-by-Step How-To Guide',
    'Product Feature Breakdown',
    'Myth vs Reality Carousel',
    'Customer Story Case Study',
  ],
  short_video: [
    'Reel / Short Cover & Script',
    'Product Teaser Hook Card',
    'Quick Tips Short Concept',
  ],
  story: [
    'Interactive Poll Story',
    'Q&A Sticker Story',
    'Flash Offer Countdown Story',
    'Quiz Engagement Story',
    'Swipe / Link CTA Story',
  ],
};

const CAPTION_VARIANTS: Array<{
  key: keyof Omit<MultiCaptionSet, 'platformAdapted'>;
  label: string;
}> = [
  { key: 'primary', label: 'Primary' },
  { key: 'alternative', label: 'Alternative' },
  { key: 'short', label: 'Short' },
  { key: 'long', label: 'Long' },
  { key: 'professional', label: 'Professional' },
  { key: 'promotional', label: 'Promotional' },
  { key: 'storytelling', label: 'Storytelling' },
];

const LANGUAGES = ['English', 'Spanish', 'French', 'German', 'Hindi', 'Arabic', 'Portuguese'];

interface ContentFactoryViewProps {
  business: Business;
  ownerId: string;
  brandProfile: ClientBrandProfile | null;
  assets: ClientAsset[];
  generatedPosts: GeneratedPost[];
  automationSettings: AutomationSettings;
  prefillTopic?: string;
  onPostCreated: (post: GeneratedPost) => void;
  onPostUpdated: (postId: string, patch: Partial<GeneratedPost>) => void;
  onPostDeleted: (postId: string) => void;
  onNavigateToApprovals?: () => void;
}

export function ContentFactoryView({
  business,
  ownerId,
  brandProfile,
  assets,
  generatedPosts,
  automationSettings,
  prefillTopic,
  onPostCreated,
  onPostUpdated,
  onPostDeleted,
  onNavigateToApprovals,
}: ContentFactoryViewProps) {
  const imageAssets = assets.filter((a) => Boolean(a.dataUrl));

  // Generator controls
  const [contentType, setContentType] = useState<ContentCategory>('static_post');
  const [subType, setSubType] = useState(SUBTYPES_BY_CATEGORY.static_post[0]);
  const [platform, setPlatform] = useState<SocialPlatform>('instagram');
  const [dimensionPreset, setDimensionPreset] = useState<DimensionPreset>('ig_square');
  const [objective, setObjective] = useState(
    business.marketingObjectives?.[0] || 'Increase engagement',
  );
  const [topic, setTopic] = useState(prefillTopic || '');
  const [language, setLanguage] = useState(automationSettings.defaultLanguage || 'English');
  const [specialNotes, setSpecialNotes] = useState('');
  const [selectedAssetId, setSelectedAssetId] = useState<string>('');

  // Working active post state
  const [activePost, setActivePost] = useState<Omit<GeneratedPost, 'id'> & { id?: string } | null>(
    null,
  );
  const [renderedPreviewUrl, setRenderedPreviewUrl] = useState<string>('');
  const [activeSlideIdx, setActiveSlideIdx] = useState(0);
  const [captionTab, setCaptionTab] = useState<
    keyof Omit<MultiCaptionSet, 'platformAdapted'> | `platform_${SocialPlatform}`
  >('primary');
  const [scheduleDate, setScheduleDate] = useState('');
  const [scheduleTime, setScheduleTime] = useState('10:00');

  const [driveSession, setDriveSession] = useState<DriveSessionSnapshot | null>(null);
  const [generating, setGenerating] = useState(false);
  const [regeneratingCaptions, setRegeneratingCaptions] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveStageText, setSaveStageText] = useState('');
  const [exportingZip, setExportingZip] = useState(false);
  const [postPendingDelete, setPostPendingDelete] = useState<GeneratedPost | null>(null);
  const [deletePostDriveFiles, setDeletePostDriveFiles] = useState(true);
  const [deletingPostId, setDeletingPostId] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => subscribeDriveSession(setDriveSession), []);

  useEffect(() => {
    if (prefillTopic) setTopic(prefillTopic);
  }, [prefillTopic]);

  useEffect(() => {
    setSubType(SUBTYPES_BY_CATEGORY[contentType][0]);
    if (contentType === 'story' || contentType === 'short_video') {
      setDimensionPreset('ig_story');
    } else if (platform === 'linkedin') {
      setDimensionPreset('linkedin_post');
    } else if (platform === 'facebook') {
      setDimensionPreset('fb_post');
    } else {
      setDimensionPreset('ig_square');
    }
  }, [contentType, platform]);

  // Re-render live Canvas graphic whenever designSpec, slide, dimension, or photo changes
  useEffect(() => {
    let cancelled = false;
    async function render() {
      if (!activePost) {
        setRenderedPreviewUrl('');
        return;
      }
      const chosenAssetPhoto =
        activePost.customImageDataUrl ||
        imageAssets.find((a) => a.id === activePost.designSpec.assetId)?.dataUrl ||
        imageAssets.find((a) => a.id === selectedAssetId)?.dataUrl;

      try {
        let dataUrl: string;
        if (
          activePost.contentType === 'carousel' &&
          activePost.carouselSlides &&
          activePost.carouselSlides.length > 0
        ) {
          const slide =
            activePost.carouselSlides[
              Math.min(activeSlideIdx, activePost.carouselSlides.length - 1)
            ];
          dataUrl = await renderCarouselSlideToDataUrl({
            business,
            baseSpec: activePost.designSpec,
            slide,
            totalSlides: activePost.carouselSlides.length,
            dimensionPreset: activePost.dimensionPreset,
            photoDataUrl: chosenAssetPhoto,
          });
        } else {
          dataUrl = await renderPostDesignToDataUrl({
            business,
            spec: activePost.designSpec,
            dimensionPreset: activePost.dimensionPreset,
            photoDataUrl: chosenAssetPhoto,
            storyInteractive:
              activePost.contentType === 'story' ? activePost.storyInteractive : undefined,
          });
        }
        if (!cancelled) setRenderedPreviewUrl(dataUrl);
      } catch (err) {
        console.warn('Design preview render warning:', err);
      }
    }
    void render();
    return () => {
      cancelled = true;
    };
  }, [activePost, activeSlideIdx, business, selectedAssetId, imageAssets.length]);

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!topic.trim()) {
      setError('Enter a topic, product, or campaign angle to generate.');
      return;
    }
    setGenerating(true);
    setError(null);
    setStatusMessage(null);
    try {
      const res = await authFetch('/api/ai/content-factory', {
        method: 'POST',
        body: JSON.stringify({
          businessId: business.id,
          business: {
            id: business.id,
            name: business.name,
            category: business.category,
            description: business.description,
            productsAndServices: business.productsAndServices,
            uniqueSellingPoints: business.uniqueSellingPoints,
            targetAudience: business.targetAudience,
            brandTone: business.brandTone,
            primaryColor: business.primaryColor,
            secondaryColor: business.secondaryColor,
            visualStyle: business.visualStyle,
          },
          brandProfile,
          contentType,
          subType,
          platform,
          dimensionPreset,
          objective,
          topic: topic.trim(),
          language,
          specialOfferOrNotes: specialNotes.trim() || undefined,
          availableAssets: assets.map((a) => ({
            id: a.id,
            name: a.name,
            assetType: a.assetType,
          })),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Content generation failed.');

      const variations: PostDesignSpec[] =
        Array.isArray(json.designVariations) && json.designVariations.length > 0
          ? json.designVariations.map((v: PostDesignSpec) => ({
              ...v,
              assetId: selectedAssetId || v.assetId || imageAssets[0]?.id,
            }))
          : [
              {
                variationName: 'Brand Spotlight',
                layout: 'bold_poster',
                headline: json.title || topic.trim(),
                subheadline: json.hook || '',
                eyebrow: business.category,
                ctaLabel: json.cta || 'Learn More',
                backgroundStyle: 'gradient_brand',
                accentColor: business.primaryColor || '#6D28D9',
                textColor: '#FFFFFF',
                visualMood: business.visualStyle || 'Editorial',
                assetId: selectedAssetId || imageAssets[0]?.id,
              },
            ];

      const draftPost: Omit<GeneratedPost, 'id'> = {
        title: json.title || topic.trim(),
        contentType,
        subType,
        platform,
        dimensionPreset,
        objective,
        topic: topic.trim(),
        language,
        hook: json.hook || '',
        cta: json.cta || 'Learn More',
        hashtags: Array.isArray(json.hashtags) ? json.hashtags : [],
        captions: json.captions || {
          primary: json.hook || '',
          alternative: '',
          short: '',
          long: '',
          professional: '',
          promotional: '',
          storytelling: '',
        },
        activeCaptionVariant: 'primary',
        designSpec: variations[0],
        designVariations: variations,
        selectedVariationIndex: 0,
        carouselSlides: Array.isArray(json.carouselSlides) ? json.carouselSlides : undefined,
        storyInteractive: json.storyInteractive || undefined,
        customImageDataUrl:
          imageAssets.find((a) => a.id === selectedAssetId)?.dataUrl || '',
        status: 'draft',
        ownerId,
      };

      setActivePost(draftPost);
      setActiveSlideIdx(0);
      setCaptionTab('primary');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate AI content package.');
    } finally {
      setGenerating(false);
    }
  };

  const updateActiveDesign = (patch: Partial<PostDesignSpec>) => {
    setActivePost((prev) => {
      if (!prev) return prev;
      const nextSpec = { ...prev.designSpec, ...patch };
      const nextVars = prev.designVariations.map((v, idx) =>
        idx === prev.selectedVariationIndex ? nextSpec : v,
      );
      return { ...prev, designSpec: nextSpec, designVariations: nextVars };
    });
  };

  const handleSelectVariation = (idx: number) => {
    setActivePost((prev) => {
      if (!prev || !prev.designVariations[idx]) return prev;
      return {
        ...prev,
        selectedVariationIndex: idx,
        designSpec: prev.designVariations[idx],
      };
    });
  };

  const handleReplaceImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressImageToDataUrl(file, {
        maxDimension: 960,
        maxBytes: 250_000,
      });
      setActivePost((prev) =>
        prev ? { ...prev, customImageDataUrl: compressed.dataUrl } : prev,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load replacement photo.');
    }
  };

  const getActiveCaptionText = (): string => {
    if (!activePost) return '';
    if (captionTab.startsWith('platform_')) {
      const plat = captionTab.replace('platform_', '') as SocialPlatform;
      return activePost.captions.platformAdapted?.[plat] || activePost.captions.primary || '';
    }
    return (
      activePost.captions[captionTab as keyof Omit<MultiCaptionSet, 'platformAdapted'>] || ''
    );
  };

  const setActiveCaptionText = (value: string) => {
    setActivePost((prev) => {
      if (!prev) return prev;
      if (captionTab.startsWith('platform_')) {
        const plat = captionTab.replace('platform_', '') as SocialPlatform;
        return {
          ...prev,
          captions: {
            ...prev.captions,
            platformAdapted: {
              ...(prev.captions.platformAdapted || {}),
              [plat]: value,
            },
          },
        };
      }
      const key = captionTab as keyof Omit<MultiCaptionSet, 'platformAdapted'>;
      return {
        ...prev,
        activeCaptionVariant: key,
        captions: {
          ...prev.captions,
          [key]: value,
        },
      };
    });
  };

  const handleRegenerateCaptions = async () => {
    if (!activePost) return;
    setRegeneratingCaptions(true);
    setError(null);
    try {
      const res = await authFetch('/api/ai/regenerate-captions', {
        method: 'POST',
        body: JSON.stringify({
          businessId: business.id,
          business: {
            id: business.id,
            name: business.name,
            category: business.category,
            brandTone: business.brandTone,
            targetAudience: business.targetAudience,
          },
          brandProfile,
          topic: activePost.topic,
          platform: activePost.platform,
          objective: activePost.objective,
          language: activePost.language,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Could not regenerate captions');
      setActivePost((prev) =>
        prev
          ? {
              ...prev,
              captions: json.captions || prev.captions,
              hashtags: Array.isArray(json.hashtags) ? json.hashtags : prev.hashtags,
            }
          : prev,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to regenerate captions.');
    } finally {
      setRegeneratingCaptions(false);
    }
  };

  const renderAllCarouselSlides = async (
    post: Omit<GeneratedPost, 'id'> & { id?: string },
  ): Promise<Array<{ slideNumber: number; blob: Blob }>> => {
    const slides = post.carouselSlides || [];
    const chosenAssetPhoto =
      post.customImageDataUrl ||
      imageAssets.find((a) => a.id === post.designSpec.assetId)?.dataUrl ||
      imageAssets.find((a) => a.id === selectedAssetId)?.dataUrl;

    const rendered: Array<{ slideNumber: number; blob: Blob }> = [];
    for (let i = 0; i < slides.length; i++) {
      const slide = slides[i];
      const dataUrl = await renderCarouselSlideToDataUrl({
        business,
        baseSpec: post.designSpec,
        slide,
        totalSlides: slides.length,
        dimensionPreset: post.dimensionPreset,
        photoDataUrl: chosenAssetPhoto,
      });
      const { blob } = dataUrlToBlob(dataUrl);
      rendered.push({ slideNumber: slide.slideNumber || i + 1, blob });
    }
    return rendered;
  };

  const handleSavePost = async (targetStatus: 'draft' | 'ready_for_review' | 'scheduled') => {
    if (!activePost) return;
    if (targetStatus === 'scheduled' && !scheduleDate) {
      setError('Pick a schedule date before scheduling to calendar.');
      return;
    }
    setSaving(true);
    setSaveStageText('Saving post...');
    setError(null);
    setStatusMessage(null);
    try {
      const payload: Omit<GeneratedPost, 'id'> = {
        ...activePost,
        status: targetStatus,
        scheduledDate: targetStatus === 'scheduled' ? scheduleDate : activePost.scheduledDate || '',
        scheduledTime: targetStatus === 'scheduled' ? scheduleTime : activePost.scheduledTime || '',
        ownerId,
      };

      const slug =
        activePost.title
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '')
          .slice(0, 40) || 'design';

      let driveArchivedNote = '';
      if (driveSession?.hasActiveToken) {
        try {
          if (
            activePost.contentType === 'carousel' &&
            activePost.carouselSlides &&
            activePost.carouselSlides.length > 0
          ) {
            setSaveStageText('Rendering all carousel slides & bundling ZIP for Google Drive...');
            const renderedSlides = await renderAllCarouselSlides(activePost);
            const uploadedPack = await uploadCarouselSlidesAndZipToDrive({
              businessId: business.id,
              ownerId,
              baseSlug: `${slug}-${activePost.dimensionPreset}`,
              slides: renderedSlides,
              onProgress: (_pct, stage) => setSaveStageText(stage),
            });
            payload.carouselSlideDriveFileIds = uploadedPack.slideDriveFileIds;
            payload.carouselZipDriveFileId = uploadedPack.zipDriveFileId;
            payload.carouselZipFileName = uploadedPack.zipFileName;
            payload.renderedImageDriveFileId = uploadedPack.slideDriveFileIds[0];
            payload.renderedImageFileName = `${slug}-${activePost.dimensionPreset}-slide-01.png`;
            payload.storageProvider = 'google_drive';
            payload.migrationStatus = 'verified';
            driveArchivedNote = ` All ${uploadedPack.slideDriveFileIds.length} slides + ZIP archived privately in Google Drive.`;
          } else if (renderedPreviewUrl) {
            setSaveStageText('Uploading rendered PNG to Google Drive...');
            const { blob } = dataUrlToBlob(renderedPreviewUrl);
            const subfolder = activePost.contentType === 'story' ? 'stories' : 'generatedImages';
            const uploaded = await uploadBlobToClientDrive({
              businessId: business.id,
              ownerId,
              subfolder,
              blob,
              fileName: `${slug}-${activePost.dimensionPreset}.png`,
              mimeType: 'image/png',
              assetType: activePost.contentType,
            });
            payload.renderedImageDriveFileId = uploaded.driveFileId;
            payload.renderedImageFileName = uploaded.fileName;
            payload.renderedImageSize = uploaded.fileSize;
            payload.storageProvider = 'google_drive';
            payload.migrationStatus = 'verified';
            driveArchivedNote = ` Rendered PNG (${formatBytes(uploaded.fileSize)}) archived privately in Google Drive.`;
          }
        } catch (driveErr) {
          driveArchivedNote = ` (Drive upload skipped: ${driveErr instanceof Error ? driveErr.message : 'connection error'})`;
        }
      }

      if (activePost.id) {
        await updateGeneratedPost(business.id, activePost.id, payload);
        onPostUpdated(activePost.id, payload);
        setActivePost({ ...payload, id: activePost.id });
      } else {
        const created = await createGeneratedPost(business.id, payload);
        onPostCreated(created);
        setActivePost(created);
      }
      setStatusMessage(
        (targetStatus === 'ready_for_review'
          ? 'Saved and routed to the Approval Center for client/team review.'
          : targetStatus === 'scheduled'
            ? `Scheduled on ${scheduleDate} at ${scheduleTime} in the Content Calendar.`
            : 'Saved to Content Factory drafts.') + driveArchivedNote,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save generated post.');
    } finally {
      setSaving(false);
      setSaveStageText('');
    }
  };

  const handleDownloadPng = () => {
    if (!renderedPreviewUrl || !activePost) return;
    const slug = activePost.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) || 'design';
    const slideSuffix =
      activePost.contentType === 'carousel' ? `-slide-${activeSlideIdx + 1}` : '';
    downloadDataUrl(`${slug}-${activePost.dimensionPreset}${slideSuffix}.png`, renderedPreviewUrl);
  };

  const handleDownloadCarouselZip = async () => {
    if (
      !activePost ||
      activePost.contentType !== 'carousel' ||
      !activePost.carouselSlides ||
      activePost.carouselSlides.length === 0
    ) {
      return;
    }
    setExportingZip(true);
    setError(null);
    try {
      if (activePost.carouselZipDriveFileId && driveSession?.hasActiveToken) {
        await downloadAuthenticatedDriveFile(
          business.id,
          activePost.carouselZipDriveFileId,
          activePost.carouselZipFileName || 'carousel-pack.zip',
        );
      } else {
        const slug =
          activePost.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) || 'carousel';
        const slides = await renderAllCarouselSlides(activePost);
        const { zipBlob, zipFileName } = await buildCarouselZipBlob(slug, slides);
        downloadBlob(zipFileName, zipBlob);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to export Carousel ZIP.');
    } finally {
      setExportingZip(false);
    }
  };

  const handleConfirmDeletePost = async () => {
    if (!postPendingDelete) return;
    const target = postPendingDelete;
    setDeletingPostId(target.id);
    setError(null);
    try {
      if (deletePostDriveFiles && driveSession?.hasActiveToken) {
        const ids = Array.from(
          new Set(
            [
              target.renderedImageDriveFileId,
              target.carouselZipDriveFileId,
              ...(target.carouselSlideDriveFileIds || []),
            ].filter((id): id is string => Boolean(id)),
          ),
        );
        for (const id of ids) {
          await deleteClientDriveFile(business.id, id).catch(() => {});
        }
      }
      await deleteGeneratedPost(business.id, target.id);
      onPostDeleted(target.id);
      if (activePost?.id === target.id) setActivePost(null);
      setPostPendingDelete(null);
      setStatusMessage(`Deleted "${target.title}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete content item.');
    } finally {
      setDeletingPostId(null);
    }
  };

  const handleCopyCaption = async () => {
    if (!activePost) return;
    const tags = activePost.hashtags.map((h) => (h.startsWith('#') ? h : `#${h}`)).join(' ');
    const full = `${getActiveCaptionText()}\n\n${tags}`.trim();
    await navigator.clipboard.writeText(full);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900 dark:text-white tracking-tight">
            AI Content Factory & Brand Graphic Design Studio
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Generate platform-ready Static Posts, Multi-Slide Carousels, Stories, and 7-Style
            Multilingual Captions styled automatically with {business.name}&apos;s logo, colors, and
            Brand Knowledge Profile.
          </p>
        </div>
        {onNavigateToApprovals && (
          <button
            type="button"
            onClick={onNavigateToApprovals}
            className="px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            Open Approval Center ({generatedPosts.filter((p) => p.status === 'ready_for_review').length}{' '}
            pending)
          </button>
        )}
      </div>

      {error && (
        <div className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}
      {statusMessage && (
        <div className="p-3.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300">
          {statusMessage}
        </div>
      )}

      {/* Brief Generator Form */}
      <form
        onSubmit={handleGenerate}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Content Format
            </label>
            <select
              value={contentType}
              onChange={(e) => setContentType(e.target.value as ContentCategory)}
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            >
              <option value="static_post">Static Graphic Post</option>
              <option value="carousel">Multi-Slide Carousel</option>
              <option value="story">Interactive Story</option>
              <option value="short_video">Short-Form Video Cover & Hook</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Post Sub-Type
            </label>
            <select
              value={subType}
              onChange={(e) => setSubType(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            >
              {SUBTYPES_BY_CATEGORY[contentType].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Target Platform
            </label>
            <select
              value={platform}
              onChange={(e) => setPlatform(e.target.value as SocialPlatform)}
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            >
              {(Object.keys(PLATFORM_META) as SocialPlatform[]).map((p) => (
                <option key={p} value={p}>
                  {PLATFORM_META[p].name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Canvas Dimensions
            </label>
            <select
              value={dimensionPreset}
              onChange={(e) => setDimensionPreset(e.target.value as DimensionPreset)}
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            >
              {(Object.keys(DIMENSION_PRESETS) as DimensionPreset[]).map((k) => (
                <option key={k} value={k}>
                  {DIMENSION_PRESETS[k].label} — {DIMENSION_PRESETS[k].ratioLabel}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-5">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Campaign Topic / Product / Offer *
            </label>
            <input
              type="text"
              required
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="e.g., Spring Collection 25% Launch Offer, 5 Mistakes Businesses Make..."
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            />
          </div>
          <div className="lg:col-span-3">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Marketing Objective
            </label>
            <input
              type="text"
              value={objective}
              onChange={(e) => setObjective(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            />
          </div>
          <div className="lg:col-span-2">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Language
            </label>
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            >
              {LANGUAGES.map((l) => (
                <option key={l}>{l}</option>
              ))}
            </select>
          </div>
          <div className="lg:col-span-2">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Brand Asset Photo
            </label>
            <select
              value={selectedAssetId}
              onChange={(e) => setSelectedAssetId(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            >
              <option value="">Typography / Auto</option>
              {imageAssets.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <input
            type="text"
            value={specialNotes}
            onChange={(e) => setSpecialNotes(e.target.value)}
            placeholder="Optional creative notes, promo code, or compliance line..."
            className="flex-1 min-w-[220px] px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
          />
          <button
            type="submit"
            disabled={generating}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-700 rounded-lg disabled:opacity-60 whitespace-nowrap"
          >
            {generating ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Sparkles className="w-4 h-4" />
            )}
            {generating
              ? 'Generating Visuals & 7 Captions...'
              : 'Generate Brand Design & Captions'}
          </button>
        </div>
      </form>

      {/* Active Visual Design Studio + 7-Style Caption Studio */}
      {activePost && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
          {/* Left: High-Res Visual Preview & Variation Controls */}
          <div className="xl:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Live Brand Graphic Design ({DIMENSION_PRESETS[activePost.dimensionPreset].ratioLabel})
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Rendered natively at full resolution with {business.name}&apos;s logo &amp; brand
                  palette.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {activePost.contentType === 'carousel' &&
                  activePost.carouselSlides &&
                  activePost.carouselSlides.length > 0 && (
                    <button
                      type="button"
                      onClick={handleDownloadCarouselZip}
                      disabled={exportingZip}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-violet-700 dark:text-violet-300 bg-violet-50 dark:bg-violet-950/50 border border-violet-200 dark:border-violet-800 hover:bg-violet-100 rounded-lg disabled:opacity-50"
                    >
                      {exportingZip ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Archive className="w-3.5 h-3.5" />
                      )}
                      Download All Slides (.zip)
                    </button>
                  )}
                <button
                  type="button"
                  onClick={handleDownloadPng}
                  disabled={!renderedPreviewUrl}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 dark:bg-violet-600 hover:bg-slate-800 dark:hover:bg-violet-700 rounded-lg disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download PNG
                </button>
              </div>
            </div>

            {/* Design Variations Switcher */}
            {activePost.designVariations.length > 1 && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 flex items-center gap-1">
                  <Layers className="w-3.5 h-3.5" />
                  Variations:
                </span>
                {activePost.designVariations.map((v, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => handleSelectVariation(idx)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md border transition-colors ${
                      activePost.selectedVariationIndex === idx
                        ? 'border-violet-600 bg-violet-50 dark:bg-violet-950/50 text-violet-700 dark:text-violet-300'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    {idx + 1}. {v.variationName || v.layout.replace('_', ' ')}
                  </button>
                ))}
              </div>
            )}

            {/* Rendered High-Res PNG Preview */}
            <div className="bg-slate-100 dark:bg-slate-950 rounded-xl p-4 flex flex-col items-center justify-center border border-slate-200 dark:border-slate-800">
              {renderedPreviewUrl ? (
                <img
                  src={renderedPreviewUrl}
                  alt={activePost.title}
                  className="max-h-[440px] w-auto rounded-lg shadow-md object-contain"
                />
              ) : (
                <div className="h-64 flex items-center justify-center text-xs text-slate-400">
                  Rendering brand graphic...
                </div>
              )}

              {/* Carousel Slide Switcher */}
              {activePost.contentType === 'carousel' &&
                activePost.carouselSlides &&
                activePost.carouselSlides.length > 1 && (
                  <div className="mt-4 flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setActiveSlideIdx((i) => Math.max(0, i - 1))}
                      disabled={activeSlideIdx === 0}
                      className="p-1.5 rounded-lg border border-slate-300 dark:border-slate-700 disabled:opacity-40"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 tabular-nums">
                      Slide {activeSlideIdx + 1} of {activePost.carouselSlides.length}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setActiveSlideIdx((i) =>
                          Math.min((activePost.carouselSlides?.length || 1) - 1, i + 1),
                        )
                      }
                      disabled={activeSlideIdx >= activePost.carouselSlides.length - 1}
                      className="p-1.5 rounded-lg border border-slate-300 dark:border-slate-700 disabled:opacity-40"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                )}
            </div>

            {/* Live Graphic Design Editor */}
            <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Edit On-Image Text & Layout
                </span>
                <label className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-violet-700 dark:text-violet-300 bg-violet-50 dark:bg-violet-950/40 rounded-md cursor-pointer">
                  <ImagePlus className="w-3.5 h-3.5" />
                  Replace Photo
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleReplaceImage}
                    className="sr-only"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  value={activePost.designSpec.headline}
                  onChange={(e) => updateActiveDesign({ headline: e.target.value })}
                  placeholder="Headline on design"
                  className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
                <input
                  type="text"
                  value={activePost.designSpec.ctaLabel}
                  onChange={(e) => updateActiveDesign({ ctaLabel: e.target.value })}
                  placeholder="CTA button label"
                  className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>

              <input
                type="text"
                value={activePost.designSpec.subheadline}
                onChange={(e) => updateActiveDesign({ subheadline: e.target.value })}
                placeholder="Supporting line on graphic"
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              />

              <div className="grid grid-cols-3 gap-2">
                <select
                  value={activePost.designSpec.layout}
                  onChange={(e) =>
                    updateActiveDesign({ layout: e.target.value as DesignLayoutTemplate })
                  }
                  className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                >
                  <option value="editorial_split">Editorial Split</option>
                  <option value="bold_poster">Bold Poster</option>
                  <option value="product_spotlight">Product Spotlight</option>
                  <option value="minimal_frame">Minimal Frame</option>
                </select>
                <select
                  value={activePost.designSpec.backgroundStyle}
                  onChange={(e) =>
                    updateActiveDesign({
                      backgroundStyle: e.target.value as PostDesignSpec['backgroundStyle'],
                    })
                  }
                  className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                >
                  <option value="gradient_brand">Brand Gradient</option>
                  <option value="solid_dark">Deep Charcoal</option>
                  <option value="solid_primary">Primary Fill</option>
                  <option value="light_clean">Clean Light</option>
                </select>
                <select
                  value={activePost.dimensionPreset}
                  onChange={(e) =>
                    setActivePost((p) =>
                      p ? { ...p, dimensionPreset: e.target.value as DimensionPreset } : p,
                    )
                  }
                  className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                >
                  {(Object.keys(DIMENSION_PRESETS) as DimensionPreset[]).map((k) => (
                    <option key={k} value={k}>
                      {DIMENSION_PRESETS[k].label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Right: 7-Style Multilingual Caption Studio + Approval / Schedule Actions */}
          <div className="xl:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col justify-between space-y-5">
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    7-Style Multilingual Caption Studio ({activePost.language})
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Switch styles or platform-adapted copy, edit directly, or regenerate.
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleRegenerateCaptions}
                    disabled={regeneratingCaptions}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${regeneratingCaptions ? 'animate-spin' : ''}`}
                    />
                    Regenerate
                  </button>
                  <button
                    type="button"
                    onClick={handleCopyCaption}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    {copied ? 'Copied' : 'Copy'}
                  </button>
                </div>
              </div>

              {/* 7 Caption Style Tabs */}
              <div className="flex flex-wrap gap-1.5">
                {CAPTION_VARIANTS.map((v) => (
                  <button
                    key={v.key}
                    type="button"
                    onClick={() => setCaptionTab(v.key)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                      captionTab === v.key
                        ? 'bg-violet-600 text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                    }`}
                  >
                    {v.label}
                  </button>
                ))}
              </div>

              {/* Platform-Adapted Tabs */}
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="text-slate-400">Platform-adapted:</span>
                {(['instagram', 'linkedin', 'facebook', 'x'] as SocialPlatform[]).map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setCaptionTab(`platform_${p}`)}
                    className={`px-2 py-0.5 rounded font-medium capitalize transition-colors ${
                      captionTab === `platform_${p}`
                        ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {p}
                  </button>
                ))}
              </div>

              <textarea
                rows={8}
                value={getActiveCaptionText()}
                onChange={(e) => setActiveCaptionText(e.target.value)}
                className="w-full p-3.5 text-xs leading-relaxed rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-violet-500"
              />

              {/* Hashtags Editor */}
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Hashtags (space or comma separated)
                </label>
                <input
                  type="text"
                  value={activePost.hashtags.join(' ')}
                  onChange={(e) =>
                    setActivePost((prev) =>
                      prev
                        ? {
                            ...prev,
                            hashtags: e.target.value
                              .split(/[\s,]+/)
                              .map((t) => t.trim())
                              .filter(Boolean),
                          }
                        : prev,
                    )
                  }
                  className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-violet-700 dark:text-violet-300"
                />
              </div>
            </div>

            {/* Workflow Persistence Actions */}
            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="date"
                  value={scheduleDate}
                  onChange={(e) => setScheduleDate(e.target.value)}
                  className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
                <input
                  type="time"
                  value={scheduleTime}
                  onChange={(e) => setScheduleTime(e.target.value)}
                  className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => handleSavePost('draft')}
                  className="px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg"
                >
                  Save Draft
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => handleSavePost('ready_for_review')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-700 rounded-lg"
                >
                  <Send className="w-3.5 h-3.5" />
                  Send to Approval Center
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => handleSavePost('scheduled')}
                  className="px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 dark:bg-emerald-600 hover:bg-slate-800 dark:hover:bg-emerald-700 rounded-lg"
                >
                  Schedule to Calendar
                </button>
              </div>
              {saving && saveStageText && (
                <p className="text-[11px] text-violet-600 dark:text-violet-400 flex items-center gap-1.5">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  {saveStageText}
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Client Content Library */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            Generated Content Library for {business.name} ({generatedPosts.length})
          </h3>
          <span
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium border ${
              driveSession?.hasActiveToken
                ? 'text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900'
                : 'text-slate-600 dark:text-slate-400 bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700'
            }`}
          >
            <HardDrive className="w-3 h-3" />
            {driveSession?.hasActiveToken
              ? 'Auto-archiving PNGs & Carousel ZIPs to Google Drive'
              : 'Drive Offline — Connect in Admin Console to archive renders'}
          </span>
        </div>
        {generatedPosts.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400 py-6 text-center">
            Generated designs, carousels, and stories for {business.name} appear here for quick
            re-editing, download, and approval routing.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {generatedPosts.map((post) => (
              <div
                key={post.id}
                className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 flex flex-col justify-between gap-3"
              >
                <div>
                  <div className="flex items-center justify-between gap-2 text-[11px] font-medium">
                    <span className="capitalize text-violet-600 dark:text-violet-400">
                      {PLATFORM_META[post.platform]?.name || post.platform} •{' '}
                      {post.contentType.replace('_', ' ')}
                    </span>
                    <span className="text-slate-500 dark:text-slate-400">
                      {APPROVAL_STATUS_LABELS[post.status]}
                    </span>
                  </div>
                  <h4 className="text-sm font-semibold text-slate-900 dark:text-white mt-1.5 line-clamp-1">
                    {post.title}
                  </h4>
                  <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 line-clamp-2">
                    {post.captions?.[post.activeCaptionVariant] || post.captions?.primary || post.hook}
                  </p>
                  {post.renderedImageDriveFileId && (
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <span className="inline-flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300">
                        <HardDrive className="w-2.5 h-2.5" />
                        Google Drive
                        {post.carouselSlideDriveFileIds?.length
                          ? ` (${post.carouselSlideDriveFileIds.length} slides + ZIP)`
                          : ''}
                      </span>
                    </div>
                  )}
                </div>
                <div className="flex items-center justify-between pt-2 border-t border-slate-200 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => {
                      setActivePost(post);
                      setActiveSlideIdx(0);
                      setScheduleDate(post.scheduledDate || '');
                      setScheduleTime(post.scheduledTime || '10:00');
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    className="text-xs font-semibold text-violet-600 dark:text-violet-400 hover:underline"
                  >
                    Open in Design Studio
                  </button>
                  <div className="flex items-center gap-1">
                    {driveSession?.hasActiveToken &&
                      (post.carouselZipDriveFileId || post.renderedImageDriveFileId) && (
                        <button
                          type="button"
                          onClick={() =>
                            void downloadAuthenticatedDriveFile(
                              business.id,
                              post.carouselZipDriveFileId || post.renderedImageDriveFileId!,
                              post.carouselZipFileName || post.renderedImageFileName || `${post.title}.png`,
                            )
                          }
                          className="p-1 text-slate-400 hover:text-violet-600 dark:hover:text-violet-400"
                          title="Download private render from Google Drive"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                      )}
                    <button
                      type="button"
                      onClick={() => {
                        setDeletePostDriveFiles(Boolean(post.renderedImageDriveFileId || post.carouselZipDriveFileId));
                        setPostPendingDelete(post);
                      }}
                      className="p-1 text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                      title="Delete item"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Mandatory Confirmation Dialog for Post Deletion */}
      {postPendingDelete && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-start gap-3">
              <div className="p-2 rounded-lg bg-red-50 dark:bg-red-950/50 text-red-600 dark:text-red-400 shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Confirm Post Deletion
                </h4>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                  Delete{' '}
                  <span className="font-semibold text-slate-900 dark:text-white">
                    {postPendingDelete.title}
                  </span>{' '}
                  from {business.name}&apos;s Content Library? This cannot be undone.
                </p>
              </div>
            </div>

            {(postPendingDelete.renderedImageDriveFileId ||
              postPendingDelete.carouselZipDriveFileId) && (
              <label className="flex items-start gap-2 p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={deletePostDriveFiles}
                  onChange={(e) => setDeletePostDriveFiles(e.target.checked)}
                  disabled={!driveSession?.hasActiveToken}
                  className="mt-0.5 rounded border-slate-300 text-red-600 focus:ring-red-500"
                />
                <span>
                  Also permanently delete archived PNG / Carousel ZIP files from Google Drive
                </span>
              </label>
            )}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPostPendingDelete(null)}
                disabled={Boolean(deletingPostId)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDeletePost}
                disabled={Boolean(deletingPostId)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg disabled:opacity-60"
              >
                {deletingPostId ? (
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
    </div>
  );
}

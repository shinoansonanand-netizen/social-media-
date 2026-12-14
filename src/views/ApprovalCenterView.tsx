import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CalendarClock,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileText,
  Film,
  Image as ImageIcon,
  ImagePlus,
  Loader2,
  Mic,
  RotateCcw,
  Send,
  ShieldCheck,
} from 'lucide-react';
import { authFetch } from '../lib/firebase';
import { renderPostDesignToDataUrl } from '../lib/designRenderer';
import {
  savePublishingJob,
  updateGeneratedPost,
  updateGeneratedVideo,
} from '../lib/firestoreService';
import { compressImageToDataUrl, downloadDataUrl } from '../lib/imageUploadUtils';
import {
  APPROVAL_STATUS_LABELS,
  PLATFORM_META,
  type ApprovalStatus,
  type AutomationSettings,
  type Business,
  type ClientAsset,
  type GeneratedPost,
  type GeneratedVideo,
  type PublishingJob,
} from '../types';

const STATUS_FILTERS: Array<{ value: ApprovalStatus | 'all'; label: string }> = [
  { value: 'all', label: 'All Items' },
  { value: 'ready_for_review', label: 'Ready for Review' },
  { value: 'draft', label: 'Draft' },
  { value: 'approved', label: 'Approved' },
  { value: 'scheduled', label: 'Scheduled' },
  { value: 'published', label: 'Published' },
  { value: 'failed', label: 'Failed' },
];

const VIDEO_EXTRA_STATUS_LABELS: Record<GeneratedVideo['status'], string> = {
  queued: 'Queued',
  generating_script: 'Scripting',
  rendering: 'Rendering',
  draft: APPROVAL_STATUS_LABELS.draft,
  ready_for_review: APPROVAL_STATUS_LABELS.ready_for_review,
  approved: APPROVAL_STATUS_LABELS.approved,
  scheduled: APPROVAL_STATUS_LABELS.scheduled,
  published: APPROVAL_STATUS_LABELS.published,
  failed: APPROVAL_STATUS_LABELS.failed,
};

type QueueItem =
  | { kind: 'post'; key: string; post: GeneratedPost }
  | { kind: 'video'; key: string; video: GeneratedVideo };

interface ApprovalCenterViewProps {
  business: Business;
  ownerId: string;
  canApproveOrPublish: boolean;
  canEditContent: boolean;
  assets: ClientAsset[];
  generatedPosts: GeneratedPost[];
  generatedVideos?: GeneratedVideo[];
  publishingJobs: PublishingJob[];
  automationSettings: AutomationSettings;
  onPostUpdated: (postId: string, patch: Partial<GeneratedPost>) => void;
  onVideoUpdated?: (videoId: string, patch: Partial<GeneratedVideo>) => void;
  onJobRecorded: (job: PublishingJob) => void;
}

function downloadTextFile(filename: string, text: string, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function ApprovalCenterView({
  business,
  ownerId,
  canApproveOrPublish,
  canEditContent,
  assets,
  generatedPosts,
  generatedVideos = [],
  publishingJobs,
  automationSettings,
  onPostUpdated,
  onVideoUpdated,
  onJobRecorded,
}: ApprovalCenterViewProps) {
  const [filter, setFilter] = useState<ApprovalStatus | 'all'>('all');
  const [mediaFilter, setMediaFilter] = useState<'all' | 'post' | 'video'>('all');
  const [selectedKey, setSelectedKey] = useState<string | null>(
    generatedPosts[0]
      ? `post:${generatedPosts[0].id}`
      : generatedVideos[0]
        ? `video:${generatedVideos[0].id}`
        : null,
  );
  const [previewPng, setPreviewPng] = useState<string>('');
  const [captionDraft, setCaptionDraft] = useState('');
  const [hashtagsDraft, setHashtagsDraft] = useState('');
  const [revisionNotes, setRevisionNotes] = useState('');
  const [scheduleDate, setScheduleDate] = useState('');
  const [scheduleTime, setScheduleTime] = useState('10:00');

  const [busyAction, setBusyAction] = useState(false);
  const [publishResultMsg, setPublishResultMsg] = useState<{
    kind: 'success' | 'manual' | 'error';
    text: string;
  } | null>(null);
  const [copiedKit, setCopiedKit] = useState(false);
  const [copiedScript, setCopiedScript] = useState(false);

  const allQueueItems = useMemo<QueueItem[]>(() => {
    const postItems: QueueItem[] = generatedPosts.map((post) => ({
      kind: 'post',
      key: `post:${post.id}`,
      post,
    }));
    const videoItems: QueueItem[] = generatedVideos.map((video) => ({
      kind: 'video',
      key: `video:${video.id}`,
      video,
    }));
    return [...postItems, ...videoItems];
  }, [generatedPosts, generatedVideos]);

  const mediaScopedItems = useMemo(
    () =>
      mediaFilter === 'all'
        ? allQueueItems
        : allQueueItems.filter((item) => item.kind === mediaFilter),
    [allQueueItems, mediaFilter],
  );

  const filtered = useMemo(
    () =>
      mediaScopedItems.filter((item) => {
        if (filter === 'all') return true;
        const status = item.kind === 'post' ? item.post.status : item.video.status;
        return status === filter;
      }),
    [mediaScopedItems, filter],
  );

  const selectedItem =
    filtered.find((item) => item.key === selectedKey) ||
    filtered[0] ||
    mediaScopedItems[0] ||
    null;

  const selectedPost = selectedItem?.kind === 'post' ? selectedItem.post : null;
  const selectedVideo = selectedItem?.kind === 'video' ? selectedItem.video : null;

  useEffect(() => {
    if (!selectedItem) {
      setPreviewPng('');
      return;
    }

    if (selectedItem.kind === 'post') {
      const post = selectedItem.post;
      setCaptionDraft(
        post.captions?.[post.activeCaptionVariant] || post.captions?.primary || '',
      );
      setHashtagsDraft((post.hashtags || []).join(' '));
      setRevisionNotes(post.revisionNotes || '');
      setScheduleDate(post.scheduledDate || '');
      setScheduleTime(post.scheduledTime || '10:00');
      setPublishResultMsg(null);

      let cancelled = false;
      const photo =
        post.customImageDataUrl ||
        assets.find((a) => a.id === post.designSpec?.assetId)?.dataUrl;

      if (post.designSpec) {
        void renderPostDesignToDataUrl({
          business,
          spec: post.designSpec,
          dimensionPreset: post.dimensionPreset || 'ig_square',
          photoDataUrl: photo,
          storyInteractive:
            post.contentType === 'story' ? post.storyInteractive : undefined,
        }).then((url) => {
          if (!cancelled) setPreviewPng(url);
        });
      } else {
        setPreviewPng('');
      }
      return () => {
        cancelled = true;
      };
    } else {
      const video = selectedItem.video;
      setPreviewPng('');
      setCaptionDraft(video.captions?.primary || video.openingHook || '');
      setHashtagsDraft((video.hashtags || []).join(' '));
      setRevisionNotes(video.revisionNotes || '');
      setScheduleDate(video.scheduledDate || '');
      setScheduleTime(video.scheduledTime || '10:00');
      setPublishResultMsg(null);
      return undefined;
    }
  }, [selectedItem?.key, selectedPost?.customImageDataUrl, business, assets]);

  const handleSaveCopyChanges = async () => {
    if (!selectedItem || !canEditContent) return;
    setBusyAction(true);
    try {
      const updatedTags = hashtagsDraft
        .split(/[\s,]+/)
        .map((t) => t.trim())
        .filter(Boolean);

      if (selectedItem.kind === 'post') {
        const post = selectedItem.post;
        const updatedCaptions = {
          ...post.captions,
          [post.activeCaptionVariant || 'primary']: captionDraft,
        };
        const patch: Partial<GeneratedPost> = {
          captions: updatedCaptions,
          hashtags: updatedTags,
          revisionNotes,
        };
        await updateGeneratedPost(business.id, post.id, patch);
        onPostUpdated(post.id, patch);
      } else {
        const video = selectedItem.video;
        const patch: Partial<GeneratedVideo> = {
          captions: {
            ...video.captions,
            primary: captionDraft,
          },
          hashtags: updatedTags,
          revisionNotes,
        };
        await updateGeneratedVideo(business.id, video.id, patch);
        onVideoUpdated?.(video.id, patch);
      }
      setPublishResultMsg({ kind: 'success', text: 'Edits saved to approval item.' });
    } finally {
      setBusyAction(false);
    }
  };

  const handleReplaceImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !selectedPost || !canEditContent) return;
    const compressed = await compressImageToDataUrl(file, { maxDimension: 960, maxBytes: 250_000 });
    await updateGeneratedPost(business.id, selectedPost.id, {
      customImageDataUrl: compressed.dataUrl,
    });
    onPostUpdated(selectedPost.id, { customImageDataUrl: compressed.dataUrl });
  };

  const handleStatusTransition = async (newStatus: ApprovalStatus) => {
    if (!selectedItem || !canApproveOrPublish) return;
    setBusyAction(true);
    setPublishResultMsg(null);
    try {
      if (selectedItem.kind === 'post') {
        const post = selectedItem.post;
        const patch: Partial<GeneratedPost> = {
          status: newStatus,
          revisionNotes,
          ...(newStatus === 'scheduled'
            ? {
                scheduledDate: scheduleDate || new Date().toISOString().slice(0, 10),
                scheduledTime: scheduleTime,
              }
            : {}),
        };
        await updateGeneratedPost(business.id, post.id, patch);
        onPostUpdated(post.id, patch);
      } else {
        const video = selectedItem.video;
        const videoStatus: GeneratedVideo['status'] =
          newStatus === 'ai_generating' ? 'generating_script' : newStatus;
        const patch: Partial<GeneratedVideo> = {
          status: videoStatus,
          revisionNotes,
          ...(newStatus === 'scheduled'
            ? {
                scheduledDate: scheduleDate || new Date().toISOString().slice(0, 10),
                scheduledTime: scheduleTime,
              }
            : {}),
        };
        await updateGeneratedVideo(business.id, video.id, patch);
        onVideoUpdated?.(video.id, patch);
      }
      setPublishResultMsg({
        kind: 'success',
        text: `Status updated to "${APPROVAL_STATUS_LABELS[newStatus]}".`,
      });
    } finally {
      setBusyAction(false);
    }
  };

  const handleExecuteOfficialPublish = async () => {
    if (!selectedItem || !canApproveOrPublish) return;
    setBusyAction(true);
    setPublishResultMsg(null);

    const contentKind = selectedItem.kind;
    const contentId =
      selectedItem.kind === 'post' ? selectedItem.post.id : selectedItem.video.id;
    const platform =
      selectedItem.kind === 'post' ? selectedItem.post.platform : selectedItem.video.platform;
    const fallbackCaption =
      selectedItem.kind === 'post'
        ? selectedItem.post.captions?.primary || selectedItem.post.title
        : selectedItem.video.captions?.primary || selectedItem.video.title;
    const scheduledFor =
      (selectedItem.kind === 'post'
        ? selectedItem.post.scheduledDate
        : selectedItem.video.scheduledDate) || new Date().toISOString();
    const mediaNote =
      selectedItem.kind === 'post'
        ? selectedItem.post.contentType
        : `${selectedItem.video.videoType}_${selectedItem.video.aspectRatio}`;

    const idempotencyKey = `pub_${contentKind}_${contentId}_${platform}_${Date.now()}`;
    try {
      const res = await authFetch('/api/publish/execute', {
        method: 'POST',
        body: JSON.stringify({
          businessId: business.id,
          contentId,
          contentKind,
          platform,
          caption: captionDraft || fallbackCaption,
          hashtags: hashtagsDraft
            .split(/[\s,]+/)
            .map((t) => t.trim())
            .filter(Boolean),
          idempotencyKey,
          mediaNote,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Publishing request failed.');

      const job = await savePublishingJob(business.id, {
        contentId,
        contentKind,
        platform,
        idempotencyKey,
        status: json.status,
        attempts: 1,
        externalPostId: json.externalPostId || '',
        message: json.message || '',
        scheduledFor,
        ownerId,
      });
      onJobRecorded(job);

      if (json.status === 'published' && json.externalPostId) {
        if (contentKind === 'post') {
          const patch: Partial<GeneratedPost> = {
            status: 'published',
            publishedAt: new Date().toISOString(),
            externalPostId: json.externalPostId,
            publishError: '',
          };
          await updateGeneratedPost(business.id, contentId, patch);
          onPostUpdated(contentId, patch);
        } else {
          const patch: Partial<GeneratedVideo> = {
            status: 'published',
            publishedAt: new Date().toISOString(),
            externalPostId: json.externalPostId,
            publishError: '',
          };
          await updateGeneratedVideo(business.id, contentId, patch);
          onVideoUpdated?.(contentId, patch);
        }
        setPublishResultMsg({
          kind: 'success',
          text: `Confirmed published via official ${PLATFORM_META[platform].name} API (Post ID: ${json.externalPostId}).`,
        });
      } else if (json.status === 'manual_export_required') {
        setPublishResultMsg({
          kind: 'manual',
          text:
            json.message ||
            'Direct API publishing requires an active official OAuth connection with publish scope. Use the Manual Publishing Kit below to download the asset and copy the caption.',
        });
      } else {
        if (contentKind === 'post') {
          const patch: Partial<GeneratedPost> = {
            status: 'failed',
            publishError: json.message || 'Official API rejected publishing request.',
          };
          await updateGeneratedPost(business.id, contentId, patch);
          onPostUpdated(contentId, patch);
        } else {
          const patch: Partial<GeneratedVideo> = {
            status: 'failed',
            publishError: json.message || 'Official API rejected publishing request.',
          };
          await updateGeneratedVideo(business.id, contentId, patch);
          onVideoUpdated?.(contentId, patch);
        }
        setPublishResultMsg({
          kind: 'error',
          text: json.message || 'Official platform API returned an error.',
        });
      }
    } catch (err) {
      setPublishResultMsg({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Publishing execution failed.',
      });
    } finally {
      setBusyAction(false);
    }
  };

  const selectedStatus = selectedPost
    ? selectedPost.status
    : selectedVideo
      ? selectedVideo.status
      : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900 dark:text-white tracking-tight">
            Content Approval Center & Official Publishing
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Review AI-generated posts, designs, and videos for {business.name}, request revisions,
            approve, schedule, or publish via official OAuth platform APIs.
          </p>
        </div>
        <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200">
          <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          {automationSettings.requireHumanApproval
            ? 'Human Approval Required (Safe Default)'
            : 'Auto-Publish Enabled by Admin'}
        </div>
      </div>

      {/* Media Type Switcher & Status Filter Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {STATUS_FILTERS.map((f) => {
            const count =
              f.value === 'all'
                ? mediaScopedItems.length
                : mediaScopedItems.filter((item) =>
                    item.kind === 'post'
                      ? item.post.status === f.value
                      : item.video.status === f.value,
                  ).length;
            return (
              <button
                key={f.value}
                type="button"
                onClick={() => setFilter(f.value)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${
                  filter === f.value
                    ? 'border-violet-600 bg-violet-600 text-white'
                    : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                {f.label} ({count})
              </button>
            );
          })}
        </div>

        <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-0.5 text-xs">
          {(
            [
              { id: 'all', label: `All (${allQueueItems.length})` },
              { id: 'post', label: `Posts (${generatedPosts.length})` },
              { id: 'video', label: `Videos (${generatedVideos.length})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setMediaFilter(tab.id)}
              className={`px-2.5 py-1 rounded-md font-semibold transition-colors ${
                mediaFilter === tab.id
                  ? 'bg-slate-900 dark:bg-slate-700 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Main Review Queue + Detail Inspector */}
      {filtered.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-12 text-center">
          <p className="text-sm font-semibold text-slate-900 dark:text-white">
            No items in this approval stage
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Generate posts in the AI Content Factory, plans in Content Calendar, or scripts in the
            AI Video Studio to populate this queue.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
          {/* Left Queue */}
          <div className="xl:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-200 dark:divide-slate-800 max-h-[680px] overflow-y-auto">
            {filtered.map((item) => {
              const active = selectedItem?.key === item.key;
              if (item.kind === 'post') {
                const { post } = item;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setSelectedKey(item.key)}
                    className={`w-full text-left p-4 transition-colors ${
                      active
                        ? 'bg-violet-50/70 dark:bg-violet-950/30'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="inline-flex items-center gap-1 font-semibold capitalize text-violet-600 dark:text-violet-400">
                        <ImageIcon className="w-3 h-3" />
                        {PLATFORM_META[post.platform]?.name}
                      </span>
                      <span className="font-medium text-slate-500 dark:text-slate-400">
                        {APPROVAL_STATUS_LABELS[post.status]}
                      </span>
                    </div>
                    <p className="text-sm font-semibold text-slate-900 dark:text-white mt-1 line-clamp-1">
                      {post.title}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-2">
                      {post.captions?.primary || post.hook}
                    </p>
                    {post.scheduledDate && (
                      <p className="text-[11px] text-slate-400 mt-1.5">
                        Scheduled: {post.scheduledDate} {post.scheduledTime || ''}
                      </p>
                    )}
                  </button>
                );
              }

              const { video } = item;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setSelectedKey(item.key)}
                  className={`w-full text-left p-4 transition-colors ${
                    active
                      ? 'bg-sky-50/70 dark:bg-sky-950/30'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="inline-flex items-center gap-1 font-semibold capitalize text-sky-600 dark:text-sky-400">
                      <Film className="w-3 h-3" />
                      Video · {PLATFORM_META[video.platform]?.name}
                    </span>
                    <span className="font-medium text-slate-500 dark:text-slate-400">
                      {VIDEO_EXTRA_STATUS_LABELS[video.status] || video.status}
                    </span>
                  </div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-white mt-1 line-clamp-1">
                    {video.title}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-2">
                    {video.captions?.primary || video.openingHook}
                  </p>
                  <p className="text-[11px] text-slate-400 mt-1.5">
                    {video.videoType.replace(/_/g, ' ')} · {video.aspectRatio} ·{' '}
                    {video.durationSeconds}s
                    {video.scheduledDate
                      ? ` · Scheduled: ${video.scheduledDate} ${video.scheduledTime || ''}`
                      : ''}
                  </p>
                </button>
              );
            })}
          </div>

          {/* Right Review & Publish Inspector */}
          {selectedItem && (
            <div className="xl:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
              {publishResultMsg && (
                <div
                  className={`p-3.5 rounded-lg border text-xs flex items-start gap-2 ${
                    publishResultMsg.kind === 'success'
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-200'
                      : publishResultMsg.kind === 'manual'
                        ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900 text-amber-900 dark:text-amber-200'
                        : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900 text-red-700 dark:text-red-300'
                  }`}
                >
                  {publishResultMsg.kind === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  ) : (
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  )}
                  <span>{publishResultMsg.text}</span>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-12 gap-5">
                {/* Left Column: Post Visual Preview OR Video Production Blueprint */}
                <div className="md:col-span-5 space-y-3">
                  {selectedPost ? (
                    <>
                      <div className="bg-slate-100 dark:bg-slate-950 rounded-xl p-3 border border-slate-200 dark:border-slate-800 flex items-center justify-center min-h-[260px]">
                        {previewPng ? (
                          <img
                            src={previewPng}
                            alt={selectedPost.title}
                            className="max-h-[340px] w-auto rounded-lg object-contain"
                          />
                        ) : (
                          <span className="text-xs text-slate-400">Rendering preview...</span>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {previewPng && (
                          <button
                            type="button"
                            onClick={() =>
                              downloadDataUrl(
                                `${selectedPost.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 36)}.png`,
                                previewPng,
                              )
                            }
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800"
                          >
                            <Download className="w-3.5 h-3.5" />
                            Download PNG
                          </button>
                        )}
                        {canEditContent && (
                          <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-violet-700 dark:text-violet-300 bg-violet-50 dark:bg-violet-950/40 rounded-lg cursor-pointer">
                            <ImagePlus className="w-3.5 h-3.5" />
                            Replace Image
                            <input
                              type="file"
                              accept="image/*"
                              onChange={handleReplaceImage}
                              className="sr-only"
                            />
                          </label>
                        )}
                      </div>
                    </>
                  ) : selectedVideo ? (
                    <div className="space-y-3">
                      <div className="bg-slate-950 text-white rounded-xl p-4 border border-slate-800 space-y-3">
                        <div className="flex items-center justify-between text-[11px] text-sky-300">
                          <span className="inline-flex items-center gap-1.5 font-semibold uppercase tracking-wide">
                            <Film className="w-3.5 h-3.5" />
                            {selectedVideo.videoType.replace(/_/g, ' ')}
                          </span>
                          <span className="font-mono">
                            {selectedVideo.aspectRatio} · {selectedVideo.durationSeconds}s
                          </span>
                        </div>
                        <p className="text-xs font-semibold text-white leading-snug">
                          Hook: {selectedVideo.openingHook}
                        </p>
                        <div className="flex flex-wrap gap-2 text-[11px] text-slate-300">
                          <span className="px-2 py-0.5 rounded bg-slate-800">
                            Style: {selectedVideo.style}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-slate-800">
                            {selectedVideo.scenes?.length || 0} scenes
                          </span>
                          {selectedVideo.voiceOverIncluded && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-900/60 text-emerald-200">
                              <Mic className="w-3 h-3" /> Voiceover Ready
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-400">
                          Renderer: {selectedVideo.renderEngine}
                        </p>
                      </div>

                      {selectedVideo.scenes && selectedVideo.scenes.length > 0 && (
                        <div className="bg-slate-50 dark:bg-slate-950 rounded-xl p-3 border border-slate-200 dark:border-slate-800 space-y-2 max-h-56 overflow-y-auto">
                          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                            Storyboard Scenes
                          </div>
                          {selectedVideo.scenes.map((scene) => (
                            <div
                              key={scene.sceneNumber}
                              className="p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/70 dark:border-slate-800 text-[11px] space-y-0.5"
                            >
                              <div className="flex items-center justify-between font-semibold text-slate-800 dark:text-slate-100">
                                <span>
                                  Scene {scene.sceneNumber}: {scene.headline}
                                </span>
                                <span className="font-mono text-slate-400">
                                  {scene.durationSeconds}s
                                </span>
                              </div>
                              <p className="text-slate-600 dark:text-slate-400 line-clamp-2">
                                {scene.narrationLine}
                              </p>
                            </div>
                          ))}
                        </div>
                      )}

                      <div className="flex flex-wrap gap-2">
                        {selectedVideo.subtitlesSrt && (
                          <button
                            type="button"
                            onClick={() =>
                              downloadTextFile(
                                `${selectedVideo.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 36)}.srt`,
                                selectedVideo.subtitlesSrt,
                              )
                            }
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800"
                          >
                            <FileText className="w-3.5 h-3.5" />
                            Download SRT
                          </button>
                        )}
                        {selectedVideo.fullScript && (
                          <button
                            type="button"
                            onClick={async () => {
                              await navigator.clipboard.writeText(selectedVideo.fullScript);
                              setCopiedScript(true);
                              setTimeout(() => setCopiedScript(false), 1800);
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-sky-700 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/40 rounded-lg"
                          >
                            {copiedScript ? (
                              <Check className="w-3.5 h-3.5 text-emerald-600" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                            {copiedScript ? 'Script Copied' : 'Copy Voiceover Script'}
                          </button>
                        )}
                      </div>
                    </div>
                  ) : null}
                </div>

                {/* Right Column: Caption, Revision Notes & Governance Controls */}
                <div className="md:col-span-7 space-y-4">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-base font-bold text-slate-900 dark:text-white">
                        {selectedPost ? selectedPost.title : selectedVideo?.title}
                      </h3>
                      <span className="text-xs font-semibold text-violet-600 dark:text-violet-400 shrink-0">
                        {selectedPost
                          ? APPROVAL_STATUS_LABELS[selectedPost.status]
                          : selectedVideo
                            ? VIDEO_EXTRA_STATUS_LABELS[selectedVideo.status]
                            : ''}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {selectedPost
                        ? PLATFORM_META[selectedPost.platform].publishingNotes
                        : selectedVideo
                          ? PLATFORM_META[selectedVideo.platform].publishingNotes
                          : ''}
                    </p>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Caption Copy
                    </label>
                    <textarea
                      rows={5}
                      readOnly={!canEditContent}
                      value={captionDraft}
                      onChange={(e) => setCaptionDraft(e.target.value)}
                      className="w-full p-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Hashtags
                    </label>
                    <input
                      type="text"
                      readOnly={!canEditContent}
                      value={hashtagsDraft}
                      onChange={(e) => setHashtagsDraft(e.target.value)}
                      className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-violet-700 dark:text-violet-300"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Reviewer Revision Notes
                    </label>
                    <input
                      type="text"
                      readOnly={!canEditContent}
                      value={revisionNotes}
                      onChange={(e) => setRevisionNotes(e.target.value)}
                      placeholder="Optional feedback for Content Creator or Designer..."
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    />
                  </div>

                  {canApproveOrPublish && (
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="date"
                        value={scheduleDate}
                        onChange={(e) => setScheduleDate(e.target.value)}
                        className="px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                      />
                      <input
                        type="time"
                        value={scheduleTime}
                        onChange={(e) => setScheduleTime(e.target.value)}
                        className="px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                      />
                    </div>
                  )}

                  {/* Action Buttons */}
                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                    {canEditContent && (
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={handleSaveCopyChanges}
                        className="px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        Save Edits
                      </button>
                    )}

                    {canApproveOrPublish ? (
                      <>
                        <button
                          type="button"
                          disabled={busyAction}
                          onClick={() => handleStatusTransition('draft')}
                          className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 rounded-lg"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          Request Revisions
                        </button>
                        <button
                          type="button"
                          disabled={busyAction}
                          onClick={() => handleStatusTransition('approved')}
                          className="inline-flex items-center gap-1 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg"
                        >
                          <Check className="w-3.5 h-3.5" />
                          Approve
                        </button>
                        <button
                          type="button"
                          disabled={busyAction}
                          onClick={() => handleStatusTransition('scheduled')}
                          className="inline-flex items-center gap-1 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 dark:bg-slate-700 hover:bg-slate-800 rounded-lg"
                        >
                          <CalendarClock className="w-3.5 h-3.5" />
                          Schedule
                        </button>
                        <button
                          type="button"
                          disabled={busyAction || selectedStatus === 'published'}
                          onClick={handleExecuteOfficialPublish}
                          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-700 rounded-lg disabled:opacity-50"
                        >
                          {busyAction ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Send className="w-3.5 h-3.5" />
                          )}
                          Publish via Official API
                        </button>
                      </>
                    ) : (
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        Approval &amp; official publishing require Account Manager, Agency Admin, or
                        Super Admin permissions.
                      </span>
                    )}

                    <button
                      type="button"
                      onClick={async () => {
                        await navigator.clipboard.writeText(
                          `${captionDraft}\n\n${hashtagsDraft}`.trim(),
                        );
                        setCopiedKit(true);
                        setTimeout(() => setCopiedKit(false), 1800);
                      }}
                      className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 ml-auto"
                    >
                      {copiedKit ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      {copiedKit ? 'Kit Copied' : 'Copy Publishing Kit'}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Publishing Jobs Execution Log */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            Idempotent Publishing Job Log ({publishingJobs.length})
          </h3>
        </div>
        {publishingJobs.length === 0 ? (
          <p className="p-6 text-xs text-slate-500 dark:text-slate-400 text-center">
            No official publishing executions attempted yet for {business.name}.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="px-4 py-3 font-semibold">Platform</th>
                  <th className="px-4 py-3 font-semibold">Type</th>
                  <th className="px-4 py-3 font-semibold">Status</th>
                  <th className="px-4 py-3 font-semibold">External Post ID</th>
                  <th className="px-4 py-3 font-semibold">API Response / Guidance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {publishingJobs.map((job) => (
                  <tr key={job.id}>
                    <td className="px-4 py-3 font-medium capitalize text-slate-900 dark:text-white">
                      {PLATFORM_META[job.platform]?.name || job.platform}
                    </td>
                    <td className="px-4 py-3 capitalize text-slate-600 dark:text-slate-300">
                      {job.contentKind || 'post'}
                    </td>
                    <td className="px-4 py-3 font-semibold capitalize text-slate-700 dark:text-slate-300">
                      {job.status.replace(/_/g, ' ')}
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px] text-slate-500">
                      {job.externalPostId || '—'}
                    </td>
                    <td className="px-4 py-3 text-slate-600 dark:text-slate-400">
                      {job.message || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

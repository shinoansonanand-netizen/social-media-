import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Film,
  HardDrive,
  Loader2,
  Mic,
  Play,
  Send,
  Sparkles,
  Subtitles,
  Trash2,
  Upload,
} from 'lucide-react';
import { deleteClientDriveFile, uploadVideoBundleToDrive } from '../lib/driveAssetService';
import { authFetch } from '../lib/firebase';
import {
  createGeneratedVideo,
  deleteGeneratedVideo,
  updateGeneratedVideo,
} from '../lib/firestoreService';
import {
  downloadAuthenticatedDriveFile,
  fetchAuthenticatedDriveBlob,
  formatBytes,
  subscribeDriveSession,
  type DriveSessionSnapshot,
} from '../lib/googleDriveService';
import { downloadBlob, downloadTextFile } from '../lib/imageUploadUtils';
import {
  base64WavToBlob,
  buildSrtFromScenes,
  renderMarketingVideo,
  type RenderedVideoOutput,
} from '../lib/videoRenderer';
import {
  PLATFORM_META,
  type AutomationSettings,
  type Business,
  type ClientAsset,
  type ClientBrandProfile,
  type GeneratedVideo,
  type SocialPlatform,
} from '../types';

const VIDEO_TYPES = [
  'Product / Service Promo Reel',
  'Brand Storytelling Short',
  'Educational Value Explainer',
  'Customer Problem-Solution Ad',
  'Offer / Launch Countdown Video',
  'Behind-the-Scenes Showcase',
];

const VIDEO_STYLES = [
  'High-Energy Commercial',
  'Clean Minimalist Editorial',
  'Luxury Brand Cinematic',
  'Fast-Paced Social Hook',
  'Executive LinkedIn Explainer',
];

const VOICES = ['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr'] as const;
const LANGUAGES = ['English', 'Spanish', 'French', 'German', 'Hindi', 'Arabic', 'Portuguese'];

interface VideoStudioViewProps {
  business: Business;
  ownerId: string;
  brandProfile: ClientBrandProfile | null;
  assets: ClientAsset[];
  generatedVideos: GeneratedVideo[];
  automationSettings: AutomationSettings;
  onVideoCreated: (video: GeneratedVideo) => void;
  onVideoUpdated: (videoId: string, patch: Partial<GeneratedVideo>) => void;
  onVideoDeleted: (videoId: string) => void;
}

export function VideoStudioView({
  business,
  ownerId,
  brandProfile,
  assets,
  generatedVideos,
  automationSettings,
  onVideoCreated,
  onVideoUpdated,
  onVideoDeleted,
}: VideoStudioViewProps) {
  const [platform, setPlatform] = useState<SocialPlatform>('instagram');
  const [videoType, setVideoType] = useState(VIDEO_TYPES[0]);
  const [topic, setTopic] = useState('');
  const [objective, setObjective] = useState(
    business.marketingObjectives?.[0] || 'Increase engagement',
  );
  const [durationSeconds, setDurationSeconds] = useState(15);
  const [aspectRatio, setAspectRatio] = useState<'9:16' | '16:9' | '1:1'>('9:16');
  const [style, setStyle] = useState(VIDEO_STYLES[0]);
  const [language, setLanguage] = useState(automationSettings.defaultLanguage || 'English');
  const [includeVoiceOver, setIncludeVoiceOver] = useState(true);
  const [voiceName, setVoiceName] = useState<(typeof VOICES)[number]>('Kore');

  const [driveSession, setDriveSession] = useState<DriveSessionSnapshot | null>(null);
  const [activeVideo, setActiveVideo] = useState<GeneratedVideo | null>(null);
  const [renderedMedia, setRenderedMedia] = useState<RenderedVideoOutput | null>(null);
  const [voiceOverBlob, setVoiceOverBlob] = useState<Blob | null>(null);
  const [voiceOverUrl, setVoiceOverUrl] = useState<string>('');
  const [loadingDrivePlayback, setLoadingDrivePlayback] = useState(false);
  const [uploadingToDrive, setUploadingToDrive] = useState(false);
  const [videoPendingDelete, setVideoPendingDelete] = useState<GeneratedVideo | null>(null);
  const [deleteVideoDriveFiles, setDeleteVideoDriveFiles] = useState(true);
  const [deletingVideoId, setDeletingVideoId] = useState<string | null>(null);

  const [busy, setBusy] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [progressStage, setProgressStage] = useState('');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const prevVideoUrlRef = useRef<string>('');
  const prevAudioUrlRef = useRef<string>('');

  useEffect(() => subscribeDriveSession(setDriveSession), []);

  useEffect(() => {
    return () => {
      if (prevVideoUrlRef.current) URL.revokeObjectURL(prevVideoUrlRef.current);
      if (prevAudioUrlRef.current) URL.revokeObjectURL(prevAudioUrlRef.current);
    };
  }, []);

  const setNewRenderedMedia = (output: RenderedVideoOutput | null) => {
    if (prevVideoUrlRef.current) URL.revokeObjectURL(prevVideoUrlRef.current);
    prevVideoUrlRef.current = output?.objectUrl || '';
    setRenderedMedia(output);
  };

  const setNewVoiceAudio = (blob: Blob | null) => {
    if (prevAudioUrlRef.current) URL.revokeObjectURL(prevAudioUrlRef.current);
    if (blob) {
      const url = URL.createObjectURL(blob);
      prevAudioUrlRef.current = url;
      setVoiceOverUrl(url);
      setVoiceOverBlob(blob);
    } else {
      prevAudioUrlRef.current = '';
      setVoiceOverUrl('');
      setVoiceOverBlob(null);
    }
  };

  const persistRenderedBundleToDrive = async (
    videoRecord: GeneratedVideo,
    videoBlob: Blob,
    audioBlob: Blob | null,
  ): Promise<Partial<GeneratedVideo> | null> => {
    if (!driveSession?.hasActiveToken) return null;
    const baseSlug =
      videoRecord.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 40) || `video-${videoRecord.id}`;

    const bundle = await uploadVideoBundleToDrive({
      businessId: business.id,
      ownerId,
      baseSlug,
      videoBlob,
      voiceOverWavBlob: audioBlob,
      subtitlesSrt: videoRecord.subtitlesSrt || buildSrtFromScenes(videoRecord.scenes),
      onProgress: (pct, stage) => {
        setProgressPct(Math.max(82, 80 + Math.round(pct * 0.2)));
        setProgressStage(stage);
      },
    });

    const patch: Partial<GeneratedVideo> = {
      videoDriveFileId: bundle.videoDriveFileId,
      videoFileName: bundle.videoFileName,
      videoMimeType: bundle.videoMimeType,
      videoFileSize: bundle.videoFileSize,
      audioDriveFileId: bundle.audioDriveFileId,
      audioFileName: bundle.audioFileName,
      subtitleDriveFileId: bundle.subtitleDriveFileId,
      subtitleFileName: bundle.subtitleFileName,
      storageProvider: 'google_drive',
    };
    await updateGeneratedVideo(business.id, videoRecord.id, patch);
    onVideoUpdated(videoRecord.id, patch);
    setActiveVideo((prev) => (prev && prev.id === videoRecord.id ? { ...prev, ...patch } : prev));
    return patch;
  };

  const handleGenerateAndRender = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!topic.trim()) {
      setError('Enter a video topic, product spotlight, or campaign angle.');
      return;
    }

    setBusy(true);
    setError(null);
    setStatusMessage(null);
    setProgressPct(8);
    setProgressStage('Generating AI video concept, hook, script, and scene plan...');

    try {
      // 1. Generate structured Video Production Plan via Gemini
      const planRes = await authFetch('/api/ai/video-plan', {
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
          },
          brandProfile,
          platform,
          videoType,
          topic: topic.trim(),
          objective,
          durationSeconds,
          language,
          style,
        }),
      });
      const planJson = await planRes.json();
      if (!planRes.ok) throw new Error(planJson.error || 'Failed to generate video plan');

      const scenes = Array.isArray(planJson.scenes) ? planJson.scenes : [];
      const srtText = buildSrtFromScenes(scenes);

      // 2. Optionally synthesize real Gemini TTS WAV Voice-Over
      let voiceBase64: string | undefined;
      let synthesizedWavBlob: Blob | null = null;
      if (includeVoiceOver) {
        setProgressPct(22);
        setProgressStage(`Synthesizing AI voice-over track (${voiceName})...`);
        const narrationText =
          scenes
            .map((s: { narrationLine?: string; headline?: string }) => s.narrationLine || s.headline)
            .filter(Boolean)
            .join('. ')
            .slice(0, 1400) || planJson.fullScript?.slice(0, 1400);

        if (narrationText) {
          try {
            const voRes = await authFetch('/api/ai/voiceover', {
              method: 'POST',
              body: JSON.stringify({
                businessId: business.id,
                narrationText,
                voiceName,
                stylePrompt: `Speak in a clear, engaging ${business.brandTone || 'brand'} voice for ${business.name}.`,
              }),
            });
            const voJson = await voRes.json();
            if (voRes.ok && voJson.audioBase64) {
              voiceBase64 = voJson.audioBase64;
              synthesizedWavBlob = base64WavToBlob(voJson.audioBase64);
              setNewVoiceAudio(synthesizedWavBlob);
            }
          } catch (voErr) {
            console.warn('Voice-over optional step skipped:', voErr);
          }
        }
      } else {
        setNewVoiceAudio(null);
      }

      // 3. Persist video production job in Firestore
      setProgressPct(30);
      setProgressStage('Saving video production blueprint...');
      const savedVideo = await createGeneratedVideo(business.id, {
        title: planJson.title || topic.trim(),
        platform,
        videoType,
        topic: topic.trim(),
        objective,
        durationSeconds,
        aspectRatio,
        language,
        style,
        concept: planJson.concept || '',
        openingHook: planJson.openingHook || '',
        fullScript: planJson.fullScript || '',
        endingCta: planJson.endingCta || 'Learn More',
        scenes,
        subtitlesSrt: srtText,
        captions: planJson.captions || {
          primary: planJson.openingHook || topic.trim(),
          alternative: '',
          short: '',
          long: '',
          professional: '',
          promotional: '',
          storytelling: '',
        },
        hashtags: Array.isArray(planJson.hashtags) ? planJson.hashtags : [],
        renderEngine: 'SocialPulse Motion Video Studio (Canvas + WebAudio + MediaRecorder)',
        voiceOverIncluded: Boolean(voiceBase64),
        storageProvider: driveSession?.hasActiveToken ? 'google_drive' : 'local_session',
        status: 'rendering',
        ownerId,
      });
      onVideoCreated(savedVideo);
      setActiveVideo(savedVideo);

      // 4. Render real playable/downloadable .webm video asynchronously
      const photoDataUrls = assets.filter((a) => Boolean(a.dataUrl)).map((a) => a.dataUrl!);
      const output = await renderMarketingVideo({
        business,
        title: savedVideo.title,
        aspectRatio,
        scenes,
        endingCta: savedVideo.endingCta,
        photoDataUrls,
        voiceOverBase64Wav: voiceBase64,
        onProgress: (pct, stage) => {
          setProgressPct(Math.min(80, Math.max(32, Math.round(pct * 0.8))));
          setProgressStage(stage);
        },
      });

      setNewRenderedMedia(output);

      // 5. Upload video bundle (.webm + .wav + .srt) to Google Drive if connected
      let driveSaved = false;
      let driveWarning = '';
      if (driveSession?.hasActiveToken) {
        try {
          await persistRenderedBundleToDrive(savedVideo, output.blob, synthesizedWavBlob);
          driveSaved = true;
        } catch (driveErr) {
          driveWarning =
            driveErr instanceof Error
              ? ` Rendered locally, but Drive upload failed: ${driveErr.message} — use "Save to Google Drive" below to retry.`
              : ' Rendered locally, but Drive upload failed — click "Save to Google Drive" below to retry.';
        }
      }

      await updateGeneratedVideo(business.id, savedVideo.id, { status: 'ready_for_review' });
      onVideoUpdated(savedVideo.id, { status: 'ready_for_review' });
      setActiveVideo((prev) => (prev ? { ...prev, status: 'ready_for_review' } : prev));
      setStatusMessage(
        driveSaved
          ? `Playable brand video (${formatBytes(output.blob.size)}) rendered and archived privately in Google Drive (Videos/, Audio/, Subtitles/)!`
          : `Playable brand marketing video rendered!${driveWarning || ' Connect Google Drive in Orbit Haus Admin Console to persist videos across reloads.'}`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Video generation encountered an error.');
    } finally {
      setBusy(false);
    }
  };

  const handleOpenSavedVideo = async (video: GeneratedVideo) => {
    setActiveVideo(video);
    setNewRenderedMedia(null);
    setNewVoiceAudio(null);
    setError(null);
    setStatusMessage(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });

    if (video.videoDriveFileId && driveSession?.hasActiveToken) {
      setLoadingDrivePlayback(true);
      try {
        const { blob, contentType } = await fetchAuthenticatedDriveBlob(
          business.id,
          video.videoDriveFileId,
        );
        const objectUrl = URL.createObjectURL(blob);
        setNewRenderedMedia({
          blob,
          objectUrl,
          mimeType: contentType || video.videoMimeType || 'video/webm',
          durationSeconds: video.durationSeconds,
        });

        if (video.audioDriveFileId) {
          try {
            const audioRes = await fetchAuthenticatedDriveBlob(
              business.id,
              video.audioDriveFileId,
            );
            setNewVoiceAudio(audioRes.blob);
          } catch {
            // Optional audio reload failure shouldn't block video playback
          }
        }
        setStatusMessage(
          `Loaded persisted video (${formatBytes(blob.size)}) privately from Google Drive.`,
        );
      } catch (err) {
        setError(
          err instanceof Error
            ? `Could not stream video from Google Drive: ${err.message}. You can re-render from the saved storyboard below.`
            : 'Could not stream video from Google Drive. You can re-render below.',
        );
      } finally {
        setLoadingDrivePlayback(false);
      }
    }
  };

  const handleRerenderExisting = async (video: GeneratedVideo) => {
    setActiveVideo(video);
    setBusy(true);
    setError(null);
    setStatusMessage(null);
    setProgressPct(10);
    setProgressStage('Re-rendering saved video blueprint...');
    try {
      const photoDataUrls = assets.filter((a) => Boolean(a.dataUrl)).map((a) => a.dataUrl!);
      const output = await renderMarketingVideo({
        business,
        title: video.title,
        aspectRatio: video.aspectRatio,
        scenes: video.scenes,
        endingCta: video.endingCta,
        photoDataUrls,
        onProgress: (pct, stage) => {
          setProgressPct(Math.min(82, pct));
          setProgressStage(stage);
        },
      });
      setNewRenderedMedia(output);

      if (driveSession?.hasActiveToken) {
        try {
          await persistRenderedBundleToDrive(video, output.blob, voiceOverBlob);
          setStatusMessage(
            `Re-rendered video (${formatBytes(output.blob.size)}) and uploaded privately to Google Drive.`,
          );
        } catch (driveErr) {
          setStatusMessage(
            `Re-rendered video locally. Drive upload skipped: ${driveErr instanceof Error ? driveErr.message : 'error'}.`,
          );
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not render saved video.');
    } finally {
      setBusy(false);
    }
  };

  const handleManualUploadToDrive = async () => {
    if (!activeVideo || !renderedMedia) return;
    if (!driveSession?.hasActiveToken) {
      setError('Connect Google Drive in the Orbit Haus Admin Console first.');
      return;
    }
    setUploadingToDrive(true);
    setError(null);
    setStatusMessage(null);
    try {
      await persistRenderedBundleToDrive(activeVideo, renderedMedia.blob, voiceOverBlob);
      setStatusMessage(
        `Saved "${activeVideo.title}" (${formatBytes(renderedMedia.blob.size)}) privately in Google Drive!`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to upload video bundle to Drive.');
    } finally {
      setUploadingToDrive(false);
    }
  };

  const handleConfirmDeleteVideo = async () => {
    if (!videoPendingDelete) return;
    const target = videoPendingDelete;
    setDeletingVideoId(target.id);
    setError(null);
    try {
      if (deleteVideoDriveFiles && driveSession?.hasActiveToken) {
        const ids = [
          target.videoDriveFileId,
          target.audioDriveFileId,
          target.subtitleDriveFileId,
        ].filter((id): id is string => Boolean(id));
        for (const id of ids) {
          await deleteClientDriveFile(business.id, id).catch(() => {});
        }
      }
      await deleteGeneratedVideo(business.id, target.id);
      onVideoDeleted(target.id);
      if (activeVideo?.id === target.id) {
        setActiveVideo(null);
        setNewRenderedMedia(null);
        setNewVoiceAudio(null);
      }
      setVideoPendingDelete(null);
      setStatusMessage(`Deleted video "${target.title}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete video.');
    } finally {
      setDeletingVideoId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900 dark:text-white tracking-tight">
          AI Video Studio
        </h2>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
          Produce complete social marketing videos for {business.name} — including AI script, scene
          storyboard, synthesized Gemini TTS voice-over, synchronized subtitles, and real playable
          downloadable WebM video files.
        </p>
      </div>

      {error && (
        <div className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}
      {statusMessage && (
        <div className="p-3.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          {statusMessage}
        </div>
      )}

      {/* Video Production Brief Form */}
      <form
        onSubmit={handleGenerateAndRender}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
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
              Video Type
            </label>
            <select
              value={videoType}
              onChange={(e) => setVideoType(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            >
              {VIDEO_TYPES.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Aspect Ratio & Duration
            </label>
            <div className="grid grid-cols-2 gap-2">
              <select
                value={aspectRatio}
                onChange={(e) => setAspectRatio(e.target.value as '9:16' | '16:9' | '1:1')}
                className="px-2.5 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              >
                <option value="9:16">9:16 Vertical</option>
                <option value="16:9">16:9 Landscape</option>
                <option value="1:1">1:1 Square</option>
              </select>
              <select
                value={durationSeconds}
                onChange={(e) => setDurationSeconds(Number(e.target.value))}
                className="px-2.5 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              >
                <option value={10}>10 sec</option>
                <option value={15}>15 sec</option>
                <option value={25}>25 sec</option>
                <option value={30}>30 sec</option>
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Visual Style & Language
            </label>
            <div className="grid grid-cols-2 gap-2">
              <select
                value={style}
                onChange={(e) => setStyle(e.target.value)}
                className="px-2.5 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              >
                {VIDEO_STYLES.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
              <select
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                className="px-2.5 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              >
                {LANGUAGES.map((l) => (
                  <option key={l}>{l}</option>
                ))}
              </select>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-6">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Video Topic / Product Offer *
            </label>
            <input
              type="text"
              required
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="e.g., Why 300+ customers switched to our flagship service this month"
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
          <div className="lg:col-span-3 flex items-end gap-2">
            <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 pb-2 cursor-pointer">
              <input
                type="checkbox"
                checked={includeVoiceOver}
                onChange={(e) => setIncludeVoiceOver(e.target.checked)}
                className="rounded border-slate-300 text-violet-600 focus:ring-violet-500"
              />
              AI Voice-Over
            </label>
            {includeVoiceOver && (
              <select
                value={voiceName}
                onChange={(e) => setVoiceName(e.target.value as (typeof VOICES)[number])}
                className="flex-1 px-2.5 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              >
                {VOICES.map((v) => (
                  <option key={v} value={v}>
                    Voice: {v}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Uses {business.name}&apos;s logo, uploaded product/reference photos (
            {assets.filter((a) => a.dataUrl).length} available), brand colors, and Gemini TTS.
          </p>
          <button
            type="submit"
            disabled={busy}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-700 rounded-lg disabled:opacity-60 whitespace-nowrap"
          >
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
            {busy ? 'Producing & Rendering Video...' : 'Generate & Render Brand Video'}
          </button>
        </div>

        {/* Live Asynchronous Render Progress Bar */}
        {busy && (
          <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-800 dark:text-slate-200">
                {progressStage}
              </span>
              <span className="font-semibold text-violet-600 dark:text-violet-400 tabular-nums">
                {progressPct}%
              </span>
            </div>
            <div className="w-full h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-violet-600 transition-all duration-300"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>
        )}
      </form>

      {/* Active Rendered Video Player & Storyboard */}
      {activeVideo && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
          {/* Playable Video & Downloads */}
          <div className="xl:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                  {activeVideo.title}
                </h3>
                <div className="flex flex-wrap items-center gap-1.5 mt-1">
                  <span
                    className={`inline-flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded ${
                      activeVideo.videoDriveFileId
                        ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <HardDrive className="w-2.5 h-2.5" />
                    {activeVideo.videoDriveFileId
                      ? `Stored in Google Drive${activeVideo.videoFileSize ? ` · ${formatBytes(activeVideo.videoFileSize)}` : ''}`
                      : 'Browser Session Only'}
                  </span>
                  <span className="text-[11px] font-medium text-violet-600 dark:text-violet-400 capitalize">
                    · {activeVideo.status.replace(/_/g, ' ')}
                  </span>
                </div>
              </div>
            </div>

            <div className="bg-slate-950 rounded-xl overflow-hidden flex items-center justify-center min-h-[340px]">
              {loadingDrivePlayback ? (
                <div className="p-6 text-center space-y-2 text-slate-300">
                  <Loader2 className="w-7 h-7 animate-spin mx-auto text-violet-400" />
                  <p className="text-xs">Loading persisted video privately from Google Drive...</p>
                </div>
              ) : renderedMedia ? (
                <video
                  key={renderedMedia.objectUrl}
                  src={renderedMedia.objectUrl}
                  controls
                  playsInline
                  className="max-h-[440px] w-auto"
                />
              ) : (
                <div className="p-6 text-center space-y-3">
                  <Film className="w-8 h-8 text-slate-500 mx-auto" />
                  <p className="text-xs text-slate-400 max-w-xs mx-auto">
                    {activeVideo.videoDriveFileId && !driveSession?.hasActiveToken
                      ? 'This video is stored in Google Drive. Connect Google Drive in the Orbit Haus Admin Console to stream it, or re-render from the storyboard below.'
                      : 'Click below to render a playable WebM file from this saved storyboard.'}
                  </p>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleRerenderExisting(activeVideo)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-700 rounded-lg"
                  >
                    <Play className="w-3.5 h-3.5" />
                    Render Playable Video
                  </button>
                </div>
              )}
            </div>

            {voiceOverUrl && (
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1.5">
                <div className="flex items-center justify-between text-[11px] font-medium text-slate-600 dark:text-slate-300">
                  <span className="inline-flex items-center gap-1">
                    <Mic className="w-3.5 h-3.5 text-violet-600" />
                    AI Voice-Over Track (WAV)
                  </span>
                </div>
                <audio src={voiceOverUrl} controls className="w-full h-8" />
              </div>
            )}

            {/* Download & Drive Archival Kit */}
            <div className="flex flex-wrap gap-2">
              {renderedMedia && !activeVideo.videoDriveFileId && driveSession?.hasActiveToken && (
                <button
                  type="button"
                  disabled={uploadingToDrive}
                  onClick={handleManualUploadToDrive}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 rounded-lg disabled:opacity-60"
                >
                  {uploadingToDrive ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Upload className="w-3.5 h-3.5" />
                  )}
                  {uploadingToDrive ? 'Uploading to Drive...' : 'Save to Google Drive'}
                </button>
              )}
              {(renderedMedia || (activeVideo.videoDriveFileId && driveSession?.hasActiveToken)) && (
                <button
                  type="button"
                  onClick={() => {
                    if (renderedMedia) {
                      downloadBlob(
                        activeVideo.videoFileName ||
                          `${activeVideo.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 36)}.webm`,
                        renderedMedia.blob,
                      );
                    } else if (activeVideo.videoDriveFileId) {
                      void downloadAuthenticatedDriveFile(
                        business.id,
                        activeVideo.videoDriveFileId,
                        activeVideo.videoFileName || `${activeVideo.title}.webm`,
                      );
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 dark:bg-violet-600 hover:bg-slate-800 dark:hover:bg-violet-700 rounded-lg"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download Video (.webm)
                </button>
              )}
              {(voiceOverBlob || (activeVideo.audioDriveFileId && driveSession?.hasActiveToken)) && (
                <button
                  type="button"
                  onClick={() => {
                    if (voiceOverBlob) {
                      downloadBlob(
                        activeVideo.audioFileName ||
                          `${activeVideo.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 36)}-voiceover.wav`,
                        voiceOverBlob,
                      );
                    } else if (activeVideo.audioDriveFileId) {
                      void downloadAuthenticatedDriveFile(
                        business.id,
                        activeVideo.audioDriveFileId,
                        activeVideo.audioFileName || `${activeVideo.title}-voiceover.wav`,
                      );
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <Mic className="w-3.5 h-3.5" />
                  WAV Audio
                </button>
              )}
              <button
                type="button"
                onClick={() =>
                  downloadTextFile(
                    activeVideo.subtitleFileName ||
                      `${activeVideo.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 36)}.srt`,
                    activeVideo.subtitlesSrt || buildSrtFromScenes(activeVideo.scenes),
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <Subtitles className="w-3.5 h-3.5" />
                SRT Subtitles
              </button>
              <button
                type="button"
                onClick={async () => {
                  await updateGeneratedVideo(business.id, activeVideo.id, {
                    status: 'ready_for_review',
                  });
                  onVideoUpdated(activeVideo.id, { status: 'ready_for_review' });
                  setActiveVideo((v) => (v ? { ...v, status: 'ready_for_review' } : v));
                  setStatusMessage('Video marked Ready for Review in Approval Center.');
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 rounded-lg"
              >
                <Send className="w-3.5 h-3.5" />
                Ready for Review
              </button>
            </div>
          </div>

          {/* Script, Hook, Scenes & Caption Package */}
          <div className="xl:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                <p className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                  Opening Hook (First 3 Seconds)
                </p>
                <p className="text-xs font-semibold text-slate-900 dark:text-white mt-1">
                  {activeVideo.openingHook}
                </p>
              </div>
              <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                <p className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                  Ending Call-to-Action
                </p>
                <p className="text-xs font-semibold text-violet-700 dark:text-violet-300 mt-1">
                  {activeVideo.endingCta}
                </p>
              </div>
            </div>

            <div>
              <h4 className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-2.5">
                Scene-by-Scene Storyboard ({activeVideo.scenes.length} Scenes)
              </h4>
              <div className="space-y-2.5 max-h-[300px] overflow-y-auto pr-1">
                {activeVideo.scenes.map((scene) => (
                  <div
                    key={scene.sceneNumber}
                    className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60"
                  >
                    <div className="flex items-center justify-between text-[11px] font-semibold text-violet-600 dark:text-violet-400">
                      <span>
                        Scene {scene.sceneNumber} • {scene.durationSeconds}s ({scene.motionCue.replace('_', ' ')})
                      </span>
                    </div>
                    <p className="text-xs font-bold text-slate-900 dark:text-white mt-1">
                      {scene.headline}
                    </p>
                    <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">
                      <strong>Narration:</strong> {scene.narrationLine}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      <strong>Subtitle:</strong> {scene.subtitleText}
                    </p>
                  </div>
                ))}
              </div>
            </div>

            <div className="pt-3 border-t border-slate-200 dark:border-slate-800">
              <p className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1.5">
                Accompanying Social Caption & Hashtags
              </p>
              <p className="text-xs text-slate-800 dark:text-slate-200 whitespace-pre-line">
                {activeVideo.captions?.primary}
              </p>
              <p className="text-[11px] font-mono text-violet-600 dark:text-violet-400 mt-2">
                {activeVideo.hashtags.join(' ')}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Saved Video Productions Library */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            Video Productions for {business.name} ({generatedVideos.length})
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
              ? 'Auto-uploading Videos, Audio & Subtitles to Google Drive'
              : 'Drive Offline — Videos stay in current browser tab until Drive connects'}
          </span>
        </div>
        {generatedVideos.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400 py-6 text-center">
            No AI videos produced yet for this client. Use the brief builder above to generate and
            render a brand marketing video.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {generatedVideos.map((vid) => (
              <div
                key={vid.id}
                className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 flex flex-col justify-between gap-3"
              >
                <div>
                  <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                    <span className="font-semibold text-violet-600 dark:text-violet-400">
                      {PLATFORM_META[vid.platform]?.name || vid.platform} • {vid.aspectRatio}
                    </span>
                    <span className="tabular-nums">
                      {vid.durationSeconds}s
                      {vid.videoFileSize ? ` · ${formatBytes(vid.videoFileSize)}` : ''}
                    </span>
                  </div>
                  <h4 className="text-sm font-semibold text-slate-900 dark:text-white mt-1 line-clamp-1">
                    {vid.title}
                  </h4>
                  <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 line-clamp-2">
                    {vid.openingHook}
                  </p>
                  {vid.videoDriveFileId && (
                    <span className="mt-2 inline-flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300">
                      <HardDrive className="w-2.5 h-2.5" />
                      Persisted in Google Drive
                    </span>
                  )}
                </div>
                <div className="flex items-center justify-between pt-2 border-t border-slate-200 dark:border-slate-800">
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => handleOpenSavedVideo(vid)}
                      className="text-xs font-semibold text-violet-600 dark:text-violet-400 hover:underline"
                    >
                      {vid.videoDriveFileId && driveSession?.hasActiveToken
                        ? 'Play from Drive'
                        : 'Open Storyboard'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRerenderExisting(vid)}
                      className="text-[11px] font-medium text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                    >
                      Re-Render
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setDeleteVideoDriveFiles(Boolean(vid.videoDriveFileId));
                      setVideoPendingDelete(vid);
                    }}
                    className="p-1 text-slate-400 hover:text-red-600"
                    title="Delete video"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Mandatory Confirmation Dialog for Video Deletion */}
      {videoPendingDelete && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-start gap-3">
              <div className="p-2 rounded-lg bg-red-50 dark:bg-red-950/50 text-red-600 dark:text-red-400 shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Confirm Video Deletion
                </h4>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                  Delete{' '}
                  <span className="font-semibold text-slate-900 dark:text-white">
                    {videoPendingDelete.title}
                  </span>{' '}
                  from {business.name}? This action cannot be undone.
                </p>
              </div>
            </div>

            {videoPendingDelete.videoDriveFileId && (
              <label className="flex items-start gap-2 p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={deleteVideoDriveFiles}
                  onChange={(e) => setDeleteVideoDriveFiles(e.target.checked)}
                  disabled={!driveSession?.hasActiveToken}
                  className="mt-0.5 rounded border-slate-300 text-red-600 focus:ring-red-500"
                />
                <span>
                  Also permanently delete the stored .webm video, .wav voiceover, and .srt files
                  from Google Drive
                </span>
              </label>
            )}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setVideoPendingDelete(null)}
                disabled={Boolean(deletingVideoId)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteVideo}
                disabled={Boolean(deletingVideoId)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg disabled:opacity-60"
              >
                {deletingVideoId ? (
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

import type { SocialPlatform } from '../src/types/index.ts';
import { PLATFORM_META } from '../src/types/index.ts';
import { getDecryptedAccessToken, getOAuthConfigStatus } from './oauthService.ts';

interface IdempotentPublishRecord {
  status: 'published' | 'manual_export_required' | 'failed';
  externalPostId?: string;
  message: string;
  attempts: number;
  timestamp: number;
}

const globalPublish = globalThis as typeof globalThis & {
  __spPublishIdempotency?: Map<string, IdempotentPublishRecord>;
};

const publishIdempotencyCache = (globalPublish.__spPublishIdempotency ??= new Map());

export interface PublishExecutionInput {
  businessId: string;
  contentId: string;
  contentKind: 'post' | 'video';
  platform: SocialPlatform;
  caption: string;
  hashtags?: string[];
  idempotencyKey: string;
  mediaNote?: string;
}

export interface PublishExecutionResult {
  published: boolean;
  status: 'published' | 'manual_export_required' | 'failed';
  externalPostId?: string;
  message: string;
  attempts: number;
  requiresManualExport: boolean;
  platformLimitation?: string;
}

/**
 * Executes an official platform publishing attempt using the client workspace's
 * encrypted OAuth access token.
 *
 * INTEGRITY & SAFETY RULES:
 * 1. Prevents duplicate publishing via idempotencyKey.
 * 2. NEVER marks content as `published` unless the official platform API confirms
 *    publication with a real platform post ID.
 * 3. Clearly communicates platform permissions/limitations and returns
 *    `manual_export_required` so the user can export assets & captions cleanly.
 */
export async function executeOfficialPublish(
  input: PublishExecutionInput,
): Promise<PublishExecutionResult> {
  const cacheKey = `${input.businessId}:${input.idempotencyKey}`;
  const prior = publishIdempotencyCache.get(cacheKey);
  if (prior && prior.status === 'published') {
    return {
      published: true,
      status: 'published',
      externalPostId: prior.externalPostId,
      message: `Duplicate publishing prevented — already confirmed on ${PLATFORM_META[input.platform].name} (ID: ${prior.externalPostId}).`,
      attempts: prior.attempts,
      requiresManualExport: false,
    };
  }

  const attempts = (prior?.attempts ?? 0) + 1;
  const fullCopy = [
    input.caption.trim(),
    ...(input.hashtags && input.hashtags.length > 0 ? ['', input.hashtags.join(' ')] : []),
  ]
    .join('\n')
    .trim();

  const tokenRecord = getDecryptedAccessToken(input.businessId, input.platform);
  if (!tokenRecord || tokenRecord.status !== 'connected') {
    const msg = `No active OAuth publishing token found for ${PLATFORM_META[input.platform].name} in this client project. Connect the account via official OAuth (with publishing scopes approved) or use the Manual Publishing Export kit below.`;
    publishIdempotencyCache.set(cacheKey, {
      status: 'manual_export_required',
      message: msg,
      attempts,
      timestamp: Date.now(),
    });
    return {
      published: false,
      status: 'manual_export_required',
      message: msg,
      attempts,
      requiresManualExport: true,
      platformLimitation: PLATFORM_META[input.platform].publishingNotes,
    };
  }

  // Platforms whose video/content publishing requires audited partner upload pipelines
  if (input.platform === 'tiktok' || input.platform === 'youtube') {
    const msg = `${PLATFORM_META[input.platform].name} direct publishing requires an audited ${PLATFORM_META[input.platform].apiName} media upload flow. Download the finished asset and copy the formatted caption to publish directly in ${PLATFORM_META[input.platform].name} Studio.`;
    publishIdempotencyCache.set(cacheKey, {
      status: 'manual_export_required',
      message: msg,
      attempts,
      timestamp: Date.now(),
    });
    return {
      published: false,
      status: 'manual_export_required',
      message: msg,
      attempts,
      requiresManualExport: true,
      platformLimitation: PLATFORM_META[input.platform].publishingNotes,
    };
  }

  // Official X API v2 (/2/tweets)
  if (input.platform === 'x') {
    try {
      const resp = await fetch('https://api.twitter.com/2/tweets', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokenRecord.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ text: fullCopy.slice(0, 280) }),
      });
      const json = (await resp.json().catch(() => ({}))) as {
        data?: { id?: string };
        detail?: string;
        title?: string;
      };
      if (resp.ok && json.data?.id) {
        const result: IdempotentPublishRecord = {
          status: 'published',
          externalPostId: json.data.id,
          message: `Confirmed published on X (Tweet ID: ${json.data.id}).`,
          attempts,
          timestamp: Date.now(),
        };
        publishIdempotencyCache.set(cacheKey, result);
        return {
          published: true,
          status: 'published',
          externalPostId: json.data.id,
          message: result.message,
          attempts,
          requiresManualExport: false,
        };
      }
      const errMsg = `X API rejected publishing (${resp.status}): ${json.detail || json.title || 'Verify tweet.write scope and API tier.'}`;
      publishIdempotencyCache.set(cacheKey, {
        status: 'failed',
        message: errMsg,
        attempts,
        timestamp: Date.now(),
      });
      return {
        published: false,
        status: 'failed',
        message: errMsg,
        attempts,
        requiresManualExport: true,
        platformLimitation: PLATFORM_META.x.publishingNotes,
      };
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Network error calling X API v2.';
      return {
        published: false,
        status: 'failed',
        message: errMsg,
        attempts,
        requiresManualExport: true,
      };
    }
  }

  // Official Meta Graph API (Facebook Pages text post; Instagram requires hosted public HTTPS media URL)
  if (input.platform === 'facebook') {
    try {
      const pagesResp = await fetch(
        `https://graph.facebook.com/v21.0/me/accounts?fields=id,name,access_token`,
        {
          headers: { Authorization: `Bearer ${tokenRecord.accessToken}` },
        },
      );
      const pagesJson = (await pagesResp.json().catch(() => ({}))) as {
        data?: Array<{ id: string; name: string; access_token?: string }>;
        error?: { message?: string };
      };
      const page = pagesJson.data?.[0];
      if (!pagesResp.ok || !page?.id || !page.access_token) {
        const errMsg = `Facebook Page publishing requires an authorized Page with pages_manage_posts scope (${pagesJson.error?.message || 'no Page token returned'}).`;
        return {
          published: false,
          status: 'manual_export_required',
          message: errMsg,
          attempts,
          requiresManualExport: true,
          platformLimitation: PLATFORM_META.facebook.publishingNotes,
        };
      }

      const postResp = await fetch(`https://graph.facebook.com/v21.0/${page.id}/feed`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${page.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ message: fullCopy }),
      });
      const postJson = (await postResp.json().catch(() => ({}))) as {
        id?: string;
        error?: { message?: string };
      };
      if (postResp.ok && postJson.id) {
        const msg = `Confirmed published to Facebook Page "${page.name}" (Post ID: ${postJson.id}).`;
        publishIdempotencyCache.set(cacheKey, {
          status: 'published',
          externalPostId: postJson.id,
          message: msg,
          attempts,
          timestamp: Date.now(),
        });
        return {
          published: true,
          status: 'published',
          externalPostId: postJson.id,
          message: msg,
          attempts,
          requiresManualExport: false,
        };
      }
      return {
        published: false,
        status: 'failed',
        message: `Meta Graph API rejected Facebook Page post: ${postJson.error?.message || postResp.statusText}`,
        attempts,
        requiresManualExport: true,
        platformLimitation: PLATFORM_META.facebook.publishingNotes,
      };
    } catch (err) {
      return {
        published: false,
        status: 'failed',
        message: err instanceof Error ? err.message : 'Network error publishing to Meta Graph API.',
        attempts,
        requiresManualExport: true,
      };
    }
  }

  // Instagram & LinkedIn require media container upload (public HTTPS URL / URN) + approved publishing scopes
  const msg = `${PLATFORM_META[input.platform].name} publishing requires publicly hosted HTTPS media container upload and approved publishing scopes (${PLATFORM_META[input.platform].apiName}). Content has NOT been marked as published — export the generated visual/video and caption kit to publish manually, or complete app review for automated container upload.`;
  publishIdempotencyCache.set(cacheKey, {
    status: 'manual_export_required',
    message: msg,
    attempts,
    timestamp: Date.now(),
  });
  return {
    published: false,
    status: 'manual_export_required',
    message: msg,
    attempts,
    requiresManualExport: true,
    platformLimitation: PLATFORM_META[input.platform].publishingNotes,
  };
}

export function getAdminIntegrationsStatus() {
  const oauthPlatforms = getOAuthConfigStatus();
  const hasEncryptionKey = Boolean(
    process.env['OAUTH_TOKEN_ENCRYPTION_KEY'] &&
      process.env['OAUTH_TOKEN_ENCRYPTION_KEY'].trim().length >= 16,
  );
  const externalImageConfigured = Boolean(
    process.env['EXTERNAL_IMAGE_API_URL'] && process.env['EXTERNAL_IMAGE_API_KEY'],
  );
  const externalVideoConfigured = Boolean(
    process.env['EXTERNAL_VIDEO_API_URL'] && process.env['EXTERNAL_VIDEO_API_KEY'],
  );

  return {
    oauthPlatforms,
    tokenEncryptionConfigured: hasEncryptionKey,
    builtInMediaEngines: {
      brandDesignCanvasEngine: {
        name: 'SocialPulse Brand Graphic Design Engine',
        status: 'active',
        description:
          'Renders brand-consistent 1080×1080, 1080×1350, 1080×1920, 1200×630, and 1200×627 PNG designs using client logos, uploaded product photos, colors, and Gemini layouts.',
      },
      videoStudioRenderer: {
        name: 'SocialPulse Motion Video Studio + Gemini TTS Voice-Over',
        status: 'active',
        description:
          'Generates scripts, scene storyboards, Gemini TTS voice-over WAV audio, SRT subtitles, and downloadable motion videos asynchronously in the browser.',
      },
    },
    externalMediaProviders: [
      {
        id: 'external_image',
        name: 'External Cloud Image Generation Provider (Optional)',
        configured: externalImageConfigured,
        requiredEnvVars: ['EXTERNAL_IMAGE_API_URL', 'EXTERNAL_IMAGE_API_KEY'],
        notes:
          'Optional server-side connector for external diffusion/design APIs. Built-in Brand Design Engine works out of the box without extra keys.',
      },
      {
        id: 'external_video',
        name: 'External Cloud Video Generation Provider (Optional)',
        configured: externalVideoConfigured,
        requiredEnvVars: ['EXTERNAL_VIDEO_API_URL', 'EXTERNAL_VIDEO_API_KEY'],
        notes:
          'Optional server-side connector for third-party cloud video rendering APIs (e.g., Runway, HeyGen, Creatomate). Built-in Motion Video Studio renders downloadable videos out of the box.',
      },
    ],
  };
}

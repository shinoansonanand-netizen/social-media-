import path from 'node:path';
import dotenv from 'dotenv';
import express from 'express';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { createServer as createViteServer } from 'vite';
import { requireFirebaseAuth, type AuthenticatedRequest } from './server/authMiddleware.ts';
import {
  clearRoleCacheForUid,
  getServerAiUsageSummary,
  recordServerAiUsage,
  requireBusinessAccess,
  requireOrgRoles,
  resolveOrgAccess,
  validatePublishingPreconditions,
  verifyDriveFileBelongsToBusiness,
} from './server/rbacService.ts';
import { createScopedRateLimiter } from './server/rateLimitService.ts';
import {
  getConfiguredFileSizeLimits,
  validateUploadMetadataAndContent,
} from './server/fileValidationService.ts';
import { extractDocumentText } from './server/documentExtractionService.ts';
import {
  ORBIT_HAUS_DRIVE_CONFIG,
  fetchDriveAccountAbout,
  requireDriveAccessToken,
  type DriveAuthenticatedRequest,
} from './server/googleDriveAuth.ts';
import {
  deleteDriveFile,
  ensureClientFolderTree,
  ensureSystemFolderStructure,
  fetchDriveFileContent,
  getDriveFileMetadata,
  initiateResumableUploadSession,
  isValidDriveId,
  listDriveFolderFiles,
  uploadBufferToDrive,
  uploadSingleResumableChunk,
  verifyRootFolder,
} from './server/googleDriveService.ts';
import type { OrgRole } from './src/types/index.ts';
import {
  analyzeAudienceGap,
  analyzeCompetitor,
  analyzeSinglePost,
  generateBrandKnowledgeProfile,
  generateContentFactoryItem,
  generateContentStrategy,
  generateGrowthAdvisorAudit,
  generateIntelligentCalendar,
  generateMarketingManagerPlan,
  generateReportNarrative,
  generateVideoProductionPlan,
  generateVoiceOverWav,
  generateWeeklySummary,
  optimizeCampaign,
  regenerateMultiCaptions,
  regenerateSingleContentIdea,
  researchHashtagsAndKeywords,
  runSocialChat,
} from './server/geminiService.ts';
import {
  executeOfficialPublish,
  getAdminIntegrationsStatus,
} from './server/publishingService.ts';
import {
  OAUTH_PROVIDERS,
  STATE_COOKIE_NAME,
  buildOAuthAuthorizeUrl,
  consumePendingOAuthState,
  exchangeCodeAndStoreToken,
  getExpectedOrigin,
  getOAuthConfigStatus,
  getTokenSyncStatus,
  isAllowedRequestOrigin,
  renderOAuthCallbackHtml,
  revokeStoredToken,
  runPlatformSync,
} from './server/oauthService.ts';
import type { SocialPlatform } from './src/types/index.ts';

dotenv.config();

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '2mb' }));
app.use(cookieParser());

// Security headers (preserve iframe compatibility by omitting X-Frame-Options)
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// Strict origin CORS for authenticated APIs
app.use('/api', (req, res, next) => {
  const origin = req.headers.origin;
  if (origin && (origin === getExpectedOrigin() || origin.startsWith('http://localhost:'))) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Authorization, Content-Type, X-Business-Id, X-Drive-Access-Token',
    );
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  }
  if (req.method === 'OPTIONS') {
    res.sendStatus(204);
    return;
  }
  next();
});

// Baseline IP-level flood protection on /api; granular user + client-project limiters run per category below
const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Please wait a moment and try again.' },
});

app.use('/api', apiLimiter);

// Granular user-level + client-project-level rate limiters
const geminiAiLimiter = createScopedRateLimiter('gemini_ai');
const imageDesignLimiter = createScopedRateLimiter('image_design');
const videoGenLimiter = createScopedRateLimiter('video_gen');
const voiceoverLimiter = createScopedRateLimiter('voiceover_gen');
const oauthLimiter = createScopedRateLimiter('oauth');
const publishingLimiter = createScopedRateLimiter('publishing');
const driveLimiter = createScopedRateLimiter('drive_storage');

const ADMIN_ROLES: OrgRole[] = ['super_admin', 'agency_admin'];
const ACCOUNT_MANAGER_AND_UP: OrgRole[] = ['super_admin', 'agency_admin', 'account_manager'];
const CONTENT_CREATOR_ROLES: OrgRole[] = [
  'super_admin',
  'agency_admin',
  'account_manager',
  'content_creator',
  'designer',
];
const INTERNAL_AGENCY_ROLES: OrgRole[] = [
  'super_admin',
  'agency_admin',
  'account_manager',
  'content_creator',
  'designer',
  'analyst',
];

// Record AI generation usage & estimated API cost on every successful /api/ai/* response
app.use('/api/ai', (req: AuthenticatedRequest, res, next) => {
  const originalJson = res.json.bind(res);
  res.json = ((body: unknown) => {
    if (res.statusCode >= 200 && res.statusCode < 300 && req.user) {
      const bizObj =
        req.body && typeof req.body === 'object' && 'business' in req.body
          ? (req.body.business as Record<string, unknown> | undefined)
          : undefined;
      recordServerAiUsage({
        operation: req.path.replace(/^\//, '') || 'ai_call',
        model: req.path.includes('voiceover') ? 'gemini-3.8-flash-lite-tts' : 'gemini-4-hydrogen',
        businessId:
          req.verifiedBusinessId ||
          (typeof bizObj?.id === 'string' ? bizObj.id : undefined),
        businessName: typeof bizObj?.name === 'string' ? bizObj.name : undefined,
        actorUid: req.user.uid,
        actorEmail: req.user.email,
        promptChars: JSON.stringify(req.body || {}).length,
        outputChars: JSON.stringify(body || {}).length,
      });
    }
    return originalJson(body);
  }) as typeof res.json;
  next();
});

const platformSchema = z.enum(['instagram', 'facebook', 'youtube', 'linkedin', 'tiktok', 'x']);

function isValidPlatform(p: string): p is SocialPlatform {
  return p in OAUTH_PROVIDERS;
}

function handleApiError(res: express.Response, err: unknown, fallbackMessage: string) {
  const msg = err instanceof Error ? err.message : fallbackMessage;
  console.error(`[API Error] ${fallbackMessage}:`, err);
  if (msg.includes('API_KEY_INVALID') || msg.includes('PERMISSION_DENIED')) {
    res.status(403).json({
      error: 'Gemini API key error. Please check your GEMINI_API_KEY in Settings > Secrets.',
    });
    return;
  }
  if (msg.includes('RESOURCE_EXHAUSTED')) {
    res.status(429).json({
      error: 'Gemini API quota reached. Please wait a moment or check Settings > Secrets.',
    });
    return;
  }
  res.status(500).json({ error: msg });
}

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', service: 'socialpulse-ai', organization: 'The Orbit Haus' });
});

// Resolve authenticated user's authoritative Orbit Haus role
app.get('/api/auth/me-role', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
  const access = await resolveOrgAccess(req);
  res.json(access);
});

// Refresh role cache immediately after team invitation claiming or role updates
app.post('/api/auth/refresh-role', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
  if (req.user?.uid) {
    clearRoleCacheForUid(req.user.uid);
  }
  const access = await resolveOrgAccess(req);
  res.json(access);
});

// Exclusive Orbit Haus Admin AI Usage & Cost Summary
app.get(
  '/api/admin/usage-summary',
  requireFirebaseAuth,
  requireOrgRoles(ADMIN_ROLES),
  (_req, res) => {
    res.json(getServerAiUsageSummary());
  },
);

// ============================================================================
// OFFICIAL SOCIAL MEDIA OAUTH 2.0 & SYNC ARCHITECTURE
// ============================================================================

app.get(
  '/api/oauth/config-status',
  requireFirebaseAuth,
  requireOrgRoles(INTERNAL_AGENCY_ROLES),
  oauthLimiter,
  (_req, res) => {
    res.json({ platforms: getOAuthConfigStatus() });
  },
);

app.get(
  '/api/oauth/:platform/url',
  requireFirebaseAuth,
  requireOrgRoles(ACCOUNT_MANAGER_AND_UP),
  requireBusinessAccess(),
  oauthLimiter,
  (req: AuthenticatedRequest, res) => {
    const rawPlatform = req.params['platform'];
    if (!rawPlatform || !isValidPlatform(rawPlatform)) {
      res.status(400).json({ error: 'Unsupported social platform.' });
      return;
    }
    const businessId = req.verifiedBusinessId || '';
    if (!businessId) {
      res.status(400).json({ error: 'Valid businessId query parameter is required.' });
      return;
    }

    try {
      const { url, nonce } = buildOAuthAuthorizeUrl(rawPlatform, businessId, req.user!.uid);
      res.cookie(STATE_COOKIE_NAME, nonce, {
        httpOnly: true,
        secure: true,
        sameSite: 'none',
        path: `/auth/callback/${rawPlatform}`,
        maxAge: 10 * 60 * 1000,
      });
      res.json({ url });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to start OAuth flow';
      res.status(400).json({ error: msg });
    }
  },
);

// Register BOTH with and without trailing slash
app.get(['/auth/callback/:platform', '/auth/callback/:platform/'], async (req, res) => {
  const rawPlatform = req.params['platform'];
  if (!rawPlatform || !isValidPlatform(rawPlatform)) {
    res.status(400).type('html').send('Invalid platform callback');
    return;
  }

  const error = typeof req.query['error'] === 'string' ? req.query['error'] : undefined;
  const code = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
  const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
  const stateNonce = req.cookies?.[STATE_COOKIE_NAME] as string | undefined;

  res.clearCookie(STATE_COOKIE_NAME, {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    path: `/auth/callback/${rawPlatform}`,
  });

  const stateEntry = consumePendingOAuthState(state, stateNonce, rawPlatform);
  if (error || !code || !stateEntry) {
    res
      .status(400)
      .type('html')
      .send(
        renderOAuthCallbackHtml(false, rawPlatform, {
          error: error || 'Invalid or expired OAuth CSRF state',
        }),
      );
    return;
  }

  try {
    const profile = await exchangeCodeAndStoreToken(rawPlatform, code, stateEntry);
    res.type('html').send(renderOAuthCallbackHtml(true, rawPlatform, profile));
  } catch (err) {
    console.error(`OAuth callback exchange error for ${rawPlatform}:`, err);
    res
      .status(500)
      .type('html')
      .send(
        renderOAuthCallbackHtml(false, rawPlatform, {
          error: err instanceof Error ? err.message : 'Token exchange failed',
        }),
      );
  }
});

app.post(
  '/api/oauth/:platform/disconnect',
  requireFirebaseAuth,
  requireOrgRoles(ACCOUNT_MANAGER_AND_UP),
  requireBusinessAccess(),
  oauthLimiter,
  (req: AuthenticatedRequest, res) => {
    const rawPlatform = req.params['platform'];
    if (!rawPlatform || !isValidPlatform(rawPlatform)) {
      res.status(400).json({ error: 'Unsupported platform' });
      return;
    }
    const parsed = z.object({ businessId: z.string().min(1).max(128) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid businessId' });
      return;
    }
    if (
      req.headers.origin &&
      !isAllowedRequestOrigin(req.headers.origin) &&
      !req.headers.origin.startsWith('http://localhost:')
    ) {
      res.status(403).json({ error: 'Forbidden origin' });
      return;
    }
    revokeStoredToken(req.verifiedBusinessId || parsed.data.businessId, rawPlatform);
    res.json({ ok: true });
  },
);

app.post(
  '/api/sync/run',
  requireFirebaseAuth,
  requireOrgRoles(ACCOUNT_MANAGER_AND_UP),
  requireBusinessAccess(),
  oauthLimiter,
  async (req: AuthenticatedRequest, res) => {
    const parsed = z
      .object({
        businessId: z.string().min(1).max(128),
        platform: platformSchema,
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid sync request payload' });
      return;
    }
    try {
      const targetBiz = req.verifiedBusinessId || parsed.data.businessId;
      const result = await runPlatformSync(targetBiz, parsed.data.platform);
      const tokenStatus = getTokenSyncStatus(targetBiz, parsed.data.platform);
      res.json({ ...result, tokenStatus });
    } catch (err) {
      handleApiError(res, err, 'Failed to run platform synchronization');
    }
  },
);

// Server-side CSV Validation & Normalization Endpoint
app.post(
  '/api/import/csv',
  requireFirebaseAuth,
  requireOrgRoles(INTERNAL_AGENCY_ROLES),
  requireBusinessAccess(),
  (req: AuthenticatedRequest, res) => {
    const parsed = z
      .object({
        businessId: z.string().min(1).max(128).optional(),
        platform: platformSchema,
        csvText: z.string().min(10).max(500_000),
      })
      .safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid CSV payload. Provide valid CSV text and platform.' });
      return;
    }

    try {
      const lines = parsed.data.csvText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);

      if (lines.length < 2) {
        res.status(400).json({ error: 'CSV must include a header row and at least one data row.' });
        return;
      }

      const headers = lines[0].split(',').map((h) => h.trim().toLowerCase());
      const dateIdx = headers.findIndex((h) => h.includes('date'));
      const followersIdx = headers.findIndex(
        (h) => h.includes('follower') || h.includes('subscriber'),
      );
      const reachIdx = headers.findIndex((h) => h.includes('reach'));
      const impressionsIdx = headers.findIndex((h) => h.includes('impression') || h.includes('view'));
      const likesIdx = headers.findIndex((h) => h.includes('like') || h.includes('reaction'));
      const commentsIdx = headers.findIndex((h) => h.includes('comment') || h.includes('repl'));
      const sharesIdx = headers.findIndex((h) => h.includes('share') || h.includes('repost'));
      const savesIdx = headers.findIndex((h) => h.includes('save'));
      const visitsIdx = headers.findIndex((h) => h.includes('visit'));
      const clicksIdx = headers.findIndex((h) => h.includes('click'));

      if (dateIdx === -1 || followersIdx === -1) {
        res.status(400).json({
          error:
            'CSV header must include at least "date" and "followers" (or "subscribers") columns.',
        });
        return;
      }

      const numAt = (cols: string[], idx: number) => {
        if (idx === -1 || idx >= cols.length) return 0;
        const cleaned = cols[idx].replace(/[^0-9.\-]/g, '');
        const val = Number(cleaned);
        return Number.isFinite(val) && val >= 0 ? val : 0;
      };

      const snapshots = [];
      let prevFollowers: number | null = null;

      for (let i = 1; i < Math.min(lines.length, 185); i++) {
        const cols = lines[i].split(',').map((c) => c.trim());
        const dateStr = cols[dateIdx];
        if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) continue;
        const followers = numAt(cols, followersIdx);
        const reach = numAt(cols, reachIdx);
        const impressions = numAt(cols, impressionsIdx) || reach;
        const likes = numAt(cols, likesIdx);
        const comments = numAt(cols, commentsIdx);
        const shares = numAt(cols, sharesIdx);
        const saves = numAt(cols, savesIdx);
        const engagement = likes + comments + shares + saves;
        const engagementRate =
          followers > 0 ? Number(((engagement / followers) * 100).toFixed(2)) : 0;
        const followerChange = prevFollowers !== null ? followers - prevFollowers : 0;
        prevFollowers = followers;

        snapshots.push({
          date: dateStr,
          followers,
          followerChange,
          reach,
          impressions,
          engagement,
          likes,
          comments,
          shares,
          saves,
          videoViews: impressions,
          watchTimeMinutes: 0,
          profileVisits: numAt(cols, visitsIdx),
          websiteClicks: numAt(cols, clicksIdx),
          engagementRate,
        });
      }

      if (snapshots.length === 0) {
        res.status(400).json({
          error: 'No valid rows found. Ensure dates follow YYYY-MM-DD format.',
        });
        return;
      }

      res.json({
        platform: parsed.data.platform,
        count: snapshots.length,
        snapshots,
      });
    } catch (err) {
      handleApiError(res, err, 'Failed to parse CSV import');
    }
  },
);

// ============================================================================
// SERVER-SIDE GEMINI AI ROUTES (FIREBASE AUTH + RBAC + CLIENT PROJECT ISOLATION)
// ============================================================================

app.post(
  '/api/ai/weekly-summary',
  requireFirebaseAuth,
  requireOrgRoles(INTERNAL_AGENCY_ROLES),
  requireBusinessAccess(),
  geminiAiLimiter,
  async (req, res) => {
    const parsed = z
      .object({
        businessId: z.string().min(1).max(128).optional(),
        business: z.record(z.string(), z.unknown()),
        dateRangeLabel: z.string().min(1).max(80),
        metricsSummary: z.record(z.string(), z.unknown()),
        platformBreakdown: z.array(z.unknown()),
        topPost: z.record(z.string(), z.unknown()).nullable().optional(),
        dataSources: z.array(z.string()),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid weekly summary request' });
      return;
    }
    try {
      const data = await generateWeeklySummary(parsed.data);
      res.json(data);
    } catch (err) {
      handleApiError(res, err, 'Failed to generate weekly AI summary');
    }
  },
);

app.post(
  '/api/ai/growth-advisor',
  requireFirebaseAuth,
  requireOrgRoles(INTERNAL_AGENCY_ROLES),
  requireBusinessAccess(),
  geminiAiLimiter,
  async (req, res) => {
    const parsed = z
      .object({
        businessId: z.string().min(1).max(128).optional(),
        business: z.record(z.string(), z.unknown()),
        accounts: z.array(z.unknown()),
        metricsSummary: z.record(z.string(), z.unknown()),
        topPosts: z.array(z.unknown()),
        bottomPosts: z.array(z.unknown()),
        competitors: z.array(z.unknown()),
        audienceSummary: z.unknown(),
        dataSourceContext: z.string().max(200),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid growth advisor payload' });
      return;
    }
    try {
      const data = await generateGrowthAdvisorAudit(parsed.data);
      res.json(data);
    } catch (err) {
      handleApiError(res, err, 'Failed to run AI Growth Advisor');
    }
  },
);

app.post(
  '/api/ai/content-strategy',
  requireFirebaseAuth,
  requireOrgRoles(CONTENT_CREATOR_ROLES),
  requireBusinessAccess(),
  geminiAiLimiter,
  async (req, res) => {
    const parsed = z
      .object({
        businessId: z.string().min(1).max(128).optional(),
        businessName: z.string().min(1).max(120),
        category: z.string().min(1).max(80),
        productsOrServices: z.string().min(1).max(400),
        targetAudience: z.string().min(1).max(400),
        location: z.string().max(120).default(''),
        marketingObjective: z.string().min(1).max(200),
        platforms: z.array(platformSchema).min(1),
        brandTone: z.string().min(1).max(120),
        contentFrequency: z.string().min(1).max(80),
        horizon: z.enum(['7d', '30d']),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please complete all required content strategy fields.' });
      return;
    }
    try {
      const data = await generateContentStrategy(parsed.data);
      res.json(data);
    } catch (err) {
      handleApiError(res, err, 'Failed to generate content strategy');
    }
  },
);

app.post(
  '/api/ai/regenerate-idea',
  requireFirebaseAuth,
  requireOrgRoles(CONTENT_CREATOR_ROLES),
  requireBusinessAccess(),
  geminiAiLimiter,
  async (req, res) => {
    const parsed = z
      .object({
        businessId: z.string().min(1).max(128).optional(),
        businessName: z.string().min(1).max(120),
        category: z.string().min(1).max(80),
        brandTone: z.string().min(1).max(120),
        previousIdea: z.record(z.string(), z.unknown()),
        feedback: z.string().max(300).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid regenerate request' });
      return;
    }
    try {
      const data = await regenerateSingleContentIdea(parsed.data);
      res.json(data);
    } catch (err) {
      handleApiError(res, err, 'Failed to regenerate content idea');
    }
  },
);

app.post(
  '/api/ai/analyze-post',
  requireFirebaseAuth,
  requireOrgRoles(INTERNAL_AGENCY_ROLES),
  requireBusinessAccess(),
  geminiAiLimiter,
  async (req, res) => {
    const parsed = z
      .object({
        businessId: z.string().min(1).max(128).optional(),
        business: z.record(z.string(), z.unknown()),
        post: z.record(z.string(), z.unknown()),
        accountBenchmark: z.record(z.string(), z.unknown()),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid post analysis request' });
      return;
    }
    try {
      const data = await analyzeSinglePost(parsed.data);
      res.json(data);
    } catch (err) {
      handleApiError(res, err, 'Failed to analyze post with AI');
    }
  },
);

app.post(
  '/api/ai/competitor-analysis',
  requireFirebaseAuth,
  requireOrgRoles(INTERNAL_AGENCY_ROLES),
  requireBusinessAccess(),
  geminiAiLimiter,
  async (req, res) => {
    const parsed = z
      .object({
        businessId: z.string().min(1).max(128).optional(),
        business: z.record(z.string(), z.unknown()),
        ownSummary: z.record(z.string(), z.unknown()),
        competitor: z.record(z.string(), z.unknown()),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid competitor analysis request' });
      return;
    }
    try {
      const data = await analyzeCompetitor(parsed.data);
      res.json(data);
    } catch (err) {
      handleApiError(res, err, 'Failed to analyze competitor');
    }
  },
);

app.post(
  '/api/ai/audience-gap',
  requireFirebaseAuth,
  requireOrgRoles(INTERNAL_AGENCY_ROLES),
  requireBusinessAccess(),
  geminiAiLimiter,
  async (req, res) => {
    const parsed = z
      .object({
        businessId: z.string().min(1).max(128).optional(),
        business: z.record(z.string(), z.unknown()),
        icp: z.record(z.string(), z.unknown()),
        platformAudience: z.unknown(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid audience gap analysis request' });
      return;
    }
    try {
      const data = await analyzeAudienceGap(parsed.data);
      res.json(data);
    } catch (err) {
      handleApiError(res, err, 'Failed to analyze audience gap');
    }
  },
);

app.post(
  '/api/ai/hashtag-research',
  requireFirebaseAuth,
  requireOrgRoles(INTERNAL_AGENCY_ROLES),
  requireBusinessAccess(),
  geminiAiLimiter,
  async (req, res) => {
    const parsed = z
      .object({
        businessId: z.string().min(1).max(128).optional(),
        niche: z.string().min(1).max(120),
        topic: z.string().min(1).max(200),
        product: z.string().min(1).max(160),
        targetKeyword: z.string().min(1).max(120),
        location: z.string().max(120).optional(),
        platform: z.string().max(60).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please complete niche, topic, product, and target keyword.' });
      return;
    }
    try {
      const data = await researchHashtagsAndKeywords(parsed.data);
      res.json(data);
    } catch (err) {
      handleApiError(res, err, 'Failed to generate hashtag research');
    }
  },
);

app.post(
  '/api/ai/campaign-optimize',
  requireFirebaseAuth,
  requireOrgRoles(INTERNAL_AGENCY_ROLES),
  requireBusinessAccess(),
  geminiAiLimiter,
  async (req, res) => {
    const parsed = z
      .object({
        businessId: z.string().min(1).max(128).optional(),
        business: z.record(z.string(), z.unknown()),
        campaign: z.record(z.string(), z.unknown()),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid campaign optimization request' });
      return;
    }
    try {
      const data = await optimizeCampaign(parsed.data);
      res.json(data);
    } catch (err) {
      handleApiError(res, err, 'Failed to optimize campaign');
    }
  },
);

app.post(
  '/api/ai/report-insights',
  requireFirebaseAuth,
  requireOrgRoles(INTERNAL_AGENCY_ROLES),
  requireBusinessAccess(),
  geminiAiLimiter,
  async (req, res) => {
    const parsed = z
      .object({
        businessId: z.string().min(1).max(128).optional(),
        business: z.record(z.string(), z.unknown()),
        reportType: z.string().min(1).max(40),
        dateRangeStart: z.string().min(4).max(32),
        dateRangeEnd: z.string().min(4).max(32),
        metricsSnapshot: z.record(z.string(), z.unknown()),
        topPosts: z.array(z.unknown()),
        bottomPosts: z.array(z.unknown()),
        competitors: z.array(z.unknown()),
        campaigns: z.array(z.unknown()),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid report narrative request' });
      return;
    }
    try {
      const data = await generateReportNarrative(parsed.data);
      res.json(data);
    } catch (err) {
      handleApiError(res, err, 'Failed to generate report insights');
    }
  },
);

app.post(
  '/api/ai/chat',
  requireFirebaseAuth,
  requireOrgRoles(INTERNAL_AGENCY_ROLES),
  requireBusinessAccess(),
  geminiAiLimiter,
  async (req, res) => {
    const parsed = z
      .object({
        businessId: z.string().min(1).max(128).optional(),
        business: z.record(z.string(), z.unknown()),
        contextSnapshot: z.record(z.string(), z.unknown()),
        history: z.array(
          z.object({
            role: z.enum(['user', 'assistant']),
            content: z.string().max(8000),
          }),
        ),
        message: z.string().min(1).max(4000),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid chat message payload' });
      return;
    }
    try {
      const data = await runSocialChat(parsed.data);
      res.json(data);
    } catch (err) {
      handleApiError(res, err, 'Failed to get AI assistant response');
    }
  },
);

// ============================================================================
// AGENCY AUTOMATION: BRAND LEARNING, CONTENT FACTORY, VIDEO STUDIO, PUBLISHING
// ============================================================================

app.get(
  '/api/integrations/admin-status',
  requireFirebaseAuth,
  requireOrgRoles(ADMIN_ROLES),
  (_req, res) => {
    res.json(getAdminIntegrationsStatus());
  },
);

app.post(
  '/api/ai/brand-analysis',
  requireFirebaseAuth,
  requireOrgRoles(CONTENT_CREATOR_ROLES),
  requireBusinessAccess(),
  geminiAiLimiter,
  async (req, res) => {
    const parsed = z
      .object({
        businessId: z.string().min(1).max(128).optional(),
        business: z.record(z.string(), z.unknown()),
        assets: z.array(
          z.object({
            name: z.string().max(160),
            assetType: z.string().max(60),
            notes: z.string().max(4000).optional(),
          }),
        ),
        existingPostsSummary: z.array(z.unknown()),
        analyticsSummary: z.record(z.string(), z.unknown()),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid brand analysis payload' });
      return;
    }
    try {
      const data = await generateBrandKnowledgeProfile(parsed.data);
      res.json(data);
    } catch (err) {
      handleApiError(res, err, 'Failed to generate AI Brand Knowledge Profile');
    }
  },
);

app.post(
  '/api/ai/content-factory',
  requireFirebaseAuth,
  requireOrgRoles(CONTENT_CREATOR_ROLES),
  requireBusinessAccess(),
  imageDesignLimiter,
  async (req, res) => {
    const parsed = z
      .object({
        businessId: z.string().min(1).max(128).optional(),
        business: z.record(z.string(), z.unknown()),
        brandProfile: z.record(z.string(), z.unknown()).nullable().optional(),
        contentType: z.enum(['static_post', 'carousel', 'short_video', 'story']),
        subType: z.string().min(1).max(80),
        platform: platformSchema,
        dimensionPreset: z.string().min(1).max(40),
        objective: z.string().min(1).max(200),
        topic: z.string().min(1).max(300),
        language: z.string().min(1).max(40).default('English'),
        specialOfferOrNotes: z.string().max(500).optional(),
        availableAssets: z
          .array(
            z.object({
              id: z.string().max(128),
              name: z.string().max(160),
              assetType: z.string().max(60),
            }),
          )
          .optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please complete topic, platform, and objective fields.' });
      return;
    }
    try {
      const data = await generateContentFactoryItem(parsed.data);
      res.json(data);
    } catch (err) {
      handleApiError(res, err, 'Failed to generate AI Content Factory package');
    }
  },
);

app.post(
  '/api/ai/regenerate-captions',
  requireFirebaseAuth,
  requireOrgRoles(CONTENT_CREATOR_ROLES),
  requireBusinessAccess(),
  imageDesignLimiter,
  async (req, res) => {
    const parsed = z
      .object({
        businessId: z.string().min(1).max(128).optional(),
        business: z.record(z.string(), z.unknown()),
        brandProfile: z.record(z.string(), z.unknown()).nullable().optional(),
        topic: z.string().min(1).max(300),
        platform: platformSchema,
        objective: z.string().min(1).max(200),
        language: z.string().min(1).max(40).default('English'),
        feedback: z.string().max(300).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid caption regeneration request' });
      return;
    }
    try {
      const data = await regenerateMultiCaptions(parsed.data);
      res.json(data);
    } catch (err) {
      handleApiError(res, err, 'Failed to regenerate caption suite');
    }
  },
);

app.post(
  '/api/ai/video-plan',
  requireFirebaseAuth,
  requireOrgRoles(CONTENT_CREATOR_ROLES),
  requireBusinessAccess(),
  videoGenLimiter,
  async (req, res) => {
    const parsed = z
      .object({
        businessId: z.string().min(1).max(128).optional(),
        business: z.record(z.string(), z.unknown()),
        brandProfile: z.record(z.string(), z.unknown()).nullable().optional(),
        platform: platformSchema,
        videoType: z.string().min(1).max(80),
        topic: z.string().min(1).max(300),
        objective: z.string().min(1).max(200),
        durationSeconds: z.number().min(5).max(120),
        language: z.string().min(1).max(40).default('English'),
        style: z.string().min(1).max(80),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please provide video topic, style, platform, and duration.' });
      return;
    }
    try {
      const data = await generateVideoProductionPlan(parsed.data);
      res.json(data);
    } catch (err) {
      handleApiError(res, err, 'Failed to generate AI video production plan');
    }
  },
);

app.post(
  '/api/ai/voiceover',
  requireFirebaseAuth,
  requireOrgRoles(CONTENT_CREATOR_ROLES),
  requireBusinessAccess(),
  voiceoverLimiter,
  async (req, res) => {
    const parsed = z
      .object({
        businessId: z.string().min(1).max(128).optional(),
        narrationText: z.string().min(3).max(1500),
        voiceName: z.enum(['Puck', 'Charon', 'Kore', 'Fenrir', 'Zephyr']).optional(),
        stylePrompt: z.string().max(200).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid voice-over narration payload' });
      return;
    }
    try {
      const data = await generateVoiceOverWav(parsed.data);
      res.json(data);
    } catch (err) {
      handleApiError(res, err, 'Failed to generate AI voice-over audio');
    }
  },
);

app.post(
  '/api/ai/calendar-plan',
  requireFirebaseAuth,
  requireOrgRoles(CONTENT_CREATOR_ROLES),
  requireBusinessAccess(),
  geminiAiLimiter,
  async (req, res) => {
    const parsed = z
      .object({
        businessId: z.string().min(1).max(128).optional(),
        business: z.record(z.string(), z.unknown()),
        brandProfile: z.record(z.string(), z.unknown()).nullable().optional(),
        durationDays: z.number().min(3).max(60),
        startDate: z.string().min(8).max(32),
        platforms: z.array(platformSchema).min(1),
        objective: z.string().min(1).max(200),
        language: z.string().min(1).max(40).default('English'),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid content calendar generation payload' });
      return;
    }
    try {
      const data = await generateIntelligentCalendar(parsed.data);
      res.json(data);
    } catch (err) {
      handleApiError(res, err, 'Failed to generate intelligent content calendar');
    }
  },
);

app.post(
  '/api/ai/marketing-manager',
  requireFirebaseAuth,
  requireOrgRoles(INTERNAL_AGENCY_ROLES),
  requireBusinessAccess(),
  geminiAiLimiter,
  async (req, res) => {
    const parsed = z
      .object({
        businessId: z.string().min(1).max(128).optional(),
        business: z.record(z.string(), z.unknown()),
        brandProfile: z.record(z.string(), z.unknown()).nullable().optional(),
        accounts: z.array(z.unknown()),
        metricsSummary: z.record(z.string(), z.unknown()),
        publishedPosts: z.array(z.unknown()),
        generatedPostsCount: z.number().min(0),
        competitors: z.array(z.unknown()),
        dataSourceContext: z.string().max(200),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid AI Marketing Manager payload' });
      return;
    }
    try {
      const data = await generateMarketingManagerPlan(parsed.data);
      res.json(data);
    } catch (err) {
      handleApiError(res, err, 'Failed to generate AI Marketing Manager strategy');
    }
  },
);

app.post(
  '/api/publish/execute',
  requireFirebaseAuth,
  requireOrgRoles(ACCOUNT_MANAGER_AND_UP),
  requireBusinessAccess({ allowSuspendedForAdmin: false }),
  publishingLimiter,
  async (req: AuthenticatedRequest, res) => {
    const parsed = z
      .object({
        businessId: z.string().min(1).max(128),
        contentId: z.string().min(1).max(128),
        contentKind: z.enum(['post', 'video']),
        platform: platformSchema,
        caption: z.string().min(1).max(4000),
        hashtags: z.array(z.string().max(80)).max(35).optional(),
        idempotencyKey: z.string().min(4).max(128),
        mediaNote: z.string().max(300).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid publishing request payload' });
      return;
    }
    if (
      req.headers.origin &&
      !isAllowedRequestOrigin(req.headers.origin) &&
      !req.headers.origin.startsWith('http://localhost:')
    ) {
      res.status(403).json({ error: 'Forbidden origin' });
      return;
    }

    const verifiedBusinessId = req.verifiedBusinessId || parsed.data.businessId;
    const precondition = await validatePublishingPreconditions(req, {
      businessId: verifiedBusinessId,
      contentId: parsed.data.contentId,
      contentKind: parsed.data.contentKind,
      platform: parsed.data.platform,
    });

    if (!precondition.allowed) {
      res.status(precondition.statusCode).json({
        published: false,
        status: 'failed',
        error: precondition.reason || 'Publishing request rejected by server approval policy.',
        message: precondition.reason || 'Publishing request rejected by server approval policy.',
        code: precondition.code || 'PUBLISHING_BLOCKED',
        requiresManualExport: precondition.code === 'ACCOUNT_OWNERSHIP_REQUIRED',
      });
      return;
    }

    try {
      const result = await executeOfficialPublish({
        ...parsed.data,
        businessId: verifiedBusinessId,
      });
      res.json(result);
    } catch (err) {
      handleApiError(res, err, 'Failed to execute platform publishing');
    }
  },
);

// ============================================================================
// GOOGLE DRIVE STORAGE & DOCUMENT EXTRACTION (ZERO-COST ARCHITECTURE)
// ============================================================================

const driveJsonParser = express.json({ limit: '10mb' });
const driveChunkRawParser = express.raw({ type: 'application/octet-stream', limit: '6mb' });

function handleDriveApiError(res: express.Response, err: unknown, fallbackMessage: string) {
  const code = (err as { code?: string })?.code;
  const statusCode = (err as { statusCode?: number })?.statusCode;
  const msg = err instanceof Error ? err.message : fallbackMessage;
  if (code === 'DRIVE_REAUTH_REQUIRED' || statusCode === 401) {
    res.status(428).json({
      error: msg,
      code: 'DRIVE_REAUTH_REQUIRED',
    });
    return;
  }
  console.error(`[Drive API Error] ${fallbackMessage}:`, msg);
  res.status(statusCode && statusCode >= 400 && statusCode < 600 ? statusCode : 500).json({
    error: msg,
  });
}

// 1. Server-side binary document text extraction (PDF via unpdf, DOCX via mammoth, TXT/SRT/VTT via UTF-8)
app.post(
  '/api/documents/extract',
  driveJsonParser,
  requireFirebaseAuth,
  requireOrgRoles(CONTENT_CREATOR_ROLES),
  requireBusinessAccess(),
  driveLimiter,
  async (req: AuthenticatedRequest, res) => {
    const parsed = z
      .object({
        businessId: z.string().min(1).max(128),
        fileName: z.string().min(1).max(200),
        mimeType: z.string().max(160).default(''),
        contentBase64: z.string().min(4).max(12_000_000),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid document extraction payload.' });
      return;
    }

    try {
      const buffer = Buffer.from(parsed.data.contentBase64, 'base64');
      const validation = validateUploadMetadataAndContent({
        fileName: parsed.data.fileName,
        mimeType: parsed.data.mimeType,
        fileSize: buffer.length,
        buffer,
      });

      if (!validation.valid) {
        res.status(400).json({ error: validation.error || 'Document validation failed.' });
        return;
      }

      const extraction = await extractDocumentText({
        buffer,
        mimeType: validation.canonicalMime,
        extension: validation.extension,
      });

      res.json({
        fileName: validation.sanitizedFileName,
        mimeType: validation.canonicalMime,
        fileSize: buffer.length,
        sha256: validation.sha256,
        ...extraction,
      });
    } catch (err) {
      handleDriveApiError(res, err, 'Failed to extract document text');
    }
  },
);

// 2. Drive connection health, connected email verification & storage quota
app.get(
  '/api/drive/status',
  requireFirebaseAuth,
  requireOrgRoles(ADMIN_ROLES),
  requireDriveAccessToken,
  driveLimiter,
  async (req: DriveAuthenticatedRequest, res) => {
    try {
      const accessToken = req.driveAccessToken!;
      const [about, rootCheck] = await Promise.all([
        fetchDriveAccountAbout(accessToken),
        verifyRootFolder(accessToken, ORBIT_HAUS_DRIVE_CONFIG.rootFolderId),
      ]);

      res.json({
        connected: true,
        organizationId: ORBIT_HAUS_DRIVE_CONFIG.organizationId,
        expectedOwnerEmail: ORBIT_HAUS_DRIVE_CONFIG.expectedOwnerEmail,
        connectedEmail: about.emailAddress,
        displayName: about.displayName,
        matchesExpectedOwner: about.matchesExpectedOwner,
        rootFolderId: ORBIT_HAUS_DRIVE_CONFIG.rootFolderId,
        rootFolderUrl: ORBIT_HAUS_DRIVE_CONFIG.rootFolderUrl,
        rootFolderVerified: rootCheck.verified,
        rootFolderName: rootCheck.folderName || 'SocialPulse AI',
        rootFolderMessage: rootCheck.reason,
        storageQuota: about.storageQuota,
        fileSizeLimitsBytes: getConfiguredFileSizeLimits(),
        tokenStorageMode: ORBIT_HAUS_DRIVE_CONFIG.tokenStorageMode,
      });
    } catch (err) {
      handleDriveApiError(res, err, 'Failed to check Google Drive status');
    }
  },
);

// 3. Verify SocialPulse AI Root Folder & ensure System + Clients subfolders (Super Admin only)
app.post(
  '/api/drive/verify-root',
  requireFirebaseAuth,
  requireOrgRoles(['super_admin']),
  requireDriveAccessToken,
  driveLimiter,
  async (req: DriveAuthenticatedRequest, res) => {
    const parsed = z
      .object({
        folderId: z.string().min(6).max(128).optional(),
        existingSystemFolders: z
          .object({
            systemFolderId: z.string().optional(),
            migrationLogsFolderId: z.string().optional(),
            auditExportsFolderId: z.string().optional(),
            backupsFolderId: z.string().optional(),
            clientsFolderId: z.string().optional(),
          })
          .optional(),
      })
      .safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid root folder verification payload.' });
      return;
    }

    try {
      const accessToken = req.driveAccessToken!;
      const targetFolderId = (parsed.data.folderId || ORBIT_HAUS_DRIVE_CONFIG.rootFolderId).trim();
      const rootCheck = await verifyRootFolder(accessToken, targetFolderId);
      if (!rootCheck.verified) {
        res.status(400).json({
          verified: false,
          error: rootCheck.reason || 'Selected folder does not match configured SocialPulse AI root folder.',
        });
        return;
      }

      const [about, folders] = await Promise.all([
        fetchDriveAccountAbout(accessToken),
        ensureSystemFolderStructure(accessToken, parsed.data.existingSystemFolders),
      ]);

      res.json({
        verified: true,
        connectedEmail: about.emailAddress,
        matchesExpectedOwner: about.matchesExpectedOwner,
        storageQuota: about.storageQuota,
        folders,
      });
    } catch (err) {
      handleDriveApiError(res, err, 'Failed to verify root folder and initialize system folders');
    }
  },
);

// 4. Ensure all 13 isolated subfolders for a client project (zero duplicates)
app.post(
  '/api/drive/ensure-client-folders',
  requireFirebaseAuth,
  requireOrgRoles(CONTENT_CREATOR_ROLES),
  requireBusinessAccess(),
  requireDriveAccessToken,
  driveLimiter,
  async (req: DriveAuthenticatedRequest, res) => {
    const parsed = z
      .object({
        businessId: z.string().min(1).max(128),
        clientsFolderId: z.string().min(6).max(128).optional(),
        existingMap: z.record(z.string(), z.string()).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid client folder initialization payload.' });
      return;
    }

    try {
      const accessToken = req.driveAccessToken!;
      const businessId = req.verifiedBusinessId || parsed.data.businessId;
      let clientsFolderId = parsed.data.clientsFolderId;

      if (!clientsFolderId || !isValidDriveId(clientsFolderId)) {
        const sys = await ensureSystemFolderStructure(accessToken);
        clientsFolderId = sys.clientsFolderId;
      }

      const folderMap = await ensureClientFolderTree(
        accessToken,
        clientsFolderId,
        businessId,
        parsed.data.existingMap,
      );

      res.json({
        clientsFolderId,
        folderMap,
      });
    } catch (err) {
      handleDriveApiError(res, err, 'Failed to ensure client Google Drive folder tree');
    }
  },
);

// 5. Standard validated upload to client Drive folder (images, docs, audio, subtitles, ZIPs <= 4MB direct / > 4MB resumable)
app.post(
  '/api/drive/upload',
  driveJsonParser,
  requireFirebaseAuth,
  requireOrgRoles(CONTENT_CREATOR_ROLES),
  requireBusinessAccess(),
  requireDriveAccessToken,
  driveLimiter,
  async (req: DriveAuthenticatedRequest, res) => {
    const parsed = z
      .object({
        businessId: z.string().min(1).max(128),
        folderId: z.string().min(6).max(128),
        fileName: z.string().min(1).max(200),
        mimeType: z.string().max(160).default(''),
        assetType: z.string().max(60).optional(),
        contentBase64: z.string().min(4).max(12_000_000),
        extractText: z.boolean().optional(),
        deduplicateByChecksum: z.boolean().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid Drive upload request payload.' });
      return;
    }

    try {
      const businessId = req.verifiedBusinessId || parsed.data.businessId;
      if (!isValidDriveId(parsed.data.folderId)) {
        res.status(400).json({ error: 'Invalid target Google Drive folder ID.' });
        return;
      }

      const buffer = Buffer.from(parsed.data.contentBase64, 'base64');
      const validation = validateUploadMetadataAndContent({
        fileName: parsed.data.fileName,
        mimeType: parsed.data.mimeType,
        fileSize: buffer.length,
        buffer,
      });

      if (!validation.valid) {
        res.status(400).json({ error: validation.error || 'File validation failed.' });
        return;
      }

      let extractedText: string | undefined;
      let extractionMeta: { characterCount: number; pageCount?: number; method: string; truncated: boolean } | undefined;
      if (parsed.data.extractText || validation.category === 'document') {
        const extRes = await extractDocumentText({
          buffer,
          mimeType: validation.canonicalMime,
          extension: validation.extension,
        });
        if (extRes.method !== 'unsupported') {
          extractedText = extRes.extractedText;
          extractionMeta = {
            characterCount: extRes.characterCount,
            pageCount: extRes.pageCount,
            method: extRes.method,
            truncated: extRes.truncated,
          };
        }
      }

      const uploaded = await uploadBufferToDrive({
        accessToken: req.driveAccessToken!,
        folderId: parsed.data.folderId,
        fileName: validation.sanitizedFileName,
        mimeType: validation.canonicalMime,
        buffer,
        businessId,
        sha256: validation.sha256,
        assetType: parsed.data.assetType,
        deduplicateByChecksum: parsed.data.deduplicateByChecksum ?? true,
      });

      res.json({
        file: uploaded.file,
        deduplicated: uploaded.deduplicated,
        sha256: validation.sha256,
        canonicalMime: validation.canonicalMime,
        sanitizedFileName: validation.sanitizedFileName,
        fileSize: buffer.length,
        extractedText,
        extractionMeta,
      });
    } catch (err) {
      handleDriveApiError(res, err, 'Failed to upload file to Google Drive');
    }
  },
);

// 6a. Initiate chunked resumable Drive upload for large videos / media files
app.post(
  '/api/drive/upload-resumable/init',
  requireFirebaseAuth,
  requireOrgRoles(CONTENT_CREATOR_ROLES),
  requireBusinessAccess(),
  requireDriveAccessToken,
  driveLimiter,
  async (req: DriveAuthenticatedRequest, res) => {
    const parsed = z
      .object({
        businessId: z.string().min(1).max(128),
        folderId: z.string().min(6).max(128),
        fileName: z.string().min(1).max(200),
        mimeType: z.string().max(160).default(''),
        totalSize: z.number().int().positive(),
        assetType: z.string().max(60).optional(),
        sha256: z.string().max(128).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid resumable upload init payload.' });
      return;
    }

    try {
      const businessId = req.verifiedBusinessId || parsed.data.businessId;
      if (!isValidDriveId(parsed.data.folderId)) {
        res.status(400).json({ error: 'Invalid target Google Drive folder ID.' });
        return;
      }

      const validation = validateUploadMetadataAndContent({
        fileName: parsed.data.fileName,
        mimeType: parsed.data.mimeType,
        fileSize: parsed.data.totalSize,
      });
      if (!validation.valid) {
        res.status(400).json({ error: validation.error || 'File metadata validation failed.' });
        return;
      }

      const sessionUri = await initiateResumableUploadSession({
        accessToken: req.driveAccessToken!,
        folderId: parsed.data.folderId,
        fileName: validation.sanitizedFileName,
        mimeType: validation.canonicalMime,
        totalSize: parsed.data.totalSize,
        appProperties: {
          orbitOrgId: ORBIT_HAUS_DRIVE_CONFIG.organizationId,
          orbitBusinessId: businessId,
          ...(parsed.data.assetType ? { orbitAssetType: parsed.data.assetType.slice(0, 60) } : {}),
          ...(parsed.data.sha256 ? { orbitSha256: parsed.data.sha256.slice(0, 128) } : {}),
        },
      });

      res.json({
        sessionUri,
        sanitizedFileName: validation.sanitizedFileName,
        canonicalMime: validation.canonicalMime,
      });
    } catch (err) {
      handleDriveApiError(res, err, 'Failed to initialize resumable Google Drive upload');
    }
  },
);

// 6b. Upload a single binary chunk to an initiated resumable Drive session (with magic-byte check on chunk 0)
app.put(
  '/api/drive/upload-resumable/chunk',
  driveChunkRawParser,
  requireFirebaseAuth,
  requireOrgRoles(CONTENT_CREATOR_ROLES),
  requireBusinessAccess(),
  requireDriveAccessToken,
  driveLimiter,
  async (req: DriveAuthenticatedRequest, res) => {
    try {
      const sessionUri = String(req.headers['x-upload-session-uri'] || '');
      const offset = Number(req.headers['x-upload-offset'] || 0);
      const totalSize = Number(req.headers['x-upload-total-size'] || 0);
      const mimeType = String(req.headers['x-upload-mime-type'] || 'application/octet-stream');
      const fileName = decodeURIComponent(String(req.headers['x-upload-file-name'] || 'upload.webm'));
      const chunk = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);

      if (!sessionUri || !Number.isFinite(offset) || offset < 0 || !Number.isFinite(totalSize) || totalSize <= 0 || chunk.length === 0) {
        res.status(400).json({ error: 'Missing or invalid resumable chunk headers or body.' });
        return;
      }

      // Validate magic bytes on the very first chunk (offset === 0)
      if (offset === 0) {
        const headerValidation = validateUploadMetadataAndContent({
          fileName,
          mimeType,
          fileSize: totalSize,
          buffer: chunk,
        });
        if (!headerValidation.valid) {
          res.status(400).json({ error: headerValidation.error || 'First chunk content validation failed.' });
          return;
        }
      }

      const result = await uploadSingleResumableChunk({
        sessionUri,
        chunk,
        offset,
        totalSize,
        mimeType,
      });

      res.json(result);
    } catch (err) {
      handleDriveApiError(res, err, 'Failed to upload resumable Drive chunk');
    }
  },
);

// 7. Verify a Drive file exists and belongs to the authorized client project
app.post(
  '/api/drive/verify-file',
  requireFirebaseAuth,
  requireOrgRoles(CONTENT_CREATOR_ROLES),
  requireBusinessAccess(),
  requireDriveAccessToken,
  driveLimiter,
  async (req: DriveAuthenticatedRequest, res) => {
    const parsed = z
      .object({
        businessId: z.string().min(1).max(128),
        fileId: z.string().min(6).max(128),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid Drive file verification payload.' });
      return;
    }

    try {
      const businessId = req.verifiedBusinessId || parsed.data.businessId;
      const meta = await getDriveFileMetadata(req.driveAccessToken!, parsed.data.fileId);
      if (!meta || meta.trashed) {
        res.status(404).json({ exists: false, error: 'Google Drive file not found or trashed.' });
        return;
      }

      const ownership = await verifyDriveFileBelongsToBusiness({
        req,
        businessId,
        driveFileId: parsed.data.fileId,
        driveAppProperties: meta.appProperties,
      });
      if (!ownership.allowed) {
        res.status(403).json({ exists: false, error: ownership.reason });
        return;
      }

      res.json({ exists: true, file: meta });
    } catch (err) {
      handleDriveApiError(res, err, 'Failed to verify Google Drive file');
    }
  },
);

// 8. List files in a client or system Google Drive folder (Admin Storage Inspector)
app.get(
  '/api/drive/folder/:folderId/files',
  requireFirebaseAuth,
  requireOrgRoles(ADMIN_ROLES),
  requireDriveAccessToken,
  driveLimiter,
  async (req: DriveAuthenticatedRequest, res) => {
    const folderId = String(req.params['folderId'] || '');
    if (!isValidDriveId(folderId)) {
      res.status(400).json({ error: 'Invalid Drive folder ID.' });
      return;
    }
    try {
      const files = await listDriveFolderFiles(req.driveAccessToken!, folderId, 50);
      res.json({ folderId, files });
    } catch (err) {
      handleDriveApiError(res, err, 'Failed to list Google Drive folder files');
    }
  },
);

// 9. Authenticated Private File Delivery & Range Streaming Proxy (zero public Drive links)
app.get(
  '/api/drive/file/:fileId',
  requireFirebaseAuth,
  requireBusinessAccess(),
  requireDriveAccessToken,
  driveLimiter,
  async (req: DriveAuthenticatedRequest, res) => {
    const fileId = String(req.params['fileId'] || '');
    if (!isValidDriveId(fileId)) {
      res.status(400).json({ error: 'Invalid Google Drive file ID.' });
      return;
    }

    try {
      const businessId = req.verifiedBusinessId!;
      const accessToken = req.driveAccessToken!;
      const meta = await getDriveFileMetadata(accessToken, fileId);
      if (!meta || meta.trashed) {
        res.status(404).json({ error: 'File not found in Google Drive.' });
        return;
      }

      const ownership = await verifyDriveFileBelongsToBusiness({
        req,
        businessId,
        driveFileId: fileId,
        driveAppProperties: meta.appProperties,
      });
      if (!ownership.allowed) {
        res.status(403).json({ error: ownership.reason || 'Access denied for this Drive file.' });
        return;
      }

      const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range : undefined;
      const driveResp = await fetchDriveFileContent(accessToken, fileId, rangeHeader);
      if (!driveResp.ok && driveResp.status !== 206) {
        res.status(driveResp.status).json({ error: `Unable to stream file from Google Drive (${driveResp.status}).` });
        return;
      }

      const contentType = meta.mimeType || driveResp.headers.get('content-type') || 'application/octet-stream';
      const isDownload = req.query['download'] === '1';
      const safeName = (meta.name || 'asset').replace(/["\r\n]/g, '_');

      res.status(driveResp.status === 206 ? 206 : 200);
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader(
        'Content-Disposition',
        `${isDownload ? 'attachment' : 'inline'}; filename="${safeName}"`,
      );
      const contentRange = driveResp.headers.get('content-range');
      if (contentRange) {
        res.setHeader('Content-Range', contentRange);
      }
      const contentLength = driveResp.headers.get('content-length');
      if (contentLength) {
        res.setHeader('Content-Length', contentLength);
      }

      const buf = Buffer.from(await driveResp.arrayBuffer());
      res.send(buf);
    } catch (err) {
      handleDriveApiError(res, err, 'Failed to stream private file from Google Drive');
    }
  },
);

// 10. Authenticated Drive File Deletion (Account Managers & Admins only, strict tenant check)
app.delete(
  '/api/drive/file/:fileId',
  requireFirebaseAuth,
  requireOrgRoles(ACCOUNT_MANAGER_AND_UP),
  requireBusinessAccess(),
  requireDriveAccessToken,
  driveLimiter,
  async (req: DriveAuthenticatedRequest, res) => {
    const fileId = String(req.params['fileId'] || '');
    if (!isValidDriveId(fileId)) {
      res.status(400).json({ error: 'Invalid Google Drive file ID.' });
      return;
    }

    try {
      const businessId = req.verifiedBusinessId!;
      const accessToken = req.driveAccessToken!;
      const meta = await getDriveFileMetadata(accessToken, fileId);
      if (!meta || meta.trashed) {
        res.json({ deleted: true, alreadyMissing: true });
        return;
      }

      const ownership = await verifyDriveFileBelongsToBusiness({
        req,
        businessId,
        driveFileId: fileId,
        driveAppProperties: meta.appProperties,
      });
      if (!ownership.allowed) {
        res.status(403).json({ error: ownership.reason || 'Access denied for Drive file deletion.' });
        return;
      }

      await deleteDriveFile(accessToken, fileId);
      res.json({ deleted: true, fileId });
    } catch (err) {
      handleDriveApiError(res, err, 'Failed to delete file from Google Drive');
    }
  },
);

// Mount Vite middleware in dev or serve dist/ in production
async function startServer() {
  const port = Number(process.env['PORT'] || 3000);
  if (process.env['NODE_ENV'] !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve('dist');
    app.use(express.static(distPath));
    app.get(/.*/, (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`SocialPulse AI server running on http://0.0.0.0:${port}`);
  });
}

startServer();

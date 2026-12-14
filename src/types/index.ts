export type SocialPlatform = 'instagram' | 'facebook' | 'youtube' | 'linkedin' | 'tiktok' | 'x';

export type DataSource = 'oauth_api' | 'csv_import' | 'manual_entry' | 'demo_sample';

export const ORBIT_HAUS_ORG = {
  id: 'the-orbit-haus',
  name: 'The Orbit Haus',
  platformName: 'SocialPulse AI',
  superAdminEmail: 'shinoansonanand@gmail.com',
  driveOwnerEmail: 'thegreatwallofthailand@gmail.com',
  driveRootFolderId: '19fkoToJKbSAEB9iwunmE9WNnAcXVvdmZ',
  driveRootFolderUrl: 'https://drive.google.com/drive/folders/19fkoToJKbSAEB9iwunmE9WNnAcXVvdmZ',
} as const;

export type AssetMigrationStatus = 'legacy' | 'migrated' | 'verified' | 'cleaned' | 'failed';

export interface DriveConfigDoc {
  id: string;
  organizationId: string;
  expectedOwnerEmail: string;
  connectedEmail?: string;
  rootFolderId: string;
  rootFolderUrl: string;
  rootFolderName?: string;
  rootFolderVerified: boolean;
  systemFolderId?: string;
  migrationLogsFolderId?: string;
  auditExportsFolderId?: string;
  backupsFolderId?: string;
  clientsFolderId?: string;
  status: 'disconnected' | 'connected' | 'reauth_required';
  lastVerifiedAt?: string;
  lastQuotaBytes?: number;
  lastQuotaLimitBytes?: number;
  updatedByEmail?: string;
  updatedAt?: unknown;
}

export interface ClientDriveFolderMap {
  id: string;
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
  ownerId: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DriveMigrationJob {
  id: string;
  organizationId: string;
  status: 'idle' | 'scanning' | 'running' | 'paused' | 'completed' | 'failed';
  totalCandidates: number;
  processedCount: number;
  migratedCount: number;
  verifiedCount: number;
  skippedCount: number;
  failedCount: number;
  cleanedCount: number;
  lastProcessedKey?: string;
  startedByEmail: string;
  notes?: string;
  errors?: string[];
  startedAt: string;
  completedAt?: string;
  updatedAt?: unknown;
}

export type OrgRole =
  | 'super_admin'
  | 'agency_admin'
  | 'account_manager'
  | 'content_creator'
  | 'designer'
  | 'analyst'
  | 'client_viewer';

export const ORG_ROLE_META: Record<
  OrgRole,
  { label: string; description: string; canAccessAdminConsole: boolean }
> = {
  super_admin: {
    label: 'Super Admin',
    description: 'The Orbit Haus owner. Ultimate platform control, team, credentials, and all client projects.',
    canAccessAdminConsole: true,
  },
  agency_admin: {
    label: 'Agency Admin',
    description: 'Manages team, client projects, operations, automation, and publishing permissions.',
    canAccessAdminConsole: true,
  },
  account_manager: {
    label: 'Account Manager',
    description: 'Manages assigned client projects, approvals, scheduling, social accounts, and publishing.',
    canAccessAdminConsole: false,
  },
  content_creator: {
    label: 'Content Creator',
    description: 'Generates and edits copy, posts, carousels, captions, and video scripts for assigned clients.',
    canAccessAdminConsole: false,
  },
  designer: {
    label: 'Designer',
    description: 'Manages brand visual assets, graphic layouts, design variations, and Video Studio production.',
    canAccessAdminConsole: false,
  },
  analyst: {
    label: 'Analyst',
    description: 'Views analytics, competitor intelligence, audience insights, and creates client reports.',
    canAccessAdminConsole: false,
  },
  client_viewer: {
    label: 'Client Viewer',
    description: 'Restricted read-only access to their own assigned project content, analytics, and reports.',
    canAccessAdminConsole: false,
  },
};

export type BusinessRole = 'owner' | 'admin' | 'manager' | 'analyst' | 'viewer';

export type DateRangePreset = '7d' | '30d' | '90d' | '180d' | 'custom';

export type NavSection =
  | 'overview'
  | 'orbit-admin'
  | 'projects'
  | 'accounts'
  | 'content-factory'
  | 'video-studio'
  | 'calendar'
  | 'approvals'
  | 'marketing-manager'
  | 'analytics'
  | 'competitors'
  | 'reports'
  | 'settings';

export type ProjectTab =
  | 'overview'
  | 'brand-profile'
  | 'social-accounts'
  | 'content-factory'
  | 'video-studio'
  | 'calendar'
  | 'approvals'
  | 'analytics'
  | 'campaigns'
  | 'automation';

export type ContentCategory = 'static_post' | 'carousel' | 'short_video' | 'story';

export type ApprovalStatus =
  | 'ai_generating'
  | 'draft'
  | 'ready_for_review'
  | 'approved'
  | 'scheduled'
  | 'published'
  | 'failed';

export type DimensionPreset =
  | 'ig_square'
  | 'ig_portrait'
  | 'ig_story'
  | 'reel_cover'
  | 'fb_post'
  | 'linkedin_post';

export const DIMENSION_PRESETS: Record<
  DimensionPreset,
  { label: string; width: number; height: number; ratioLabel: string; platforms: SocialPlatform[] }
> = {
  ig_square: {
    label: 'Instagram Square',
    width: 1080,
    height: 1080,
    ratioLabel: '1080 × 1080 (1:1)',
    platforms: ['instagram', 'facebook', 'linkedin'],
  },
  ig_portrait: {
    label: 'Instagram Portrait',
    width: 1080,
    height: 1350,
    ratioLabel: '1080 × 1350 (4:5)',
    platforms: ['instagram', 'facebook'],
  },
  ig_story: {
    label: 'Instagram Story',
    width: 1080,
    height: 1920,
    ratioLabel: '1080 × 1920 (9:16)',
    platforms: ['instagram', 'facebook'],
  },
  reel_cover: {
    label: 'Reel / Short / TikTok',
    width: 1080,
    height: 1920,
    ratioLabel: '1080 × 1920 (9:16)',
    platforms: ['instagram', 'tiktok', 'youtube', 'facebook'],
  },
  fb_post: {
    label: 'Facebook Post',
    width: 1200,
    height: 630,
    ratioLabel: '1200 × 630 (1.91:1)',
    platforms: ['facebook', 'x'],
  },
  linkedin_post: {
    label: 'LinkedIn Post',
    width: 1200,
    height: 627,
    ratioLabel: '1200 × 627 (1.91:1)',
    platforms: ['linkedin', 'x'],
  },
};

export interface PlatformMetadata {
  id: SocialPlatform;
  name: string;
  apiName: string;
  developerPortal: string;
  approvalNotes: string;
  publishingNotes: string;
  supportsDirectPublish: boolean;
  refreshCadence: string;
  defaultAvailableMetrics: string[];
  defaultUnavailableMetrics: string[];
  color: string;
}

export const PLATFORM_META: Record<SocialPlatform, PlatformMetadata> = {
  instagram: {
    id: 'instagram',
    name: 'Instagram',
    apiName: 'Instagram Graph API',
    developerPortal: 'https://developers.facebook.com/apps/',
    approvalNotes:
      'Requires a Meta Developer App with instagram_basic, instagram_manage_insights, and instagram_content_publish permissions for Business/Creator accounts linked to a Facebook Page.',
    publishingNotes:
      'Supports direct photo/carousel/Reel container publishing via Instagram Graph API once Meta App Review approves instagram_content_publish.',
    supportsDirectPublish: true,
    refreshCadence: 'Every 6 hours (rate-limited by Meta Graph API)',
    defaultAvailableMetrics: [
      'Followers',
      'Follower Growth',
      'Reach',
      'Impressions',
      'Accounts Engaged',
      'Likes',
      'Comments',
      'Shares',
      'Saves',
      'Reel Views',
      'Profile Visits',
      'Website Clicks',
      'Engagement Rate',
    ],
    defaultUnavailableMetrics: [
      'Competitor Private Reach',
      'Story Exit Tap Breakdown (expired >24h)',
    ],
    color: '#E1306C',
  },
  facebook: {
    id: 'facebook',
    name: 'Facebook Pages',
    apiName: 'Meta Graph API',
    developerPortal: 'https://developers.facebook.com/apps/',
    approvalNotes:
      'Requires Meta App Review for pages_read_engagement, pages_manage_posts, read_insights, and pages_show_list scopes.',
    publishingNotes:
      'Supports direct Page feed post and photo/video publishing via Meta Graph API once pages_manage_posts is approved.',
    supportsDirectPublish: true,
    refreshCadence: 'Every 6 hours',
    defaultAvailableMetrics: [
      'Page Followers',
      'Page Reach',
      'Post Engagement',
      'Reactions',
      'Comments',
      'Shares',
      'Video Views',
      'Page Visits',
      'Audience Growth',
    ],
    defaultUnavailableMetrics: ['Personal Profile Analytics (Pages only)'],
    color: '#1877F2',
  },
  youtube: {
    id: 'youtube',
    name: 'YouTube',
    apiName: 'YouTube Data API v3 & YouTube Analytics API',
    developerPortal: 'https://console.cloud.google.com/apis/credentials',
    approvalNotes:
      'Requires Google Cloud OAuth consent screen with youtube.readonly, yt-analytics.readonly, and youtube.upload for publishing.',
    publishingNotes:
      'YouTube Shorts/Videos require verified Google Cloud OAuth audit for public youtube.upload; unverified apps upload as private only or use manual export.',
    supportsDirectPublish: false,
    refreshCadence: 'Daily (YouTube Analytics has 24-48h reporting lag)',
    defaultAvailableMetrics: [
      'Subscribers',
      'Views',
      'Watch Time (mins)',
      'Avg View Duration',
      'Likes',
      'Comments',
      'Shares',
      'Top Videos',
      'Subscriber Growth',
    ],
    defaultUnavailableMetrics: ['Real-time Thumbnail CTR (studio-restricted on some channels)'],
    color: '#FF0000',
  },
  linkedin: {
    id: 'linkedin',
    name: 'LinkedIn',
    apiName: 'LinkedIn Community Management API',
    developerPortal: 'https://www.linkedin.com/developers/apps',
    approvalNotes:
      'Requires LinkedIn Marketing/Community Management API approval with r_organization_social, w_organization_social, and rw_organization_admin scopes.',
    publishingNotes:
      'Supports direct text/image Organization posts via LinkedIn Posts API when w_organization_social is granted.',
    supportsDirectPublish: true,
    refreshCadence: 'Every 12 hours',
    defaultAvailableMetrics: [
      'Followers',
      'Impressions',
      'Reactions',
      'Comments',
      'Reposts',
      'Engagement Rate',
      'Page Visitors',
    ],
    defaultUnavailableMetrics: [
      'Personal Profile Analytics (Organization Pages only)',
      'Demographics (<100 followers)',
    ],
    color: '#0A66C2',
  },
  tiktok: {
    id: 'tiktok',
    name: 'TikTok',
    apiName: 'TikTok Display & Content Posting API v2',
    developerPortal: 'https://developers.tiktok.com/',
    approvalNotes:
      'Requires TikTok for Developers app approval with user.info.stats, video.list, and video.publish scopes.',
    publishingNotes:
      'Direct video publishing requires audited TikTok Content Posting API approval; export finished video + caption kit for immediate posting.',
    supportsDirectPublish: false,
    refreshCadence: 'Every 12 hours',
    defaultAvailableMetrics: [
      'Followers',
      'Video Views',
      'Likes',
      'Comments',
      'Shares',
      'Video Performance',
    ],
    defaultUnavailableMetrics: [
      'Granular Audience Demographics (Business API restricted)',
      'Website Link Clicks',
    ],
    color: '#0F172A',
  },
  x: {
    id: 'x',
    name: 'X (Twitter)',
    apiName: 'X API v2 (OAuth 2.0 PKCE)',
    developerPortal: 'https://developer.x.com/en/portal/dashboard',
    approvalNotes:
      'Requires X Developer Basic or Pro tier for non-public metrics via tweet.read, tweet.write, and users.read.',
    publishingNotes:
      'Supports direct text post publishing via X API v2 (/2/tweets) when tweet.write scope is authorized.',
    supportsDirectPublish: true,
    refreshCadence: 'Every 12 hours (strict API tier rate limits)',
    defaultAvailableMetrics: ['Followers', 'Likes', 'Reposts', 'Replies', 'Engagement Rate'],
    defaultUnavailableMetrics: [
      'Organic Impressions (requires Basic+ X API tier)',
      'Audience Age/Gender',
    ],
    color: '#334155',
  },
};

export const DATA_SOURCE_LABELS: Record<DataSource, string> = {
  oauth_api: 'Connected API',
  csv_import: 'CSV Import',
  manual_entry: 'Manual Entry',
  demo_sample: 'Demo Sample',
};

export const APPROVAL_STATUS_LABELS: Record<ApprovalStatus, string> = {
  ai_generating: 'AI Generating',
  draft: 'Draft',
  ready_for_review: 'Ready for Review',
  approved: 'Approved',
  scheduled: 'Scheduled',
  published: 'Published',
  failed: 'Failed',
};

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  photoURL?: string;
  activeBusinessId?: string;
  theme: 'light' | 'dark';
}

export interface Business {
  id: string;
  organizationId?: string;
  organizationName?: string;
  assignedMemberUids?: string[];
  name: string;
  category: string;
  description?: string;
  location?: string;
  contactInfo?: string;
  productsAndServices?: string;
  uniqueSellingPoints?: string;
  targetAudience?: string;
  mainCompetitors?: string;
  marketingObjectives?: string[];
  brandTone?: string;
  primaryColor?: string;
  secondaryColor?: string;
  typographyPreference?: string;
  visualStyle?: string;
  logoDataUrl?: string;
  logoDriveFileId?: string;
  logoDriveFileName?: string;
  logoDriveMimeType?: string;
  logoMigrationStatus?: AssetMigrationStatus;
  brandGuidelinesNotes?: string;
  website?: string;
  projectStatus?: 'active' | 'archived' | 'suspended';
  demoMode: boolean;
  ownerId: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface OrganizationDoc {
  id: string;
  name: string;
  platformName: string;
  superAdminUid?: string;
  superAdminEmail: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface OrgMember {
  id: string;
  uid?: string;
  email: string;
  displayName: string;
  title?: string;
  role: OrgRole;
  status: 'active' | 'suspended';
  assignedBusinessIds: string[];
  organizationId: string;
  invitedFromId?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PlatformConfig {
  id: string;
  organizationId: string;
  organizationName: string;
  platformName: string;
  geminiTextModel: string;
  geminiTtsModel: string;
  imageEngineMode: string;
  videoEngineMode: string;
  defaultRequireHumanApproval: boolean;
  allowAutoPublishGlobally: boolean;
  monthlyAiBudgetUsd: number;
  updatedByEmail?: string;
  updatedAt?: unknown;
}

export interface AIUsageLog {
  id: string;
  organizationId: string;
  businessId?: string;
  businessName?: string;
  operation: string;
  model: string;
  estimatedInputTokens?: number;
  estimatedOutputTokens?: number;
  estimatedCostUsd: number;
  actorUid: string;
  actorEmail: string;
  createdAt?: unknown;
}

export interface SystemAuditLog {
  id: string;
  organizationId: string;
  businessId?: string;
  businessName?: string;
  actorUid: string;
  actorEmail: string;
  actorRole?: string;
  action: string;
  resourceType: string;
  resourceId?: string;
  details?: string;
  createdAt?: unknown;
}

export interface AgencyClientRollup {
  business: Business;
  connectedAccountsCount: number;
  totalFollowers: number;
  totalReach: number;
  totalEngagement: number;
  generatedPostsCount: number;
  publishedPostsCount: number;
  scheduledPostsCount: number;
  pendingApprovalCount: number;
  failedJobsCount: number;
  reportsCount: number;
}

export interface ClientBrandProfile {
  id: string;
  brandSummary: string;
  brandPersonality: string[];
  positioningStatement: string;
  audiencePersona: string;
  coreOfferings: string[];
  messagingPillars: string[];
  visualDirectionRules: string;
  contentThemes: string[];
  competitiveDifferentiators: string[];
  dosAndDonts: {
    dos: string[];
    donts: string[];
  };
  analyzedAssetCount?: number;
  analyzedAt: string;
  ownerId: string;
}

export type ClientAssetType =
  | 'logo'
  | 'brand_guideline'
  | 'product_photo'
  | 'service_photo'
  | 'reference_image'
  | 'business_video'
  | 'marketing_material';

export interface ClientAsset {
  id: string;
  name: string;
  assetType: ClientAssetType;
  mimeType: string;
  dataUrl?: string;
  notes?: string;
  driveFileId?: string;
  driveFolderId?: string;
  driveFileName?: string;
  fileSize?: number;
  checksumSha256?: string;
  storageProvider?: 'google_drive' | 'legacy_base64';
  migrationStatus?: AssetMigrationStatus;
  extractedText?: string;
  ownerId: string;
  createdAt?: unknown;
}

export interface MultiCaptionSet {
  primary: string;
  alternative: string;
  short: string;
  long: string;
  professional: string;
  promotional: string;
  storytelling: string;
  platformAdapted?: Partial<Record<SocialPlatform, string>>;
}

export type DesignLayoutTemplate =
  | 'editorial_split'
  | 'bold_poster'
  | 'product_spotlight'
  | 'minimal_frame';

export interface PostDesignSpec {
  variationName: string;
  layout: DesignLayoutTemplate;
  headline: string;
  subheadline: string;
  eyebrow: string;
  ctaLabel: string;
  backgroundStyle: 'solid_primary' | 'solid_dark' | 'light_clean' | 'gradient_brand';
  accentColor: string;
  textColor: string;
  visualMood: string;
  assetId?: string;
}

export interface CarouselSlideSpec {
  slideNumber: number;
  headline: string;
  body: string;
  visualCue: string;
  cta?: string;
}

export interface GeneratedPost {
  id: string;
  title: string;
  contentType: ContentCategory;
  subType: string;
  platform: SocialPlatform;
  dimensionPreset: DimensionPreset;
  objective: string;
  topic: string;
  language: string;
  hook: string;
  cta: string;
  hashtags: string[];
  captions: MultiCaptionSet;
  activeCaptionVariant: keyof Omit<MultiCaptionSet, 'platformAdapted'>;
  designSpec: PostDesignSpec;
  designVariations: PostDesignSpec[];
  selectedVariationIndex: number;
  carouselSlides?: CarouselSlideSpec[];
  storyInteractive?: {
    interactiveType: 'poll' | 'question' | 'quiz' | 'countdown' | 'cta_sticker';
    prompt: string;
    options?: string[];
  };
  customImageDataUrl?: string;
  renderedImageDriveFileId?: string;
  renderedImageFileName?: string;
  renderedImageSize?: number;
  carouselSlideDriveFileIds?: string[];
  carouselZipDriveFileId?: string;
  carouselZipFileName?: string;
  storageProvider?: 'google_drive' | 'legacy_base64';
  migrationStatus?: AssetMigrationStatus;
  status: ApprovalStatus;
  revisionNotes?: string;
  scheduledDate?: string;
  scheduledTime?: string;
  publishedAt?: string;
  externalPostId?: string;
  publishError?: string;
  ownerId: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface VideoSceneSpec {
  sceneNumber: number;
  durationSeconds: number;
  headline: string;
  subtitleText: string;
  narrationLine: string;
  visualDirection: string;
  motionCue: 'zoom_in' | 'pan_left' | 'pan_right' | 'fade_rise';
  accentHex?: string;
}

export interface GeneratedVideo {
  id: string;
  title: string;
  platform: SocialPlatform;
  videoType: string;
  topic: string;
  objective: string;
  durationSeconds: number;
  aspectRatio: '9:16' | '16:9' | '1:1';
  language: string;
  style: string;
  concept: string;
  openingHook: string;
  fullScript: string;
  endingCta: string;
  scenes: VideoSceneSpec[];
  subtitlesSrt: string;
  captions: MultiCaptionSet;
  hashtags: string[];
  renderEngine: string;
  voiceOverIncluded: boolean;
  videoDriveFileId?: string;
  videoFileName?: string;
  videoMimeType?: string;
  videoFileSize?: number;
  audioDriveFileId?: string;
  audioFileName?: string;
  subtitleDriveFileId?: string;
  subtitleFileName?: string;
  storageProvider?: 'google_drive' | 'local_session';
  status:
    | 'queued'
    | 'generating_script'
    | 'rendering'
    | 'draft'
    | 'ready_for_review'
    | 'approved'
    | 'scheduled'
    | 'published'
    | 'failed';
  revisionNotes?: string;
  scheduledDate?: string;
  scheduledTime?: string;
  publishedAt?: string;
  externalPostId?: string;
  publishError?: string;
  ownerId: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PublishingJob {
  id: string;
  contentId: string;
  contentKind: 'post' | 'video';
  platform: SocialPlatform;
  idempotencyKey: string;
  status: 'queued' | 'publishing' | 'published' | 'manual_export_required' | 'failed';
  attempts: number;
  externalPostId?: string;
  message?: string;
  scheduledFor?: string;
  ownerId: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AutomationSettings {
  id: string;
  autoContentGeneration: boolean;
  autoCaptionGeneration: boolean;
  autoHashtagGeneration: boolean;
  autoCalendarGeneration: boolean;
  scheduledAnalyticsSync: boolean;
  aiPerformanceAnalysis: boolean;
  autoContentSuggestions: boolean;
  requireHumanApproval: boolean;
  autoPublishEnabled: boolean;
  defaultLanguage: string;
  postingCadencePerWeek: number;
  ownerId: string;
}

export interface BusinessMember {
  id: string;
  uid: string;
  email: string;
  displayName: string;
  role: BusinessRole;
  ownerId: string;
}

export interface SocialAccount {
  id: string;
  platform: SocialPlatform;
  accountName: string;
  username: string;
  profileImage?: string;
  status: 'connected' | 'reauth_required' | 'disconnected' | 'demo';
  dataSource: DataSource;
  lastSyncedAt?: string;
  followers: number;
  grantedPermissions?: string[];
  availableMetrics?: string[];
  unavailableMetrics?: string[];
  ownerId: string;
}

export interface AnalyticsSnapshot {
  id: string;
  accountId: string;
  platform: SocialPlatform;
  date: string; // YYYY-MM-DD
  dataSource: DataSource;
  followers: number;
  followerChange: number;
  reach: number;
  impressions: number;
  engagement: number;
  likes: number;
  comments: number;
  shares: number;
  saves: number;
  videoViews: number;
  watchTimeMinutes: number;
  profileVisits: number;
  websiteClicks: number;
  engagementRate: number;
  ownerId: string;
}

export interface PostAIAnalysis {
  verdict: string;
  hookAssessment: string;
  captionAssessment: string;
  formatAssessment: string;
  ctaAssessment: string;
  improvements: string[];
  analyzedAt: string;
}

export interface SocialPost {
  id: string;
  accountId: string;
  platform: SocialPlatform;
  title: string;
  caption: string;
  format: string;
  publishedAt: string;
  mediaUrl?: string;
  dataSource: DataSource;
  views: number;
  reach: number;
  impressions: number;
  likes: number;
  comments: number;
  shares: number;
  saves: number;
  engagementRate: number;
  aiAnalysis?: PostAIAnalysis;
  ownerId: string;
}

export interface CompetitorAIComparison {
  doingBetter: string[];
  workingStrategies: string[];
  missedOpportunities: string[];
  differentiationPlan: string[];
  uniqueAngles: string[];
  unavailableDataCaveat: string;
  analyzedAt: string;
}

export interface Competitor {
  id: string;
  businessName: string;
  platform: SocialPlatform;
  profileUrl?: string;
  username: string;
  dataSource: 'oauth_api' | 'manual_entry' | 'demo_sample';
  followers: number;
  postingFrequencyPerWeek?: number;
  publicEngagementRate?: number;
  contentThemes?: string[];
  hashtagPatterns?: string[];
  positioning?: string;
  brandMessaging?: string;
  unavailableMetrics?: string[];
  aiComparison?: CompetitorAIComparison;
  ownerId: string;
}

export interface AudienceDemographicsData {
  ageGroups?: { label: string; percentage: number }[];
  genderSplit?: { label: string; percentage: number }[];
  topGeographies?: { label: string; percentage: number }[];
  activeDays?: { day: string; score: number }[];
  activeHours?: { hour: string; score: number }[];
}

export interface AudienceGapAnalysis {
  alignmentScoreEstimate: number;
  summary: string;
  alignedSegments: string[];
  gapsIdentified: string[];
  recommendations: string[];
  dataLimitations: string;
  analyzedAt: string;
}

export interface AudienceProfile {
  id: string;
  profileType: 'icp' | 'platform_snapshot';
  platform: string;
  dataSource: DataSource;
  ageRange?: string;
  genderFocus?: string;
  locations?: string[];
  interests?: string[];
  painPoints?: string;
  demographicsData?: AudienceDemographicsData;
  aiGapAnalysis?: AudienceGapAnalysis;
  ownerId: string;
}

export interface ContentIdea {
  id: string;
  title: string;
  objective: string;
  targetAudience?: string;
  hook: string;
  caption: string;
  cta?: string;
  hashtags?: string[];
  platform: SocialPlatform;
  format: string;
  contentPillar?: string;
  creativeDirection?: string;
  bestTimeToTest?: string;
  scheduledDate?: string;
  status: 'draft' | 'scheduled' | 'published';
  ownerId: string;
}

export interface CampaignAIOptimization {
  summary: string;
  strengths: string[];
  bottlenecks: string[];
  optimizations: {
    action: string;
    estimatedImpact: string;
    priority: 'High' | 'Medium' | 'Low';
  }[];
  analyzedAt: string;
}

export interface Campaign {
  id: string;
  name: string;
  objective: string;
  startDate: string;
  endDate: string;
  targetAudience?: string;
  platforms?: SocialPlatform[];
  budget: number;
  status: 'planned' | 'active' | 'paused' | 'completed';
  postsPublished: number;
  reach: number;
  engagement: number;
  clicks: number;
  leads: number;
  conversions: number;
  dataSource: DataSource;
  aiOptimization?: CampaignAIOptimization;
  ownerId: string;
}

export interface GrowthRecommendationItem {
  id: string;
  category: string;
  problemIdentified: string;
  evidenceFromData: string;
  recommendedAction: string;
  reasonBehindAction: string;
  expectedOutcomeEstimate: string;
  priority: 'High' | 'Medium' | 'Low';
  suggestedTimeline: string;
}

export interface GrowthScoreFactors {
  engagement: number;
  followerGrowth: number;
  contentConsistency: number;
  reachTrend: number;
  audienceInteraction: number;
  contentPerformance: number;
}

export interface AIRecommendationDoc {
  id: string;
  growthScore: number;
  scoreFactors?: GrowthScoreFactors;
  summary: string;
  recommendations: GrowthRecommendationItem[];
  dataSourceContext?: string;
  ownerId: string;
  createdAt?: unknown;
}

export interface AIConversation {
  id: string;
  title: string;
  ownerId: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AIConversationMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  dataContextSummary?: string;
  ownerId: string;
  createdAt?: unknown;
}

export interface ReportDoc {
  id: string;
  title: string;
  reportType: 'weekly' | 'monthly' | 'quarterly' | 'custom' | 'competitor' | 'campaign';
  dateRangeStart: string;
  dateRangeEnd: string;
  executiveSummary: string;
  metricsSnapshot?: Record<string, string | number>;
  aiInsights?: string[];
  nextSteps?: string[];
  ownerId: string;
  createdAt?: unknown;
}

export interface NotificationItem {
  id: string;
  title: string;
  message: string;
  severity: 'info' | 'warning' | 'error' | 'success';
  read: boolean;
  ownerId: string;
  createdAt?: unknown;
}

export interface AuditLogItem {
  id: string;
  actorUid: string;
  actorEmail: string;
  action: string;
  resourceType: string;
  resourceId?: string;
  details?: string;
  ownerId: string;
  createdAt?: unknown;
}

export interface HashtagResearchResult {
  sourceDisclaimer: string;
  relevantHashtags: { tag: string; intent: string; relevance: 'High' | 'Medium' }[];
  nicheHashtags: { tag: string; intent: string; relevance: 'High' | 'Medium' }[];
  locationHashtags: { tag: string; intent: string; relevance: 'High' | 'Medium' }[];
  industryKeywords: { keyword: string; intent: string }[];
  contentKeywords: { keyword: string; intent: string }[];
  searchFriendlyPhrases: { phrase: string; suggestedUse: string }[];
}

export interface OAuthPlatformConfigStatus {
  platform: SocialPlatform;
  configured: boolean;
  callbackUrl: string;
  requiredEnvVars: string[];
  developerPortal: string;
  approvalNotes: string;
}

export interface MarketingManagerPlan {
  weeklyStrategy: string[];
  monthlyStrategy: string[];
  contentGaps: string[];
  nextPostsToPublish: {
    title: string;
    platform: SocialPlatform;
    format: string;
    rationale: string;
  }[];
  campaignIdeas: {
    name: string;
    objective: string;
    concept: string;
    platforms: string[];
  }[];
  promotionalOpportunities: string[];
  audienceGrowthTactics: string[];
  engagementImprovements: string[];
  leadGenerationIdeas: string[];
  competitorDifferentiation: string[];
  performanceFeedbackLoop: {
    dataSourceBasis: string;
    winningPatterns: string[];
    underperformingPatterns: string[];
    adaptiveRuleRecommendations: string[];
  };
}

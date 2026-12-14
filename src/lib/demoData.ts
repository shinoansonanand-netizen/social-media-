import type { User } from 'firebase/auth';
import {
  batchAddSnapshots,
  createCampaign,
  createCompetitor,
  createSocialPost,
  saveAudienceProfile,
  saveSocialAccount,
  updateBusinessWorkspace,
  logAuditEvent,
} from './firestoreService';
import { PLATFORM_META } from '../types';
import type { SocialPlatform } from '../types';

const DEMO_AVATAR_BISTRO = '/src/assets/images/brand_avatar_bistro_1797226940917.jpg';
const DEMO_POST_REEL = '/src/assets/images/post_preview_reel_1797226941884.jpg';
const DEMO_POST_CAROUSEL = '/src/assets/images/post_preview_carousel_1797226942663.jpg';
const DEMO_POST_VIDEO = '/src/assets/images/post_preview_video_1797226943159.jpg';

function isoDateDaysAgo(daysAgo: number): string {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  return d.toISOString().slice(0, 10);
}

/**
 * Loads clearly labeled "demo_sample" demonstration data ONLY when the user
 * explicitly activates Demo Mode. Every single document is permanently marked
 * with `dataSource: 'demo_sample'` so the UI distinguishes it from real API/CSV data.
 */
export async function seedDemoModeData(businessId: string, user: User, businessName: string) {
  const ownerId = user.uid;
  const handleBase = businessName
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 18) || 'brand';

  const demoAccounts: Array<{
    id: string;
    platform: SocialPlatform;
    accountName: string;
    username: string;
    followers: number;
  }> = [
    {
      id: 'demo_ig',
      platform: 'instagram',
      accountName: `${businessName} Official`,
      username: `@${handleBase}`,
      followers: 28450,
    },
    {
      id: 'demo_yt',
      platform: 'youtube',
      accountName: `${businessName} Studio`,
      username: `@${handleBase}tv`,
      followers: 14200,
    },
    {
      id: 'demo_li',
      platform: 'linkedin',
      accountName: businessName,
      username: `company/${handleBase}`,
      followers: 9640,
    },
    {
      id: 'demo_tt',
      platform: 'tiktok',
      accountName: `${businessName} Clips`,
      username: `@${handleBase}.daily`,
      followers: 19380,
    },
  ];

  for (const acc of demoAccounts) {
    await saveSocialAccount(
      businessId,
      {
        platform: acc.platform,
        accountName: acc.accountName,
        username: acc.username,
        profileImage: DEMO_AVATAR_BISTRO,
        status: 'demo',
        dataSource: 'demo_sample',
        lastSyncedAt: new Date().toISOString(),
        followers: acc.followers,
        availableMetrics: PLATFORM_META[acc.platform].defaultAvailableMetrics,
        unavailableMetrics: PLATFORM_META[acc.platform].defaultUnavailableMetrics,
        ownerId,
      },
      acc.id,
    );
  }

  // Generate 30 days of realistic, non-random deterministic sample snapshots (every 2 days = 15 points x 4 platforms = 60 docs)
  const snapshots: Parameters<typeof batchAddSnapshots>[1] = [];
  const baseCurves: Record<string, { startF: number; dailyGain: number; baseReach: number; er: number }> = {
    demo_ig: { startF: 26800, dailyGain: 55, baseReach: 14200, er: 4.8 },
    demo_yt: { startF: 13500, dailyGain: 23, baseReach: 9400, er: 3.9 },
    demo_li: { startF: 9120, dailyGain: 17, baseReach: 6200, er: 3.4 },
    demo_tt: { startF: 17900, dailyGain: 49, baseReach: 22800, er: 6.1 },
  };

  for (let i = 30; i >= 0; i -= 2) {
    const dayIndex = 30 - i;
    const wave = Math.sin(dayIndex * 0.45) * 0.18 + 1;
    const date = isoDateDaysAgo(i);

    for (const acc of demoAccounts) {
      const cfg = baseCurves[acc.id];
      const followers = Math.round(cfg.startF + cfg.dailyGain * dayIndex);
      const followerChange = Math.round(cfg.dailyGain * 2 * (0.85 + (dayIndex % 3) * 0.15));
      const reach = Math.round(cfg.baseReach * wave);
      const impressions = Math.round(reach * 1.38);
      const engagementRate = Number((cfg.er * (0.9 + (dayIndex % 4) * 0.06)).toFixed(2));
      const engagement = Math.round((reach * engagementRate) / 100);
      const likes = Math.round(engagement * 0.68);
      const comments = Math.round(engagement * 0.11);
      const shares = Math.round(engagement * 0.12);
      const saves = Math.max(0, engagement - likes - comments - shares);

      snapshots.push({
        customId: `${acc.id}_${date}`,
        accountId: acc.id,
        platform: acc.platform,
        date,
        dataSource: 'demo_sample',
        followers,
        followerChange,
        reach,
        impressions,
        engagement,
        likes,
        comments,
        shares,
        saves,
        videoViews: acc.platform === 'youtube' || acc.platform === 'tiktok' ? Math.round(impressions * 0.82) : Math.round(reach * 0.45),
        watchTimeMinutes: acc.platform === 'youtube' ? Math.round(reach * 2.4) : 0,
        profileVisits: Math.round(reach * 0.065),
        websiteClicks: Math.round(reach * 0.019),
        engagementRate,
        ownerId,
      });
    }
  }

  await batchAddSnapshots(businessId, snapshots);

  // Sample Posts (8 varied posts across high and low performers)
  const demoPosts = [
    {
      id: 'demo_post_1',
      accountId: 'demo_ig',
      platform: 'instagram' as SocialPlatform,
      title: 'Behind the Pass: 45-Second Seasonal Plating Breakdown',
      caption: 'Most guests only see the final plate — here is the 45-second choreography before dinner service opens. Save this if you love culinary craft, and tap our bio link for weekend reservations.',
      format: 'Reel',
      publishedAt: isoDateDaysAgo(3),
      mediaUrl: DEMO_POST_REEL,
      views: 48200,
      reach: 39600,
      impressions: 54100,
      likes: 2890,
      comments: 184,
      shares: 412,
      saves: 625,
      engagementRate: 8.52,
    },
    {
      id: 'demo_post_2',
      accountId: 'demo_tt',
      platform: 'tiktok' as SocialPlatform,
      title: '3 Mistakes Customers Make Before Choosing Artisanal Linen',
      caption: 'Stop washing natural weave on hot cycles. Here are the 3 care rules that double garment life in 20 seconds. Comment "GUIDE" for our full care checklist.',
      format: 'Short Video',
      publishedAt: isoDateDaysAgo(5),
      mediaUrl: DEMO_POST_CAROUSEL,
      views: 61400,
      reach: 52100,
      impressions: 67800,
      likes: 3420,
      comments: 218,
      shares: 530,
      saves: 410,
      engagementRate: 7.45,
    },
    {
      id: 'demo_post_3',
      accountId: 'demo_yt',
      platform: 'youtube' as SocialPlatform,
      title: 'How We Built Our In-House Production Studio Under $4,500',
      caption: 'Full gear breakdown, lighting placement, and workflow lessons from filming 60 short-form brand videos in-house over 90 days. Timestamps in description.',
      format: 'Long-Form Video',
      publishedAt: isoDateDaysAgo(7),
      mediaUrl: DEMO_POST_VIDEO,
      views: 19400,
      reach: 16800,
      impressions: 28500,
      likes: 1120,
      comments: 146,
      shares: 234,
      saves: 318,
      engagementRate: 6.38,
    },
    {
      id: 'demo_post_4',
      accountId: 'demo_ig',
      platform: 'instagram' as SocialPlatform,
      title: '5-Slide Lookbook: Autumn Texture & Craftsmanship Carousel',
      caption: 'Swipe through every stitch detail from our small-batch autumn capsule. Which colorway belongs in your rotation? Vote 1–4 below.',
      format: 'Carousel',
      publishedAt: isoDateDaysAgo(10),
      mediaUrl: DEMO_POST_CAROUSEL,
      views: 18900,
      reach: 16400,
      impressions: 22100,
      likes: 980,
      comments: 74,
      shares: 112,
      saves: 295,
      engagementRate: 5.14,
    },
    {
      id: 'demo_post_5',
      accountId: 'demo_li',
      platform: 'linkedin' as SocialPlatform,
      title: 'Q3 Retention Lessons: Why Repeat Customers Beat Viral Spikes',
      caption: 'After reviewing 18 months of retention cohorts, community touchpoints drove 3.2x higher LTV than one-off viral giveaways. Here is our 4-part framework.',
      format: 'Document Carousel',
      publishedAt: isoDateDaysAgo(12),
      mediaUrl: DEMO_POST_VIDEO,
      views: 11200,
      reach: 9850,
      impressions: 14300,
      likes: 418,
      comments: 62,
      shares: 84,
      saves: 140,
      engagementRate: 4.92,
    },
    {
      id: 'demo_post_6',
      accountId: 'demo_ig',
      platform: 'instagram' as SocialPlatform,
      title: 'Weekend Hours & Holiday Schedule Graphic',
      caption: 'Quick reminder: we are open Friday through Sunday 10am–8pm this week.',
      format: 'Static Image',
      publishedAt: isoDateDaysAgo(15),
      mediaUrl: '',
      views: 4100,
      reach: 3820,
      impressions: 4650,
      likes: 112,
      comments: 6,
      shares: 8,
      saves: 14,
      engagementRate: 1.48,
    },
    {
      id: 'demo_post_7',
      accountId: 'demo_li',
      platform: 'linkedin' as SocialPlatform,
      title: 'Company Press Link Share — Industry Directory Mention',
      caption: 'Proud to be included in this year’s regional directory. Link below.',
      format: 'Link Post',
      publishedAt: isoDateDaysAgo(19),
      mediaUrl: '',
      views: 2950,
      reach: 2610,
      impressions: 3200,
      likes: 58,
      comments: 4,
      shares: 5,
      saves: 3,
      engagementRate: 1.12,
    },
    {
      id: 'demo_post_8',
      accountId: 'demo_tt',
      platform: 'tiktok' as SocialPlatform,
      title: 'Unedited Stockroom Unboxing Clip (No Hook)',
      caption: 'New boxes arrived today! #smallbusiness #unboxing',
      format: 'Short Video',
      publishedAt: isoDateDaysAgo(22),
      mediaUrl: '',
      views: 3640,
      reach: 3120,
      impressions: 4010,
      likes: 89,
      comments: 5,
      shares: 4,
      saves: 7,
      engagementRate: 1.75,
    },
  ];

  for (const post of demoPosts) {
    await createSocialPost(
      businessId,
      {
        ...post,
        dataSource: 'demo_sample',
        ownerId,
      },
      post.id,
    );
  }

  // Sample Competitors
  await createCompetitor(
    businessId,
    {
      businessName: 'Northwind Craft Co.',
      platform: 'instagram',
      profileUrl: 'https://instagram.com/northwindcraft',
      username: '@northwindcraft',
      dataSource: 'demo_sample',
      followers: 44800,
      postingFrequencyPerWeek: 5.5,
      publicEngagementRate: 4.1,
      contentThemes: ['Founder storytelling', 'Process Reels', 'Customer reviews'],
      hashtagPatterns: ['#craftsmanship', '#behindthescenes', '#smallbatch'],
      positioning: 'Heritage craftsmanship with frequent short-form founder commentary.',
      brandMessaging: 'Built to last a decade, made in transparent small batches.',
      unavailableMetrics: ['Private Reach', 'Story Completion Rate', 'Website Click Attribution'],
      ownerId,
    },
    'demo_comp_1',
  );

  await createCompetitor(
    businessId,
    {
      businessName: 'Studio Verve Collective',
      platform: 'tiktok',
      profileUrl: 'https://tiktok.com/@studioverve',
      username: '@studioverve',
      dataSource: 'demo_sample',
      followers: 31200,
      postingFrequencyPerWeek: 7,
      publicEngagementRate: 5.6,
      contentThemes: ['Rapid 15s tutorials', 'Myth-busting hooks', 'Trend remixing'],
      hashtagPatterns: ['#learnontiktok', '#brandstory', '#dailycraft'],
      positioning: 'Fast-paced educational entertainment targeting Gen Z and young millennials.',
      brandMessaging: 'Modern essentials explained in under 30 seconds.',
      unavailableMetrics: ['Private Audience Demographics', 'Ad Spend & Spark Ads Boosts'],
      ownerId,
    },
    'demo_comp_2',
  );

  // Sample Audience Profiles (ICP + Demo Platform Snapshot)
  await saveAudienceProfile(
    businessId,
    {
      profileType: 'icp',
      platform: 'all',
      dataSource: 'manual_entry',
      ageRange: '25-44',
      genderFocus: 'All genders (slight female skew ~58%)',
      locations: ['United States', 'United Kingdom', 'Canada'],
      interests: ['Design & Craftsmanship', 'Sustainable Brands', 'Culinary & Lifestyle', 'Founder Stories'],
      painPoints: 'Tired of generic mass-market brands; looking for transparent quality, practical education, and trustworthy recommendations before purchasing.',
      ownerId,
    },
    'icp_primary',
  );

  await saveAudienceProfile(
    businessId,
    {
      profileType: 'platform_snapshot',
      platform: 'instagram',
      dataSource: 'demo_sample',
      demographicsData: {
        ageGroups: [
          { label: '18-24', percentage: 17 },
          { label: '25-34', percentage: 41 },
          { label: '35-44', percentage: 26 },
          { label: '45-54', percentage: 11 },
          { label: '55+', percentage: 5 },
        ],
        genderSplit: [
          { label: 'Female', percentage: 59 },
          { label: 'Male', percentage: 38 },
          { label: 'Unspecified', percentage: 3 },
        ],
        topGeographies: [
          { label: 'United States', percentage: 54 },
          { label: 'United Kingdom', percentage: 18 },
          { label: 'Canada', percentage: 12 },
          { label: 'Australia', percentage: 9 },
          { label: 'Germany', percentage: 7 },
        ],
        activeDays: [
          { day: 'Mon', score: 64 },
          { day: 'Tue', score: 78 },
          { day: 'Wed', score: 86 },
          { day: 'Thu', score: 92 },
          { day: 'Fri', score: 81 },
          { day: 'Sat', score: 74 },
          { day: 'Sun', score: 88 },
        ],
        activeHours: [
          { hour: '9am', score: 52 },
          { hour: '12pm', score: 84 },
          { hour: '3pm', score: 68 },
          { hour: '6pm', score: 94 },
          { hour: '8pm', score: 89 },
          { hour: '10pm', score: 58 },
        ],
      },
      ownerId,
    },
    'demo_audience_ig',
  );

  // Sample Campaigns
  await createCampaign(
    businessId,
    {
      name: 'Q4 Seasonal Launch & Creator Reels Sprint',
      objective: 'Drive qualified website visits and email waitlist signups',
      startDate: isoDateDaysAgo(25),
      endDate: isoDateDaysAgo(-15),
      targetAudience: 'Design-conscious professionals aged 25-44 in US/UK/CA',
      platforms: ['instagram', 'tiktok', 'youtube'],
      budget: 4500,
      status: 'active',
      postsPublished: 14,
      reach: 186400,
      engagement: 11840,
      clicks: 3420,
      leads: 418,
      conversions: 96,
      dataSource: 'demo_sample',
      ownerId,
    },
    'demo_camp_1',
  );

  await createCampaign(
    businessId,
    {
      name: 'Founder Authority LinkedIn Series',
      objective: 'B2B partnership inquiries and newsletter growth',
      startDate: isoDateDaysAgo(45),
      endDate: isoDateDaysAgo(5),
      targetAudience: 'Founders, retail buyers, and marketing leads',
      platforms: ['linkedin'],
      budget: 1200,
      status: 'active',
      postsPublished: 9,
      reach: 68200,
      engagement: 3190,
      clicks: 1180,
      leads: 142,
      conversions: 28,
      dataSource: 'demo_sample',
      ownerId,
    },
    'demo_camp_2',
  );

  await updateBusinessWorkspace(businessId, { demoMode: true });
  await logAuditEvent(
    businessId,
    user,
    'ENABLE_DEMO_MODE',
    'business',
    businessId,
    'Loaded clearly labeled demonstration sample dataset',
  );
}

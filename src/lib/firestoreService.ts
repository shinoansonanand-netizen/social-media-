import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  limit,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { authFetch, db } from './firebase';
import { handleFirestoreError, OperationType } from './firestoreErrors';
import { buildPendingInviteDocId, validateInviteClaim } from './inviteClaimUtils';
import {
  ORBIT_HAUS_ORG,
  type AIConversation,
  type AIConversationMessage,
  type AIRecommendationDoc,
  type AIUsageLog,
  type AgencyClientRollup,
  type AnalyticsSnapshot,
  type AudienceProfile,
  type AuditLogItem,
  type AutomationSettings,
  type Business,
  type BusinessMember,
  type BusinessRole,
  type Campaign,
  type ClientAsset,
  type ClientBrandProfile,
  type ClientDriveFolderMap,
  type Competitor,
  type ContentIdea,
  type DriveConfigDoc,
  type DriveMigrationJob,
  type GeneratedPost,
  type GeneratedVideo,
  type NotificationItem,
  type OrgMember,
  type OrgRole,
  type OrganizationDoc,
  type PlatformConfig,
  type PublishingJob,
  type ReportDoc,
  type SocialAccount,
  type SocialPost,
  type SystemAuditLog,
  type UserProfile,
} from '../types';

function cleanStr(val: string | undefined, maxLen: number): string {
  return (val ?? '').trim().slice(0, maxLen);
}

function cleanStrArray(arr: string[] | undefined, maxItems: number, maxLen = 120): string[] {
  if (!Array.isArray(arr)) return [];
  return arr
    .map((s) => String(s).trim().slice(0, maxLen))
    .filter(Boolean)
    .slice(0, maxItems);
}

// ============================================================================
// USER PROFILE
// ============================================================================

export async function ensureUserProfile(user: User): Promise<UserProfile> {
  const path = `users/${user.uid}`;
  try {
    const ref = doc(db, 'users', user.uid);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const data = snap.data() as UserProfile;
      return data;
    }
    const profile: UserProfile = {
      uid: user.uid,
      email: cleanStr(user.email || 'user@example.com', 254),
      displayName: cleanStr(user.displayName || user.email?.split('@')[0] || 'User', 120),
      photoURL: cleanStr(user.photoURL || '', 500),
      theme: 'light',
    };
    await setDoc(ref, {
      ...profile,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return profile;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateUserPreferences(
  uid: string,
  patch: Partial<Pick<UserProfile, 'displayName' | 'activeBusinessId' | 'theme'>>,
) {
  const path = `users/${uid}`;
  try {
    const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (patch.displayName !== undefined) payload.displayName = cleanStr(patch.displayName, 120);
    if (patch.activeBusinessId !== undefined)
      payload.activeBusinessId = cleanStr(patch.activeBusinessId, 128);
    if (patch.theme !== undefined) payload.theme = patch.theme;
    await updateDoc(doc(db, 'users', uid), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// ============================================================================
// BUSINESSES & MULTI-BUSINESS RBAC
// ============================================================================

export async function listUserBusinesses(
  uid: string,
  role?: OrgRole,
  assignedBusinessIds?: string[],
): Promise<Business[]> {
  const path = 'businesses';
  try {
    if (role === 'super_admin' || role === 'agency_admin') {
      const snap = await getDocs(query(collection(db, 'businesses'), limit(80)));
      return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Business, 'id'>) }));
    }
    const q = query(collection(db, 'businesses'), where('ownerId', '==', uid), limit(50));
    const snap = await getDocs(q);
    const owned = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Business, 'id'>) }));

    if (assignedBusinessIds && assignedBusinessIds.length > 0) {
      const byId = new Map<string, Business>(owned.map((b) => [b.id, b]));
      for (const bid of assignedBusinessIds.slice(0, 30)) {
        if (byId.has(bid)) continue;
        try {
          const bSnap = await getDoc(doc(db, 'businesses', bid));
          if (bSnap.exists()) {
            byId.set(bSnap.id, { id: bSnap.id, ...(bSnap.data() as Omit<Business, 'id'>) });
          }
        } catch {
          // Skip inaccessible/suspended projects silently
        }
      }
      return Array.from(byId.values());
    }
    return owned;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createBusinessWorkspace(
  user: User,
  input: {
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
    brandGuidelinesNotes?: string;
    website?: string;
    demoMode?: boolean;
  },
): Promise<Business> {
  const path = 'businesses';
  try {
    const ref = doc(collection(db, 'businesses'));
    const bizData = {
      organizationId: ORBIT_HAUS_ORG.id,
      organizationName: ORBIT_HAUS_ORG.name,
      assignedMemberUids: [user.uid],
      name: cleanStr(input.name, 120) || 'Untitled Client Project',
      category: cleanStr(input.category, 80) || 'General Business',
      description: cleanStr(input.description, 1500),
      location: cleanStr(input.location, 120),
      contactInfo: cleanStr(input.contactInfo, 300),
      productsAndServices: cleanStr(input.productsAndServices, 1500),
      uniqueSellingPoints: cleanStr(input.uniqueSellingPoints, 1000),
      targetAudience: cleanStr(input.targetAudience, 600),
      mainCompetitors: cleanStr(input.mainCompetitors, 600),
      marketingObjectives: cleanStrArray(input.marketingObjectives, 15),
      brandTone: cleanStr(input.brandTone || 'Clear, insightful, and trustworthy', 200),
      primaryColor: cleanStr(input.primaryColor || '#6D28D9', 24),
      secondaryColor: cleanStr(input.secondaryColor || '#0F172A', 24),
      typographyPreference: cleanStr(input.typographyPreference || 'Modern Geometric Sans', 120),
      visualStyle: cleanStr(input.visualStyle || 'Clean Editorial & High-Contrast', 120),
      logoDataUrl: cleanStr(input.logoDataUrl, 200000),
      brandGuidelinesNotes: cleanStr(input.brandGuidelinesNotes, 2000),
      website: cleanStr(input.website, 300),
      projectStatus: 'active' as const,
      demoMode: Boolean(input.demoMode),
      ownerId: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(ref, bizData);

    // Register creator as Owner in members subcollection
    await setDoc(doc(db, 'businesses', ref.id, 'members', user.uid), {
      uid: user.uid,
      email: cleanStr(user.email || 'owner@example.com', 254),
      displayName: cleanStr(user.displayName || user.email?.split('@')[0] || 'Owner', 120),
      role: 'owner' as BusinessRole,
      ownerId: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    // Initialize default safe AutomationSettings (Human Approval ON, Auto-Publish OFF)
    await setDoc(doc(db, 'businesses', ref.id, 'automationSettings', 'default'), {
      autoContentGeneration: true,
      autoCaptionGeneration: true,
      autoHashtagGeneration: true,
      autoCalendarGeneration: true,
      scheduledAnalyticsSync: true,
      aiPerformanceAnalysis: true,
      autoContentSuggestions: true,
      requireHumanApproval: true,
      autoPublishEnabled: false,
      defaultLanguage: 'English',
      postingCadencePerWeek: 5,
      ownerId: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await logAuditEvent(
      ref.id,
      user,
      'CREATE_CLIENT_PROJECT',
      'business',
      ref.id,
      `Created client project "${bizData.name}"`,
    );

    return {
      id: ref.id,
      name: bizData.name,
      category: bizData.category,
      description: bizData.description,
      location: bizData.location,
      contactInfo: bizData.contactInfo,
      productsAndServices: bizData.productsAndServices,
      uniqueSellingPoints: bizData.uniqueSellingPoints,
      targetAudience: bizData.targetAudience,
      mainCompetitors: bizData.mainCompetitors,
      marketingObjectives: bizData.marketingObjectives,
      brandTone: bizData.brandTone,
      primaryColor: bizData.primaryColor,
      secondaryColor: bizData.secondaryColor,
      typographyPreference: bizData.typographyPreference,
      visualStyle: bizData.visualStyle,
      logoDataUrl: bizData.logoDataUrl,
      brandGuidelinesNotes: bizData.brandGuidelinesNotes,
      website: bizData.website,
      projectStatus: 'active',
      demoMode: bizData.demoMode,
      ownerId: user.uid,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateBusinessWorkspace(
  businessId: string,
  patch: Partial<
    Pick<
      Business,
      | 'name'
      | 'category'
      | 'description'
      | 'location'
      | 'contactInfo'
      | 'productsAndServices'
      | 'uniqueSellingPoints'
      | 'targetAudience'
      | 'mainCompetitors'
      | 'marketingObjectives'
      | 'brandTone'
      | 'primaryColor'
      | 'secondaryColor'
      | 'typographyPreference'
      | 'visualStyle'
      | 'logoDataUrl'
      | 'logoDriveFileId'
      | 'logoDriveFileName'
      | 'logoDriveMimeType'
      | 'logoMigrationStatus'
      | 'brandGuidelinesNotes'
      | 'website'
      | 'projectStatus'
      | 'demoMode'
    >
  >,
) {
  const path = `businesses/${businessId}`;
  try {
    const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (patch.name !== undefined) payload.name = cleanStr(patch.name, 120);
    if (patch.category !== undefined) payload.category = cleanStr(patch.category, 80);
    if (patch.description !== undefined) payload.description = cleanStr(patch.description, 1500);
    if (patch.location !== undefined) payload.location = cleanStr(patch.location, 120);
    if (patch.contactInfo !== undefined) payload.contactInfo = cleanStr(patch.contactInfo, 300);
    if (patch.productsAndServices !== undefined)
      payload.productsAndServices = cleanStr(patch.productsAndServices, 1500);
    if (patch.uniqueSellingPoints !== undefined)
      payload.uniqueSellingPoints = cleanStr(patch.uniqueSellingPoints, 1000);
    if (patch.targetAudience !== undefined)
      payload.targetAudience = cleanStr(patch.targetAudience, 600);
    if (patch.mainCompetitors !== undefined)
      payload.mainCompetitors = cleanStr(patch.mainCompetitors, 600);
    if (patch.marketingObjectives !== undefined)
      payload.marketingObjectives = cleanStrArray(patch.marketingObjectives, 15);
    if (patch.brandTone !== undefined) payload.brandTone = cleanStr(patch.brandTone, 200);
    if (patch.primaryColor !== undefined) payload.primaryColor = cleanStr(patch.primaryColor, 24);
    if (patch.secondaryColor !== undefined)
      payload.secondaryColor = cleanStr(patch.secondaryColor, 24);
    if (patch.typographyPreference !== undefined)
      payload.typographyPreference = cleanStr(patch.typographyPreference, 120);
    if (patch.visualStyle !== undefined) payload.visualStyle = cleanStr(patch.visualStyle, 120);
    if (patch.logoDataUrl !== undefined) payload.logoDataUrl = cleanStr(patch.logoDataUrl, 200000);
    if (patch.logoDriveFileId !== undefined)
      payload.logoDriveFileId = cleanStr(patch.logoDriveFileId, 128);
    if (patch.logoDriveFileName !== undefined)
      payload.logoDriveFileName = cleanStr(patch.logoDriveFileName, 200);
    if (patch.logoDriveMimeType !== undefined)
      payload.logoDriveMimeType = cleanStr(patch.logoDriveMimeType, 100);
    if (patch.logoMigrationStatus !== undefined)
      payload.logoMigrationStatus = patch.logoMigrationStatus;
    if (patch.brandGuidelinesNotes !== undefined)
      payload.brandGuidelinesNotes = cleanStr(patch.brandGuidelinesNotes, 2000);
    if (patch.website !== undefined) payload.website = cleanStr(patch.website, 300);
    if (patch.projectStatus !== undefined) payload.projectStatus = patch.projectStatus;
    if (patch.demoMode !== undefined) payload.demoMode = patch.demoMode;
    await updateDoc(doc(db, 'businesses', businessId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteBusinessWorkspace(businessId: string) {
  const path = `businesses/${businessId}`;
  try {
    await deleteDoc(doc(db, 'businesses', businessId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function listBusinessMembers(businessId: string): Promise<BusinessMember[]> {
  const path = `businesses/${businessId}/members`;
  try {
    const snap = await getDocs(query(collection(db, path), limit(50)));
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<BusinessMember, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function addBusinessMember(
  businessId: string,
  ownerId: string,
  member: { email: string; displayName: string; role: Exclude<BusinessRole, 'owner'> },
) {
  const pseudoUid = `member_${member.email.toLowerCase().replace(/[^a-z0-9]/g, '_').slice(0, 60)}`;
  const path = `businesses/${businessId}/members/${pseudoUid}`;
  try {
    await setDoc(doc(db, 'businesses', businessId, 'members', pseudoUid), {
      uid: pseudoUid,
      email: cleanStr(member.email, 254),
      displayName: cleanStr(member.displayName, 120),
      role: member.role,
      ownerId,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateBusinessMemberRole(
  businessId: string,
  memberUid: string,
  role: Exclude<BusinessRole, 'owner'>,
) {
  const path = `businesses/${businessId}/members/${memberUid}`;
  try {
    await updateDoc(doc(db, 'businesses', businessId, 'members', memberUid), {
      role,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function removeBusinessMember(businessId: string, memberUid: string) {
  const path = `businesses/${businessId}/members/${memberUid}`;
  try {
    await deleteDoc(doc(db, 'businesses', businessId, 'members', memberUid));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ============================================================================
// SOCIAL ACCOUNTS & SNAPSHOTS
// ============================================================================

export async function listSocialAccounts(businessId: string): Promise<SocialAccount[]> {
  const path = `businesses/${businessId}/socialAccounts`;
  try {
    const snap = await getDocs(query(collection(db, path), limit(30)));
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SocialAccount, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveSocialAccount(
  businessId: string,
  account: Omit<SocialAccount, 'id'>,
  explicitId?: string,
): Promise<SocialAccount> {
  const path = `businesses/${businessId}/socialAccounts`;
  try {
    const ref = explicitId
      ? doc(db, 'businesses', businessId, 'socialAccounts', explicitId)
      : doc(collection(db, 'businesses', businessId, 'socialAccounts'));
    const payload = {
      platform: account.platform,
      accountName: cleanStr(account.accountName, 120),
      username: cleanStr(account.username, 120),
      profileImage: cleanStr(account.profileImage, 500),
      status: account.status,
      dataSource: account.dataSource,
      lastSyncedAt: cleanStr(account.lastSyncedAt || new Date().toISOString(), 64),
      followers: Math.max(0, Number(account.followers) || 0),
      availableMetrics: cleanStrArray(account.availableMetrics, 30),
      unavailableMetrics: cleanStrArray(account.unavailableMetrics, 30),
      ownerId: account.ownerId,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(ref, payload);
    return { id: ref.id, ...account };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateSocialAccount(
  businessId: string,
  accountId: string,
  patch: Partial<Pick<SocialAccount, 'status' | 'lastSyncedAt' | 'followers' | 'accountName' | 'username'>>,
) {
  const path = `businesses/${businessId}/socialAccounts/${accountId}`;
  try {
    const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (patch.status !== undefined) payload.status = patch.status;
    if (patch.lastSyncedAt !== undefined) payload.lastSyncedAt = cleanStr(patch.lastSyncedAt, 64);
    if (patch.followers !== undefined) payload.followers = Math.max(0, Number(patch.followers) || 0);
    if (patch.accountName !== undefined) payload.accountName = cleanStr(patch.accountName, 120);
    if (patch.username !== undefined) payload.username = cleanStr(patch.username, 120);
    await updateDoc(doc(db, 'businesses', businessId, 'socialAccounts', accountId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteSocialAccount(businessId: string, accountId: string) {
  const path = `businesses/${businessId}/socialAccounts/${accountId}`;
  try {
    await deleteDoc(doc(db, 'businesses', businessId, 'socialAccounts', accountId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function listAnalyticsSnapshots(businessId: string): Promise<AnalyticsSnapshot[]> {
  const path = `businesses/${businessId}/analyticsSnapshots`;
  try {
    const snap = await getDocs(query(collection(db, path), limit(250)));
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<AnalyticsSnapshot, 'id'>) }))
      .sort((a, b) => a.date.localeCompare(b.date));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function batchAddSnapshots(
  businessId: string,
  snapshots: Array<Omit<AnalyticsSnapshot, 'id'> & { customId?: string }>,
) {
  const path = `businesses/${businessId}/analyticsSnapshots`;
  try {
    const batch = writeBatch(db);
    for (const item of snapshots.slice(0, 120)) {
      const id =
        item.customId || `${item.accountId}_${item.date}`.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 120);
      const ref = doc(db, 'businesses', businessId, 'analyticsSnapshots', id);
      batch.set(ref, {
        accountId: cleanStr(item.accountId, 128),
        platform: item.platform,
        date: cleanStr(item.date, 20),
        dataSource: item.dataSource,
        followers: Math.max(0, Number(item.followers) || 0),
        followerChange: Number(item.followerChange) || 0,
        reach: Math.max(0, Number(item.reach) || 0),
        impressions: Math.max(0, Number(item.impressions) || 0),
        engagement: Math.max(0, Number(item.engagement) || 0),
        likes: Math.max(0, Number(item.likes) || 0),
        comments: Math.max(0, Number(item.comments) || 0),
        shares: Math.max(0, Number(item.shares) || 0),
        saves: Math.max(0, Number(item.saves) || 0),
        videoViews: Math.max(0, Number(item.videoViews) || 0),
        watchTimeMinutes: Math.max(0, Number(item.watchTimeMinutes) || 0),
        profileVisits: Math.max(0, Number(item.profileVisits) || 0),
        websiteClicks: Math.max(0, Number(item.websiteClicks) || 0),
        engagementRate: Math.max(0, Number(item.engagementRate) || 0),
        ownerId: item.ownerId,
        createdAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// ============================================================================
// POSTS
// ============================================================================

export async function listSocialPosts(businessId: string): Promise<SocialPost[]> {
  const path = `businesses/${businessId}/posts`;
  try {
    const snap = await getDocs(query(collection(db, path), limit(100)));
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<SocialPost, 'id'>) }))
      .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createSocialPost(
  businessId: string,
  post: Omit<SocialPost, 'id'>,
  explicitId?: string,
): Promise<SocialPost> {
  const path = `businesses/${businessId}/posts`;
  try {
    const ref = explicitId
      ? doc(db, 'businesses', businessId, 'posts', explicitId)
      : doc(collection(db, 'businesses', businessId, 'posts'));
    await setDoc(ref, {
      accountId: cleanStr(post.accountId, 128),
      platform: post.platform,
      title: cleanStr(post.title, 240),
      caption: cleanStr(post.caption, 2500),
      format: cleanStr(post.format, 60),
      publishedAt: cleanStr(post.publishedAt, 64),
      mediaUrl: cleanStr(post.mediaUrl, 500),
      dataSource: post.dataSource,
      views: Math.max(0, Number(post.views) || 0),
      reach: Math.max(0, Number(post.reach) || 0),
      impressions: Math.max(0, Number(post.impressions) || 0),
      likes: Math.max(0, Number(post.likes) || 0),
      comments: Math.max(0, Number(post.comments) || 0),
      shares: Math.max(0, Number(post.shares) || 0),
      saves: Math.max(0, Number(post.saves) || 0),
      engagementRate: Math.max(0, Number(post.engagementRate) || 0),
      ownerId: post.ownerId,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return { id: ref.id, ...post };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function savePostAIAnalysis(
  businessId: string,
  postId: string,
  aiAnalysis: NonNullable<SocialPost['aiAnalysis']>,
) {
  const path = `businesses/${businessId}/posts/${postId}`;
  try {
    await updateDoc(doc(db, 'businesses', businessId, 'posts', postId), {
      aiAnalysis,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteSocialPost(businessId: string, postId: string) {
  const path = `businesses/${businessId}/posts/${postId}`;
  try {
    await deleteDoc(doc(db, 'businesses', businessId, 'posts', postId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ============================================================================
// COMPETITORS
// ============================================================================

export async function listCompetitors(businessId: string): Promise<Competitor[]> {
  const path = `businesses/${businessId}/competitors`;
  try {
    const snap = await getDocs(query(collection(db, path), limit(50)));
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Competitor, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createCompetitor(
  businessId: string,
  comp: Omit<Competitor, 'id'>,
  explicitId?: string,
): Promise<Competitor> {
  const path = `businesses/${businessId}/competitors`;
  try {
    const ref = explicitId
      ? doc(db, 'businesses', businessId, 'competitors', explicitId)
      : doc(collection(db, 'businesses', businessId, 'competitors'));
    await setDoc(ref, {
      businessName: cleanStr(comp.businessName, 120),
      platform: comp.platform,
      profileUrl: cleanStr(comp.profileUrl, 500),
      username: cleanStr(comp.username, 120),
      dataSource: comp.dataSource,
      followers: Math.max(0, Number(comp.followers) || 0),
      postingFrequencyPerWeek: Math.max(0, Number(comp.postingFrequencyPerWeek) || 0),
      publicEngagementRate: Math.max(0, Number(comp.publicEngagementRate) || 0),
      contentThemes: cleanStrArray(comp.contentThemes, 20),
      hashtagPatterns: cleanStrArray(comp.hashtagPatterns, 30),
      positioning: cleanStr(comp.positioning, 600),
      brandMessaging: cleanStr(comp.brandMessaging, 600),
      unavailableMetrics: cleanStrArray(
        comp.unavailableMetrics || [
          'Private Reach & Impressions',
          'Story Completion Rate',
          'Direct Website Clicks & Paid Ad Spend',
        ],
        20,
      ),
      ownerId: comp.ownerId,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return { id: ref.id, ...comp };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function saveCompetitorAIAnalysis(
  businessId: string,
  competitorId: string,
  aiComparison: NonNullable<Competitor['aiComparison']>,
) {
  const path = `businesses/${businessId}/competitors/${competitorId}`;
  try {
    await updateDoc(doc(db, 'businesses', businessId, 'competitors', competitorId), {
      aiComparison,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteCompetitor(businessId: string, competitorId: string) {
  const path = `businesses/${businessId}/competitors/${competitorId}`;
  try {
    await deleteDoc(doc(db, 'businesses', businessId, 'competitors', competitorId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ============================================================================
// AUDIENCE PROFILES
// ============================================================================

export async function listAudienceProfiles(businessId: string): Promise<AudienceProfile[]> {
  const path = `businesses/${businessId}/audienceProfiles`;
  try {
    const snap = await getDocs(query(collection(db, path), limit(20)));
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AudienceProfile, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveAudienceProfile(
  businessId: string,
  profile: Omit<AudienceProfile, 'id'>,
  explicitId: string,
): Promise<AudienceProfile> {
  const path = `businesses/${businessId}/audienceProfiles/${explicitId}`;
  try {
    const ref = doc(db, 'businesses', businessId, 'audienceProfiles', explicitId);
    const existing = await getDoc(ref);
    if (existing.exists()) {
      const updatePayload: Record<string, unknown> = {
        ageRange: cleanStr(profile.ageRange, 120),
        genderFocus: cleanStr(profile.genderFocus, 120),
        locations: cleanStrArray(profile.locations, 20),
        interests: cleanStrArray(profile.interests, 30),
        painPoints: cleanStr(profile.painPoints, 1000),
        updatedAt: serverTimestamp(),
      };
      if (profile.demographicsData) updatePayload.demographicsData = profile.demographicsData;
      if (profile.aiGapAnalysis) updatePayload.aiGapAnalysis = profile.aiGapAnalysis;
      await updateDoc(ref, updatePayload);
    } else {
      const createPayload: Record<string, unknown> = {
        profileType: profile.profileType,
        platform: cleanStr(profile.platform, 40),
        dataSource: profile.dataSource,
        ageRange: cleanStr(profile.ageRange, 120),
        genderFocus: cleanStr(profile.genderFocus, 120),
        locations: cleanStrArray(profile.locations, 20),
        interests: cleanStrArray(profile.interests, 30),
        painPoints: cleanStr(profile.painPoints, 1000),
        ownerId: profile.ownerId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (profile.demographicsData) createPayload.demographicsData = profile.demographicsData;
      if (profile.aiGapAnalysis) createPayload.aiGapAnalysis = profile.aiGapAnalysis;
      await setDoc(ref, createPayload);
    }
    return { id: explicitId, ...profile };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// ============================================================================
// CONTENT IDEAS & CALENDAR
// ============================================================================

export async function listContentIdeas(businessId: string): Promise<ContentIdea[]> {
  const path = `businesses/${businessId}/contentIdeas`;
  try {
    const snap = await getDocs(query(collection(db, path), limit(100)));
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ContentIdea, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveContentIdea(
  businessId: string,
  idea: Omit<ContentIdea, 'id'>,
): Promise<ContentIdea> {
  const path = `businesses/${businessId}/contentIdeas`;
  try {
    const ref = await addDoc(collection(db, path), {
      title: cleanStr(idea.title, 200),
      objective: cleanStr(idea.objective, 200),
      targetAudience: cleanStr(idea.targetAudience, 240),
      hook: cleanStr(idea.hook, 400),
      caption: cleanStr(idea.caption, 2500),
      cta: cleanStr(idea.cta, 300),
      hashtags: cleanStrArray(idea.hashtags, 30),
      platform: idea.platform,
      format: cleanStr(idea.format, 60),
      contentPillar: cleanStr(idea.contentPillar, 80),
      creativeDirection: cleanStr(idea.creativeDirection, 800),
      bestTimeToTest: cleanStr(idea.bestTimeToTest, 120),
      scheduledDate: cleanStr(idea.scheduledDate, 32),
      status: idea.status,
      ownerId: idea.ownerId,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return { id: ref.id, ...idea };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateContentIdea(
  businessId: string,
  ideaId: string,
  patch: Partial<Pick<ContentIdea, 'status' | 'scheduledDate' | 'title' | 'caption' | 'hook'>>,
) {
  const path = `businesses/${businessId}/contentIdeas/${ideaId}`;
  try {
    const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (patch.status !== undefined) payload.status = patch.status;
    if (patch.scheduledDate !== undefined) payload.scheduledDate = cleanStr(patch.scheduledDate, 32);
    if (patch.title !== undefined) payload.title = cleanStr(patch.title, 200);
    if (patch.caption !== undefined) payload.caption = cleanStr(patch.caption, 2500);
    if (patch.hook !== undefined) payload.hook = cleanStr(patch.hook, 400);
    await updateDoc(doc(db, 'businesses', businessId, 'contentIdeas', ideaId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteContentIdea(businessId: string, ideaId: string) {
  const path = `businesses/${businessId}/contentIdeas/${ideaId}`;
  try {
    await deleteDoc(doc(db, 'businesses', businessId, 'contentIdeas', ideaId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ============================================================================
// CAMPAIGNS
// ============================================================================

export async function listCampaigns(businessId: string): Promise<Campaign[]> {
  const path = `businesses/${businessId}/campaigns`;
  try {
    const snap = await getDocs(query(collection(db, path), limit(50)));
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Campaign, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createCampaign(
  businessId: string,
  campaign: Omit<Campaign, 'id'>,
  explicitId?: string,
): Promise<Campaign> {
  const path = `businesses/${businessId}/campaigns`;
  try {
    const ref = explicitId
      ? doc(db, 'businesses', businessId, 'campaigns', explicitId)
      : doc(collection(db, 'businesses', businessId, 'campaigns'));
    await setDoc(ref, {
      name: cleanStr(campaign.name, 160),
      objective: cleanStr(campaign.objective, 200),
      startDate: cleanStr(campaign.startDate, 32),
      endDate: cleanStr(campaign.endDate, 32),
      targetAudience: cleanStr(campaign.targetAudience, 400),
      platforms: cleanStrArray(campaign.platforms, 10),
      budget: Math.max(0, Number(campaign.budget) || 0),
      status: campaign.status,
      postsPublished: Math.max(0, Number(campaign.postsPublished) || 0),
      reach: Math.max(0, Number(campaign.reach) || 0),
      engagement: Math.max(0, Number(campaign.engagement) || 0),
      clicks: Math.max(0, Number(campaign.clicks) || 0),
      leads: Math.max(0, Number(campaign.leads) || 0),
      conversions: Math.max(0, Number(campaign.conversions) || 0),
      dataSource: campaign.dataSource,
      ownerId: campaign.ownerId,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return { id: ref.id, ...campaign };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateCampaign(
  businessId: string,
  campaignId: string,
  patch: Partial<
    Pick<
      Campaign,
      'status' | 'postsPublished' | 'reach' | 'engagement' | 'clicks' | 'leads' | 'conversions' | 'aiOptimization' | 'budget'
    >
  >,
) {
  const path = `businesses/${businessId}/campaigns/${campaignId}`;
  try {
    await updateDoc(doc(db, 'businesses', businessId, 'campaigns', campaignId), {
      ...patch,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteCampaign(businessId: string, campaignId: string) {
  const path = `businesses/${businessId}/campaigns/${campaignId}`;
  try {
    await deleteDoc(doc(db, 'businesses', businessId, 'campaigns', campaignId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ============================================================================
// AI RECOMMENDATIONS
// ============================================================================

export async function listAIRecommendations(businessId: string): Promise<AIRecommendationDoc[]> {
  const path = `businesses/${businessId}/aiRecommendations`;
  try {
    const snap = await getDocs(query(collection(db, path), limit(15)));
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AIRecommendationDoc, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveAIRecommendation(
  businessId: string,
  rec: Omit<AIRecommendationDoc, 'id'>,
): Promise<AIRecommendationDoc> {
  const path = `businesses/${businessId}/aiRecommendations`;
  try {
    const ref = await addDoc(collection(db, path), {
      growthScore: Math.min(100, Math.max(0, Math.round(rec.growthScore))),
      scoreFactors: rec.scoreFactors,
      summary: cleanStr(rec.summary, 2000),
      recommendations: rec.recommendations.slice(0, 15),
      dataSourceContext: cleanStr(rec.dataSourceContext, 120),
      ownerId: rec.ownerId,
      createdAt: serverTimestamp(),
    });
    return { id: ref.id, ...rec };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

// ============================================================================
// AI CONVERSATIONS & MESSAGES
// ============================================================================

export async function listConversations(businessId: string): Promise<AIConversation[]> {
  const path = `businesses/${businessId}/conversations`;
  try {
    const snap = await getDocs(query(collection(db, path), limit(30)));
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AIConversation, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createConversation(
  businessId: string,
  ownerId: string,
  title: string,
): Promise<AIConversation> {
  const path = `businesses/${businessId}/conversations`;
  try {
    const ref = await addDoc(collection(db, path), {
      title: cleanStr(title, 160) || 'New Strategy Session',
      ownerId,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return { id: ref.id, title: cleanStr(title, 160), ownerId };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function listConversationMessages(
  businessId: string,
  convId: string,
): Promise<AIConversationMessage[]> {
  const path = `businesses/${businessId}/conversations/${convId}/messages`;
  try {
    const snap = await getDocs(query(collection(db, path), limit(100)));
    const items = snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<AIConversationMessage, 'id'>),
    }));
    return items.sort((a, b) => {
      const ta = (a.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
      const tb = (b.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
      return ta - tb;
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function appendConversationMessage(
  businessId: string,
  convId: string,
  msg: Omit<AIConversationMessage, 'id'>,
): Promise<AIConversationMessage> {
  const path = `businesses/${businessId}/conversations/${convId}/messages`;
  try {
    const ref = await addDoc(collection(db, path), {
      role: msg.role,
      content: cleanStr(msg.content, 8000),
      dataContextSummary: cleanStr(msg.dataContextSummary, 400),
      ownerId: msg.ownerId,
      createdAt: serverTimestamp(),
    });
    await updateDoc(doc(db, 'businesses', businessId, 'conversations', convId), {
      updatedAt: serverTimestamp(),
    });
    return { id: ref.id, ...msg };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

// ============================================================================
// REPORTS, NOTIFICATIONS & AUDIT LOGS
// ============================================================================

export async function listReports(businessId: string): Promise<ReportDoc[]> {
  const path = `businesses/${businessId}/reports`;
  try {
    const snap = await getDocs(query(collection(db, path), limit(30)));
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ReportDoc, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveReport(
  businessId: string,
  report: Omit<ReportDoc, 'id'>,
): Promise<ReportDoc> {
  const path = `businesses/${businessId}/reports`;
  try {
    const ref = await addDoc(collection(db, path), {
      title: cleanStr(report.title, 200),
      reportType: report.reportType,
      dateRangeStart: cleanStr(report.dateRangeStart, 32),
      dateRangeEnd: cleanStr(report.dateRangeEnd, 32),
      executiveSummary: cleanStr(report.executiveSummary, 3000),
      metricsSnapshot: report.metricsSnapshot || {},
      aiInsights: cleanStrArray(report.aiInsights, 20, 400),
      nextSteps: cleanStrArray(report.nextSteps, 20, 400),
      ownerId: report.ownerId,
      createdAt: serverTimestamp(),
    });
    return { id: ref.id, ...report };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function listNotifications(businessId: string): Promise<NotificationItem[]> {
  const path = `businesses/${businessId}/notifications`;
  try {
    const snap = await getDocs(query(collection(db, path), limit(30)));
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<NotificationItem, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function addNotification(
  businessId: string,
  notif: Omit<NotificationItem, 'id'>,
) {
  const path = `businesses/${businessId}/notifications`;
  try {
    await addDoc(collection(db, path), {
      title: cleanStr(notif.title, 160),
      message: cleanStr(notif.message, 600),
      severity: notif.severity,
      read: notif.read,
      ownerId: notif.ownerId,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function markNotificationRead(businessId: string, notifId: string) {
  const path = `businesses/${businessId}/notifications/${notifId}`;
  try {
    await updateDoc(doc(db, 'businesses', businessId, 'notifications', notifId), {
      read: true,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function listAuditLogs(businessId: string): Promise<AuditLogItem[]> {
  const path = `businesses/${businessId}/auditLogs`;
  try {
    const snap = await getDocs(query(collection(db, path), limit(50)));
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AuditLogItem, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function logAuditEvent(
  businessId: string,
  user: User,
  action: string,
  resourceType: string,
  resourceId = '',
  details = '',
) {
  const path = `businesses/${businessId}/auditLogs`;
  try {
    await addDoc(collection(db, path), {
      actorUid: user.uid,
      actorEmail: cleanStr(user.email || 'user@example.com', 254),
      action: cleanStr(action, 120),
      resourceType: cleanStr(resourceType, 80),
      resourceId: cleanStr(resourceId, 128),
      details: cleanStr(details, 500),
      ownerId: user.uid,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    // Non-blocking audit log warning so primary action does not crash
    console.warn('Audit log write skipped:', error);
  }
}

// Cleanly remove all demo_sample records when exiting Demo Mode
export async function clearDemoSampleData(businessId: string) {
  const subcollections = [
    'socialAccounts',
    'analyticsSnapshots',
    'posts',
    'competitors',
    'audienceProfiles',
    'campaigns',
  ];
  for (const sub of subcollections) {
    const path = `businesses/${businessId}/${sub}`;
    try {
      const snap = await getDocs(
        query(collection(db, path), where('dataSource', '==', 'demo_sample'), limit(200)),
      );
      if (snap.empty) continue;
      const batch = writeBatch(db);
      snap.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  }
}

// ============================================================================
// CLIENT BRAND PROFILE, ASSETS, CONTENT FACTORY, VIDEOS, PUBLISHING, AUTOMATION
// ============================================================================

export async function getClientBrandProfile(
  businessId: string,
): Promise<ClientBrandProfile | null> {
  const path = `businesses/${businessId}/brandProfiles/primary`;
  try {
    const snap = await getDoc(doc(db, 'businesses', businessId, 'brandProfiles', 'primary'));
    if (!snap.exists()) return null;
    return { id: snap.id, ...(snap.data() as Omit<ClientBrandProfile, 'id'>) };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveClientBrandProfile(
  businessId: string,
  profile: Omit<ClientBrandProfile, 'id'>,
): Promise<ClientBrandProfile> {
  const path = `businesses/${businessId}/brandProfiles/primary`;
  try {
    const ref = doc(db, 'businesses', businessId, 'brandProfiles', 'primary');
    const existing = await getDoc(ref);
    const body = {
      brandSummary: cleanStr(profile.brandSummary, 2500),
      brandPersonality: cleanStrArray(profile.brandPersonality, 15),
      positioningStatement: cleanStr(profile.positioningStatement, 1000),
      audiencePersona: cleanStr(profile.audiencePersona, 1500),
      coreOfferings: cleanStrArray(profile.coreOfferings, 20),
      messagingPillars: cleanStrArray(profile.messagingPillars, 15),
      visualDirectionRules: cleanStr(profile.visualDirectionRules, 1500),
      contentThemes: cleanStrArray(profile.contentThemes, 20),
      competitiveDifferentiators: cleanStrArray(profile.competitiveDifferentiators, 15),
      dosAndDonts: {
        dos: cleanStrArray(profile.dosAndDonts?.dos, 15),
        donts: cleanStrArray(profile.dosAndDonts?.donts, 15),
      },
      analyzedAssetCount: Number(profile.analyzedAssetCount || 0),
      analyzedAt: cleanStr(profile.analyzedAt || new Date().toISOString(), 64),
      updatedAt: serverTimestamp(),
    };
    if (existing.exists()) {
      await updateDoc(ref, body);
    } else {
      await setDoc(ref, {
        ...body,
        ownerId: profile.ownerId,
        createdAt: serverTimestamp(),
      });
    }
    return { id: 'primary', ...profile };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function listClientAssets(businessId: string): Promise<ClientAsset[]> {
  const path = `businesses/${businessId}/clientAssets`;
  try {
    const snap = await getDocs(query(collection(db, path), limit(40)));
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ClientAsset, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createClientAsset(
  businessId: string,
  asset: Omit<ClientAsset, 'id'>,
): Promise<ClientAsset> {
  const path = `businesses/${businessId}/clientAssets`;
  try {
    const payload: Record<string, unknown> = {
      name: cleanStr(asset.name, 160),
      assetType: asset.assetType,
      mimeType: cleanStr(asset.mimeType, 120),
      dataUrl: cleanStr(asset.dataUrl, 350000),
      notes: cleanStr(asset.notes, 600),
      ownerId: asset.ownerId,
      createdAt: serverTimestamp(),
    };
    if (asset.driveFileId) payload.driveFileId = cleanStr(asset.driveFileId, 128);
    if (asset.driveFolderId) payload.driveFolderId = cleanStr(asset.driveFolderId, 128);
    if (asset.driveFileName) payload.driveFileName = cleanStr(asset.driveFileName, 200);
    if (typeof asset.fileSize === 'number' && asset.fileSize >= 0) payload.fileSize = asset.fileSize;
    if (asset.checksumSha256) payload.checksumSha256 = cleanStr(asset.checksumSha256, 128);
    if (asset.storageProvider) payload.storageProvider = asset.storageProvider;
    if (asset.migrationStatus) payload.migrationStatus = asset.migrationStatus;
    if (asset.extractedText) payload.extractedText = cleanStr(asset.extractedText, 15000);

    const ref = await addDoc(collection(db, path), payload);
    return { id: ref.id, ...asset };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateClientAsset(
  businessId: string,
  assetId: string,
  patch: Partial<
    Pick<
      ClientAsset,
      | 'dataUrl'
      | 'notes'
      | 'driveFileId'
      | 'driveFolderId'
      | 'driveFileName'
      | 'fileSize'
      | 'checksumSha256'
      | 'storageProvider'
      | 'migrationStatus'
      | 'extractedText'
    >
  >,
) {
  const path = `businesses/${businessId}/clientAssets/${assetId}`;
  try {
    const payload: Record<string, unknown> = {};
    if (patch.dataUrl !== undefined) payload.dataUrl = cleanStr(patch.dataUrl, 350000);
    if (patch.notes !== undefined) payload.notes = cleanStr(patch.notes, 600);
    if (patch.driveFileId !== undefined) payload.driveFileId = cleanStr(patch.driveFileId, 128);
    if (patch.driveFolderId !== undefined) payload.driveFolderId = cleanStr(patch.driveFolderId, 128);
    if (patch.driveFileName !== undefined) payload.driveFileName = cleanStr(patch.driveFileName, 200);
    if (patch.fileSize !== undefined) payload.fileSize = Math.max(0, Number(patch.fileSize) || 0);
    if (patch.checksumSha256 !== undefined)
      payload.checksumSha256 = cleanStr(patch.checksumSha256, 128);
    if (patch.storageProvider !== undefined) payload.storageProvider = patch.storageProvider;
    if (patch.migrationStatus !== undefined) payload.migrationStatus = patch.migrationStatus;
    if (patch.extractedText !== undefined)
      payload.extractedText = cleanStr(patch.extractedText, 15000);
    await updateDoc(doc(db, 'businesses', businessId, 'clientAssets', assetId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteClientAsset(businessId: string, assetId: string) {
  const path = `businesses/${businessId}/clientAssets/${assetId}`;
  try {
    await deleteDoc(doc(db, 'businesses', businessId, 'clientAssets', assetId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function listGeneratedPosts(businessId: string): Promise<GeneratedPost[]> {
  const path = `businesses/${businessId}/generatedPosts`;
  try {
    const snap = await getDocs(query(collection(db, path), limit(100)));
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<GeneratedPost, 'id'>) }))
      .sort((a, b) => {
        const da = a.scheduledDate || '9999-99-99';
        const dbDate = b.scheduledDate || '9999-99-99';
        return da.localeCompare(dbDate);
      });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createGeneratedPost(
  businessId: string,
  post: Omit<GeneratedPost, 'id'>,
): Promise<GeneratedPost> {
  const path = `businesses/${businessId}/generatedPosts`;
  try {
    const ref = await addDoc(collection(db, path), {
      title: cleanStr(post.title, 200),
      contentType: post.contentType,
      subType: cleanStr(post.subType, 80),
      platform: post.platform,
      dimensionPreset: cleanStr(post.dimensionPreset, 40),
      objective: cleanStr(post.objective, 200),
      topic: cleanStr(post.topic, 300),
      language: cleanStr(post.language || 'English', 40),
      hook: cleanStr(post.hook, 400),
      cta: cleanStr(post.cta, 300),
      hashtags: cleanStrArray(post.hashtags, 35),
      captions: post.captions,
      activeCaptionVariant: cleanStr(post.activeCaptionVariant || 'primary', 40),
      designSpec: post.designSpec,
      designVariations: post.designVariations || [post.designSpec],
      selectedVariationIndex: Number(post.selectedVariationIndex || 0),
      carouselSlides: post.carouselSlides || [],
      storyInteractive: post.storyInteractive || null,
      customImageDataUrl: cleanStr(post.customImageDataUrl, 300000),
      ...(post.renderedImageDriveFileId
        ? { renderedImageDriveFileId: cleanStr(post.renderedImageDriveFileId, 128) }
        : {}),
      ...(post.renderedImageFileName
        ? { renderedImageFileName: cleanStr(post.renderedImageFileName, 200) }
        : {}),
      ...(typeof post.renderedImageSize === 'number'
        ? { renderedImageSize: Math.max(0, post.renderedImageSize) }
        : {}),
      ...(post.carouselSlideDriveFileIds?.length
        ? { carouselSlideDriveFileIds: cleanStrArray(post.carouselSlideDriveFileIds, 20, 128) }
        : {}),
      ...(post.carouselZipDriveFileId
        ? { carouselZipDriveFileId: cleanStr(post.carouselZipDriveFileId, 128) }
        : {}),
      ...(post.carouselZipFileName
        ? { carouselZipFileName: cleanStr(post.carouselZipFileName, 200) }
        : {}),
      ...(post.storageProvider ? { storageProvider: post.storageProvider } : {}),
      ...(post.migrationStatus ? { migrationStatus: post.migrationStatus } : {}),
      status: post.status,
      revisionNotes: cleanStr(post.revisionNotes, 1000),
      scheduledDate: cleanStr(post.scheduledDate, 32),
      scheduledTime: cleanStr(post.scheduledTime, 16),
      publishedAt: cleanStr(post.publishedAt, 64),
      externalPostId: cleanStr(post.externalPostId, 200),
      publishError: cleanStr(post.publishError, 600),
      ownerId: post.ownerId,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return { id: ref.id, ...post };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateGeneratedPost(
  businessId: string,
  postId: string,
  patch: Partial<Omit<GeneratedPost, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>>,
) {
  const path = `businesses/${businessId}/generatedPosts/${postId}`;
  try {
    const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (patch.title !== undefined) payload.title = cleanStr(patch.title, 200);
    if (patch.hook !== undefined) payload.hook = cleanStr(patch.hook, 400);
    if (patch.cta !== undefined) payload.cta = cleanStr(patch.cta, 300);
    if (patch.hashtags !== undefined) payload.hashtags = cleanStrArray(patch.hashtags, 35);
    if (patch.captions !== undefined) payload.captions = patch.captions;
    if (patch.activeCaptionVariant !== undefined)
      payload.activeCaptionVariant = cleanStr(patch.activeCaptionVariant, 40);
    if (patch.designSpec !== undefined) payload.designSpec = patch.designSpec;
    if (patch.designVariations !== undefined) payload.designVariations = patch.designVariations;
    if (patch.selectedVariationIndex !== undefined)
      payload.selectedVariationIndex = patch.selectedVariationIndex;
    if (patch.carouselSlides !== undefined) payload.carouselSlides = patch.carouselSlides;
    if (patch.customImageDataUrl !== undefined)
      payload.customImageDataUrl = cleanStr(patch.customImageDataUrl, 300000);
    if (patch.renderedImageDriveFileId !== undefined)
      payload.renderedImageDriveFileId = cleanStr(patch.renderedImageDriveFileId, 128);
    if (patch.renderedImageFileName !== undefined)
      payload.renderedImageFileName = cleanStr(patch.renderedImageFileName, 200);
    if (patch.renderedImageSize !== undefined)
      payload.renderedImageSize = Math.max(0, Number(patch.renderedImageSize) || 0);
    if (patch.carouselSlideDriveFileIds !== undefined)
      payload.carouselSlideDriveFileIds = cleanStrArray(patch.carouselSlideDriveFileIds, 20, 128);
    if (patch.carouselZipDriveFileId !== undefined)
      payload.carouselZipDriveFileId = cleanStr(patch.carouselZipDriveFileId, 128);
    if (patch.carouselZipFileName !== undefined)
      payload.carouselZipFileName = cleanStr(patch.carouselZipFileName, 200);
    if (patch.storageProvider !== undefined) payload.storageProvider = patch.storageProvider;
    if (patch.migrationStatus !== undefined) payload.migrationStatus = patch.migrationStatus;
    if (patch.status !== undefined) payload.status = patch.status;
    if (patch.revisionNotes !== undefined)
      payload.revisionNotes = cleanStr(patch.revisionNotes, 1000);
    if (patch.scheduledDate !== undefined)
      payload.scheduledDate = cleanStr(patch.scheduledDate, 32);
    if (patch.scheduledTime !== undefined)
      payload.scheduledTime = cleanStr(patch.scheduledTime, 16);
    if (patch.publishedAt !== undefined) payload.publishedAt = cleanStr(patch.publishedAt, 64);
    if (patch.externalPostId !== undefined)
      payload.externalPostId = cleanStr(patch.externalPostId, 200);
    if (patch.publishError !== undefined) payload.publishError = cleanStr(patch.publishError, 600);
    if (patch.dimensionPreset !== undefined)
      payload.dimensionPreset = cleanStr(patch.dimensionPreset, 40);
    if (patch.platform !== undefined) payload.platform = patch.platform;
    await updateDoc(doc(db, 'businesses', businessId, 'generatedPosts', postId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteGeneratedPost(businessId: string, postId: string) {
  const path = `businesses/${businessId}/generatedPosts/${postId}`;
  try {
    await deleteDoc(doc(db, 'businesses', businessId, 'generatedPosts', postId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function listGeneratedVideos(businessId: string): Promise<GeneratedVideo[]> {
  const path = `businesses/${businessId}/generatedVideos`;
  try {
    const snap = await getDocs(query(collection(db, path), limit(40)));
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<GeneratedVideo, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createGeneratedVideo(
  businessId: string,
  video: Omit<GeneratedVideo, 'id'>,
): Promise<GeneratedVideo> {
  const path = `businesses/${businessId}/generatedVideos`;
  try {
    const ref = await addDoc(collection(db, path), {
      title: cleanStr(video.title, 200),
      platform: video.platform,
      videoType: cleanStr(video.videoType, 80),
      topic: cleanStr(video.topic, 300),
      objective: cleanStr(video.objective, 200),
      durationSeconds: Math.min(180, Math.max(3, Number(video.durationSeconds) || 15)),
      aspectRatio: video.aspectRatio || '9:16',
      language: cleanStr(video.language || 'English', 40),
      style: cleanStr(video.style, 80),
      concept: cleanStr(video.concept, 1000),
      openingHook: cleanStr(video.openingHook, 400),
      fullScript: cleanStr(video.fullScript, 5000),
      endingCta: cleanStr(video.endingCta, 300),
      scenes: video.scenes || [],
      subtitlesSrt: cleanStr(video.subtitlesSrt, 8000),
      captions: video.captions,
      hashtags: cleanStrArray(video.hashtags, 35),
      renderEngine: cleanStr(video.renderEngine || 'SocialPulse Motion Video Studio', 80),
      voiceOverIncluded: Boolean(video.voiceOverIncluded),
      ...(video.videoDriveFileId
        ? { videoDriveFileId: cleanStr(video.videoDriveFileId, 128) }
        : {}),
      ...(video.videoFileName ? { videoFileName: cleanStr(video.videoFileName, 200) } : {}),
      ...(video.videoMimeType ? { videoMimeType: cleanStr(video.videoMimeType, 100) } : {}),
      ...(typeof video.videoFileSize === 'number'
        ? { videoFileSize: Math.max(0, video.videoFileSize) }
        : {}),
      ...(video.audioDriveFileId
        ? { audioDriveFileId: cleanStr(video.audioDriveFileId, 128) }
        : {}),
      ...(video.audioFileName ? { audioFileName: cleanStr(video.audioFileName, 200) } : {}),
      ...(video.subtitleDriveFileId
        ? { subtitleDriveFileId: cleanStr(video.subtitleDriveFileId, 128) }
        : {}),
      ...(video.subtitleFileName
        ? { subtitleFileName: cleanStr(video.subtitleFileName, 200) }
        : {}),
      ...(video.storageProvider ? { storageProvider: video.storageProvider } : {}),
      status: video.status,
      scheduledDate: cleanStr(video.scheduledDate, 32),
      ownerId: video.ownerId,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return { id: ref.id, ...video };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateGeneratedVideo(
  businessId: string,
  videoId: string,
  patch: Partial<Omit<GeneratedVideo, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>>,
) {
  const path = `businesses/${businessId}/generatedVideos/${videoId}`;
  try {
    const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (patch.status !== undefined) payload.status = patch.status;
    if (patch.revisionNotes !== undefined)
      payload.revisionNotes = cleanStr(patch.revisionNotes, 1000);
    if (patch.scheduledDate !== undefined)
      payload.scheduledDate = cleanStr(patch.scheduledDate, 32);
    if (patch.scheduledTime !== undefined)
      payload.scheduledTime = cleanStr(patch.scheduledTime, 16);
    if (patch.publishedAt !== undefined) payload.publishedAt = cleanStr(patch.publishedAt, 64);
    if (patch.externalPostId !== undefined)
      payload.externalPostId = cleanStr(patch.externalPostId, 200);
    if (patch.publishError !== undefined) payload.publishError = cleanStr(patch.publishError, 600);
    if (patch.voiceOverIncluded !== undefined)
      payload.voiceOverIncluded = Boolean(patch.voiceOverIncluded);
    if (patch.videoDriveFileId !== undefined)
      payload.videoDriveFileId = cleanStr(patch.videoDriveFileId, 128);
    if (patch.videoFileName !== undefined)
      payload.videoFileName = cleanStr(patch.videoFileName, 200);
    if (patch.videoMimeType !== undefined)
      payload.videoMimeType = cleanStr(patch.videoMimeType, 100);
    if (patch.videoFileSize !== undefined)
      payload.videoFileSize = Math.max(0, Number(patch.videoFileSize) || 0);
    if (patch.audioDriveFileId !== undefined)
      payload.audioDriveFileId = cleanStr(patch.audioDriveFileId, 128);
    if (patch.audioFileName !== undefined)
      payload.audioFileName = cleanStr(patch.audioFileName, 200);
    if (patch.subtitleDriveFileId !== undefined)
      payload.subtitleDriveFileId = cleanStr(patch.subtitleDriveFileId, 128);
    if (patch.subtitleFileName !== undefined)
      payload.subtitleFileName = cleanStr(patch.subtitleFileName, 200);
    if (patch.storageProvider !== undefined) payload.storageProvider = patch.storageProvider;
    if (patch.captions !== undefined) payload.captions = patch.captions;
    if (patch.hashtags !== undefined) payload.hashtags = cleanStrArray(patch.hashtags, 35);
    if (patch.scenes !== undefined) payload.scenes = patch.scenes;
    if (patch.subtitlesSrt !== undefined) payload.subtitlesSrt = cleanStr(patch.subtitlesSrt, 8000);
    await updateDoc(doc(db, 'businesses', businessId, 'generatedVideos', videoId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteGeneratedVideo(businessId: string, videoId: string) {
  const path = `businesses/${businessId}/generatedVideos/${videoId}`;
  try {
    await deleteDoc(doc(db, 'businesses', businessId, 'generatedVideos', videoId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function listPublishingJobs(businessId: string): Promise<PublishingJob[]> {
  const path = `businesses/${businessId}/publishingJobs`;
  try {
    const snap = await getDocs(query(collection(db, path), limit(50)));
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PublishingJob, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function savePublishingJob(
  businessId: string,
  job: Omit<PublishingJob, 'id'>,
): Promise<PublishingJob> {
  const path = `businesses/${businessId}/publishingJobs`;
  try {
    const ref = await addDoc(collection(db, path), {
      contentId: cleanStr(job.contentId, 128),
      contentKind: job.contentKind,
      platform: job.platform,
      idempotencyKey: cleanStr(job.idempotencyKey, 128),
      status: job.status,
      attempts: Math.min(10, Math.max(0, Number(job.attempts) || 1)),
      externalPostId: cleanStr(job.externalPostId, 200),
      message: cleanStr(job.message, 800),
      scheduledFor: cleanStr(job.scheduledFor, 64),
      ownerId: job.ownerId,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return { id: ref.id, ...job };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function getAutomationSettings(
  businessId: string,
  ownerId: string,
): Promise<AutomationSettings> {
  const path = `businesses/${businessId}/automationSettings/default`;
  const defaults: AutomationSettings = {
    id: 'default',
    autoContentGeneration: true,
    autoCaptionGeneration: true,
    autoHashtagGeneration: true,
    autoCalendarGeneration: true,
    scheduledAnalyticsSync: true,
    aiPerformanceAnalysis: true,
    autoContentSuggestions: true,
    requireHumanApproval: true,
    autoPublishEnabled: false,
    defaultLanguage: 'English',
    postingCadencePerWeek: 5,
    ownerId,
  };
  try {
    const snap = await getDoc(doc(db, 'businesses', businessId, 'automationSettings', 'default'));
    if (!snap.exists()) return defaults;
    return { ...defaults, id: snap.id, ...(snap.data() as Partial<AutomationSettings>) };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveAutomationSettings(
  businessId: string,
  settings: Omit<AutomationSettings, 'id'>,
): Promise<AutomationSettings> {
  const path = `businesses/${businessId}/automationSettings/default`;
  try {
    const ref = doc(db, 'businesses', businessId, 'automationSettings', 'default');
    const existing = await getDoc(ref);
    const body = {
      autoContentGeneration: Boolean(settings.autoContentGeneration),
      autoCaptionGeneration: Boolean(settings.autoCaptionGeneration),
      autoHashtagGeneration: Boolean(settings.autoHashtagGeneration),
      autoCalendarGeneration: Boolean(settings.autoCalendarGeneration),
      scheduledAnalyticsSync: Boolean(settings.scheduledAnalyticsSync),
      aiPerformanceAnalysis: Boolean(settings.aiPerformanceAnalysis),
      autoContentSuggestions: Boolean(settings.autoContentSuggestions),
      requireHumanApproval: Boolean(settings.requireHumanApproval),
      autoPublishEnabled: Boolean(settings.autoPublishEnabled),
      defaultLanguage: cleanStr(settings.defaultLanguage || 'English', 40),
      postingCadencePerWeek: Math.min(21, Math.max(1, Number(settings.postingCadencePerWeek) || 5)),
      updatedAt: serverTimestamp(),
    };
    if (existing.exists()) {
      await updateDoc(ref, body);
    } else {
      await setDoc(ref, {
        ...body,
        ownerId: settings.ownerId,
        createdAt: serverTimestamp(),
      });
    }
    return { id: 'default', ...settings };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// ============================================================================
// THE ORBIT HAUS — PARENT ORGANIZATION, 7-TIER RBAC, PLATFORM CONFIG & TELEMETRY
// ============================================================================

export async function ensureOrbitHausBootstrap(user: User): Promise<{
  organization: OrganizationDoc;
  currentMember: OrgMember;
}> {
  const isOwnerEmail =
    (user.email || '').toLowerCase() === ORBIT_HAUS_ORG.superAdminEmail.toLowerCase();

  // 1. Ensure organization doc when Super Admin signs in
  const orgRef = doc(db, 'organizations', ORBIT_HAUS_ORG.id);
  let orgDoc: OrganizationDoc = {
    id: ORBIT_HAUS_ORG.id,
    name: ORBIT_HAUS_ORG.name,
    platformName: ORBIT_HAUS_ORG.platformName,
    superAdminEmail: ORBIT_HAUS_ORG.superAdminEmail,
  };
  try {
    const snap = await getDoc(orgRef);
    if (snap.exists()) {
      orgDoc = { id: snap.id, ...(snap.data() as Omit<OrganizationDoc, 'id'>) };
    } else if (isOwnerEmail && user.emailVerified) {
      await setDoc(orgRef, {
        name: ORBIT_HAUS_ORG.name,
        platformName: ORBIT_HAUS_ORG.platformName,
        superAdminUid: user.uid,
        superAdminEmail: ORBIT_HAUS_ORG.superAdminEmail,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch {
    // Non-blocking fallback for read-only accounts
  }

  // 2. Resolve or bootstrap current user's OrgMember record
  const memberRef = doc(db, 'orgMembers', user.uid);
  try {
    const mSnap = await getDoc(memberRef);
    if (mSnap.exists()) {
      const existing = { id: mSnap.id, ...(mSnap.data() as Omit<OrgMember, 'id'>) };
      return { organization: orgDoc, currentMember: existing };
    }

    if (isOwnerEmail && user.emailVerified) {
      const superAdminPayload = {
        uid: user.uid,
        email: cleanStr(user.email || ORBIT_HAUS_ORG.superAdminEmail, 254),
        displayName: cleanStr(user.displayName || 'The Orbit Haus Super Admin', 120),
        title: 'Founder & Super Administrator',
        role: 'super_admin' as OrgRole,
        status: 'active' as const,
        assignedBusinessIds: [],
        organizationId: ORBIT_HAUS_ORG.id,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(memberRef, superAdminPayload);
      return {
        organization: orgDoc,
        currentMember: {
          id: user.uid,
          uid: user.uid,
          email: superAdminPayload.email,
          displayName: superAdminPayload.displayName,
          title: superAdminPayload.title,
          role: 'super_admin',
          status: 'active',
          assignedBusinessIds: [],
          organizationId: ORBIT_HAUS_ORG.id,
        },
      };
    }

    // Securely claim a pre-created team invitation on first verified login
    if (user.email && user.emailVerified) {
      const normalizedEmail = user.email.trim().toLowerCase();
      const deterministicInviteId = buildPendingInviteDocId(normalizedEmail);
      let pendingInvite: OrgMember | null = null;

      try {
        const directSnap = await getDoc(doc(db, 'orgMembers', deterministicInviteId));
        if (directSnap.exists()) {
          pendingInvite = {
            id: directSnap.id,
            ...(directSnap.data() as Omit<OrgMember, 'id'>),
          };
        }
      } catch {
        // Ignore direct lookup miss and fallback to email query below
      }

      if (!pendingInvite) {
        const emailQ = query(
          collection(db, 'orgMembers'),
          where('email', '==', normalizedEmail),
          limit(1),
        );
        const emailSnap = await getDocs(emailQ);
        if (!emailSnap.empty) {
          const invited = emailSnap.docs[0];
          pendingInvite = {
            id: invited.id,
            ...(invited.data() as Omit<OrgMember, 'id'>),
          };
        }
      }

      if (pendingInvite) {
        const validation = validateInviteClaim({
          callerUid: user.uid,
          callerEmail: normalizedEmail,
          callerEmailVerified: user.emailVerified,
          callerDisplayName: user.displayName || undefined,
          existingUidMemberExists: false,
          inviteDoc: pendingInvite,
        });

        if (validation.valid && validation.claimedMember) {
          const batch = writeBatch(db);
          batch.set(doc(db, 'orgMembers', user.uid), {
            uid: validation.claimedMember.uid,
            email: validation.claimedMember.email,
            displayName: cleanStr(validation.claimedMember.displayName, 120),
            title: cleanStr(validation.claimedMember.title, 120),
            role: validation.claimedMember.role,
            status: validation.claimedMember.status,
            assignedBusinessIds: validation.claimedMember.assignedBusinessIds,
            organizationId: ORBIT_HAUS_ORG.id,
            invitedFromId: validation.claimedMember.invitedFromId,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          batch.delete(doc(db, 'orgMembers', pendingInvite.id));
          await batch.commit();

          // Immediately refresh backend RBAC role cache so API calls recognize the claimed UID record
          authFetch('/api/auth/refresh-role', { method: 'POST' }).catch(() => {
            // Non-blocking cache refresh
          });

          return {
            organization: orgDoc,
            currentMember: validation.claimedMember,
          };
        }
      }
    }
  } catch {
    // Fall through safely to least-privilege viewer
  }

  return {
    organization: orgDoc,
    currentMember: {
      id: user.uid,
      uid: user.uid,
      email: user.email || '',
      displayName: user.displayName || user.email?.split('@')[0] || 'Member',
      role: isOwnerEmail ? 'super_admin' : 'client_viewer',
      status: 'active',
      assignedBusinessIds: [],
      organizationId: ORBIT_HAUS_ORG.id,
    },
  };
}

export async function listOrgMembers(): Promise<OrgMember[]> {
  const path = 'orgMembers';
  try {
    const snap = await getDocs(query(collection(db, path), limit(100)));
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<OrgMember, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function upsertOrgMember(
  input: {
    id?: string;
    uid?: string;
    email: string;
    displayName: string;
    title?: string;
    role: OrgRole;
    status: 'active' | 'suspended';
    assignedBusinessIds: string[];
  },
): Promise<OrgMember> {
  const memberId =
    input.id ||
    input.uid ||
    `member_${input.email.toLowerCase().replace(/[^a-z0-9]/g, '_').slice(0, 64)}`;
  const path = `orgMembers/${memberId}`;
  try {
    const ref = doc(db, 'orgMembers', memberId);
    const snap = await getDoc(ref);
    const body = {
      uid: cleanStr(input.uid || memberId, 128),
      email: cleanStr(input.email.toLowerCase(), 254),
      displayName: cleanStr(input.displayName, 120),
      title: cleanStr(input.title, 120),
      role: input.role,
      status: input.status,
      assignedBusinessIds: cleanStrArray(input.assignedBusinessIds, 100, 128),
      organizationId: ORBIT_HAUS_ORG.id,
      updatedAt: serverTimestamp(),
    };
    if (snap.exists()) {
      await updateDoc(ref, body);
    } else {
      await setDoc(ref, {
        ...body,
        createdAt: serverTimestamp(),
      });
    }
    return {
      id: memberId,
      uid: body.uid,
      email: body.email,
      displayName: body.displayName,
      title: body.title,
      role: body.role,
      status: body.status,
      assignedBusinessIds: body.assignedBusinessIds,
      organizationId: ORBIT_HAUS_ORG.id,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteOrgMember(memberId: string) {
  const path = `orgMembers/${memberId}`;
  try {
    await deleteDoc(doc(db, 'orgMembers', memberId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function getPlatformConfig(): Promise<PlatformConfig> {
  const defaults: PlatformConfig = {
    id: 'central',
    organizationId: ORBIT_HAUS_ORG.id,
    organizationName: ORBIT_HAUS_ORG.name,
    platformName: ORBIT_HAUS_ORG.platformName,
    geminiTextModel: 'gemini-4-hydrogen',
    geminiTtsModel: 'gemini-3.8-flash-lite-tts',
    imageEngineMode: 'Built-in Brand Canvas Engine + Optional External Image API',
    videoEngineMode: 'Built-in Motion Video Studio + Gemini TTS + Optional External Video API',
    defaultRequireHumanApproval: true,
    allowAutoPublishGlobally: false,
    monthlyAiBudgetUsd: 150,
  };
  try {
    const snap = await getDoc(doc(db, 'platformConfig', 'central'));
    if (!snap.exists()) return defaults;
    return { ...defaults, id: snap.id, ...(snap.data() as Partial<PlatformConfig>) };
  } catch {
    return defaults;
  }
}

export async function savePlatformConfig(
  config: Omit<PlatformConfig, 'id' | 'updatedAt'>,
): Promise<PlatformConfig> {
  const path = 'platformConfig/central';
  try {
    const payload = {
      organizationId: ORBIT_HAUS_ORG.id,
      organizationName: ORBIT_HAUS_ORG.name,
      platformName: ORBIT_HAUS_ORG.platformName,
      geminiTextModel: cleanStr(config.geminiTextModel || 'gemini-4-hydrogen', 80),
      geminiTtsModel: cleanStr(config.geminiTtsModel || 'gemini-3.8-flash-lite-tts', 80),
      imageEngineMode: cleanStr(config.imageEngineMode, 80),
      videoEngineMode: cleanStr(config.videoEngineMode, 80),
      defaultRequireHumanApproval: Boolean(config.defaultRequireHumanApproval),
      allowAutoPublishGlobally: Boolean(config.allowAutoPublishGlobally),
      monthlyAiBudgetUsd: Math.max(0, Number(config.monthlyAiBudgetUsd) || 0),
      updatedByEmail: cleanStr(config.updatedByEmail, 254),
      updatedAt: serverTimestamp(),
    };
    await setDoc(doc(db, 'platformConfig', 'central'), payload, { merge: true });
    return { id: 'central', ...payload };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function listSystemAuditLogs(): Promise<SystemAuditLog[]> {
  const path = 'systemAuditLogs';
  try {
    const snap = await getDocs(query(collection(db, path), limit(80)));
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<SystemAuditLog, 'id'>) }))
      .sort((a, b) => {
        const ta = (a.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
        const tb = (b.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
        return tb - ta;
      });
  } catch {
    return [];
  }
}

export async function logSystemAuditEvent(
  user: User,
  actorRole: OrgRole,
  action: string,
  resourceType: string,
  options: { businessId?: string; businessName?: string; resourceId?: string; details?: string } = {},
) {
  try {
    await addDoc(collection(db, 'systemAuditLogs'), {
      organizationId: ORBIT_HAUS_ORG.id,
      businessId: cleanStr(options.businessId, 128),
      businessName: cleanStr(options.businessName, 120),
      actorUid: user.uid,
      actorEmail: cleanStr(user.email || 'admin@orbithaus.internal', 254),
      actorRole,
      action: cleanStr(action, 120),
      resourceType: cleanStr(resourceType, 80),
      resourceId: cleanStr(options.resourceId, 128),
      details: cleanStr(options.details, 500),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn('System audit log skipped:', err);
  }
}

export async function listAIUsageLogs(): Promise<AIUsageLog[]> {
  const path = 'aiUsageLogs';
  try {
    const snap = await getDocs(query(collection(db, path), limit(100)));
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AIUsageLog, 'id'>) }));
  } catch {
    return [];
  }
}

export async function fetchAgencyClientRollups(
  businesses: Business[],
): Promise<AgencyClientRollup[]> {
  const results = await Promise.all(
    businesses.slice(0, 25).map(async (biz): Promise<AgencyClientRollup> => {
      try {
        const [accounts, snapshots, genPosts, genVideos, jobs, reports] = await Promise.all([
          listSocialAccounts(biz.id),
          listAnalyticsSnapshots(biz.id),
          listGeneratedPosts(biz.id),
          listGeneratedVideos(biz.id),
          listPublishingJobs(biz.id),
          listReports(biz.id),
        ]);
        const connectedAccounts = accounts.filter((a) => a.status !== 'disconnected');
        const totalFollowers = connectedAccounts.reduce((s, a) => s + (a.followers || 0), 0);
        const totalReach = snapshots.reduce((s, x) => s + (x.reach || 0), 0);
        const totalEngagement = snapshots.reduce((s, x) => s + (x.engagement || 0), 0);

        return {
          business: biz,
          connectedAccountsCount: connectedAccounts.length,
          totalFollowers,
          totalReach,
          totalEngagement,
          generatedPostsCount: genPosts.length + genVideos.length,
          publishedPostsCount:
            genPosts.filter((p) => p.status === 'published').length +
            genVideos.filter((v) => v.status === 'published').length,
          scheduledPostsCount:
            genPosts.filter((p) => p.status === 'scheduled').length +
            genVideos.filter((v) => v.status === 'scheduled').length,
          pendingApprovalCount:
            genPosts.filter((p) => p.status === 'ready_for_review').length +
            genVideos.filter((v) => v.status === 'ready_for_review').length,
          failedJobsCount: jobs.filter((j) => j.status === 'failed').length,
          reportsCount: reports.length,
        };
      } catch {
        return {
          business: biz,
          connectedAccountsCount: 0,
          totalFollowers: 0,
          totalReach: 0,
          totalEngagement: 0,
          generatedPostsCount: 0,
          publishedPostsCount: 0,
          scheduledPostsCount: 0,
          pendingApprovalCount: 0,
          failedJobsCount: 0,
          reportsCount: 0,
        };
      }
    }),
  );
  return results;
}

// ============================================================================
// GOOGLE DRIVE CONFIGURATION, CLIENT FOLDER MAPS & BASE64 MIGRATION JOBS
// ============================================================================

export async function getDriveConfig(): Promise<DriveConfigDoc> {
  const defaults: DriveConfigDoc = {
    id: 'central',
    organizationId: ORBIT_HAUS_ORG.id,
    expectedOwnerEmail: ORBIT_HAUS_ORG.driveOwnerEmail,
    rootFolderId: ORBIT_HAUS_ORG.driveRootFolderId,
    rootFolderUrl: ORBIT_HAUS_ORG.driveRootFolderUrl,
    rootFolderName: 'SocialPulse AI',
    rootFolderVerified: false,
    status: 'disconnected',
  };
  try {
    const snap = await getDoc(doc(db, 'driveConfig', 'central'));
    if (!snap.exists()) return defaults;
    return { ...defaults, id: snap.id, ...(snap.data() as Partial<DriveConfigDoc>) };
  } catch {
    return defaults;
  }
}

export async function saveDriveConfig(
  config: Omit<DriveConfigDoc, 'id' | 'updatedAt'>,
): Promise<DriveConfigDoc> {
  const path = 'driveConfig/central';
  try {
    const payload: Record<string, unknown> = {
      organizationId: ORBIT_HAUS_ORG.id,
      expectedOwnerEmail: cleanStr(config.expectedOwnerEmail || ORBIT_HAUS_ORG.driveOwnerEmail, 254),
      rootFolderId: cleanStr(config.rootFolderId || ORBIT_HAUS_ORG.driveRootFolderId, 128),
      rootFolderUrl: cleanStr(config.rootFolderUrl || ORBIT_HAUS_ORG.driveRootFolderUrl, 300),
      rootFolderVerified: Boolean(config.rootFolderVerified),
      status: config.status,
      updatedAt: serverTimestamp(),
    };
    if (config.connectedEmail !== undefined)
      payload.connectedEmail = cleanStr(config.connectedEmail, 254);
    if (config.rootFolderName !== undefined)
      payload.rootFolderName = cleanStr(config.rootFolderName, 160);
    if (config.systemFolderId !== undefined)
      payload.systemFolderId = cleanStr(config.systemFolderId, 128);
    if (config.migrationLogsFolderId !== undefined)
      payload.migrationLogsFolderId = cleanStr(config.migrationLogsFolderId, 128);
    if (config.auditExportsFolderId !== undefined)
      payload.auditExportsFolderId = cleanStr(config.auditExportsFolderId, 128);
    if (config.backupsFolderId !== undefined)
      payload.backupsFolderId = cleanStr(config.backupsFolderId, 128);
    if (config.clientsFolderId !== undefined)
      payload.clientsFolderId = cleanStr(config.clientsFolderId, 128);
    if (config.lastVerifiedAt !== undefined)
      payload.lastVerifiedAt = cleanStr(config.lastVerifiedAt, 64);
    if (typeof config.lastQuotaBytes === 'number' && config.lastQuotaBytes >= 0)
      payload.lastQuotaBytes = config.lastQuotaBytes;
    if (typeof config.lastQuotaLimitBytes === 'number' && config.lastQuotaLimitBytes >= 0)
      payload.lastQuotaLimitBytes = config.lastQuotaLimitBytes;
    if (config.updatedByEmail !== undefined)
      payload.updatedByEmail = cleanStr(config.updatedByEmail, 254);

    await setDoc(doc(db, 'driveConfig', 'central'), payload, { merge: true });
    return { id: 'central', ...config };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function getClientDriveFolders(
  businessId: string,
): Promise<ClientDriveFolderMap | null> {
  const path = `businesses/${businessId}/driveFolders/default`;
  try {
    const snap = await getDoc(doc(db, 'businesses', businessId, 'driveFolders', 'default'));
    if (!snap.exists()) return null;
    return { id: snap.id, ...(snap.data() as Omit<ClientDriveFolderMap, 'id'>) };
  } catch {
    return null;
  }
}

export async function saveClientDriveFolders(
  businessId: string,
  map: Omit<ClientDriveFolderMap, 'id' | 'createdAt' | 'updatedAt'>,
): Promise<ClientDriveFolderMap> {
  const path = `businesses/${businessId}/driveFolders/default`;
  try {
    const ref = doc(db, 'businesses', businessId, 'driveFolders', 'default');
    const existing = await getDoc(ref);
    const body = {
      businessId: cleanStr(businessId, 128),
      clientRootFolderId: cleanStr(map.clientRootFolderId, 128),
      brandAssets: cleanStr(map.brandAssets, 128),
      brandGuidelines: cleanStr(map.brandGuidelines, 128),
      products: cleanStr(map.products, 128),
      services: cleanStr(map.services, 128),
      generatedImages: cleanStr(map.generatedImages, 128),
      carousels: cleanStr(map.carousels, 128),
      stories: cleanStr(map.stories, 128),
      videos: cleanStr(map.videos, 128),
      audio: cleanStr(map.audio, 128),
      subtitles: cleanStr(map.subtitles, 128),
      campaigns: cleanStr(map.campaigns, 128),
      reports: cleanStr(map.reports, 128),
      exports: cleanStr(map.exports, 128),
      updatedAt: serverTimestamp(),
    };
    if (existing.exists()) {
      await updateDoc(ref, body);
    } else {
      await setDoc(ref, {
        ...body,
        ownerId: map.ownerId,
        createdAt: serverTimestamp(),
      });
    }
    return { id: 'default', ...map };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function listMigrationJobs(): Promise<DriveMigrationJob[]> {
  const path = 'migrationJobs';
  try {
    const snap = await getDocs(query(collection(db, path), limit(25)));
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<DriveMigrationJob, 'id'>) }))
      .sort((a, b) => (b.startedAt || '').localeCompare(a.startedAt || ''));
  } catch {
    return [];
  }
}

export async function saveMigrationJob(
  jobId: string,
  job: Omit<DriveMigrationJob, 'id' | 'updatedAt'>,
): Promise<DriveMigrationJob> {
  const path = `migrationJobs/${jobId}`;
  try {
    const payload: Record<string, unknown> = {
      organizationId: ORBIT_HAUS_ORG.id,
      status: job.status,
      totalCandidates: Math.max(0, Number(job.totalCandidates) || 0),
      processedCount: Math.max(0, Number(job.processedCount) || 0),
      migratedCount: Math.max(0, Number(job.migratedCount) || 0),
      verifiedCount: Math.max(0, Number(job.verifiedCount) || 0),
      skippedCount: Math.max(0, Number(job.skippedCount) || 0),
      failedCount: Math.max(0, Number(job.failedCount) || 0),
      cleanedCount: Math.max(0, Number(job.cleanedCount) || 0),
      startedByEmail: cleanStr(job.startedByEmail, 254),
      startedAt: cleanStr(job.startedAt, 64),
      updatedAt: serverTimestamp(),
    };
    if (job.lastProcessedKey !== undefined)
      payload.lastProcessedKey = cleanStr(job.lastProcessedKey, 200);
    if (job.notes !== undefined) payload.notes = cleanStr(job.notes, 600);
    if (job.errors !== undefined) payload.errors = cleanStrArray(job.errors, 30, 220);
    if (job.completedAt !== undefined) payload.completedAt = cleanStr(job.completedAt, 64);

    await setDoc(doc(db, 'migrationJobs', jobId), payload, { merge: true });
    return { id: jobId, ...job };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}




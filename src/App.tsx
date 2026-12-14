/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { Activity, Loader2, LogOut, MailCheck, RefreshCw, Shield } from 'lucide-react';
import { auth, logOut, reloadCurrentUser, resendVerificationEmail } from './lib/firebase';
import {
  addNotification,
  clearDemoSampleData,
  createBusinessWorkspace,
  deleteBusinessWorkspace,
  deleteOrgMember,
  ensureOrbitHausBootstrap,
  ensureUserProfile,
  fetchAgencyClientRollups,
  getAutomationSettings,
  getClientBrandProfile,
  getPlatformConfig,
  listAIRecommendations,
  listAnalyticsSnapshots,
  listAudienceProfiles,
  listAuditLogs,
  listBusinessMembers,
  listCampaigns,
  listClientAssets,
  listCompetitors,
  listGeneratedPosts,
  listGeneratedVideos,
  listNotifications,
  listOrgMembers,
  listPublishingJobs,
  listReports,
  listSocialAccounts,
  listSocialPosts,
  listSystemAuditLogs,
  listUserBusinesses,
  logAuditEvent,
  logSystemAuditEvent,
  markNotificationRead,
  savePlatformConfig,
  updateBusinessWorkspace,
  updateUserPreferences,
  upsertOrgMember,
} from './lib/firestoreService';
import { seedDemoModeData } from './lib/demoData';
import { computeDashboardMetrics } from './lib/analyticsUtils';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthScreen } from './components/AuthScreen';
import { WorkspaceShell } from './components/WorkspaceShell';
import { AIChatDrawer } from './components/AIChatDrawer';
import { OverviewView } from './views/OverviewView';
import { OrbitHausAdminView } from './views/OrbitHausAdminView';
import { ClientProjectsView } from './views/ClientProjectsView';
import { BrandProfileView } from './views/BrandProfileView';
import { ConnectedAccountsView } from './views/ConnectedAccountsView';
import { ContentFactoryView } from './views/ContentFactoryView';
import { VideoStudioView } from './views/VideoStudioView';
import { ContentCalendarView } from './views/ContentCalendarView';
import { ApprovalCenterView } from './views/ApprovalCenterView';
import { AIMarketingManagerView } from './views/AIMarketingManagerView';
import { AnalyticsView } from './views/AnalyticsView';
import { CompetitorAnalysisView } from './views/CompetitorAnalysisView';
import { CampaignManagerView } from './views/CampaignManagerView';
import { AutomationSettingsView } from './views/AutomationSettingsView';
import { ReportsView } from './views/ReportsView';
import { SettingsView } from './views/SettingsView';
import {
  ORBIT_HAUS_ORG,
  ORG_ROLE_META,
  type AIRecommendationDoc,
  type AgencyClientRollup,
  type AnalyticsSnapshot,
  type AudienceProfile,
  type AuditLogItem,
  type AutomationSettings,
  type Business,
  type BusinessMember,
  type Campaign,
  type ClientAsset,
  type ClientBrandProfile,
  type Competitor,
  type GeneratedPost,
  type GeneratedVideo,
  type NavSection,
  type NotificationItem,
  type OrgMember,
  type OrgRole,
  type PlatformConfig,
  type ProjectTab,
  type PublishingJob,
  type ReportDoc,
  type SocialAccount,
  type SocialPost,
  type SystemAuditLog,
} from './types';

const DEFAULT_PLATFORM_CONFIG: PlatformConfig = {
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

function buildDefaultAutomation(ownerId: string): AutomationSettings {
  return {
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
}

function SocialPulseApp() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [activeSection, setActiveSection] = useState<NavSection>('overview');
  const [chatOpen, setChatOpen] = useState(false);
  const [contentFactoryPrefill, setContentFactoryPrefill] = useState<string | undefined>(undefined);

  // The Orbit Haus Organization & 7-Tier RBAC state
  const [currentMember, setCurrentMember] = useState<OrgMember | null>(null);
  const [orgMembers, setOrgMembers] = useState<OrgMember[]>([]);
  const [platformConfig, setPlatformConfig] = useState<PlatformConfig>(DEFAULT_PLATFORM_CONFIG);
  const [systemAuditLogs, setSystemAuditLogs] = useState<SystemAuditLog[]>([]);
  const [agencyRollups, setAgencyRollups] = useState<AgencyClientRollup[]>([]);

  const [businesses, setBusinesses] = useState<Business[]>([]);
  const [activeBusinessId, setActiveBusinessId] = useState<string | null>(null);
  const [bootstrapDone, setBootstrapDone] = useState(false);
  const [workspaceLoading, setWorkspaceLoading] = useState(false);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);
  const [demoBusy, setDemoBusy] = useState(false);
  const [verificationBusy, setVerificationBusy] = useState(false);
  const [verificationFeedback, setVerificationFeedback] = useState<{
    kind: 'info' | 'error';
    text: string;
  } | null>(null);

  // Active client project isolated datasets
  const [accounts, setAccounts] = useState<SocialAccount[]>([]);
  const [snapshots, setSnapshots] = useState<AnalyticsSnapshot[]>([]);
  const [posts, setPosts] = useState<SocialPost[]>([]);
  const [competitors, setCompetitors] = useState<Competitor[]>([]);
  const [audienceProfiles, setAudienceProfiles] = useState<AudienceProfile[]>([]);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [recommendations, setRecommendations] = useState<AIRecommendationDoc[]>([]);
  const [reports, setReports] = useState<ReportDoc[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);
  const [members, setMembers] = useState<BusinessMember[]>([]);

  // Agency Content Automation datasets (isolated per client)
  const [brandProfile, setBrandProfile] = useState<ClientBrandProfile | null>(null);
  const [clientAssets, setClientAssets] = useState<ClientAsset[]>([]);
  const [generatedPosts, setGeneratedPosts] = useState<GeneratedPost[]>([]);
  const [generatedVideos, setGeneratedVideos] = useState<GeneratedVideo[]>([]);
  const [publishingJobs, setPublishingJobs] = useState<PublishingJob[]>([]);
  const [automationSettings, setAutomationSettings] = useState<AutomationSettings>(() =>
    buildDefaultAutomation(''),
  );

  // Apply light/dark theme class to <html>
  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
  }, [theme]);

  // Listen for Firebase Auth session
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
      if (!firebaseUser) {
        setBootstrapDone(false);
        setCurrentMember(null);
        setOrgMembers([]);
        setSystemAuditLogs([]);
        setAgencyRollups([]);
        setBusinesses([]);
        setActiveBusinessId(null);
        setAccounts([]);
        setSnapshots([]);
        setPosts([]);
        setCompetitors([]);
        setAudienceProfiles([]);
        setCampaigns([]);
        setRecommendations([]);
        setReports([]);
        setNotifications([]);
        setAuditLogs([]);
        setMembers([]);
        setBrandProfile(null);
        setClientAssets([]);
        setGeneratedPosts([]);
        setGeneratedVideos([]);
        setPublishingJobs([]);
      }
    });
    return () => unsub();
  }, []);

  const refreshAgencyAdminState = useCallback(
    async (bizList: Business[], role: OrgRole) => {
      if (role !== 'super_admin' && role !== 'agency_admin') return;
      try {
        const [membersList, sysLogs, cfg, rollups] = await Promise.all([
          listOrgMembers(),
          listSystemAuditLogs(),
          getPlatformConfig(),
          fetchAgencyClientRollups(bizList),
        ]);
        setOrgMembers(membersList);
        setSystemAuditLogs(sysLogs);
        setPlatformConfig(cfg);
        setAgencyRollups(rollups);
      } catch {
        // Non-blocking agency telemetry refresh
      }
    },
    [],
  );

  // Bootstrap The Orbit Haus org identity, user RBAC role, and authorized client projects
  const bootstrapUserWorkspaces = useCallback(
    async (firebaseUser: User) => {
      setWorkspaceLoading(true);
      setWorkspaceError(null);
      try {
        if (!firebaseUser.emailVerified) {
          setCurrentMember(null);
          setBusinesses([]);
          setActiveBusinessId(null);
          setBootstrapDone(true);
          return;
        }

        const [profile, { currentMember: member }, cfg] = await Promise.all([
          ensureUserProfile(firebaseUser),
          ensureOrbitHausBootstrap(firebaseUser),
          getPlatformConfig(),
        ]);

        setCurrentMember(member);
        setPlatformConfig(cfg);

        if (profile.theme === 'dark' || profile.theme === 'light') {
          setTheme(profile.theme);
        }

        const isAdmin = member.role === 'super_admin' || member.role === 'agency_admin';
        let userBusinesses = await listUserBusinesses(
          firebaseUser.uid,
          member.role,
          member.assignedBusinessIds,
        );

        // Only Orbit Haus Admins create initial client workspace automatically
        if (userBusinesses.length === 0 && isAdmin) {
          const defaultBiz = await createBusinessWorkspace(firebaseUser, {
            name: 'Ember & Oak Bistro',
            category: 'Restaurant & Hospitality',
            location: 'Austin, TX',
            targetAudience:
              'Local food lovers, weekend brunchers, and hospitality fans aged 24-45',
            brandTone: 'Warm, craft-focused, and inviting',
            primaryColor: '#6D28D9',
            secondaryColor: '#0F172A',
            demoMode: false,
          });
          await addNotification(defaultBiz.id, {
            title: 'Welcome to SocialPulse AI by The Orbit Haus',
            message:
              'Your first managed client project is ready. Connect official OAuth accounts, run Brand Learning, or open the Orbit Haus Admin Console.',
            severity: 'info',
            read: false,
            ownerId: firebaseUser.uid,
          });
          await logSystemAuditEvent(
            firebaseUser,
            member.role,
            'BOOTSTRAP_CLIENT_PROJECT',
            'business',
            {
              businessId: defaultBiz.id,
              businessName: defaultBiz.name,
              details: 'Initialized first managed client workspace under The Orbit Haus',
            },
          );
          userBusinesses = [defaultBiz];
        }

        setBusinesses(userBusinesses);
        if (userBusinesses.length > 0) {
          const preferred =
            profile.activeBusinessId &&
            userBusinesses.some((b) => b.id === profile.activeBusinessId)
              ? profile.activeBusinessId
              : userBusinesses[0].id;
          setActiveBusinessId(preferred);
        } else {
          setActiveBusinessId(null);
        }

        if (isAdmin) {
          void refreshAgencyAdminState(userBusinesses, member.role);
        }
        setBootstrapDone(true);
      } catch (err) {
        setWorkspaceError(err instanceof Error ? err.message : 'Failed to load workspace.');
        setBootstrapDone(true);
      } finally {
        setWorkspaceLoading(false);
      }
    },
    [refreshAgencyAdminState],
  );

  useEffect(() => {
    if (user) {
      void bootstrapUserWorkspaces(user);
    }
  }, [user, bootstrapUserWorkspaces]);

  // Load isolated client data whenever activeBusinessId changes
  const loadActiveWorkspaceData = useCallback(
    async (businessId: string, firebaseUser: User, member: OrgMember | null) => {
      if (!businessId || businessId === 'unverified_preview' || !firebaseUser.emailVerified) {
        return;
      }
      setWorkspaceLoading(true);
      setWorkspaceError(null);
      try {
        const role = member?.role || 'client_viewer';
        const [
          bizList,
          accList,
          snapList,
          postList,
          compList,
          audList,
          campList,
          recList,
          repList,
          notifList,
          logList,
          memberList,
          bProfile,
          assetsList,
          genPostsList,
          genVideosList,
          jobsList,
          autoCfg,
        ] = await Promise.all([
          listUserBusinesses(firebaseUser.uid, role, member?.assignedBusinessIds),
          listSocialAccounts(businessId),
          listAnalyticsSnapshots(businessId),
          listSocialPosts(businessId),
          listCompetitors(businessId),
          listAudienceProfiles(businessId),
          listCampaigns(businessId),
          listAIRecommendations(businessId),
          listReports(businessId),
          listNotifications(businessId),
          listAuditLogs(businessId),
          listBusinessMembers(businessId),
          getClientBrandProfile(businessId),
          listClientAssets(businessId),
          listGeneratedPosts(businessId),
          listGeneratedVideos(businessId),
          listPublishingJobs(businessId),
          getAutomationSettings(businessId, firebaseUser.uid),
        ]);

        setBusinesses(bizList);
        setAccounts(accList);
        setSnapshots(snapList);
        setPosts(postList);
        setCompetitors(compList);
        setAudienceProfiles(audList);
        setCampaigns(campList);
        setRecommendations(recList);
        setReports(repList);
        setNotifications(notifList);
        setAuditLogs(logList);
        setMembers(memberList);
        setBrandProfile(bProfile);
        setClientAssets(assetsList);
        setGeneratedPosts(genPostsList);
        setGeneratedVideos(genVideosList);
        setPublishingJobs(jobsList);
        setAutomationSettings(autoCfg);
      } catch (err) {
        setWorkspaceError(err instanceof Error ? err.message : 'Failed to refresh client data.');
      } finally {
        setWorkspaceLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (user && activeBusinessId && currentMember) {
      void loadActiveWorkspaceData(activeBusinessId, user, currentMember);
    }
  }, [user, activeBusinessId, currentMember, loadActiveWorkspaceData]);

  const activeBusiness = useMemo(() => {
    return businesses.find((b) => b.id === activeBusinessId) || businesses[0] || null;
  }, [businesses, activeBusinessId]);

  const orgRole: OrgRole = currentMember?.role || 'client_viewer';
  const isAgencyAdmin = orgRole === 'super_admin' || orgRole === 'agency_admin';
  const canManageProjects = isAgencyAdmin || orgRole === 'account_manager';
  const canApproveOrPublish = isAgencyAdmin || orgRole === 'account_manager';
  const canEditContent =
    isAgencyAdmin ||
    orgRole === 'account_manager' ||
    orgRole === 'content_creator' ||
    orgRole === 'designer';

  const pendingApprovalsCount = useMemo(
    () =>
      generatedPosts.filter((p) => p.status === 'ready_for_review').length +
      generatedVideos.filter((v) => v.status === 'ready_for_review').length,
    [generatedPosts, generatedVideos],
  );

  const refreshActiveWorkspace = useCallback(async () => {
    if (user && activeBusinessId && currentMember) {
      await loadActiveWorkspaceData(activeBusinessId, user, currentMember);
    }
  }, [user, activeBusinessId, currentMember, loadActiveWorkspaceData]);

  const handleRefreshAgencyData = useCallback(async () => {
    if (!user || !currentMember) return;
    const latestBiz = await listUserBusinesses(
      user.uid,
      currentMember.role,
      currentMember.assignedBusinessIds,
    );
    setBusinesses(latestBiz);
    await refreshAgencyAdminState(latestBiz, currentMember.role);
  }, [user, currentMember, refreshAgencyAdminState]);

  const handleSelectBusiness = async (id: string) => {
    setActiveBusinessId(id);
    if (user && user.emailVerified) {
      await updateUserPreferences(user.uid, { activeBusinessId: id }).catch(() => {});
    }
  };

  const handleCreateProject = async (input: {
    name: string;
    category: string;
    description?: string;
    website?: string;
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
  }) => {
    if (!user || !user.emailVerified || !isAgencyAdmin) return;
    const created = await createBusinessWorkspace(user, {
      ...input,
      demoMode: false,
    });
    const nextList = [...businesses, created];
    setBusinesses(nextList);
    setActiveBusinessId(created.id);
    await updateUserPreferences(user.uid, { activeBusinessId: created.id }).catch(() => {});
    await logSystemAuditEvent(user, orgRole, 'CREATE_CLIENT_PROJECT', 'business', {
      businessId: created.id,
      businessName: created.name,
      details: `Created client project "${created.name}" (${created.category})`,
    });
    void refreshAgencyAdminState(nextList, orgRole);
  };

  const handleUpdateProject = async (id: string, patch: Partial<Business>) => {
    if (!user || !user.emailVerified) return;
    await updateBusinessWorkspace(id, patch);
    const updatedList = businesses.map((b) => (b.id === id ? { ...b, ...patch } : b));
    setBusinesses(updatedList);
    const target = updatedList.find((b) => b.id === id);
    await logSystemAuditEvent(user, orgRole, 'UPDATE_CLIENT_PROJECT', 'business', {
      businessId: id,
      businessName: target?.name || id,
      details: patch.projectStatus
        ? `Changed project status to ${patch.projectStatus}`
        : `Updated client project settings`,
    });
    if (isAgencyAdmin) {
      void refreshAgencyAdminState(updatedList, orgRole);
    }
  };

  const handleDeleteProject = async (deletedId: string) => {
    if (!user || !isAgencyAdmin) return;
    const target = businesses.find((b) => b.id === deletedId);
    await deleteBusinessWorkspace(deletedId);
    const remaining = businesses.filter((b) => b.id !== deletedId);
    setBusinesses(remaining);
    if (remaining.length > 0 && activeBusinessId === deletedId) {
      const nextId = remaining[0].id;
      setActiveBusinessId(nextId);
      if (user.emailVerified) {
        await updateUserPreferences(user.uid, { activeBusinessId: nextId }).catch(() => {});
      }
    }
    await logSystemAuditEvent(user, orgRole, 'DELETE_CLIENT_PROJECT', 'business', {
      businessId: deletedId,
      businessName: target?.name || deletedId,
      details: `Deleted client project "${target?.name || deletedId}"`,
    });
    void refreshAgencyAdminState(remaining, orgRole);
  };

  const handleUpsertOrgMember = async (input: {
    id?: string;
    uid?: string;
    email: string;
    displayName: string;
    title?: string;
    role: OrgRole;
    status: 'active' | 'suspended';
    assignedBusinessIds: string[];
  }) => {
    if (!user || !isAgencyAdmin) return;
    await upsertOrgMember(input);
    await logSystemAuditEvent(user, orgRole, 'UPSERT_ORG_MEMBER', 'orgMember', {
      resourceId: input.email,
      details: `Set ${input.displayName} (${input.email}) to ${input.role} (${input.status}) with ${input.assignedBusinessIds.length} client assignment(s)`,
    });
    const refreshed = await listOrgMembers();
    setOrgMembers(refreshed);
    const logs = await listSystemAuditLogs();
    setSystemAuditLogs(logs);
  };

  const handleDeleteOrgMember = async (memberId: string) => {
    if (!user || !isAgencyAdmin) return;
    const target = orgMembers.find((m) => m.id === memberId);
    await deleteOrgMember(memberId);
    await logSystemAuditEvent(user, orgRole, 'DELETE_ORG_MEMBER', 'orgMember', {
      resourceId: memberId,
      details: `Removed ${target?.email || memberId} from The Orbit Haus organization`,
    });
    setOrgMembers((prev) => prev.filter((m) => m.id !== memberId));
    const logs = await listSystemAuditLogs();
    setSystemAuditLogs(logs);
  };

  const handleSavePlatformConfig = async (
    config: Omit<PlatformConfig, 'id' | 'updatedAt'>,
  ) => {
    if (!user || orgRole !== 'super_admin') {
      throw new Error(
        'Only The Orbit Haus Super Admin can modify organization-wide platform configuration.',
      );
    }
    const saved = await savePlatformConfig(config);
    setPlatformConfig(saved);
    await logSystemAuditEvent(user, orgRole, 'UPDATE_PLATFORM_CONFIG', 'platformConfig', {
      details: `Updated centralized models (${saved.geminiTextModel}), budget ($${saved.monthlyAiBudgetUsd}), autoPublish=${saved.allowAutoPublishGlobally}`,
    });
    const logs = await listSystemAuditLogs();
    setSystemAuditLogs(logs);
  };

  const handleToggleTheme = async () => {
    const next = theme === 'light' ? 'dark' : 'light';
    setTheme(next);
    if (user && user.emailVerified) {
      await updateUserPreferences(user.uid, { theme: next }).catch(() => {});
    }
  };

  const handleToggleDemoMode = async (enable: boolean) => {
    if (!user || !activeBusiness || !user.emailVerified) return;
    setDemoBusy(true);
    setWorkspaceError(null);
    try {
      if (enable) {
        await seedDemoModeData(activeBusiness.id, user, activeBusiness.name);
        await addNotification(activeBusiness.id, {
          title: 'Demo Mode Activated',
          message:
            'Sample demonstration data (tagged "Demo Sample") has been loaded so you can explore charts, AI audits, competitors, and reports.',
          severity: 'info',
          read: false,
          ownerId: user.uid,
        });
      } else {
        await clearDemoSampleData(activeBusiness.id);
        await updateBusinessWorkspace(activeBusiness.id, { demoMode: false });
        await logAuditEvent(
          activeBusiness.id,
          user,
          'DISABLE_DEMO_MODE',
          'business',
          activeBusiness.id,
          'Cleared all demo_sample records and returned to live workspace mode',
        );
      }
      await loadActiveWorkspaceData(activeBusiness.id, user, currentMember);
      if (isAgencyAdmin) {
        void handleRefreshAgencyData();
      }
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : 'Unable to toggle Demo Mode');
    } finally {
      setDemoBusy(false);
    }
  };

  const handleMarkNotifRead = async (notifId: string) => {
    if (!activeBusiness || !user?.emailVerified) return;
    setNotifications((prev) =>
      prev.map((n) => (n.id === notifId ? { ...n, read: true } : n)),
    );
    await markNotificationRead(activeBusiness.id, notifId).catch(() => {});
  };

  const handleSendTopicToContentFactory = (topic: string) => {
    setContentFactoryPrefill(topic);
    setActiveSection('content-factory');
  };

  const chatMetricsSummary = useMemo(() => {
    const agg = computeDashboardMetrics(accounts, snapshots, posts);
    return {
      totalFollowers: agg.totalFollowers,
      followerGrowthPct: agg.followerGrowthPct,
      totalReach: agg.totalReach,
      totalImpressions: agg.totalImpressions,
      totalEngagement: agg.totalEngagement,
      avgEngagementRate: agg.avgEngagementRate,
      profileVisits: agg.profileVisits,
      websiteClicks: agg.websiteClicks,
      bestPlatform: agg.bestPlatform,
      dataSources: agg.dataSources,
    };
  }, [accounts, snapshots, posts]);

  // Helper to render any of the 10 tabs inside ClientProjectsView's dedicated workspace
  const renderProjectTab = (tab: ProjectTab): React.ReactNode => {
    if (!user || !activeBusiness) return null;
    switch (tab) {
      case 'overview':
        return (
          <OverviewView
            business={activeBusiness}
            businesses={businesses}
            orgRole="account_manager"
            agencyRollups={agencyRollups}
            systemAuditLogs={systemAuditLogs}
            accounts={accounts}
            snapshots={snapshots}
            posts={posts}
            generatedPosts={generatedPosts}
            auditLogs={auditLogs}
            onNavigate={setActiveSection}
            onSelectBusiness={handleSelectBusiness}
            onEnableDemoMode={() => handleToggleDemoMode(true)}
            onRefreshAgencyData={handleRefreshAgencyData}
            demoBusy={demoBusy}
          />
        );
      case 'brand-profile':
        return (
          <BrandProfileView
            business={activeBusiness}
            ownerId={user.uid}
            brandProfile={brandProfile}
            assets={clientAssets}
            posts={posts}
            snapshots={snapshots}
            onBusinessUpdated={(patch) =>
              setBusinesses((prev) =>
                prev.map((b) => (b.id === activeBusiness.id ? { ...b, ...patch } : b)),
              )
            }
            onBrandProfileSaved={setBrandProfile}
            onAssetAdded={(asset) => setClientAssets((prev) => [asset, ...prev])}
            onAssetDeleted={(id) =>
              setClientAssets((prev) => prev.filter((a) => a.id !== id))
            }
          />
        );
      case 'social-accounts':
        return (
          <ConnectedAccountsView
            user={user}
            business={activeBusiness}
            accounts={accounts}
            canManageAccounts={canManageProjects}
            onRefresh={refreshActiveWorkspace}
          />
        );
      case 'content-factory':
        return (
          <ContentFactoryView
            business={activeBusiness}
            ownerId={user.uid}
            brandProfile={brandProfile}
            assets={clientAssets}
            generatedPosts={generatedPosts}
            automationSettings={automationSettings}
            prefillTopic={contentFactoryPrefill}
            onPostCreated={(post) => setGeneratedPosts((prev) => [post, ...prev])}
            onPostUpdated={(id, patch) =>
              setGeneratedPosts((prev) =>
                prev.map((p) => (p.id === id ? { ...p, ...patch } : p)),
              )
            }
            onPostDeleted={(id) =>
              setGeneratedPosts((prev) => prev.filter((p) => p.id !== id))
            }
            onNavigateToApprovals={() => setActiveSection('approvals')}
          />
        );
      case 'video-studio':
        return (
          <VideoStudioView
            business={activeBusiness}
            ownerId={user.uid}
            brandProfile={brandProfile}
            assets={clientAssets}
            generatedVideos={generatedVideos}
            automationSettings={automationSettings}
            onVideoCreated={(video) => setGeneratedVideos((prev) => [video, ...prev])}
            onVideoUpdated={(id, patch) =>
              setGeneratedVideos((prev) =>
                prev.map((v) => (v.id === id ? { ...v, ...patch } : v)),
              )
            }
            onVideoDeleted={(id) =>
              setGeneratedVideos((prev) => prev.filter((v) => v.id !== id))
            }
          />
        );
      case 'calendar':
        return (
          <ContentCalendarView
            business={activeBusiness}
            ownerId={user.uid}
            canEdit={canEditContent}
            brandProfile={brandProfile}
            generatedPosts={generatedPosts}
            generatedVideos={generatedVideos}
            automationSettings={automationSettings}
            onPostsAdded={(added) => setGeneratedPosts((prev) => [...added, ...prev])}
            onPostUpdated={(id, patch) =>
              setGeneratedPosts((prev) =>
                prev.map((p) => (p.id === id ? { ...p, ...patch } : p)),
              )
            }
            onPostDeleted={(id) =>
              setGeneratedPosts((prev) => prev.filter((p) => p.id !== id))
            }
            onVideoUpdated={(id, patch) =>
              setGeneratedVideos((prev) =>
                prev.map((v) => (v.id === id ? { ...v, ...patch } : v)),
              )
            }
            onVideoDeleted={(id) =>
              setGeneratedVideos((prev) => prev.filter((v) => v.id !== id))
            }
            onOpenApprovals={() => setActiveSection('approvals')}
          />
        );
      case 'approvals':
        return (
          <ApprovalCenterView
            business={activeBusiness}
            ownerId={user.uid}
            canApproveOrPublish={canApproveOrPublish}
            canEditContent={canEditContent}
            assets={clientAssets}
            generatedPosts={generatedPosts}
            generatedVideos={generatedVideos}
            publishingJobs={publishingJobs}
            automationSettings={automationSettings}
            onPostUpdated={(id, patch) =>
              setGeneratedPosts((prev) =>
                prev.map((p) => (p.id === id ? { ...p, ...patch } : p)),
              )
            }
            onVideoUpdated={(id, patch) =>
              setGeneratedVideos((prev) =>
                prev.map((v) => (v.id === id ? { ...v, ...patch } : v)),
              )
            }
            onJobRecorded={(job) => setPublishingJobs((prev) => [job, ...prev])}
          />
        );
      case 'analytics':
        return (
          <AnalyticsView
            user={user}
            business={activeBusiness}
            accounts={accounts}
            snapshots={snapshots}
            posts={posts}
            onRefresh={refreshActiveWorkspace}
          />
        );
      case 'campaigns':
        return (
          <CampaignManagerView
            user={user}
            business={activeBusiness}
            campaigns={campaigns}
            onRefresh={refreshActiveWorkspace}
          />
        );
      case 'automation':
        return (
          <AutomationSettingsView
            business={activeBusiness}
            ownerId={user.uid}
            isOwner={canManageProjects}
            settings={automationSettings}
            onSettingsSaved={setAutomationSettings}
          />
        );
      default:
        return null;
    }
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-violet-600 flex items-center justify-center">
            <Activity className="w-5 h-5 text-white" />
          </div>
          <div className="flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            Initializing SocialPulse AI by The Orbit Haus...
          </div>
        </div>
      </div>
    );
  }

  if (!user) {
    return <AuthScreen />;
  }

  // Email Verification Gate (blocks unverified email/password accounts from workspaces & APIs; Google Sign-In is pre-verified)
  if (!user.emailVerified) {
    const handleCheckVerification = async () => {
      setVerificationBusy(true);
      setVerificationFeedback(null);
      try {
        const refreshed = await reloadCurrentUser();
        if (refreshed?.emailVerified) {
          setUser(refreshed);
          await bootstrapUserWorkspaces(refreshed);
        } else {
          setVerificationFeedback({
            kind: 'error',
            text: 'Your email address is not verified yet. Please click the verification link in your inbox, then click Continue again.',
          });
        }
      } catch (err) {
        setVerificationFeedback({
          kind: 'error',
          text: err instanceof Error ? err.message : 'Unable to refresh verification status.',
        });
      } finally {
        setVerificationBusy(false);
      }
    };

    const handleResendVerification = async () => {
      setVerificationBusy(true);
      setVerificationFeedback(null);
      try {
        await resendVerificationEmail();
        setVerificationFeedback({
          kind: 'info',
          text: `Verification email resent to ${user.email || 'your address'}. Check your inbox and spam folder.`,
        });
      } catch (err) {
        setVerificationFeedback({
          kind: 'error',
          text: err instanceof Error ? err.message : 'Unable to resend verification email.',
        });
      } finally {
        setVerificationBusy(false);
      }
    };

    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center space-y-4">
          <div className="w-11 h-11 rounded-xl bg-violet-100 dark:bg-violet-950/60 text-violet-600 dark:text-violet-400 flex items-center justify-center mx-auto">
            <MailCheck className="w-6 h-6" />
          </div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-white">
            Verify Your Email Address
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            Signed in as <span className="font-mono font-medium text-slate-900 dark:text-slate-200">{user.email}</span>.
            To protect {ORBIT_HAUS_ORG.name} client workspaces and team invitations, you must verify your email address before accessing SocialPulse AI.
          </p>

          {verificationFeedback && (
            <div
              className={`p-3 rounded-lg border text-xs text-left ${
                verificationFeedback.kind === 'info'
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-200'
                  : 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900 text-amber-900 dark:text-amber-200'
              }`}
            >
              {verificationFeedback.text}
            </div>
          )}

          <div className="flex flex-col gap-2 pt-2">
            <button
              type="button"
              disabled={verificationBusy}
              onClick={() => void handleCheckVerification()}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-700 rounded-lg disabled:opacity-60"
            >
              {verificationBusy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              I&apos;ve Verified My Email — Continue
            </button>
            <div className="flex items-center justify-center gap-2">
              <button
                type="button"
                disabled={verificationBusy}
                onClick={() => void handleResendVerification()}
                className="flex-1 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60"
              >
                Resend Verification Email
              </button>
              <button
                type="button"
                onClick={() => void logOut()}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign Out
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Suspended Organization Account Gate
  if (currentMember?.status === 'suspended') {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center space-y-4">
          <Shield className="w-8 h-8 text-red-500 mx-auto" />
          <h2 className="text-lg font-bold text-slate-900 dark:text-white">
            Account Access Suspended
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            Your access to {ORBIT_HAUS_ORG.name}&apos;s SocialPulse AI platform has been suspended.
            Contact the Super Administrator ({ORBIT_HAUS_ORG.superAdminEmail}) for reactivation.
          </p>
          <button
            type="button"
            onClick={() => void logOut()}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-slate-900 dark:bg-violet-600 rounded-lg"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </div>
    );
  }

  // Non-admin user with zero assigned client projects yet
  if (bootstrapDone && !activeBusiness) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center space-y-4">
          <Shield className="w-8 h-8 text-violet-600 mx-auto" />
          <h2 className="text-lg font-bold text-slate-900 dark:text-white">
            Awaiting Client Project Assignment
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            Signed in as <span className="font-mono font-medium">{user.email}</span> (
            {ORG_ROLE_META[orgRole].label}). SocialPulse AI is operated by {ORBIT_HAUS_ORG.name}.
            Ask your Orbit Haus Super Admin or Agency Admin to assign you to a client project.
          </p>
          <div className="flex items-center justify-center gap-2 pt-2">
            <button
              type="button"
              onClick={() => void bootstrapUserWorkspaces(user)}
              className="px-4 py-2 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-700 rounded-lg"
            >
              Check Assignments
            </button>
            <button
              type="button"
              onClick={() => void logOut()}
              className="px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 rounded-lg"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!activeBusiness) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-6">
        <div className="flex flex-col items-center gap-3 text-center max-w-sm">
          <Loader2 className="w-6 h-6 animate-spin text-violet-600" />
          <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
            {workspaceError
              ? workspaceError
              : 'Loading The Orbit Haus agency workspace...'}
          </p>
          {workspaceError && (
            <button
              type="button"
              onClick={() => void bootstrapUserWorkspaces(user)}
              className="px-4 py-2 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-700 rounded-lg"
            >
              Retry
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <WorkspaceShell
      user={user}
      orgRole={orgRole}
      businesses={businesses}
      activeBusiness={activeBusiness}
      pendingApprovalsCount={pendingApprovalsCount}
      onSelectBusiness={handleSelectBusiness}
      onCreateBusiness={handleCreateProject}
      activeSection={activeSection}
      onNavigate={setActiveSection}
      theme={theme}
      onToggleTheme={handleToggleTheme}
      onOpenChat={() => setChatOpen(true)}
      onSignOut={() => void logOut()}
      notifications={notifications}
      onMarkNotifRead={handleMarkNotifRead}
      onToggleDemoMode={handleToggleDemoMode}
      demoBusy={demoBusy}
    >
      {workspaceError && (
        <div className="mb-5 p-3.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-3">
          <span>{workspaceError}</span>
          <button
            type="button"
            onClick={() => void refreshActiveWorkspace()}
            className="font-semibold underline hover:no-underline shrink-0"
          >
            Refresh
          </button>
        </div>
      )}

      {workspaceLoading && accounts.length === 0 && generatedPosts.length === 0 ? (
        <div className="py-20 flex items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400">
          <Loader2 className="w-4 h-4 animate-spin text-violet-600" />
          Loading isolated client project data...
        </div>
      ) : (
        <>
          {activeSection === 'overview' && (
            <OverviewView
              business={activeBusiness}
              businesses={businesses}
              orgRole={orgRole}
              agencyRollups={agencyRollups}
              systemAuditLogs={systemAuditLogs}
              accounts={accounts}
              snapshots={snapshots}
              posts={posts}
              generatedPosts={generatedPosts}
              auditLogs={auditLogs}
              onNavigate={setActiveSection}
              onSelectBusiness={handleSelectBusiness}
              onEnableDemoMode={() => handleToggleDemoMode(true)}
              onRefreshAgencyData={handleRefreshAgencyData}
              demoBusy={demoBusy}
            />
          )}

          {activeSection === 'orbit-admin' && currentMember && (
            <OrbitHausAdminView
              currentMember={currentMember}
              businesses={businesses}
              agencyRollups={agencyRollups}
              orgMembers={orgMembers}
              platformConfig={platformConfig}
              systemAuditLogs={systemAuditLogs}
              onUpsertOrgMember={handleUpsertOrgMember}
              onDeleteOrgMember={handleDeleteOrgMember}
              onSavePlatformConfig={handleSavePlatformConfig}
              onUpdateProjectStatus={(bizId, status) =>
                handleUpdateProject(bizId, { projectStatus: status })
              }
              onDeleteProject={handleDeleteProject}
              onOpenProject={(bizId) => {
                void handleSelectBusiness(bizId);
                setActiveSection('projects');
              }}
              onCreateProjectRequest={() => setActiveSection('projects')}
              onRefreshAgencyData={handleRefreshAgencyData}
            />
          )}

          {activeSection === 'projects' && (
            <ClientProjectsView
              businesses={businesses}
              activeBusiness={activeBusiness}
              canManageProjects={canManageProjects}
              canSuspendOrDelete={isAgencyAdmin}
              onSelectBusiness={handleSelectBusiness}
              onCreateProject={handleCreateProject}
              onUpdateProject={handleUpdateProject}
              onDeleteProject={handleDeleteProject}
              renderProjectTab={renderProjectTab}
            />
          )}

          {activeSection === 'accounts' && (
            <ConnectedAccountsView
              user={user}
              business={activeBusiness}
              accounts={accounts}
              canManageAccounts={canManageProjects}
              onRefresh={refreshActiveWorkspace}
            />
          )}

          {activeSection === 'content-factory' && (
            <ContentFactoryView
              business={activeBusiness}
              ownerId={user.uid}
              brandProfile={brandProfile}
              assets={clientAssets}
              generatedPosts={generatedPosts}
              automationSettings={automationSettings}
              prefillTopic={contentFactoryPrefill}
              onPostCreated={(post) => setGeneratedPosts((prev) => [post, ...prev])}
              onPostUpdated={(id, patch) =>
                setGeneratedPosts((prev) =>
                  prev.map((p) => (p.id === id ? { ...p, ...patch } : p)),
                )
              }
              onPostDeleted={(id) =>
                setGeneratedPosts((prev) => prev.filter((p) => p.id !== id))
              }
              onNavigateToApprovals={() => setActiveSection('approvals')}
            />
          )}

          {activeSection === 'video-studio' && (
            <VideoStudioView
              business={activeBusiness}
              ownerId={user.uid}
              brandProfile={brandProfile}
              assets={clientAssets}
              generatedVideos={generatedVideos}
              automationSettings={automationSettings}
              onVideoCreated={(video) => setGeneratedVideos((prev) => [video, ...prev])}
              onVideoUpdated={(id, patch) =>
                setGeneratedVideos((prev) =>
                  prev.map((v) => (v.id === id ? { ...v, ...patch } : v)),
                )
              }
              onVideoDeleted={(id) =>
                setGeneratedVideos((prev) => prev.filter((v) => v.id !== id))
              }
            />
          )}

          {activeSection === 'calendar' && (
            <ContentCalendarView
              business={activeBusiness}
              ownerId={user.uid}
              canEdit={canEditContent}
              brandProfile={brandProfile}
              generatedPosts={generatedPosts}
              generatedVideos={generatedVideos}
              automationSettings={automationSettings}
              onPostsAdded={(added) => setGeneratedPosts((prev) => [...added, ...prev])}
              onPostUpdated={(id, patch) =>
                setGeneratedPosts((prev) =>
                  prev.map((p) => (p.id === id ? { ...p, ...patch } : p)),
                )
              }
              onPostDeleted={(id) =>
                setGeneratedPosts((prev) => prev.filter((p) => p.id !== id))
              }
              onVideoUpdated={(id, patch) =>
                setGeneratedVideos((prev) =>
                  prev.map((v) => (v.id === id ? { ...v, ...patch } : v)),
                )
              }
              onVideoDeleted={(id) =>
                setGeneratedVideos((prev) => prev.filter((v) => v.id !== id))
              }
              onOpenApprovals={() => setActiveSection('approvals')}
            />
          )}

          {activeSection === 'approvals' && (
            <ApprovalCenterView
              business={activeBusiness}
              ownerId={user.uid}
              canApproveOrPublish={canApproveOrPublish}
              canEditContent={canEditContent}
              assets={clientAssets}
              generatedPosts={generatedPosts}
              generatedVideos={generatedVideos}
              publishingJobs={publishingJobs}
              automationSettings={automationSettings}
              onPostUpdated={(id, patch) =>
                setGeneratedPosts((prev) =>
                  prev.map((p) => (p.id === id ? { ...p, ...patch } : p)),
                )
              }
              onVideoUpdated={(id, patch) =>
                setGeneratedVideos((prev) =>
                  prev.map((v) => (v.id === id ? { ...v, ...patch } : v)),
                )
              }
              onJobRecorded={(job) => setPublishingJobs((prev) => [job, ...prev])}
            />
          )}

          {activeSection === 'marketing-manager' && (
            <AIMarketingManagerView
              user={user}
              business={activeBusiness}
              brandProfile={brandProfile}
              accounts={accounts}
              snapshots={snapshots}
              posts={posts}
              generatedPosts={generatedPosts}
              competitors={competitors}
              audienceProfiles={audienceProfiles}
              recommendationsHistory={recommendations}
              onRefresh={refreshActiveWorkspace}
              onSendTopicToContentFactory={handleSendTopicToContentFactory}
            />
          )}

          {activeSection === 'analytics' && (
            <AnalyticsView
              user={user}
              business={activeBusiness}
              accounts={accounts}
              snapshots={snapshots}
              posts={posts}
              onRefresh={refreshActiveWorkspace}
            />
          )}

          {activeSection === 'competitors' && (
            <CompetitorAnalysisView
              user={user}
              business={activeBusiness}
              accounts={accounts}
              snapshots={snapshots}
              posts={posts}
              competitors={competitors}
              onRefresh={refreshActiveWorkspace}
            />
          )}

          {activeSection === 'reports' && (
            <ReportsView
              user={user}
              business={activeBusiness}
              accounts={accounts}
              snapshots={snapshots}
              posts={posts}
              competitors={competitors}
              campaigns={campaigns}
              reports={reports}
              onRefresh={refreshActiveWorkspace}
            />
          )}

          {activeSection === 'settings' && (
            <SettingsView
              user={user}
              orgRole={orgRole}
              businesses={businesses}
              activeBusiness={activeBusiness}
              members={members}
              auditLogs={auditLogs}
              automationSettings={automationSettings}
              onAutomationSaved={setAutomationSettings}
              onOpenAdminConsole={
                isAgencyAdmin ? () => setActiveSection('orbit-admin') : undefined
              }
              onRefresh={refreshActiveWorkspace}
              onBusinessDeleted={handleDeleteProject}
            />
          )}
        </>
      )}

      <AIChatDrawer
        open={chatOpen}
        onClose={() => setChatOpen(false)}
        user={user}
        business={activeBusiness}
        accounts={accounts}
        posts={posts}
        competitors={competitors}
        campaigns={campaigns}
        metricsSummary={chatMetricsSummary}
      />
    </WorkspaceShell>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <SocialPulseApp />
    </ErrorBoundary>
  );
}

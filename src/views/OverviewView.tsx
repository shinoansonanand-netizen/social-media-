import React, { useEffect, useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ArrowUpRight,
  Building2,
  Calendar,
  CheckSquare,
  ExternalLink,
  Loader2,
  RefreshCw,
  Shield,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import { authFetch } from '../lib/firebase';
import {
  computeDashboardMetrics,
  filterPostsByRange,
  filterSnapshotsByRange,
  formatNumber,
  getDateRangeBounds,
} from '../lib/analyticsUtils';
import {
  DATA_SOURCE_LABELS,
  ORBIT_HAUS_ORG,
  PLATFORM_META,
  type AgencyClientRollup,
  type AnalyticsSnapshot,
  type AuditLogItem,
  type Business,
  type DateRangePreset,
  type GeneratedPost,
  type NavSection,
  type OrgRole,
  type SocialAccount,
  type SocialPost,
  type SystemAuditLog,
} from '../types';
import { PlatformIcon } from '../components/PlatformIcon';

interface WeeklyAISummary {
  headline: string;
  summary: string;
  wins: string[];
  watchouts: string[];
  nextActions: string[];
}

interface OverviewViewProps {
  business: Business;
  businesses: Business[];
  orgRole: OrgRole;
  agencyRollups: AgencyClientRollup[];
  systemAuditLogs: SystemAuditLog[];
  accounts: SocialAccount[];
  snapshots: AnalyticsSnapshot[];
  posts: SocialPost[];
  generatedPosts: GeneratedPost[];
  auditLogs: AuditLogItem[];
  onNavigate: (section: NavSection) => void;
  onSelectBusiness: (businessId: string) => void;
  onEnableDemoMode: () => Promise<void>;
  onRefreshAgencyData: () => Promise<void>;
  demoBusy: boolean;
}

export function OverviewView({
  business,
  businesses,
  orgRole,
  agencyRollups,
  systemAuditLogs,
  accounts,
  snapshots,
  posts,
  generatedPosts,
  auditLogs,
  onNavigate,
  onSelectBusiness,
  onEnableDemoMode,
  onRefreshAgencyData,
  demoBusy,
}: OverviewViewProps) {
  const isAgencyAdmin = orgRole === 'super_admin' || orgRole === 'agency_admin';
  const [viewMode, setViewMode] = useState<'agency' | 'client'>(
    isAgencyAdmin ? 'agency' : 'client',
  );
  const [agencyClientFilter, setAgencyClientFilter] = useState<string>('all');
  const [agencyRefreshing, setAgencyRefreshing] = useState(false);
  const [aiCostStats, setAiCostStats] = useState<{
    totalCalls: number;
    totalEstimatedCostUsd: number;
  } | null>(null);

  const [datePreset, setDatePreset] = useState<DateRangePreset>('30d');
  const [customStart, setCustomStart] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 30);
    return d.toISOString().slice(0, 10);
  });
  const [customEnd, setCustomEnd] = useState(() => new Date().toISOString().slice(0, 10));

  const [aiSummary, setAiSummary] = useState<WeeklyAISummary | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [summaryError, setSummaryError] = useState<string | null>(null);

  useEffect(() => {
    if (!isAgencyAdmin) {
      setViewMode('client');
      return;
    }
    let active = true;
    authFetch('/api/admin/usage-summary')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (active && data) {
          setAiCostStats({
            totalCalls: data.totalCalls || 0,
            totalEstimatedCostUsd: data.totalEstimatedCostUsd || 0,
          });
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isAgencyAdmin]);

  const bounds = useMemo(
    () => getDateRangeBounds(datePreset, customStart, customEnd),
    [datePreset, customStart, customEnd],
  );

  const filteredSnapshots = useMemo(
    () => filterSnapshotsByRange(snapshots, bounds.start, bounds.end),
    [snapshots, bounds.start, bounds.end],
  );

  const filteredPosts = useMemo(
    () => filterPostsByRange(posts, bounds.start, bounds.end),
    [posts, bounds.start, bounds.end],
  );

  const metrics = useMemo(
    () => computeDashboardMetrics(accounts, filteredSnapshots, filteredPosts),
    [accounts, filteredSnapshots, filteredPosts],
  );

  const upcomingScheduled = useMemo(
    () =>
      generatedPosts
        .filter((p) => p.status === 'scheduled' || p.status === 'approved')
        .slice(0, 5),
    [generatedPosts],
  );

  const pendingApprovals = useMemo(
    () => generatedPosts.filter((p) => p.status === 'ready_for_review').slice(0, 5),
    [generatedPosts],
  );

  // Filtered Agency Rollups
  const scopedRollups = useMemo(() => {
    if (agencyClientFilter === 'all') return agencyRollups;
    return agencyRollups.filter((r) => r.business.id === agencyClientFilter);
  }, [agencyRollups, agencyClientFilter]);

  const agencyTotals = useMemo(() => {
    const activeClients = scopedRollups.filter(
      (r) => (r.business.projectStatus || 'active') === 'active',
    ).length;
    return {
      activeClients,
      totalProjects: scopedRollups.length,
      connectedAccounts: scopedRollups.reduce((s, r) => s + r.connectedAccountsCount, 0),
      totalFollowers: scopedRollups.reduce((s, r) => s + r.totalFollowers, 0),
      totalReach: scopedRollups.reduce((s, r) => s + r.totalReach, 0),
      totalEngagement: scopedRollups.reduce((s, r) => s + r.totalEngagement, 0),
      postsGenerated: scopedRollups.reduce((s, r) => s + r.generatedPostsCount, 0),
      postsPublished: scopedRollups.reduce((s, r) => s + r.publishedPostsCount, 0),
      scheduledPosts: scopedRollups.reduce((s, r) => s + r.scheduledPostsCount, 0),
      awaitingApproval: scopedRollups.reduce((s, r) => s + r.pendingApprovalCount, 0),
      failedJobs: scopedRollups.reduce((s, r) => s + r.failedJobsCount, 0),
    };
  }, [scopedRollups]);

  const agencyChartData = useMemo(
    () =>
      scopedRollups.map((r) => ({
        name: r.business.name.length > 16 ? `${r.business.name.slice(0, 16)}…` : r.business.name,
        followers: r.totalFollowers,
        reach: r.totalReach,
        engagement: r.totalEngagement,
      })),
    [scopedRollups],
  );

  const handleGenerateWeeklySummary = async () => {
    setSummaryLoading(true);
    setSummaryError(null);
    try {
      const resp = await authFetch('/api/ai/weekly-summary', {
        method: 'POST',
        body: JSON.stringify({
          businessId: business.id,
          business: {
            id: business.id,
            name: business.name,
            category: business.category,
            targetAudience: business.targetAudience,
            demoMode: business.demoMode,
          },
          dateRangeLabel: bounds.label,
          metricsSummary: {
            totalFollowers: metrics.totalFollowers,
            followerGrowthPct: metrics.followerGrowthPct,
            totalReach: metrics.totalReach,
            totalImpressions: metrics.totalImpressions,
            totalEngagement: metrics.totalEngagement,
            avgEngagementRate: metrics.avgEngagementRate,
            profileVisits: metrics.profileVisits,
            websiteClicks: metrics.websiteClicks,
            totalPosts: metrics.totalPosts,
          },
          platformBreakdown: metrics.platformComparison,
          topPost: metrics.bestPost
            ? {
                title: metrics.bestPost.title,
                platform: metrics.bestPost.platform,
                engagementRate: metrics.bestPost.engagementRate,
                reach: metrics.bestPost.reach,
              }
            : null,
          dataSources: metrics.dataSources,
        }),
      });
      const data = (await resp.json()) as WeeklyAISummary & { error?: string };
      if (!resp.ok) throw new Error(data.error || 'Failed to generate AI summary');
      setAiSummary(data);
    } catch (err) {
      setSummaryError(err instanceof Error ? err.message : 'Unable to generate summary');
    } finally {
      setSummaryLoading(false);
    }
  };

  // Top Switcher Bar for Orbit Haus Admins
  const renderModeSwitcher = () =>
    isAgencyAdmin ? (
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2">
        <div className="inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg w-fit">
          <button
            type="button"
            onClick={() => setViewMode('agency')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors ${
              viewMode === 'agency'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <Shield className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
            {ORBIT_HAUS_ORG.name} Agency Dashboard
          </button>
          <button
            type="button"
            onClick={() => setViewMode('client')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors ${
              viewMode === 'client'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <Building2 className="w-3.5 h-3.5" />
            Active Client: {business.name}
          </button>
        </div>

        {viewMode === 'agency' && (
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={agencyClientFilter}
              onChange={(e) => setAgencyClientFilter(e.target.value)}
              className="px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100"
            >
              <option value="all">All Client Projects ({businesses.length})</option>
              {businesses.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={agencyRefreshing}
              onClick={async () => {
                setAgencyRefreshing(true);
                try {
                  await onRefreshAgencyData();
                } finally {
                  setAgencyRefreshing(false);
                }
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${agencyRefreshing ? 'animate-spin' : ''}`} />
              Refresh Portfolio
            </button>
            <button
              type="button"
              onClick={() => onNavigate('orbit-admin')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-700 rounded-lg"
            >
              Admin Console
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>
    ) : null;

  // ============================================================================
  // AGENCY-WIDE COMMAND DASHBOARD (THE ORBIT HAUS)
  // ============================================================================
  if (isAgencyAdmin && viewMode === 'agency') {
    const agencyKpis = [
      {
        label: 'Active Clients / Projects',
        value: `${agencyTotals.activeClients} / ${agencyTotals.totalProjects}`,
        sub: 'Owned by The Orbit Haus',
      },
      {
        label: 'Connected Social Accounts',
        value: formatNumber(agencyTotals.connectedAccounts),
        sub: 'Official OAuth & active channels',
      },
      {
        label: 'Total Followers Managed',
        value: formatNumber(agencyTotals.totalFollowers),
        sub: 'Across managed client channels',
      },
      {
        label: 'Aggregate Reach',
        value: formatNumber(agencyTotals.totalReach),
        sub: `${formatNumber(agencyTotals.totalEngagement)} total engagement`,
      },
      {
        label: 'AI Posts Generated',
        value: formatNumber(agencyTotals.postsGenerated),
        sub: `${agencyTotals.postsPublished} confirmed published`,
      },
      {
        label: 'Upcoming Scheduled',
        value: formatNumber(agencyTotals.scheduledPosts),
        sub: 'Queued in content calendars',
      },
      {
        label: 'Awaiting Approval',
        value: formatNumber(agencyTotals.awaitingApproval),
        sub: `${agencyTotals.failedJobs} failed publishing jobs`,
        alert: agencyTotals.failedJobs > 0,
      },
      {
        label: 'AI Usage & Est. Cost',
        value: `$${(aiCostStats?.totalEstimatedCostUsd ?? 0).toFixed(4)}`,
        sub: `${formatNumber(aiCostStats?.totalCalls ?? 0)} Gemini API calls`,
      },
    ];

    return (
      <div className="space-y-6">
        {renderModeSwitcher()}

        <div>
          <h2 className="text-2xl font-bold text-slate-900 dark:text-white">
            The Orbit Haus · Agency Operations Overview
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Real-time portfolio rollup across all isolated client workspaces, publishing pipelines, and centralized AI usage.
          </p>
        </div>

        {/* 8 Agency KPIs */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {agencyKpis.map((card) => (
            <div
              key={card.label}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5"
            >
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{card.label}</p>
              <p className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                {card.value}
              </p>
              <p
                className={`mt-1.5 text-xs ${
                  card.alert
                    ? 'text-red-600 dark:text-red-400 font-medium'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {card.sub}
              </p>
            </div>
          ))}
        </div>

        {/* Client Performance Comparison Chart + Quick Operations */}
        <div className="grid lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
            <div className="flex items-center justify-between mb-5">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Client Performance Comparison
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Aggregate reach vs engagement across managed client projects
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('projects')}
                className="text-xs font-medium text-violet-600 dark:text-violet-400 hover:underline inline-flex items-center gap-1"
              >
                All Client Projects
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="h-64">
              {agencyChartData.length > 0 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={agencyChartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" opacity={0.18} />
                    <XAxis dataKey="name" tick={{ fontSize: 11 }} stroke="#64748b" />
                    <YAxis tick={{ fontSize: 11 }} stroke="#64748b" />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0f172a',
                        borderColor: '#334155',
                        borderRadius: 8,
                        color: '#f8fafc',
                        fontSize: 12,
                      }}
                    />
                    <Bar dataKey="reach" name="Reach" fill="#7C3AED" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="engagement" name="Engagement" fill="#64748B" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              ) : (
                <div className="h-full flex items-center justify-center text-xs text-slate-400">
                  No client performance snapshots recorded yet.
                </div>
              )}
            </div>
          </div>

          <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Recent Orbit Haus Team Activity
              </h3>
              <button
                type="button"
                onClick={() => onNavigate('orbit-admin')}
                className="text-xs text-violet-600 dark:text-violet-400 hover:underline"
              >
                Full Audit Log
              </button>
            </div>
            {systemAuditLogs.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Team role updates, client creations, approvals, and publishing jobs will appear here.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800 flex-1">
                {systemAuditLogs.slice(0, 6).map((log) => (
                  <div key={log.id} className="py-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {log.action.replace(/_/g, ' ')}
                      </span>
                      <span className="text-[11px] text-slate-400 shrink-0">
                        {log.businessName || 'Org'}
                      </span>
                    </div>
                    <p className="text-slate-500 dark:text-slate-400 truncate mt-0.5">
                      {log.details || log.resourceType} · {log.actorEmail}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Client Portfolio Matrix Table */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Client Portfolio Health & Content Pipeline
            </h3>
            <span className="text-xs text-slate-500">Click any client to inspect its dedicated workspace</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 pr-4 font-medium">Client Project</th>
                  <th className="py-2.5 pr-4 font-medium">Status</th>
                  <th className="py-2.5 pr-4 font-medium">Accounts</th>
                  <th className="py-2.5 pr-4 font-medium">Followers</th>
                  <th className="py-2.5 pr-4 font-medium">Generated</th>
                  <th className="py-2.5 pr-4 font-medium">Awaiting Review</th>
                  <th className="py-2.5 pr-4 font-medium">Scheduled</th>
                  <th className="py-2.5 pr-4 font-medium">Published</th>
                  <th className="py-2.5 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {scopedRollups.map((row) => {
                  const status = row.business.projectStatus || 'active';
                  return (
                    <tr
                      key={row.business.id}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="py-3 pr-4">
                        <div className="flex items-center gap-2.5">
                          <span
                            className="w-2.5 h-2.5 rounded-sm shrink-0"
                            style={{ backgroundColor: row.business.primaryColor || '#6D28D9' }}
                          />
                          <div>
                            <div className="font-semibold text-slate-900 dark:text-white">
                              {row.business.name}
                            </div>
                            <div className="text-[11px] text-slate-400">
                              {row.business.category}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 pr-4">
                        <span
                          className={`capitalize font-medium ${
                            status === 'active'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : status === 'suspended'
                                ? 'text-red-600 dark:text-red-400'
                                : 'text-amber-600 dark:text-amber-400'
                          }`}
                        >
                          {status}
                        </span>
                      </td>
                      <td className="py-3 pr-4 font-mono tabular-nums">{row.connectedAccountsCount}</td>
                      <td className="py-3 pr-4 font-mono tabular-nums">
                        {formatNumber(row.totalFollowers)}
                      </td>
                      <td className="py-3 pr-4 font-mono tabular-nums">{row.generatedPostsCount}</td>
                      <td className="py-3 pr-4 font-mono tabular-nums text-amber-600 dark:text-amber-400 font-semibold">
                        {row.pendingApprovalCount}
                      </td>
                      <td className="py-3 pr-4 font-mono tabular-nums">{row.scheduledPostsCount}</td>
                      <td className="py-3 pr-4 font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                        {row.publishedPostsCount}
                      </td>
                      <td className="py-3 text-right">
                        <button
                          type="button"
                          onClick={() => {
                            onSelectBusiness(row.business.id);
                            setViewMode('client');
                          }}
                          className="text-xs font-medium text-violet-600 dark:text-violet-400 hover:underline"
                        >
                          Inspect Client
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  // ============================================================================
  // ACTIVE CLIENT WORKSPACE OVERVIEW
  // ============================================================================
  if (accounts.length === 0 && snapshots.length === 0) {
    return (
      <div className="space-y-6">
        {renderModeSwitcher()}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 sm:p-12 max-w-3xl">
          <p className="text-xs font-medium text-violet-600 dark:text-violet-400 mb-2">
            Client Workspace Ready · Zero Fabricated Analytics
          </p>
          <h2 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
            Connect the first social account for {business.name}
          </h2>
          <p className="mt-3 text-sm text-slate-600 dark:text-slate-400 leading-relaxed max-w-2xl">
            SocialPulse AI never invents placeholder follower counts or fake engagement charts for
            unconnected client projects. Connect an official social media API, import historical
            metrics via CSV, jump into AI Content Factory, or activate clearly labeled Demo Mode.
          </p>
          <div className="mt-7 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => onNavigate('accounts')}
              className="px-4 py-2.5 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-700 rounded-lg transition-colors whitespace-nowrap"
            >
              Connect Account or Import CSV
            </button>
            <button
              type="button"
              onClick={() => onNavigate('content-factory')}
              className="px-4 py-2.5 text-xs font-semibold text-slate-800 dark:text-slate-100 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors whitespace-nowrap"
            >
              Open AI Content Factory
            </button>
            <button
              type="button"
              onClick={onEnableDemoMode}
              disabled={demoBusy}
              className="px-4 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap disabled:opacity-60"
            >
              {demoBusy ? 'Loading Demo Sample...' : 'Explore with Labeled Demo Data'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  const kpiCards = [
    {
      label: 'Total Followers',
      value: formatNumber(metrics.totalFollowers),
      sub: `${metrics.followerGrowthPct >= 0 ? '+' : ''}${metrics.followerGrowthPct}% in period`,
      positive: metrics.followerGrowthPct >= 0,
    },
    {
      label: 'Total Reach',
      value: formatNumber(metrics.totalReach),
      sub: `${bounds.label}`,
    },
    {
      label: 'Total Impressions',
      value: formatNumber(metrics.totalImpressions),
      sub: `${accounts.length} active channels`,
    },
    {
      label: 'Total Engagement',
      value: formatNumber(metrics.totalEngagement),
      sub: 'Likes, comments, shares, saves',
    },
    {
      label: 'Avg Engagement Rate',
      value: `${metrics.avgEngagementRate}%`,
      sub: 'Across snapshots in range',
    },
    {
      label: 'Profile Visits',
      value: formatNumber(metrics.profileVisits),
      sub: 'Where supported by source',
    },
    {
      label: 'Website Clicks',
      value: formatNumber(metrics.websiteClicks),
      sub: 'Tracked link referrals',
    },
    {
      label: 'Posts Published',
      value: formatNumber(metrics.totalPosts),
      sub: `In ${bounds.label.toLowerCase()}`,
    },
  ];

  return (
    <div className="space-y-8">
      {renderModeSwitcher()}

      {/* Header & Date Range Filter Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
            {business.name} · Executive Overview
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Data sources: {metrics.dataSources.join(' · ') || 'None'} · Window: {bounds.start} to{' '}
            {bounds.end}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg">
            {(
              [
                ['7d', '7D'],
                ['30d', '30D'],
                ['90d', '90D'],
                ['180d', '6M'],
                ['custom', 'Custom'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setDatePreset(id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  datePreset === id
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {datePreset === 'custom' && (
            <div className="flex items-center gap-2 text-xs">
              <Calendar className="w-3.5 h-3.5 text-slate-400" />
              <input
                type="date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 font-mono"
              />
              <span className="text-slate-400">to</span>
              <input
                type="date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 font-mono"
              />
            </div>
          )}
        </div>
      </div>

      {/* 8-Metric KPI Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {kpiCards.map((card) => (
          <div
            key={card.label}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5"
          >
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{card.label}</p>
            <p className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
              {card.value}
            </p>
            <p
              className={`mt-1.5 text-xs ${
                card.positive === true
                  ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                  : card.positive === false
                    ? 'text-red-600 dark:text-red-400 font-medium'
                    : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {card.sub}
            </p>
          </div>
        ))}
      </div>

      {/* Agency Production Pulse: Upcoming Scheduled & Content Awaiting Approval */}
      <div className="grid md:grid-cols-2 gap-6">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              <Calendar className="w-4 h-4 text-violet-600 dark:text-violet-400" />
              Upcoming Scheduled Posts ({upcomingScheduled.length})
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('calendar')}
              className="text-xs text-violet-600 dark:text-violet-400 hover:underline"
            >
              Open Calendar
            </button>
          </div>
          {upcomingScheduled.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              No scheduled posts yet. Generate a content calendar or schedule approved posts.
            </p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {upcomingScheduled.map((p) => (
                <div key={p.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-medium text-slate-900 dark:text-white truncate">
                      {p.title}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {PLATFORM_META[p.platform].name} · {p.subType || p.contentType}
                    </div>
                  </div>
                  <span className="font-mono text-[11px] text-slate-500 shrink-0">
                    {p.scheduledDate || 'Unscheduled'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              <CheckSquare className="w-4 h-4 text-amber-500" />
              Content Awaiting Approval ({pendingApprovals.length})
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('approvals')}
              className="text-xs text-violet-600 dark:text-violet-400 hover:underline"
            >
              Review Queue
            </button>
          </div>
          {pendingApprovals.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              All generated posts are reviewed. Create new campaign assets in AI Content Factory.
            </p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {pendingApprovals.map((p) => (
                <div key={p.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-medium text-slate-900 dark:text-white truncate">
                      {p.title}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {PLATFORM_META[p.platform].name} · {p.objective}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate('approvals')}
                    className="text-xs font-medium text-amber-600 dark:text-amber-400 hover:underline shrink-0"
                  >
                    Review
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* AI Weekly Performance Summary Panel */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
          <div>
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-violet-600 dark:text-violet-400" />
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                AI Weekly Performance Summary
              </h3>
            </div>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Gemini synthesis grounded in {business.name}&apos;s {bounds.label.toLowerCase()} metrics ({metrics.dataSources.join(', ') || 'Workspace'})
            </p>
          </div>
          <button
            type="button"
            onClick={handleGenerateWeeklySummary}
            disabled={summaryLoading}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-700 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
          >
            {summaryLoading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" />
            )}
            {summaryLoading
              ? 'Generating Summary...'
              : aiSummary
                ? 'Refresh AI Summary'
                : 'Generate Weekly AI Summary'}
          </button>
        </div>

        {summaryError && (
          <div className="mt-4 p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
            {summaryError}
          </div>
        )}

        {aiSummary ? (
          <div className="mt-5 space-y-5">
            <div>
              <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {aiSummary.headline}
              </h4>
              <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                {aiSummary.summary}
              </p>
            </div>
            <div className="grid md:grid-cols-3 gap-6 pt-4 border-t border-slate-100 dark:border-slate-800">
              <div>
                <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 mb-2">
                  Key Wins
                </p>
                <ul className="space-y-2 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {aiSummary.wins.map((w, idx) => (
                    <li key={idx}>• {w}</li>
                  ))}
                </ul>
              </div>
              <div>
                <p className="text-xs font-semibold text-amber-700 dark:text-amber-400 mb-2">
                  Watch-Outs
                </p>
                <ul className="space-y-2 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {aiSummary.watchouts.map((w, idx) => (
                    <li key={idx}>• {w}</li>
                  ))}
                </ul>
              </div>
              <div>
                <p className="text-xs font-semibold text-violet-700 dark:text-violet-400 mb-2">
                  Priority Next Actions
                </p>
                <ul className="space-y-2 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {aiSummary.nextActions.map((a, idx) => (
                    <li key={idx}>• {a}</li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        ) : (
          <p className="mt-4 text-xs text-slate-500 dark:text-slate-400">
            Click &ldquo;Generate Weekly AI Summary&rdquo; to produce an executive briefing of wins,
            risks, and immediate priorities from the selected date range.
          </p>
        )}
      </section>

      {/* Primary Charts Row */}
      <div className="grid lg:grid-cols-2 gap-6">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
          <div className="mb-5">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Audience Growth Trajectory
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Aggregate followers across connected channels · {bounds.label}
            </p>
          </div>
          <div className="h-64">
            {metrics.timeSeries.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={metrics.timeSeries}>
                  <defs>
                    <linearGradient id="followersGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#7C3AED" stopOpacity={0.28} />
                      <stop offset="95%" stopColor="#7C3AED" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" opacity={0.18} />
                  <XAxis dataKey="date" tick={{ fontSize: 11 }} stroke="#64748b" />
                  <YAxis tick={{ fontSize: 11 }} stroke="#64748b" />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      borderColor: '#334155',
                      borderRadius: 8,
                      color: '#f8fafc',
                      fontSize: 12,
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="followers"
                    name="Followers"
                    stroke="#7C3AED"
                    strokeWidth={2}
                    fill="url(#followersGrad)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex items-center justify-center text-xs text-slate-400">
                No time-series snapshots in this date range.
              </div>
            )}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
          <div className="mb-5">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Engagement & Reach Trend
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Daily total engagements vs engagement rate (%)
            </p>
          </div>
          <div className="h-64">
            {metrics.timeSeries.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={metrics.timeSeries}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" opacity={0.18} />
                  <XAxis dataKey="date" tick={{ fontSize: 11 }} stroke="#64748b" />
                  <YAxis yAxisId="left" tick={{ fontSize: 11 }} stroke="#64748b" />
                  <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 11 }} stroke="#64748b" />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      borderColor: '#334155',
                      borderRadius: 8,
                      color: '#f8fafc',
                      fontSize: 12,
                    }}
                  />
                  <Line
                    yAxisId="left"
                    type="monotone"
                    dataKey="engagement"
                    name="Engagements"
                    stroke="#0F172A"
                    className="dark:stroke-slate-200"
                    strokeWidth={2}
                    dot={false}
                  />
                  <Line
                    yAxisId="right"
                    type="monotone"
                    dataKey="engagementRate"
                    name="Eng. Rate (%)"
                    stroke="#7C3AED"
                    strokeWidth={2}
                    dot={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex items-center justify-center text-xs text-slate-400">
                No engagement snapshots in this date range.
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Platform Comparison + Best Platform / Best Post Highlights */}
      <div className="grid lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
          <div className="flex items-center justify-between mb-5">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Platform-Wise Performance Comparison
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Reach and engagement across active accounts
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('analytics')}
              className="text-xs font-medium text-violet-600 dark:text-violet-400 hover:underline inline-flex items-center gap-1"
            >
              Deep Analytics
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="h-64">
            {metrics.platformComparison.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={metrics.platformComparison}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" opacity={0.18} />
                  <XAxis dataKey="name" tick={{ fontSize: 11 }} stroke="#64748b" />
                  <YAxis tick={{ fontSize: 11 }} stroke="#64748b" />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      borderColor: '#334155',
                      borderRadius: 8,
                      color: '#f8fafc',
                      fontSize: 12,
                    }}
                  />
                  <Bar dataKey="reach" name="Reach" fill="#7C3AED" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="engagement" name="Engagement" fill="#64748B" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex items-center justify-center text-xs text-slate-400">
                Connect or import platforms to compare performance.
              </div>
            )}
          </div>
        </div>

        <div className="lg:col-span-5 space-y-6">
          {/* Best Performing Platform */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Best-Performing Platform
            </p>
            {metrics.bestPlatform ? (
              (() => {
                const row = metrics.platformComparison.find(
                  (p) => p.platform === metrics.bestPlatform,
                )!;
                return (
                  <div className="mt-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2.5">
                        <PlatformIcon
                          platform={row.platform}
                          className="w-5 h-5 text-violet-600 dark:text-violet-400"
                        />
                        <span className="text-lg font-bold text-slate-900 dark:text-white">
                          {row.name}
                        </span>
                      </div>
                      <span className="font-mono tabular-nums text-sm font-semibold text-emerald-600 dark:text-emerald-400">
                        {row.engagementRate}% ER
                      </span>
                    </div>
                    <p className="mt-2 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                      {formatNumber(row.followers)} followers · {formatNumber(row.reach)} reach ·{' '}
                      {row.dataSource}
                    </p>
                  </div>
                );
              })()
            ) : (
              <p className="mt-2 text-xs text-slate-400">Not enough snapshot data yet.</p>
            )}
          </div>

          {/* Best Performing Post */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
            <div className="flex items-center justify-between">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Best-Performing Post
              </p>
              <button
                type="button"
                onClick={() => onNavigate('analytics')}
                className="text-xs font-medium text-violet-600 dark:text-violet-400 hover:underline inline-flex items-center gap-1"
              >
                Analyze Posts
                <ExternalLink className="w-3 h-3" />
              </button>
            </div>
            {metrics.bestPost ? (
              <div className="mt-3">
                <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 line-clamp-2">
                  {metrics.bestPost.title}
                </p>
                <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                  {PLATFORM_META[metrics.bestPost.platform].name} · {metrics.bestPost.format} ·{' '}
                  {DATA_SOURCE_LABELS[metrics.bestPost.dataSource]}
                </p>
                <div className="mt-3 grid grid-cols-3 gap-2 pt-3 border-t border-slate-100 dark:border-slate-800 font-mono tabular-nums text-xs">
                  <div>
                    <span className="text-slate-400 block">Eng. Rate</span>
                    <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                      {metrics.bestPost.engagementRate}%
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 block">Reach</span>
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {formatNumber(metrics.bestPost.reach)}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 block">Saves</span>
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {formatNumber(metrics.bestPost.saves)}
                    </span>
                  </div>
                </div>
              </div>
            ) : (
              <p className="mt-2 text-xs text-slate-400">No posts published in this range.</p>
            )}
          </div>
        </div>
      </div>

      {/* Recent Account Activity */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-slate-500" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Recent Client Workspace Activity
            </h3>
          </div>
          <span className="text-xs text-slate-400">{auditLogs.length} recorded events</span>
        </div>
        {auditLogs.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Account connections, CSV imports, AI audits, and report exports will be recorded here.
          </p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {auditLogs.slice(0, 6).map((log) => (
              <div
                key={log.id}
                className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-medium text-slate-900 dark:text-slate-100 shrink-0">
                    {log.action.replace(/_/g, ' ')}
                  </span>
                  <span className="text-slate-400">·</span>
                  <span className="text-slate-600 dark:text-slate-400 truncate">
                    {log.details || log.resourceType}
                  </span>
                </div>
                <span className="text-slate-400 font-mono text-[11px] shrink-0">
                  {log.actorEmail}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

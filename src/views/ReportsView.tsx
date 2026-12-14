import React, { useMemo, useState } from 'react';
import {
  Download,
  FileBarChart2,
  FileSpreadsheet,
  Loader2,
  Sparkles,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import { authFetch } from '../lib/firebase';
import { logAuditEvent, saveReport } from '../lib/firestoreService';
import {
  computeDashboardMetrics,
  exportReportToCSV,
  exportReportToPDF,
  filterPostsByRange,
  filterSnapshotsByRange,
  formatNumber,
} from '../lib/analyticsUtils';
import { PLATFORM_META } from '../types';
import type {
  AnalyticsSnapshot,
  Business,
  Campaign,
  Competitor,
  ReportDoc,
  SocialAccount,
  SocialPost,
} from '../types';

const REPORT_TYPES: Array<{ id: ReportDoc['reportType']; label: string }> = [
  { id: 'weekly', label: 'Weekly Performance Report' },
  { id: 'monthly', label: 'Monthly Performance Report' },
  { id: 'quarterly', label: 'Quarterly Business Review' },
  { id: 'competitor', label: 'Competitor Intelligence Report' },
  { id: 'campaign', label: 'Campaign Performance Report' },
  { id: 'custom', label: 'Custom Range Report' },
];

interface ReportsViewProps {
  user: User;
  business: Business;
  accounts: SocialAccount[];
  snapshots: AnalyticsSnapshot[];
  posts: SocialPost[];
  competitors: Competitor[];
  campaigns: Campaign[];
  reports: ReportDoc[];
  onRefresh: () => Promise<void>;
}

export function ReportsView({
  user,
  business,
  accounts,
  snapshots,
  posts,
  competitors,
  campaigns,
  reports,
  onRefresh,
}: ReportsViewProps) {
  const todayStr = new Date().toISOString().slice(0, 10);
  const thirtyDaysAgoStr = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);

  const [reportType, setReportType] = useState<ReportDoc['reportType']>('monthly');
  const [dateRangeStart, setDateRangeStart] = useState(thirtyDaysAgoStr);
  const [dateRangeEnd, setDateRangeEnd] = useState(todayStr);
  const [customTitle, setCustomTitle] = useState('');
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedReportId, setSelectedReportId] = useState<string | null>(null);

  const activeReport = useMemo(() => {
    if (reports.length === 0) return null;
    return reports.find((r) => r.id === selectedReportId) || reports[0];
  }, [reports, selectedReportId]);

  const handleReportTypeChange = (type: ReportDoc['reportType']) => {
    setReportType(type);
    const now = new Date();
    const end = now.toISOString().slice(0, 10);
    const days = type === 'weekly' ? 7 : type === 'monthly' ? 30 : type === 'quarterly' ? 90 : 30;
    const startD = new Date(now.getTime() - days * 86_400_000);
    setDateRangeStart(startD.toISOString().slice(0, 10));
    setDateRangeEnd(end);
  };

  const handleGenerateReport = async (e: React.FormEvent) => {
    e.preventDefault();
    setGenerating(true);
    setError(null);
    try {
      const rangeSnaps = filterSnapshotsByRange(snapshots, dateRangeStart, dateRangeEnd);
      const rangePosts = filterPostsByRange(posts, dateRangeStart, dateRangeEnd);
      const agg = computeDashboardMetrics(accounts, rangeSnaps, rangePosts);

      const metricsSnapshot: Record<string, string | number> = {
        'Data Sources': agg.dataSources.join(', ') || 'No connected data yet',
        'Total Followers': formatNumber(agg.totalFollowers),
        'Follower Growth': `${agg.followerGrowthPct >= 0 ? '+' : ''}${agg.followerGrowthPct}%`,
        'Total Reach': formatNumber(agg.totalReach),
        'Total Impressions': formatNumber(agg.totalImpressions),
        'Total Engagement': formatNumber(agg.totalEngagement),
        'Avg Engagement Rate': `${agg.avgEngagementRate}%`,
        'Profile Visits': formatNumber(agg.profileVisits),
        'Website Clicks': formatNumber(agg.websiteClicks),
        'Posts Published': agg.totalPosts,
        'Best Platform': agg.bestPlatform ? PLATFORM_META[agg.bestPlatform].name : 'N/A',
      };

      const sortedPosts = [...rangePosts].sort((a, b) => b.engagementRate - a.engagementRate);
      const topPosts = sortedPosts.slice(0, 3).map((p) => ({
        title: p.title,
        platform: p.platform,
        format: p.format,
        reach: p.reach,
        engagementRate: p.engagementRate,
      }));
      const bottomPosts = sortedPosts.slice(-2).map((p) => ({
        title: p.title,
        platform: p.platform,
        format: p.format,
        reach: p.reach,
        engagementRate: p.engagementRate,
      }));

      const resp = await authFetch('/api/ai/report-insights', {
        method: 'POST',
        body: JSON.stringify({
          businessId: business.id,
          business: {
            id: business.id,
            name: business.name,
            category: business.category,
            location: business.location,
            demoMode: business.demoMode,
          },
          reportType,
          dateRangeStart,
          dateRangeEnd,
          metricsSnapshot,
          topPosts,
          bottomPosts,
          competitors: competitors.slice(0, 5).map((c) => ({
            name: c.businessName,
            platform: c.platform,
            followers: c.followers,
            publicEngagementRate: c.publicEngagementRate,
          })),
          campaigns: campaigns.slice(0, 5).map((c) => ({
            name: c.name,
            status: c.status,
            reach: c.reach,
            leads: c.leads,
            conversions: c.conversions,
          })),
        }),
      });

      const data = (await resp.json()) as {
        executiveSummary?: string;
        aiInsights?: string[];
        nextSteps?: string[];
        error?: string;
      };
      if (!resp.ok || !data.executiveSummary) {
        throw new Error(data.error || 'Failed to generate AI report narrative');
      }

      const defaultTitle = `${
        REPORT_TYPES.find((t) => t.id === reportType)?.label || 'Social Report'
      } (${dateRangeStart} to ${dateRangeEnd})`;

      const saved = await saveReport(business.id, {
        title: customTitle.trim() || defaultTitle,
        reportType,
        dateRangeStart,
        dateRangeEnd,
        executiveSummary: data.executiveSummary,
        metricsSnapshot,
        aiInsights: data.aiInsights || [],
        nextSteps: data.nextSteps || [],
        ownerId: user.uid,
      });

      await logAuditEvent(
        business.id,
        user,
        'GENERATE_REPORT',
        'report',
        saved.id,
        `Generated ${reportType} report (${dateRangeStart} to ${dateRangeEnd})`,
      );

      setCustomTitle('');
      setSelectedReportId(saved.id);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate report');
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h2 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
          Executive Reports & Exports
        </h2>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
          Generate client-ready performance summaries with Gemini strategic insights and export directly to PDF or CSV.
        </p>
      </div>

      {/* Report Builder */}
      <form
        onSubmit={handleGenerateReport}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
      >
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Report Type
            </label>
            <select
              value={reportType}
              onChange={(e) => handleReportTypeChange(e.target.value as ReportDoc['reportType'])}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            >
              {REPORT_TYPES.map((rt) => (
                <option key={rt.id} value={rt.id}>
                  {rt.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Start Date
            </label>
            <input
              type="date"
              required
              value={dateRangeStart}
              onChange={(e) => setDateRangeStart(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              End Date
            </label>
            <input
              type="date"
              required
              value={dateRangeEnd}
              onChange={(e) => setDateRangeEnd(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Report Title (optional)
            </label>
            <input
              type="text"
              value={customTitle}
              onChange={(e) => setCustomTitle(e.target.value)}
              placeholder={`e.g., Q4 Growth Brief — ${business.name}`}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Reports automatically disclose whether underlying figures come from Connected APIs, CSV Imports, Manual Entry, or Demo Mode.
          </p>
          <button
            type="submit"
            disabled={generating}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-violet-600 hover:bg-violet-700 rounded-lg transition-colors disabled:opacity-60 whitespace-nowrap"
          >
            {generating ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Compiling Report...
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" />
                Generate AI Report
              </>
            )}
          </button>
        </div>

        {error && (
          <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
            {error}
          </div>
        )}
      </form>

      {/* Saved Reports Split View */}
      {reports.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center">
          <FileBarChart2 className="w-8 h-8 text-slate-400 mx-auto mb-3" />
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            No saved reports yet
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto mt-1.5">
            Select a report type and date range above to compile an executive summary with exportable PDF and CSV files.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* History List */}
          <aside className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden self-start">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Saved Reports ({reports.length})
              </h3>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[540px] overflow-y-auto">
              {reports.map((r) => {
                const isSelected = activeReport?.id === r.id;
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => setSelectedReportId(r.id)}
                    className={`w-full text-left p-4 transition-colors ${
                      isSelected
                        ? 'bg-violet-50/70 dark:bg-violet-950/40'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <p
                      className={`text-xs font-semibold truncate ${
                        isSelected
                          ? 'text-violet-700 dark:text-violet-300'
                          : 'text-slate-900 dark:text-slate-100'
                      }`}
                    >
                      {r.title}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                      {r.reportType.toUpperCase()} · {r.dateRangeStart} to {r.dateRangeEnd}
                    </p>
                  </button>
                );
              })}
            </div>
          </aside>

          {/* Report Document Preview */}
          {activeReport && (
            <article className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
                <div>
                  <p className="text-xs font-semibold text-violet-700 dark:text-violet-400 uppercase tracking-wide">
                    {activeReport.reportType} Report · {business.name}
                  </p>
                  <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100 mt-1">
                    {activeReport.title}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    Coverage Period: {activeReport.dateRangeStart} to {activeReport.dateRangeEnd}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => exportReportToCSV(activeReport, business.name)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    Export CSV
                  </button>
                  <button
                    type="button"
                    onClick={() => exportReportToPDF(activeReport, business.name)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 dark:bg-violet-600 hover:bg-slate-800 dark:hover:bg-violet-700 rounded-lg transition-colors whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Export PDF
                  </button>
                </div>
              </div>

              {/* Metrics Snapshot Grid */}
              {activeReport.metricsSnapshot &&
                Object.keys(activeReport.metricsSnapshot).length > 0 && (
                  <div>
                    <h4 className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide mb-3">
                      Metrics Snapshot
                    </h4>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                      {Object.entries(activeReport.metricsSnapshot).map(([k, v]) => (
                        <div
                          key={k}
                          className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800"
                        >
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">{k}</p>
                          <p className="text-sm font-bold text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums truncate">
                            {String(v)}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

              {/* Executive Summary */}
              <div>
                <h4 className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide mb-2">
                  Executive Summary
                </h4>
                <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
                  {activeReport.executiveSummary}
                </p>
              </div>

              {/* AI Insights & Next Steps */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200/80 dark:border-slate-800">
                  <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100 mb-2.5">
                    AI Strategic Insights
                  </h4>
                  <ul className="space-y-2 text-xs text-slate-600 dark:text-slate-300 list-disc pl-4 leading-relaxed">
                    {(activeReport.aiInsights || []).map((item, idx) => (
                      <li key={idx}>{item}</li>
                    ))}
                  </ul>
                </div>

                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200/80 dark:border-slate-800">
                  <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100 mb-2.5">
                    Recommended Next Steps
                  </h4>
                  <ol className="space-y-2 text-xs text-slate-600 dark:text-slate-300 list-decimal pl-4 leading-relaxed">
                    {(activeReport.nextSteps || []).map((step, idx) => (
                      <li key={idx}>{step}</li>
                    ))}
                  </ol>
                </div>
              </div>
            </article>
          )}
        </div>
      )}
    </div>
  );
}

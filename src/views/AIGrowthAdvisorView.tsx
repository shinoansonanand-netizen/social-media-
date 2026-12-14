import React, { useMemo, useState } from 'react';
import { Loader2, Sparkles, CheckCircle2, Clock, AlertCircle } from 'lucide-react';
import type { User } from 'firebase/auth';
import { authFetch } from '../lib/firebase';
import { logAuditEvent, saveAIRecommendation } from '../lib/firestoreService';
import { computeDashboardMetrics } from '../lib/analyticsUtils';
import { DATA_SOURCE_LABELS } from '../types';
import type {
  AIRecommendationDoc,
  AnalyticsSnapshot,
  AudienceProfile,
  Business,
  Competitor,
  GrowthRecommendationItem,
  GrowthScoreFactors,
  SocialAccount,
  SocialPost,
} from '../types';

interface AIGrowthAdvisorViewProps {
  user: User;
  business: Business;
  accounts: SocialAccount[];
  snapshots: AnalyticsSnapshot[];
  posts: SocialPost[];
  competitors: Competitor[];
  audienceProfiles: AudienceProfile[];
  recommendationsHistory: AIRecommendationDoc[];
  onRefresh: () => Promise<void>;
}

const FACTOR_LABELS: Array<{ key: keyof GrowthScoreFactors; label: string }> = [
  { key: 'engagement', label: 'Engagement Quality' },
  { key: 'followerGrowth', label: 'Follower Growth Velocity' },
  { key: 'contentConsistency', label: 'Content Consistency' },
  { key: 'reachTrend', label: 'Reach Trajectory' },
  { key: 'audienceInteraction', label: 'Audience Interaction Depth' },
  { key: 'contentPerformance', label: 'Top Content Performance' },
];

export function AIGrowthAdvisorView({
  user,
  business,
  accounts,
  snapshots,
  posts,
  competitors,
  audienceProfiles,
  recommendationsHistory,
  onRefresh,
}: AIGrowthAdvisorViewProps) {
  const [selectedAuditId, setSelectedAuditId] = useState<string | null>(null);
  const [priorityFilter, setPriorityFilter] = useState<'All' | 'High' | 'Medium' | 'Low'>('All');
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const activeAudit = useMemo(() => {
    if (recommendationsHistory.length === 0) return null;
    if (selectedAuditId) {
      return recommendationsHistory.find((r) => r.id === selectedAuditId) || recommendationsHistory[0];
    }
    return recommendationsHistory[0];
  }, [recommendationsHistory, selectedAuditId]);

  const metrics = useMemo(
    () => computeDashboardMetrics(accounts, snapshots, posts),
    [accounts, snapshots, posts],
  );

  const handleRunAudit = async () => {
    setRunning(true);
    setError(null);
    try {
      const sortedPosts = [...posts].sort((a, b) => b.engagementRate - a.engagementRate);
      const topPosts = sortedPosts.slice(0, 5).map((p) => ({
        title: p.title,
        platform: p.platform,
        format: p.format,
        reach: p.reach,
        engagementRate: p.engagementRate,
        saves: p.saves,
        shares: p.shares,
      }));
      const bottomPosts = [...sortedPosts]
        .reverse()
        .slice(0, 5)
        .map((p) => ({
          title: p.title,
          platform: p.platform,
          format: p.format,
          reach: p.reach,
          engagementRate: p.engagementRate,
        }));

      const dataSourceContext =
        accounts.length > 0
          ? Array.from(new Set(accounts.map((a) => DATA_SOURCE_LABELS[a.dataSource]))).join(', ')
          : 'Business profile only (no connected accounts yet)';

      const resp = await authFetch('/api/ai/growth-advisor', {
        method: 'POST',
        body: JSON.stringify({
          businessId: business.id,
          business: {
            id: business.id,
            name: business.name,
            category: business.category,
            location: business.location,
            targetAudience: business.targetAudience,
            brandTone: business.brandTone,
            demoMode: business.demoMode,
          },
          accounts: accounts.map((a) => ({
            platform: a.platform,
            followers: a.followers,
            dataSource: DATA_SOURCE_LABELS[a.dataSource],
          })),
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
          topPosts,
          bottomPosts,
          competitors: competitors.map((c) => ({
            businessName: c.businessName,
            platform: c.platform,
            followers: c.followers,
            postingFrequencyPerWeek: c.postingFrequencyPerWeek,
            publicEngagementRate: c.publicEngagementRate,
          })),
          audienceSummary: audienceProfiles.map((ap) => ({
            profileType: ap.profileType,
            platform: ap.platform,
            ageRange: ap.ageRange,
            interests: ap.interests,
          })),
          dataSourceContext,
        }),
      });

      const data = (await resp.json()) as {
        growthScore?: number;
        scoreFactors?: GrowthScoreFactors;
        summary?: string;
        recommendations?: GrowthRecommendationItem[];
        error?: string;
      };

      if (!resp.ok || data.growthScore === undefined || !data.recommendations) {
        throw new Error(data.error || 'AI Growth Advisor failed to complete');
      }

      const saved = await saveAIRecommendation(business.id, {
        growthScore: data.growthScore,
        scoreFactors: data.scoreFactors,
        summary: data.summary || '',
        recommendations: data.recommendations,
        dataSourceContext,
        ownerId: user.uid,
      });

      await logAuditEvent(
        business.id,
        user,
        'RUN_AI_GROWTH_ADVISOR',
        'aiRecommendation',
        saved.id,
        `Generated AI Growth Score (${saved.growthScore}/100) and ${saved.recommendations.length} recommendations`,
      );
      setSelectedAuditId(saved.id);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to run AI Growth Advisor');
    } finally {
      setRunning(false);
    }
  };

  const filteredRecs = useMemo(() => {
    if (!activeAudit) return [];
    if (priorityFilter === 'All') return activeAudit.recommendations;
    return activeAudit.recommendations.filter(
      (r) => r.priority.toLowerCase() === priorityFilter.toLowerCase(),
    );
  }, [activeAudit, priorityFilter]);

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
            AI Growth Advisor
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Evidence-backed diagnosis of growth bottlenecks, conversion levers, and content
            priorities powered by Gemini
          </p>
        </div>

        <button
          type="button"
          onClick={handleRunAudit}
          disabled={running}
          className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-700 rounded-lg transition-colors whitespace-nowrap disabled:opacity-60"
        >
          {running ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
          {running
            ? 'Running Full Growth Audit...'
            : activeAudit
              ? 'Run Fresh Growth Audit'
              : 'Generate AI Growth Audit'}
        </button>
      </div>

      {error && (
        <div className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {!activeAudit ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 max-w-3xl">
          <h3 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            Ready to audit {business.name}
          </h3>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            Gemini will evaluate your connected accounts ({accounts.length}), historical snapshots (
            {snapshots.length}), post performance ({posts.length} posts), tracked competitors (
            {competitors.length}), and audience profile to produce a transparent 0–100 AI Growth
            Score and prioritized action roadmap.
          </p>
          <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
            Note: The AI Growth Score is an internal diagnostic index calculated from transparent
            factors — never presented as an official platform metric.
          </p>
          <button
            type="button"
            onClick={handleRunAudit}
            disabled={running}
            className="mt-6 inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-700 rounded-lg"
          >
            {running ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
            {running ? 'Analyzing...' : 'Run AI Growth Audit Now'}
          </button>
        </div>
      ) : (
        <>
          {/* Growth Score & Transparent Factors */}
          <div className="grid lg:grid-cols-12 gap-6">
            <div className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col justify-between">
              <div>
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  AI Growth Score (Internal Index · Not an Official Platform Metric)
                </p>
                <div className="mt-4 flex items-baseline gap-2">
                  <span className="text-5xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                    {activeAudit.growthScore}
                  </span>
                  <span className="text-lg font-mono text-slate-400">/ 100</span>
                </div>
                <p className="mt-4 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {activeAudit.summary}
                </p>
              </div>
              <div className="mt-5 pt-4 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
                Basis: {activeAudit.dataSourceContext || 'Workspace data'}
              </div>
            </div>

            <div className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
              <div className="flex items-center justify-between mb-5">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Transparent Score Factor Breakdown
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Six measurable dimensions contributing to the composite AI Growth Score
                  </p>
                </div>
                {recommendationsHistory.length > 1 && (
                  <select
                    value={activeAudit.id}
                    onChange={(e) => setSelectedAuditId(e.target.value)}
                    className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200"
                  >
                    {recommendationsHistory.map((audit, idx) => (
                      <option key={audit.id} value={audit.id}>
                        Audit #{recommendationsHistory.length - idx} (Score {audit.growthScore})
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div className="grid sm:grid-cols-2 gap-x-8 gap-y-4">
                {FACTOR_LABELS.map(({ key, label }) => {
                  const val = activeAudit.scoreFactors?.[key] ?? 0;
                  return (
                    <div key={key}>
                      <div className="flex items-center justify-between text-xs mb-1.5">
                        <span className="font-medium text-slate-700 dark:text-slate-300">
                          {label}
                        </span>
                        <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                          {val} / 100
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${
                            val >= 75
                              ? 'bg-emerald-500'
                              : val >= 50
                                ? 'bg-violet-600'
                                : 'bg-amber-500'
                          }`}
                          style={{ width: `${Math.min(100, Math.max(0, val))}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Filter Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Actionable Growth Recommendations ({filteredRecs.length})
            </h3>
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg">
              {(['All', 'High', 'Medium', 'Low'] as const).map((level) => (
                <button
                  key={level}
                  type="button"
                  onClick={() => setPriorityFilter(level)}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors ${
                    priorityFilter === level
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {level}
                </button>
              ))}
            </div>
          </div>

          {/* Recommendations List */}
          <div className="grid gap-4">
            {filteredRecs.map((rec, idx) => (
              <div
                key={rec.id || idx}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800 text-xs">
                  <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400">
                    <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                      0{idx + 1}.
                    </span>
                    <span className="font-medium text-slate-700 dark:text-slate-300">
                      {rec.category}
                    </span>
                    <span>·</span>
                    <span
                      className={
                        rec.priority === 'High'
                          ? 'text-red-600 dark:text-red-400 font-semibold'
                          : rec.priority === 'Medium'
                            ? 'text-amber-600 dark:text-amber-400 font-semibold'
                            : 'text-slate-500 font-medium'
                      }
                    >
                      {rec.priority} Priority
                    </span>
                  </div>
                  <span className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400">
                    <Clock className="w-3.5 h-3.5" />
                    {rec.suggestedTimeline}
                  </span>
                </div>

                <h4 className="mt-3 text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {rec.problemIdentified}
                </h4>

                <div className="mt-4 grid md:grid-cols-2 gap-5 text-xs leading-relaxed">
                  <div className="space-y-2.5">
                    <div>
                      <span className="font-semibold text-slate-700 dark:text-slate-200 block mb-0.5">
                        Evidence From Account Data
                      </span>
                      <p className="text-slate-600 dark:text-slate-400">{rec.evidenceFromData}</p>
                    </div>
                    <div>
                      <span className="font-semibold text-slate-700 dark:text-slate-200 block mb-0.5">
                        Why This Matters
                      </span>
                      <p className="text-slate-600 dark:text-slate-400">{rec.reasonBehindAction}</p>
                    </div>
                  </div>
                  <div className="space-y-2.5">
                    <div>
                      <span className="font-semibold text-violet-700 dark:text-violet-400 flex items-center gap-1 mb-0.5">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Recommended Action
                      </span>
                      <p className="text-slate-800 dark:text-slate-200">{rec.recommendedAction}</p>
                    </div>
                    <div>
                      <span className="font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1 mb-0.5">
                        <AlertCircle className="w-3.5 h-3.5 text-amber-500" />
                        Expected Outcome (AI Estimate)
                      </span>
                      <p className="text-slate-600 dark:text-slate-400">
                        {rec.expectedOutcomeEstimate}
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

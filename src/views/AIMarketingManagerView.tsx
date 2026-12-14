import React, { useState } from 'react';
import {
  ArrowUpRight,
  Compass,
  Hash,
  Lightbulb,
  Loader2,
  Megaphone,
  RefreshCw,
  Sparkles,
  Target,
  TrendingUp,
  Users,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import { authFetch } from '../lib/firebase';
import { AIGrowthAdvisorView } from './AIGrowthAdvisorView';
import { AudienceInsightsView } from './AudienceInsightsView';
import { HashtagResearchView } from './HashtagResearchView';
import {
  PLATFORM_META,
  type AIRecommendationDoc,
  type AnalyticsSnapshot,
  type AudienceProfile,
  type Business,
  type ClientBrandProfile,
  type Competitor,
  type GeneratedPost,
  type MarketingManagerPlan,
  type SocialAccount,
  type SocialPost,
} from '../types';

type ManagerSubTab = 'manager' | 'growth-advisor' | 'audience' | 'hashtags';

interface AIMarketingManagerViewProps {
  user: User;
  business: Business;
  brandProfile: ClientBrandProfile | null;
  accounts: SocialAccount[];
  snapshots: AnalyticsSnapshot[];
  posts: SocialPost[];
  generatedPosts: GeneratedPost[];
  competitors: Competitor[];
  audienceProfiles: AudienceProfile[];
  recommendationsHistory: AIRecommendationDoc[];
  onRefresh: () => Promise<void>;
  onSendTopicToContentFactory: (topic: string) => void;
}

export function AIMarketingManagerView({
  user,
  business,
  brandProfile,
  accounts,
  snapshots,
  posts,
  generatedPosts,
  competitors,
  audienceProfiles,
  recommendationsHistory,
  onRefresh,
  onSendTopicToContentFactory,
}: AIMarketingManagerViewProps) {
  const [subTab, setSubTab] = useState<ManagerSubTab>('manager');
  const [plan, setPlan] = useState<MarketingManagerPlan | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleGeneratePlan = async () => {
    setLoading(true);
    setError(null);
    try {
      const totalFollowers = accounts.reduce((sum, a) => sum + (a.followers || 0), 0);
      const totalReach = snapshots.reduce((sum, s) => sum + (s.reach || 0), 0);
      const totalImpressions = snapshots.reduce((sum, s) => sum + (s.impressions || 0), 0);
      const totalEngagement = snapshots.reduce((sum, s) => sum + (s.engagement || 0), 0);
      const avgEngagementRate =
        posts.length > 0
          ? Number(
              (posts.reduce((sum, p) => sum + (p.engagementRate || 0), 0) / posts.length).toFixed(2),
            )
          : 0;

      const hasOAuth = accounts.some((a) => a.dataSource === 'oauth_api');
      const hasCsvOrManual = accounts.some(
        (a) => a.dataSource === 'csv_import' || a.dataSource === 'manual_entry',
      );
      const hasDemo =
        business.demoMode || accounts.some((a) => a.dataSource === 'demo_sample');
      const dataSourceContext = hasOAuth
        ? hasCsvOrManual
          ? 'Connected OAuth API + CSV/manual metrics'
          : 'Connected official OAuth API analytics'
        : hasCsvOrManual
          ? 'Imported CSV / manually entered social metrics'
          : hasDemo
            ? 'Sample demonstration data (clearly labeled)'
            : 'Client business & brand profile only (no synced social metrics yet)';

      const resp = await authFetch('/api/ai/marketing-manager', {
        method: 'POST',
        body: JSON.stringify({
          businessId: business.id,
          business: {
            id: business.id,
            name: business.name,
            category: business.category,
            description: business.description,
            location: business.location,
            productsAndServices: business.productsAndServices,
            uniqueSellingPoints: business.uniqueSellingPoints,
            targetAudience: business.targetAudience,
            marketingObjectives: business.marketingObjectives,
            brandTone: business.brandTone,
            demoMode: business.demoMode,
          },
          brandProfile: brandProfile || null,
          accounts: accounts.map((a) => ({
            platform: a.platform,
            accountName: a.accountName,
            username: a.username,
            followers: a.followers,
            status: a.status,
            dataSource: a.dataSource,
          })),
          metricsSummary: {
            snapshotsCount: snapshots.length,
            connectedAccountsCount: accounts.filter((a) => a.status !== 'disconnected').length,
            totalFollowers,
            totalReach,
            totalImpressions,
            totalEngagement,
            avgEngagementRate,
          },
          publishedPosts: posts.slice(0, 12).map((p) => ({
            title: p.title,
            platform: p.platform,
            format: p.format,
            publishedAt: p.publishedAt,
            engagementRate: p.engagementRate,
            reach: p.reach,
            likes: p.likes,
            comments: p.comments,
            shares: p.shares,
            saves: p.saves,
            dataSource: p.dataSource,
          })),
          generatedPostsCount: generatedPosts.length,
          competitors: competitors.slice(0, 6).map((c) => ({
            businessName: c.businessName,
            platform: c.platform,
            followers: c.followers,
            publicEngagementRate: c.publicEngagementRate,
            contentThemes: c.contentThemes,
          })),
          dataSourceContext,
        }),
      });
      const data = (await resp.json()) as { plan?: MarketingManagerPlan; error?: string } & Partial<MarketingManagerPlan>;
      if (!resp.ok) {
        throw new Error(data.error || 'Failed to generate AI Marketing Manager strategy');
      }
      const resolved = data.plan || (data as MarketingManagerPlan);
      setPlan(resolved);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate strategy plan');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Unified Sub-Tab Bar preserving all AI strategy, audience, and hashtag tools */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg w-fit">
        {(
          [
            ['manager', 'AI Marketing Manager', Compass],
            ['growth-advisor', 'AI Growth Advisor', Sparkles],
            ['audience', 'Audience Insights', Users],
            ['hashtags', 'Hashtag Research', Hash],
          ] as const
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            onClick={() => setSubTab(id)}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              subTab === id
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
            {label}
          </button>
        ))}
      </div>

      {subTab === 'growth-advisor' && (
        <AIGrowthAdvisorView
          user={user}
          business={business}
          accounts={accounts}
          snapshots={snapshots}
          posts={posts}
          competitors={competitors}
          audienceProfiles={audienceProfiles}
          recommendationsHistory={recommendationsHistory}
          onRefresh={onRefresh}
        />
      )}

      {subTab === 'audience' && (
        <AudienceInsightsView
          user={user}
          business={business}
          audienceProfiles={audienceProfiles}
          onRefresh={onRefresh}
        />
      )}

      {subTab === 'hashtags' && <HashtagResearchView business={business} />}

      {subTab === 'manager' && (
        <div className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="text-2xl font-bold text-slate-900 dark:text-white">
                AI Marketing Manager · {business.name}
              </h2>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Autonomous weekly & monthly growth playbooks, content gaps, campaign opportunities, and a Performance Learning Feedback Loop grounded in real client history.
              </p>
            </div>
            <button
              type="button"
              onClick={handleGeneratePlan}
              disabled={loading}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-700 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
            >
              {loading ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : plan ? (
                <RefreshCw className="w-4 h-4" />
              ) : (
                <Sparkles className="w-4 h-4" />
              )}
              {loading
                ? 'Analyzing Brand & Performance...'
                : plan
                  ? 'Regenerate Strategy Playbook'
                  : 'Run AI Marketing Manager'}
            </button>
          </div>

          {error && (
            <div className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          {!plan ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 max-w-3xl space-y-3">
              <p className="text-sm font-semibold text-slate-900 dark:text-white">
                Act like a senior digital marketing strategist for {business.name}
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Uses your saved Brand Knowledge Profile ({brandProfile ? 'Ready' : 'Using Business Profile'}),{' '}
                {accounts.length} social account(s), {posts.length} historical post(s), and{' '}
                {competitors.length} tracked competitor(s) to map weekly/monthly strategies, uncover content gaps, and feed winning performance patterns back into future AI generations.
              </p>
            </div>
          ) : (
            <div className="space-y-6">
              {/* Weekly & Monthly Strategy */}
              <div className="grid lg:grid-cols-2 gap-6">
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white mb-3 flex items-center gap-2">
                    <TrendingUp className="w-4 h-4 text-violet-600 dark:text-violet-400" />
                    Weekly Execution Strategy
                  </h3>
                  <ul className="space-y-2 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    {(plan.weeklyStrategy || []).map((item, idx) => (
                      <li key={idx}>• {item}</li>
                    ))}
                  </ul>
                </div>

                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white mb-3 flex items-center gap-2">
                    <Target className="w-4 h-4 text-violet-600 dark:text-violet-400" />
                    Monthly Growth Roadmap
                  </h3>
                  <ul className="space-y-2 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    {(plan.monthlyStrategy || []).map((item, idx) => (
                      <li key={idx}>• {item}</li>
                    ))}
                  </ul>
                </div>
              </div>

              {/* Next Posts to Publish (1-Click Send to Content Factory) */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white mb-4 flex items-center gap-2">
                  <Lightbulb className="w-4 h-4 text-amber-500" />
                  Recommended Next Posts to Produce
                </h3>
                <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {(plan.nextPostsToPublish || []).map((item, idx) => (
                    <div
                      key={idx}
                      className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-3"
                    >
                      <div>
                        <div className="text-[11px] font-semibold text-violet-600 dark:text-violet-400">
                          {PLATFORM_META[item.platform]?.name || item.platform} · {item.format}
                        </div>
                        <h4 className="mt-1 text-sm font-semibold text-slate-900 dark:text-white">
                          {item.title}
                        </h4>
                        <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                          {item.rationale}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => onSendTopicToContentFactory(item.title)}
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-slate-900 dark:bg-violet-600 hover:bg-slate-800 dark:hover:bg-violet-700 rounded-lg transition-colors"
                      >
                        Produce in Content Factory
                        <ArrowUpRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* Performance Learning Feedback Loop */}
              {plan.performanceFeedbackLoop && (
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                      Performance Learning Feedback Loop
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      Basis: {plan.performanceFeedbackLoop.dataSourceBasis}
                    </p>
                  </div>
                  <div className="grid md:grid-cols-3 gap-5 pt-2">
                    <div>
                      <p className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 mb-2">
                        Winning Patterns to Double Down On
                      </p>
                      <ul className="space-y-1.5 text-xs text-slate-600 dark:text-slate-300">
                        {(plan.performanceFeedbackLoop.winningPatterns || []).map((w, i) => (
                          <li key={i}>• {w}</li>
                        ))}
                      </ul>
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-amber-600 dark:text-amber-400 mb-2">
                        Underperforming Patterns to Fix
                      </p>
                      <ul className="space-y-1.5 text-xs text-slate-600 dark:text-slate-300">
                        {(plan.performanceFeedbackLoop.underperformingPatterns || []).map((w, i) => (
                          <li key={i}>• {w}</li>
                        ))}
                      </ul>
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-violet-600 dark:text-violet-400 mb-2">
                        Adaptive AI Content Rules
                      </p>
                      <ul className="space-y-1.5 text-xs text-slate-600 dark:text-slate-300">
                        {(plan.performanceFeedbackLoop.adaptiveRuleRecommendations || []).map(
                          (w, i) => (
                            <li key={i}>• {w}</li>
                          ),
                        )}
                      </ul>
                    </div>
                  </div>
                </div>
              )}

              {/* Campaigns, Content Gaps, Lead Gen & Competitor Differentiation */}
              <div className="grid lg:grid-cols-2 gap-6">
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                    <Megaphone className="w-4 h-4 text-violet-600 dark:text-violet-400" />
                    Campaign & Promotional Opportunities
                  </h3>
                  <div className="space-y-3">
                    {(plan.campaignIdeas || []).map((c, idx) => (
                      <div
                        key={idx}
                        className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30"
                      >
                        <div className="text-xs font-semibold text-slate-900 dark:text-white">
                          {c.name} — <span className="text-violet-600 dark:text-violet-400">{c.objective}</span>
                        </div>
                        <p className="mt-1 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                          {c.concept}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
                  <div>
                    <h4 className="text-xs font-semibold text-slate-900 dark:text-white mb-2">
                      Content Gaps Identified
                    </h4>
                    <ul className="space-y-1.5 text-xs text-slate-600 dark:text-slate-300">
                      {(plan.contentGaps || []).map((g, i) => (
                        <li key={i}>• {g}</li>
                      ))}
                    </ul>
                  </div>
                  <div className="pt-3 border-t border-slate-100 dark:border-slate-800">
                    <h4 className="text-xs font-semibold text-slate-900 dark:text-white mb-2">
                      Lead Generation & Audience Growth
                    </h4>
                    <ul className="space-y-1.5 text-xs text-slate-600 dark:text-slate-300">
                      {[...(plan.leadGenerationIdeas || []), ...(plan.audienceGrowthTactics || [])]
                        .slice(0, 6)
                        .map((item, i) => (
                          <li key={i}>• {item}</li>
                        ))}
                    </ul>
                  </div>
                  <div className="pt-3 border-t border-slate-100 dark:border-slate-800">
                    <h4 className="text-xs font-semibold text-slate-900 dark:text-white mb-2">
                      Competitor Differentiation
                    </h4>
                    <ul className="space-y-1.5 text-xs text-slate-600 dark:text-slate-300">
                      {(plan.competitorDifferentiation || []).map((d, i) => (
                        <li key={i}>• {d}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

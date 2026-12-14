import React, { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ExternalLink, Loader2, Plus, Sparkles, Trash2 } from 'lucide-react';
import type { User } from 'firebase/auth';
import { authFetch } from '../lib/firebase';
import {
  createCompetitor,
  deleteCompetitor,
  logAuditEvent,
  saveCompetitorAIAnalysis,
} from '../lib/firestoreService';
import { computeDashboardMetrics, formatNumber } from '../lib/analyticsUtils';
import { DATA_SOURCE_LABELS, PLATFORM_META } from '../types';
import type {
  AnalyticsSnapshot,
  Business,
  Competitor,
  CompetitorAIComparison,
  SocialAccount,
  SocialPlatform,
  SocialPost,
} from '../types';
import { PlatformIcon } from '../components/PlatformIcon';

interface CompetitorAnalysisViewProps {
  user: User;
  business: Business;
  accounts: SocialAccount[];
  snapshots: AnalyticsSnapshot[];
  posts: SocialPost[];
  competitors: Competitor[];
  onRefresh: () => Promise<void>;
}

export function CompetitorAnalysisView({
  user,
  business,
  accounts,
  snapshots,
  posts,
  competitors,
  onRefresh,
}: CompetitorAnalysisViewProps) {
  const [modalOpen, setModalOpen] = useState(false);
  const [businessName, setBusinessName] = useState('');
  const [platform, setPlatform] = useState<SocialPlatform>('instagram');
  const [profileUrl, setProfileUrl] = useState('');
  const [username, setUsername] = useState('');
  const [followers, setFollowers] = useState('');
  const [freq, setFreq] = useState('4');
  const [engRate, setEngRate] = useState('');
  const [themes, setThemes] = useState('');
  const [hashtags, setHashtags] = useState('');
  const [positioning, setPositioning] = useState('');
  const [messaging, setMessaging] = useState('');
  const [saving, setSaving] = useState(false);

  const [analyzingId, setAnalyzingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const ownMetrics = useMemo(
    () => computeDashboardMetrics(accounts, snapshots, posts),
    [accounts, snapshots, posts],
  );

  const chartData = useMemo(() => {
    const rows = [
      {
        name: `${business.name} (You)`,
        followers: ownMetrics.totalFollowers,
        engagementRate: ownMetrics.avgEngagementRate,
      },
      ...competitors.map((c) => ({
        name: c.businessName,
        followers: c.followers,
        engagementRate: c.publicEngagementRate || 0,
      })),
    ];
    return rows;
  }, [business.name, ownMetrics, competitors]);

  const handleAddCompetitor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!businessName.trim() || !username.trim()) return;
    setSaving(true);
    setError(null);
    try {
      await createCompetitor(business.id, {
        businessName: businessName.trim(),
        platform,
        profileUrl: profileUrl.trim(),
        username: username.trim(),
        dataSource: 'manual_entry',
        followers: Math.max(0, Number(followers) || 0),
        postingFrequencyPerWeek: Math.max(0, Number(freq) || 0),
        publicEngagementRate: Math.max(0, Number(engRate) || 0),
        contentThemes: themes
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        hashtagPatterns: hashtags
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        positioning: positioning.trim(),
        brandMessaging: messaging.trim(),
        unavailableMetrics: [
          'Private Reach & Organic Impressions',
          'Story Completion Rate',
          'Website Referral Clicks & Ad Spend',
        ],
        ownerId: user.uid,
      });

      await logAuditEvent(
        business.id,
        user,
        'ADD_COMPETITOR',
        'competitor',
        '',
        `Added competitor "${businessName.trim()}" (${platform})`,
      );

      setModalOpen(false);
      setBusinessName('');
      setProfileUrl('');
      setUsername('');
      setFollowers('');
      setEngRate('');
      setThemes('');
      setHashtags('');
      setPositioning('');
      setMessaging('');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save competitor');
    } finally {
      setSaving(false);
    }
  };

  const handleAnalyzeCompetitor = async (comp: Competitor) => {
    setAnalyzingId(comp.id);
    setError(null);
    try {
      const resp = await authFetch('/api/ai/competitor-analysis', {
        method: 'POST',
        body: JSON.stringify({
          businessId: business.id,
          business: {
            id: business.id,
            name: business.name,
            category: business.category,
            targetAudience: business.targetAudience,
            brandTone: business.brandTone,
          },
          ownSummary: {
            totalFollowers: ownMetrics.totalFollowers,
            avgEngagementRate: ownMetrics.avgEngagementRate,
            totalPosts: ownMetrics.totalPosts,
            activePlatforms: accounts.map((a) => a.platform),
          },
          competitor: {
            businessName: comp.businessName,
            platform: comp.platform,
            username: comp.username,
            followers: comp.followers,
            postingFrequencyPerWeek: comp.postingFrequencyPerWeek,
            publicEngagementRate: comp.publicEngagementRate,
            contentThemes: comp.contentThemes,
            hashtagPatterns: comp.hashtagPatterns,
            positioning: comp.positioning,
            brandMessaging: comp.brandMessaging,
            unavailableMetrics: comp.unavailableMetrics,
            dataSource: DATA_SOURCE_LABELS[comp.dataSource],
          },
        }),
      });
      const data = (await resp.json()) as Omit<CompetitorAIComparison, 'analyzedAt'> & {
        error?: string;
      };
      if (!resp.ok) throw new Error(data.error || 'AI competitor analysis failed');

      await saveCompetitorAIAnalysis(business.id, comp.id, {
        ...data,
        analyzedAt: new Date().toISOString(),
      });
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to analyze competitor');
    } finally {
      setAnalyzingId(null);
    }
  };

  const handleDelete = async (id: string) => {
    await deleteCompetitor(business.id, id);
    await onRefresh();
  };

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
            Competitor Analysis
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Benchmark public competitor observations against {business.name} and uncover
            differentiation gaps with Gemini AI
          </p>
        </div>
        <button
          type="button"
          onClick={() => setModalOpen(true)}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-700 rounded-lg transition-colors whitespace-nowrap"
        >
          <Plus className="w-3.5 h-3.5" />
          Add Competitor
        </button>
      </div>

      {error && (
        <div className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Comparison Charts */}
      {competitors.length > 0 && (
        <div className="grid lg:grid-cols-2 gap-6">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-1">
              Follower Scale Comparison
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-5">
              Your workspace vs tracked public competitor profiles
            </p>
            <div className="h-60">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData}>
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
                  <Bar dataKey="followers" name="Followers" fill="#7C3AED" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-1">
              Engagement Rate Comparison (%)
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-5">
              Public observed engagement indicators where available
            </p>
            <div className="h-60">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData}>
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
                  <Bar
                    dataKey="engagementRate"
                    name="Engagement Rate (%)"
                    fill="#10B981"
                    radius={[4, 4, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}

      {/* Competitor Cards */}
      {competitors.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center">
          <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            No competitors tracked yet
          </p>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            Add competitors manually with publicly available profile observations to benchmark
            posting cadence, themes, and differentiation angles without unauthorized scraping.
          </p>
        </div>
      ) : (
        <div className="space-y-5">
          {competitors.map((comp) => (
            <div
              key={comp.id}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6"
            >
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-4 border-b border-slate-100 dark:border-slate-800">
                <div>
                  <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <PlatformIcon platform={comp.platform} className="w-3.5 h-3.5" />
                    <span>{PLATFORM_META[comp.platform].name}</span>
                    <span>·</span>
                    <span>{comp.username}</span>
                    <span>·</span>
                    <span>{DATA_SOURCE_LABELS[comp.dataSource]}</span>
                  </div>
                  <div className="mt-1 flex items-center gap-2">
                    <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                      {comp.businessName}
                    </h3>
                    {comp.profileUrl && comp.profileUrl.startsWith('http') && (
                      <a
                        href={comp.profileUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="text-slate-400 hover:text-violet-600"
                        aria-label="Open public profile"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleAnalyzeCompetitor(comp)}
                    disabled={analyzingId === comp.id}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-700 rounded-lg transition-colors whitespace-nowrap disabled:opacity-60"
                  >
                    {analyzingId === comp.id ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    {analyzingId === comp.id
                      ? 'Analyzing...'
                      : comp.aiComparison
                        ? 'Refresh AI Analysis'
                        : 'Analyze with AI'}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(comp.id)}
                    className="p-2 text-slate-400 hover:text-red-500 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
                    aria-label="Delete competitor"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Public Metrics Row */}
              <div className="mt-4 grid sm:grid-cols-3 gap-4 text-xs">
                <div>
                  <span className="text-slate-500 block">Public Followers</span>
                  <span className="font-mono tabular-nums text-base font-bold text-slate-900 dark:text-white">
                    {formatNumber(comp.followers)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Observed Posting Frequency</span>
                  <span className="font-mono tabular-nums text-base font-bold text-slate-900 dark:text-white">
                    {comp.postingFrequencyPerWeek ?? '—'} / week
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Public Engagement Indicator</span>
                  <span className="font-mono tabular-nums text-base font-bold text-slate-900 dark:text-white">
                    {comp.publicEngagementRate ? `${comp.publicEngagementRate}%` : 'Unavailable'}
                  </span>
                </div>
              </div>

              <div className="mt-4 grid md:grid-cols-2 gap-4 text-xs text-slate-600 dark:text-slate-300">
                <div>
                  <span className="font-semibold text-slate-800 dark:text-slate-200">
                    Content Themes:{' '}
                  </span>
                  {(comp.contentThemes || []).join(' · ') || 'Not specified'}
                </div>
                <div>
                  <span className="font-semibold text-slate-800 dark:text-slate-200">
                    Hashtag Patterns:{' '}
                  </span>
                  <span className="font-mono">
                    {(comp.hashtagPatterns || []).join(' ') || 'Not specified'}
                  </span>
                </div>
                {comp.positioning && (
                  <div>
                    <span className="font-semibold text-slate-800 dark:text-slate-200">
                      Audience Positioning:{' '}
                    </span>
                    {comp.positioning}
                  </div>
                )}
                {comp.brandMessaging && (
                  <div>
                    <span className="font-semibold text-slate-800 dark:text-slate-200">
                      Brand Messaging:{' '}
                    </span>
                    {comp.brandMessaging}
                  </div>
                )}
              </div>

              {/* Explicit Unavailable Metrics Disclosure */}
              <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 text-[11px] text-amber-700 dark:text-amber-400">
                <strong>Unavailable private metrics (not fabricated):</strong>{' '}
                {(comp.unavailableMetrics || ['Private reach', 'Story metrics', 'Ad spend']).join(
                  ' · ',
                )}
              </div>

              {/* AI Comparison Block */}
              {comp.aiComparison && (
                <div className="mt-5 pt-5 border-t border-slate-200 dark:border-slate-800 grid md:grid-cols-2 gap-5 text-xs leading-relaxed">
                  <div>
                    <p className="font-semibold text-slate-900 dark:text-slate-100 mb-1.5">
                      What They Do Better
                    </p>
                    <ul className="space-y-1 text-slate-600 dark:text-slate-300">
                      {comp.aiComparison.doingBetter.map((item, i) => (
                        <li key={i}>• {item}</li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <p className="font-semibold text-slate-900 dark:text-slate-100 mb-1.5">
                      Working Content Strategies
                    </p>
                    <ul className="space-y-1 text-slate-600 dark:text-slate-300">
                      {comp.aiComparison.workingStrategies.map((item, i) => (
                        <li key={i}>• {item}</li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <p className="font-semibold text-emerald-700 dark:text-emerald-400 mb-1.5">
                      Opportunities They Are Missing
                    </p>
                    <ul className="space-y-1 text-slate-600 dark:text-slate-300">
                      {comp.aiComparison.missedOpportunities.map((item, i) => (
                        <li key={i}>• {item}</li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <p className="font-semibold text-violet-700 dark:text-violet-400 mb-1.5">
                      How {business.name} Can Differentiate
                    </p>
                    <ul className="space-y-1 text-slate-600 dark:text-slate-300">
                      {comp.aiComparison.differentiationPlan.map((item, i) => (
                        <li key={i}>• {item}</li>
                      ))}
                    </ul>
                  </div>
                  <div className="md:col-span-2 text-[11px] text-slate-500 dark:text-slate-400">
                    <strong>Data Caveat:</strong> {comp.aiComparison.unavailableDataCaveat}
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Add Competitor Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Add Competitor Profile
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white"
              >
                Close
              </button>
            </div>
            <form onSubmit={handleAddCompetitor} className="space-y-3.5">
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Competitor Business Name
                  </label>
                  <input
                    type="text"
                    required
                    value={businessName}
                    onChange={(e) => setBusinessName(e.target.value)}
                    placeholder="e.g., Rival Studio"
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Platform
                  </label>
                  <select
                    value={platform}
                    onChange={(e) => setPlatform(e.target.value as SocialPlatform)}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  >
                    {(Object.keys(PLATFORM_META) as SocialPlatform[]).map((p) => (
                      <option key={p} value={p}>
                        {PLATFORM_META[p].name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Username
                  </label>
                  <input
                    type="text"
                    required
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="@competitor"
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Public Profile URL
                  </label>
                  <input
                    type="url"
                    value={profileUrl}
                    onChange={(e) => setProfileUrl(e.target.value)}
                    placeholder="https://instagram.com/competitor"
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Followers
                  </label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={followers}
                    onChange={(e) => setFollowers(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Posts / Week
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    min={0}
                    value={freq}
                    onChange={(e) => setFreq(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Public ER %
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    min={0}
                    value={engRate}
                    onChange={(e) => setEngRate(e.target.value)}
                    placeholder="Optional"
                    className="w-full px-2.5 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Observed Content Themes (comma-separated)
                </label>
                <input
                  type="text"
                  value={themes}
                  onChange={(e) => setThemes(e.target.value)}
                  placeholder="Product demos, founder reels, customer Q&A"
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Hashtag Patterns (comma-separated)
                </label>
                <input
                  type="text"
                  value={hashtags}
                  onChange={(e) => setHashtags(e.target.value)}
                  placeholder="#smallbatch, #designcraft"
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Positioning & Brand Messaging
                </label>
                <textarea
                  rows={2}
                  value={positioning}
                  onChange={(e) => setPositioning(e.target.value)}
                  placeholder="How they position their brand and speak to buyers..."
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-700 rounded-lg disabled:opacity-60"
                >
                  {saving ? 'Saving...' : 'Save Competitor'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

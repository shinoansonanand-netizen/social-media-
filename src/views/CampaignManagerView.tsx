import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Loader2,
  Lock,
  Megaphone,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import { authFetch } from '../lib/firebase';
import {
  createCampaign,
  deleteCampaign,
  logAuditEvent,
  updateCampaign,
} from '../lib/firestoreService';
import { formatNumber } from '../lib/analyticsUtils';
import { DATA_SOURCE_LABELS, PLATFORM_META } from '../types';
import type { Business, Campaign, CampaignAIOptimization, SocialPlatform } from '../types';
import { PlatformIcon } from '../components/PlatformIcon';

const ALL_PLATFORMS: SocialPlatform[] = [
  'instagram',
  'facebook',
  'youtube',
  'linkedin',
  'tiktok',
  'x',
];

const STATUS_LABELS: Record<Campaign['status'], string> = {
  planned: 'Planned',
  active: 'Active',
  paused: 'Paused',
  completed: 'Completed',
};

interface CampaignManagerViewProps {
  user: User;
  business: Business;
  campaigns: Campaign[];
  onRefresh: () => Promise<void>;
}

export function CampaignManagerView({
  user,
  business,
  campaigns,
  onRefresh,
}: CampaignManagerViewProps) {
  const [statusFilter, setStatusFilter] = useState<'all' | Campaign['status']>('all');
  const [createOpen, setCreateOpen] = useState(false);
  const [editingMetricsId, setEditingMetricsId] = useState<string | null>(null);
  const [optimizingId, setOptimizingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Create form state
  const todayStr = new Date().toISOString().slice(0, 10);
  const nextMonthStr = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
  const [name, setName] = useState('');
  const [objective, setObjective] = useState('Lead Generation & Website Traffic');
  const [startDate, setStartDate] = useState(todayStr);
  const [endDate, setEndDate] = useState(nextMonthStr);
  const [targetAudience, setTargetAudience] = useState(business.targetAudience || '');
  const [selectedPlatforms, setSelectedPlatforms] = useState<SocialPlatform[]>(['instagram', 'tiktok']);
  const [budget, setBudget] = useState('1500');
  const [status, setStatus] = useState<Campaign['status']>('planned');

  // Inline metrics editor state
  const [mStatus, setMStatus] = useState<Campaign['status']>('active');
  const [mBudget, setMBudget] = useState('0');
  const [mPosts, setMPosts] = useState('0');
  const [mReach, setMReach] = useState('0');
  const [mEngagement, setMEngagement] = useState('0');
  const [mClicks, setMClicks] = useState('0');
  const [mLeads, setMLeads] = useState('0');
  const [mConversions, setMConversions] = useState('0');

  const filteredCampaigns = useMemo(() => {
    if (statusFilter === 'all') return campaigns;
    return campaigns.filter((c) => c.status === statusFilter);
  }, [campaigns, statusFilter]);

  const totals = useMemo(() => {
    return campaigns.reduce(
      (acc, c) => {
        acc.budget += c.budget || 0;
        acc.reach += c.reach || 0;
        acc.engagement += c.engagement || 0;
        acc.leads += c.leads || 0;
        acc.conversions += c.conversions || 0;
        return acc;
      },
      { budget: 0, reach: 0, engagement: 0, leads: 0, conversions: 0 },
    );
  }, [campaigns]);

  const togglePlatform = (p: SocialPlatform) => {
    setSelectedPlatforms((prev) =>
      prev.includes(p) ? (prev.length > 1 ? prev.filter((x) => x !== p) : prev) : [...prev, p],
    );
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    setError(null);
    try {
      const created = await createCampaign(business.id, {
        name: name.trim(),
        objective: objective.trim(),
        startDate,
        endDate,
        targetAudience: targetAudience.trim(),
        platforms: selectedPlatforms,
        budget: Math.max(0, Number(budget) || 0),
        status,
        postsPublished: 0,
        reach: 0,
        engagement: 0,
        clicks: 0,
        leads: 0,
        conversions: 0,
        dataSource: 'manual_entry',
        ownerId: user.uid,
      });
      await logAuditEvent(
        business.id,
        user,
        'CREATE_CAMPAIGN',
        'campaign',
        created.id,
        `Created campaign "${created.name}"`,
      );
      setName('');
      setCreateOpen(false);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create campaign');
    } finally {
      setSaving(false);
    }
  };

  const openMetricsEditor = (c: Campaign) => {
    setEditingMetricsId(c.id);
    setMStatus(c.status);
    setMBudget(String(c.budget ?? 0));
    setMPosts(String(c.postsPublished ?? 0));
    setMReach(String(c.reach ?? 0));
    setMEngagement(String(c.engagement ?? 0));
    setMClicks(String(c.clicks ?? 0));
    setMLeads(String(c.leads ?? 0));
    setMConversions(String(c.conversions ?? 0));
  };

  const handleSaveMetrics = async (campaignId: string) => {
    setSaving(true);
    setError(null);
    try {
      await updateCampaign(business.id, campaignId, {
        status: mStatus,
        budget: Math.max(0, Number(mBudget) || 0),
        postsPublished: Math.max(0, Number(mPosts) || 0),
        reach: Math.max(0, Number(mReach) || 0),
        engagement: Math.max(0, Number(mEngagement) || 0),
        clicks: Math.max(0, Number(mClicks) || 0),
        leads: Math.max(0, Number(mLeads) || 0),
        conversions: Math.max(0, Number(mConversions) || 0),
      });
      await logAuditEvent(
        business.id,
        user,
        'UPDATE_CAMPAIGN_METRICS',
        'campaign',
        campaignId,
        `Updated campaign status (${mStatus}) and tracked performance metrics`,
      );
      setEditingMetricsId(null);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update campaign');
    } finally {
      setSaving(false);
    }
  };

  const handleOptimizeWithAI = async (c: Campaign) => {
    setOptimizingId(c.id);
    setError(null);
    try {
      const resp = await authFetch('/api/ai/campaign-optimize', {
        method: 'POST',
        body: JSON.stringify({
          businessId: business.id,
          business: {
            id: business.id,
            name: business.name,
            category: business.category,
            location: business.location,
            targetAudience: business.targetAudience,
          },
          campaign: {
            name: c.name,
            objective: c.objective,
            startDate: c.startDate,
            endDate: c.endDate,
            platforms: c.platforms,
            budget: c.budget,
            status: c.status,
            postsPublished: c.postsPublished,
            reach: c.reach,
            engagement: c.engagement,
            clicks: c.clicks,
            leads: c.leads,
            conversions: c.conversions,
            dataSource: DATA_SOURCE_LABELS[c.dataSource],
          },
        }),
      });
      const data = (await resp.json()) as Omit<CampaignAIOptimization, 'analyzedAt'> & {
        error?: string;
      };
      if (!resp.ok) {
        throw new Error(data.error || 'Failed to generate AI campaign optimization');
      }
      const optimization: CampaignAIOptimization = {
        ...data,
        analyzedAt: new Date().toISOString(),
      };
      await updateCampaign(business.id, c.id, { aiOptimization: optimization });
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to optimize campaign');
    } finally {
      setOptimizingId(null);
    }
  };

  const handleDelete = async (c: Campaign) => {
    setError(null);
    try {
      await deleteCampaign(business.id, c.id);
      await logAuditEvent(
        business.id,
        user,
        'DELETE_CAMPAIGN',
        'campaign',
        c.id,
        `Deleted campaign "${c.name}"`,
      );
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete campaign');
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Campaign Manager
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Plan social media campaigns, log tracked funnel performance, and generate AI optimization diagnostics.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setCreateOpen(true)}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-violet-600 hover:bg-violet-700 rounded-lg transition-colors whitespace-nowrap self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" />
          New Campaign
        </button>
      </div>

      {/* Summary KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Total Campaigns</p>
          <p className="text-2xl font-bold text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
            {campaigns.length}
          </p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Planned Budget</p>
          <p className="text-2xl font-bold text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
            ${formatNumber(totals.budget)}
          </p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Tracked Reach</p>
          <p className="text-2xl font-bold text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
            {formatNumber(totals.reach)}
          </p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Tracked Leads</p>
          <p className="text-2xl font-bold text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
            {formatNumber(totals.leads)}
          </p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 col-span-2 lg:col-span-1">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Conversions</p>
          <p className="text-2xl font-bold text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
            {formatNumber(totals.conversions)}
          </p>
        </div>
      </div>

      {/* Filter Tabs */}
      <div className="flex items-center gap-1 border-b border-slate-200 dark:border-slate-800 overflow-x-auto">
        {(['all', 'active', 'planned', 'paused', 'completed'] as const).map((tab) => (
          <button
            key={tab}
            type="button"
            onClick={() => setStatusFilter(tab)}
            className={`px-3.5 py-2.5 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap ${
              statusFilter === tab
                ? 'border-violet-600 text-violet-700 dark:text-violet-400'
                : 'border-transparent text-slate-500 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            {tab === 'all' ? 'All Campaigns' : STATUS_LABELS[tab]}
          </button>
        ))}
      </div>

      {error && (
        <div className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Campaign List */}
      {filteredCampaigns.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center">
          <Megaphone className="w-8 h-8 text-slate-400 mx-auto mb-3" />
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            No campaigns found
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto mt-1.5">
            Create your first social media campaign to track posts, reach, clicks, leads, and conversions, or enable Demo Mode to inspect sample campaigns.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {filteredCampaigns.map((c) => {
            const isCompleted = c.status === 'completed';
            const isEditing = editingMetricsId === c.id;
            const ctr = c.reach > 0 ? ((c.clicks / c.reach) * 100).toFixed(2) : '0.00';

            return (
              <article
                key={c.id}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5"
              >
                {/* Top Row */}
                <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                        {c.name}
                      </h3>
                      <span
                        className={`text-xs font-semibold ${
                          c.status === 'active'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : c.status === 'completed'
                              ? 'text-slate-600 dark:text-slate-400'
                              : c.status === 'paused'
                                ? 'text-amber-700 dark:text-amber-400'
                                : 'text-violet-700 dark:text-violet-400'
                        }`}
                      >
                        {STATUS_LABELS[c.status]}
                      </span>
                      <span className="text-xs text-slate-400">·</span>
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        {DATA_SOURCE_LABELS[c.dataSource]}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400">
                      {c.objective} · {c.startDate} to {c.endDate} · Budget: $
                      {c.budget.toLocaleString()}
                    </p>
                    {c.targetAudience && (
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Audience: {c.targetAudience}
                      </p>
                    )}
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      {(c.platforms || []).map((p) => (
                        <span
                          key={p}
                          className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300"
                        >
                          <PlatformIcon platform={p} className="w-3.5 h-3.5" />
                          {PLATFORM_META[p]?.name || p}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {!isCompleted ? (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            isEditing ? setEditingMetricsId(null) : openMetricsEditor(c)
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          {isEditing ? 'Cancel Edit' : 'Update Metrics'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleOptimizeWithAI(c)}
                          disabled={optimizingId === c.id}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-700 rounded-lg transition-colors disabled:opacity-60"
                        >
                          {optimizingId === c.id ? (
                            <>
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              Optimizing...
                            </>
                          ) : (
                            <>
                              <Sparkles className="w-3.5 h-3.5" />
                              Optimize with AI
                            </>
                          )}
                        </button>
                      </>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-800 rounded-lg">
                        <Lock className="w-3.5 h-3.5" />
                        Completed & Locked
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => handleDelete(c)}
                      title="Delete campaign"
                      className="p-1.5 text-slate-400 hover:text-red-600 dark:hover:text-red-400 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Tracked Funnel Metrics */}
                {!isEditing ? (
                  <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3 pt-4 border-t border-slate-100 dark:border-slate-800">
                    <div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">Posts</p>
                      <p className="text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
                        {formatNumber(c.postsPublished)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">Reach</p>
                      <p className="text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
                        {formatNumber(c.reach)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">Engagement</p>
                      <p className="text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
                        {formatNumber(c.engagement)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">Clicks</p>
                      <p className="text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
                        {formatNumber(c.clicks)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">CTR</p>
                      <p className="text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
                        {ctr}%
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">Leads</p>
                      <p className="text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
                        {formatNumber(c.leads)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">Conversions</p>
                      <p className="text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
                        {formatNumber(c.conversions)}
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-4">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                          Status
                        </label>
                        <select
                          value={mStatus}
                          onChange={(e) => setMStatus(e.target.value as Campaign['status'])}
                          className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                        >
                          <option value="planned">Planned</option>
                          <option value="active">Active</option>
                          <option value="paused">Paused</option>
                          <option value="completed">Completed (Locks Campaign)</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                          Budget ($)
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={mBudget}
                          onChange={(e) => setMBudget(e.target.value)}
                          className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                          Posts Published
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={mPosts}
                          onChange={(e) => setMPosts(e.target.value)}
                          className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                          Reach
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={mReach}
                          onChange={(e) => setMReach(e.target.value)}
                          className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                          Engagement
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={mEngagement}
                          onChange={(e) => setMEngagement(e.target.value)}
                          className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                          Clicks
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={mClicks}
                          onChange={(e) => setMClicks(e.target.value)}
                          className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                          Leads
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={mLeads}
                          onChange={(e) => setMLeads(e.target.value)}
                          className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                          Conversions
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={mConversions}
                          onChange={(e) => setMConversions(e.target.value)}
                          className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 tabular-nums"
                        />
                      </div>
                    </div>
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingMetricsId(null)}
                        className="px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => handleSaveMetrics(c.id)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-700 rounded-lg disabled:opacity-60"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        {saving ? 'Saving...' : 'Save Changes'}
                      </button>
                    </div>
                  </div>
                )}

                {/* AI Optimization Output */}
                {c.aiOptimization && (
                  <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Sparkles className="w-4 h-4 text-violet-600 dark:text-violet-400" />
                        <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                          AI Campaign Optimization Plan (AI Estimate)
                        </h4>
                      </div>
                      <span className="text-[11px] text-slate-400">
                        Updated {new Date(c.aiOptimization.analyzedAt).toLocaleDateString()}
                      </span>
                    </div>
                    <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                      {c.aiOptimization.summary}
                    </p>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                      <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-800">
                        <p className="font-semibold text-slate-900 dark:text-slate-100 mb-2">
                          Observed Strengths
                        </p>
                        <ul className="space-y-1 text-slate-600 dark:text-slate-300 list-disc pl-4">
                          {(c.aiOptimization.strengths || []).map((s, idx) => (
                            <li key={idx}>{s}</li>
                          ))}
                        </ul>
                      </div>
                      <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-800">
                        <p className="font-semibold text-slate-900 dark:text-slate-100 mb-2">
                          Detected Bottlenecks
                        </p>
                        <ul className="space-y-1 text-slate-600 dark:text-slate-300 list-disc pl-4">
                          {(c.aiOptimization.bottlenecks || []).map((b, idx) => (
                            <li key={idx}>{b}</li>
                          ))}
                        </ul>
                      </div>
                    </div>
                    <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200/80 dark:border-slate-800 rounded-lg">
                      {(c.aiOptimization.optimizations || []).map((opt, idx) => (
                        <div key={idx} className="p-3 flex items-start justify-between gap-4 text-xs">
                          <div>
                            <p className="font-medium text-slate-900 dark:text-slate-100">
                              {opt.action}
                            </p>
                            <p className="text-slate-500 dark:text-slate-400 mt-0.5">
                              Expected Impact: {opt.estimatedImpact}
                            </p>
                          </div>
                          <span
                            className={`text-[11px] font-semibold shrink-0 ${
                              opt.priority === 'High'
                                ? 'text-violet-700 dark:text-violet-400'
                                : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {opt.priority}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {/* Create Campaign Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Create Social Media Campaign
              </h3>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreate} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Campaign Name
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g., Spring Menu Reel Sprint"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Primary Objective
                </label>
                <input
                  type="text"
                  required
                  value={objective}
                  onChange={(e) => setObjective(e.target.value)}
                  placeholder="e.g., Drive 250 reservations via Instagram Reels"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Start Date
                  </label>
                  <input
                    type="date"
                    required
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    End Date
                  </label>
                  <input
                    type="date"
                    required
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Target Platforms
                </label>
                <div className="flex flex-wrap gap-2">
                  {ALL_PLATFORMS.map((p) => {
                    const active = selectedPlatforms.includes(p);
                    return (
                      <button
                        key={p}
                        type="button"
                        onClick={() => togglePlatform(p)}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                          active
                            ? 'border-violet-600 bg-violet-50 dark:bg-violet-950/50 text-violet-700 dark:text-violet-300'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        <PlatformIcon platform={p} className="w-3.5 h-3.5" />
                        {PLATFORM_META[p].name}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Budget (USD)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={budget}
                    onChange={(e) => setBudget(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Initial Status
                  </label>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as Campaign['status'])}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  >
                    <option value="planned">Planned</option>
                    <option value="active">Active</option>
                    <option value="paused">Paused</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Target Audience
                </label>
                <input
                  type="text"
                  value={targetAudience}
                  onChange={(e) => setTargetAudience(e.target.value)}
                  placeholder="e.g., Local food lovers & weekend diners aged 24-45"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-700 rounded-lg disabled:opacity-60"
                >
                  {saving ? 'Creating...' : 'Create Campaign'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

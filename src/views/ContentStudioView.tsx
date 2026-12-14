import React, { useState } from 'react';
import {
  BookmarkPlus,
  Calendar,
  Check,
  Copy,
  Loader2,
  RefreshCw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import { authFetch } from '../lib/firebase';
import {
  deleteContentIdea,
  logAuditEvent,
  saveContentIdea,
  updateContentIdea,
} from '../lib/firestoreService';
import { PLATFORM_META } from '../types';
import type { Business, ContentIdea, SocialPlatform } from '../types';
import { PlatformIcon } from '../components/PlatformIcon';

interface GeneratedIdea {
  title: string;
  objective: string;
  targetAudience: string;
  hook: string;
  caption: string;
  cta: string;
  hashtags: string[];
  platform: SocialPlatform;
  format: string;
  contentPillar: string;
  creativeDirection: string;
  bestTimeToTest: string;
  dayOffset?: number;
}

interface ContentStudioViewProps {
  user: User;
  business: Business;
  savedIdeas: ContentIdea[];
  onRefresh: () => Promise<void>;
}

const ALL_PLATFORMS: SocialPlatform[] = [
  'instagram',
  'facebook',
  'youtube',
  'linkedin',
  'tiktok',
  'x',
];

export function ContentStudioView({
  user,
  business,
  savedIdeas,
  onRefresh,
}: ContentStudioViewProps) {
  const [activeTab, setActiveTab] = useState<'generator' | 'calendar'>('generator');

  // Strategy Generator Form
  const [businessName, setBusinessName] = useState(business.name);
  const [category, setCategory] = useState(business.category);
  const [productsOrServices, setProductsOrServices] = useState(
    business.description || 'Core flagship products and expert customer services',
  );
  const [targetAudience, setTargetAudience] = useState(
    business.targetAudience || 'Decision-makers and consumers aged 25-44',
  );
  const [location, setLocation] = useState(business.location || 'Global / Online');
  const [marketingObjective, setMarketingObjective] = useState(
    'Increase qualified reach, saves, and inbound website conversions',
  );
  const [platforms, setPlatforms] = useState<SocialPlatform[]>(['instagram', 'tiktok', 'linkedin']);
  const [brandTone, setBrandTone] = useState(
    business.brandTone || 'Direct, credible, editorial, and helpful',
  );
  const [contentFrequency, setContentFrequency] = useState('4–5 posts per week');
  const [horizon, setHorizon] = useState<'7d' | '30d'>('7d');

  const [generating, setGenerating] = useState(false);
  const [strategySummary, setStrategySummary] = useState<string | null>(null);
  const [pillarMix, setPillarMix] = useState<
    Array<{ pillar: string; percentage: number; rationale: string }>
  >([]);
  const [generatedIdeas, setGeneratedIdeas] = useState<GeneratedIdea[]>([]);
  const [regeneratingIdx, setRegeneratingIdx] = useState<number | null>(null);
  const [savingIdx, setSavingIdx] = useState<number | null>(null);
  const [savedIndexes, setSavedIndexes] = useState<Set<number>>(new Set());
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const togglePlatform = (p: SocialPlatform) => {
    setPlatforms((prev) =>
      prev.includes(p)
        ? prev.length > 1
          ? prev.filter((item) => item !== p)
          : prev
        : [...prev, p],
    );
  };

  const handleGenerateStrategy = async (e: React.FormEvent) => {
    e.preventDefault();
    setGenerating(true);
    setError(null);
    setSavedIndexes(new Set());
    try {
      const resp = await authFetch('/api/ai/content-strategy', {
        method: 'POST',
        body: JSON.stringify({
          businessId: business.id,
          businessName,
          category,
          productsOrServices,
          targetAudience,
          location,
          marketingObjective,
          platforms,
          brandTone,
          contentFrequency,
          horizon,
        }),
      });
      const data = (await resp.json()) as {
        strategySummary?: string;
        pillarMix?: Array<{ pillar: string; percentage: number; rationale: string }>;
        ideas?: GeneratedIdea[];
        error?: string;
      };
      if (!resp.ok || !data.ideas) {
        throw new Error(data.error || 'Failed to generate content strategy');
      }
      setStrategySummary(data.strategySummary || null);
      setPillarMix(data.pillarMix || []);
      setGeneratedIdeas(data.ideas);
      await logAuditEvent(
        business.id,
        user,
        'GENERATE_CONTENT_STRATEGY',
        'contentIdea',
        '',
        `Generated ${horizon} strategy with ${data.ideas.length} ideas`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate strategy');
    } finally {
      setGenerating(false);
    }
  };

  const handleRegenerateIdea = async (idx: number) => {
    const target = generatedIdeas[idx];
    if (!target) return;
    setRegeneratingIdx(idx);
    setError(null);
    try {
      const resp = await authFetch('/api/ai/regenerate-idea', {
        method: 'POST',
        body: JSON.stringify({
          businessId: business.id,
          businessName,
          category,
          brandTone,
          previousIdea: target,
        }),
      });
      const fresh = (await resp.json()) as GeneratedIdea & { error?: string };
      if (!resp.ok || !fresh.title) {
        throw new Error(fresh.error || 'Failed to regenerate idea');
      }
      setGeneratedIdeas((prev) =>
        prev.map((item, i) => (i === idx ? { ...fresh, dayOffset: item.dayOffset } : item)),
      );
      setSavedIndexes((prev) => {
        const next = new Set(prev);
        next.delete(idx);
        return next;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to regenerate idea');
    } finally {
      setRegeneratingIdx(null);
    }
  };

  const handleSaveToCalendar = async (idea: GeneratedIdea, idx: number) => {
    setSavingIdx(idx);
    try {
      const d = new Date();
      d.setDate(d.getDate() + (idea.dayOffset ?? idx + 1));
      const scheduledDate = d.toISOString().slice(0, 10);

      await saveContentIdea(business.id, {
        title: idea.title,
        objective: idea.objective,
        targetAudience: idea.targetAudience,
        hook: idea.hook,
        caption: idea.caption,
        cta: idea.cta,
        hashtags: idea.hashtags,
        platform: (idea.platform in PLATFORM_META ? idea.platform : 'instagram') as SocialPlatform,
        format: idea.format,
        contentPillar: idea.contentPillar,
        creativeDirection: idea.creativeDirection,
        bestTimeToTest: idea.bestTimeToTest,
        scheduledDate,
        status: 'scheduled',
        ownerId: user.uid,
      });

      setSavedIndexes((prev) => new Set(prev).add(idx));
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save to calendar');
    } finally {
      setSavingIdx(null);
    }
  };

  const handleCopy = (id: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    window.setTimeout(() => setCopiedId(null), 1800);
  };

  const handleStatusChange = async (ideaId: string, status: ContentIdea['status']) => {
    await updateContentIdea(business.id, ideaId, { status });
    await onRefresh();
  };

  const handleDateChange = async (ideaId: string, scheduledDate: string) => {
    await updateContentIdea(business.id, ideaId, { scheduledDate });
    await onRefresh();
  };

  const handleDeleteSaved = async (ideaId: string) => {
    await deleteContentIdea(business.id, ideaId);
    await onRefresh();
  };

  return (
    <div className="space-y-8">
      {/* Header & Tabs */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
            Content Studio & Strategy Generator
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Generate 7-day or 30-day multi-platform calendars with hooks, captions, CTAs, creative
            direction, and one-click regeneration
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg self-start">
          <button
            type="button"
            onClick={() => setActiveTab('generator')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              activeTab === 'generator'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            AI Strategy Generator
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('calendar')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              activeTab === 'calendar'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Saved Calendar ({savedIdeas.length})
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {activeTab === 'generator' ? (
        <div className="space-y-8">
          {/* Strategy Brief Form */}
          <form
            onSubmit={handleGenerateStrategy}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5"
          >
            <div className="grid md:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Business Name
                </label>
                <input
                  type="text"
                  required
                  value={businessName}
                  onChange={(e) => setBusinessName(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Business Category
                </label>
                <input
                  type="text"
                  required
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Business Location
                </label>
                <input
                  type="text"
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="City, Country or Global"
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="grid md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Products or Services
                </label>
                <input
                  type="text"
                  required
                  value={productsOrServices}
                  onChange={(e) => setProductsOrServices(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Target Audience
                </label>
                <input
                  type="text"
                  required
                  value={targetAudience}
                  onChange={(e) => setTargetAudience(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="grid md:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Marketing Objective
                </label>
                <input
                  type="text"
                  required
                  value={marketingObjective}
                  onChange={(e) => setMarketingObjective(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Brand Tone
                </label>
                <input
                  type="text"
                  required
                  value={brandTone}
                  onChange={(e) => setBrandTone(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Content Frequency
                </label>
                <select
                  value={contentFrequency}
                  onChange={(e) => setContentFrequency(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                >
                  <option>3 posts per week</option>
                  <option>4–5 posts per week</option>
                  <option>Daily posting (7/week)</option>
                  <option>2 high-production pieces/week</option>
                </select>
              </div>
            </div>

            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pt-2 border-t border-slate-100 dark:border-slate-800">
              <div>
                <p className="text-xs font-medium text-slate-700 dark:text-slate-300 mb-2">
                  Preferred Platforms
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {ALL_PLATFORMS.map((p) => {
                    const selected = platforms.includes(p);
                    return (
                      <button
                        key={p}
                        type="button"
                        onClick={() => togglePlatform(p)}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                          selected
                            ? 'bg-violet-600 border-violet-600 text-white'
                            : 'bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        <PlatformIcon platform={p} className="w-3.5 h-3.5" />
                        {PLATFORM_META[p].name}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setHorizon('7d')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md ${
                      horizon === '7d'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    7-Day Plan
                  </button>
                  <button
                    type="button"
                    onClick={() => setHorizon('30d')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md ${
                      horizon === '30d'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    30-Day Plan
                  </button>
                </div>

                <button
                  type="submit"
                  disabled={generating}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-700 rounded-lg transition-colors whitespace-nowrap disabled:opacity-60"
                >
                  {generating ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Sparkles className="w-4 h-4" />
                  )}
                  {generating ? 'Building Calendar...' : 'Generate Content Strategy'}
                </button>
              </div>
            </div>
          </form>

          {/* Generated Strategy Summary & Pillar Mix */}
          {strategySummary && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Strategic Blueprint
                </h3>
                <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                  {strategySummary}
                </p>
              </div>
              {pillarMix.length > 0 && (
                <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-4 border-t border-slate-100 dark:border-slate-800">
                  {pillarMix.map((p, i) => (
                    <div key={i}>
                      <div className="flex items-baseline justify-between text-xs">
                        <span className="font-semibold text-slate-900 dark:text-slate-100">
                          {p.pillar}
                        </span>
                        <span className="font-mono tabular-nums text-violet-600 dark:text-violet-400 font-semibold">
                          {p.percentage}%
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                        {p.rationale}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Generated Ideas Cards */}
          {generatedIdeas.length > 0 && (
            <div className="grid lg:grid-cols-2 gap-5">
              {generatedIdeas.map((idea, idx) => {
                const isSaved = savedIndexes.has(idx);
                const validPlat = (idea.platform in PLATFORM_META ? idea.platform : 'instagram') as SocialPlatform;
                return (
                  <div
                    key={idx}
                    className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col justify-between"
                  >
                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                        <div className="flex items-center gap-1.5">
                          <PlatformIcon platform={validPlat} className="w-3.5 h-3.5" />
                          <span className="font-medium text-slate-700 dark:text-slate-300">
                            {PLATFORM_META[validPlat].name}
                          </span>
                          <span>·</span>
                          <span>{idea.format}</span>
                          <span>·</span>
                          <span>{idea.contentPillar}</span>
                        </div>
                        <span className="font-mono">Day {idea.dayOffset ?? idx + 1}</span>
                      </div>

                      <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {idea.title}
                      </h4>

                      <div className="text-xs space-y-2 text-slate-600 dark:text-slate-300 leading-relaxed">
                        <p>
                          <strong className="text-slate-800 dark:text-slate-100">Hook:</strong>{' '}
                          {idea.hook}
                        </p>
                        <p>
                          <strong className="text-slate-800 dark:text-slate-100">Caption:</strong>{' '}
                          {idea.caption}
                        </p>
                        <p>
                          <strong className="text-slate-800 dark:text-slate-100">CTA:</strong>{' '}
                          {idea.cta}
                        </p>
                        <p>
                          <strong className="text-slate-800 dark:text-slate-100">
                            Creative Direction:
                          </strong>{' '}
                          {idea.creativeDirection}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          Objective: {idea.objective} · Audience: {idea.targetAudience} · Best time
                          to test: {idea.bestTimeToTest}
                        </p>
                        <p className="text-[11px] font-mono text-violet-700 dark:text-violet-400">
                          {idea.hashtags.map((h) => (h.startsWith('#') ? h : `#${h}`)).join(' ')}
                        </p>
                      </div>
                    </div>

                    <div className="mt-5 pt-4 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleRegenerateIdea(idx)}
                          disabled={regeneratingIdx === idx}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg transition-colors"
                        >
                          <RefreshCw
                            className={`w-3.5 h-3.5 ${regeneratingIdx === idx ? 'animate-spin' : ''}`}
                          />
                          Regenerate
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            handleCopy(
                              `gen_${idx}`,
                              `${idea.hook}\n\n${idea.caption}\n\n${idea.cta}\n\n${idea.hashtags.join(' ')}`,
                            )
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
                        >
                          {copiedId === `gen_${idx}` ? (
                            <Check className="w-3.5 h-3.5 text-emerald-500" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          Copy
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleSaveToCalendar(idea, idx)}
                        disabled={savingIdx === idx || isSaved}
                        className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
                          isSaved
                            ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-900'
                            : 'bg-violet-600 hover:bg-violet-700 text-white'
                        }`}
                      >
                        {isSaved ? (
                          <Check className="w-3.5 h-3.5" />
                        ) : (
                          <BookmarkPlus className="w-3.5 h-3.5" />
                        )}
                        {isSaved
                          ? 'Saved to Calendar'
                          : savingIdx === idx
                            ? 'Saving...'
                            : 'Save to Calendar'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        /* Saved Content Calendar Tab */
        <div className="space-y-4">
          {savedIdeas.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center">
              <Calendar className="w-6 h-6 text-slate-400 mx-auto mb-2" />
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Your content calendar is empty
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Generate a 7-day or 30-day strategy and save your favorite concepts here to manage
                publishing dates and statuses.
              </p>
            </div>
          ) : (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-950/40">
                      <th className="py-3 px-5">Scheduled Date</th>
                      <th className="py-3 px-5">Platform & Format</th>
                      <th className="py-3 px-5">Concept & Hook</th>
                      <th className="py-3 px-5">Status</th>
                      <th className="py-3 px-5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                    {savedIdeas.map((item) => (
                      <tr key={item.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/30">
                        <td className="py-3.5 px-5 align-top">
                          <input
                            type="date"
                            value={item.scheduledDate || ''}
                            onChange={(e) => handleDateChange(item.id, e.target.value)}
                            className="px-2 py-1 text-xs font-mono rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                          />
                        </td>
                        <td className="py-3.5 px-5 align-top whitespace-nowrap">
                          <div className="flex items-center gap-1.5 font-medium text-slate-800 dark:text-slate-200">
                            <PlatformIcon platform={item.platform} className="w-3.5 h-3.5" />
                            <span>{PLATFORM_META[item.platform].name}</span>
                          </div>
                          <span className="text-[11px] text-slate-500">
                            {item.format} · {item.contentPillar || 'Core'}
                          </span>
                        </td>
                        <td className="py-3.5 px-5 align-top max-w-md">
                          <p className="font-semibold text-slate-900 dark:text-slate-100">
                            {item.title}
                          </p>
                          <p className="mt-1 text-slate-600 dark:text-slate-400 line-clamp-2">
                            {item.hook}
                          </p>
                        </td>
                        <td className="py-3.5 px-5 align-top">
                          <select
                            value={item.status}
                            onChange={(e) =>
                              handleStatusChange(item.id, e.target.value as ContentIdea['status'])
                            }
                            className="px-2.5 py-1 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200"
                          >
                            <option value="draft">Draft</option>
                            <option value="scheduled">Scheduled</option>
                            <option value="published">Published</option>
                          </select>
                        </td>
                        <td className="py-3.5 px-5 align-top text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => handleCopy(item.id, `${item.hook}\n\n${item.caption}`)}
                            className="p-1.5 text-slate-500 hover:text-violet-600"
                            title="Copy caption"
                          >
                            {copiedId === item.id ? (
                              <Check className="w-3.5 h-3.5 text-emerald-500" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteSaved(item.id)}
                            className="p-1.5 text-slate-400 hover:text-red-500 ml-1"
                            title="Remove from calendar"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

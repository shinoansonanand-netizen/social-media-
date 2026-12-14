import React, { useState } from 'react';
import { Check, Copy, Hash, Loader2, Search, Sparkles } from 'lucide-react';
import { authFetch } from '../lib/firebase';
import { PLATFORM_META } from '../types';
import type { Business, HashtagResearchResult, SocialPlatform } from '../types';

const PLATFORMS: Array<{ id: string; label: string }> = [
  { id: 'multi-platform', label: 'Multi-platform' },
  { id: 'instagram', label: PLATFORM_META.instagram.name },
  { id: 'tiktok', label: PLATFORM_META.tiktok.name },
  { id: 'youtube', label: PLATFORM_META.youtube.name },
  { id: 'linkedin', label: PLATFORM_META.linkedin.name },
  { id: 'facebook', label: PLATFORM_META.facebook.name },
  { id: 'x', label: PLATFORM_META.x.name },
];

interface HashtagResearchViewProps {
  business: Business;
}

export function HashtagResearchView({ business }: HashtagResearchViewProps) {
  const [niche, setNiche] = useState(business.category || '');
  const [topic, setTopic] = useState('');
  const [product, setProduct] = useState(business.name || '');
  const [targetKeyword, setTargetKeyword] = useState('');
  const [location, setLocation] = useState(business.location || '');
  const [platform, setPlatform] = useState<string>('instagram');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<HashtagResearchResult | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const handleCopy = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // Clipboard blocked in restricted iframe contexts
    }
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!niche.trim() || !topic.trim() || !product.trim() || !targetKeyword.trim()) {
      setError('Please fill in niche, content topic, product/service, and target keyword.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const resp = await authFetch('/api/ai/hashtag-research', {
        method: 'POST',
        body: JSON.stringify({
          businessId: business.id,
          niche: niche.trim(),
          topic: topic.trim(),
          product: product.trim(),
          targetKeyword: targetKeyword.trim(),
          location: location.trim() || undefined,
          platform:
            platform === 'multi-platform'
              ? 'Multi-platform'
              : PLATFORM_META[platform as SocialPlatform]?.name || platform,
        }),
      });
      const data = (await resp.json()) as HashtagResearchResult & { error?: string };
      if (!resp.ok) {
        throw new Error(data.error || 'Failed to run hashtag & keyword research');
      }
      setResult(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to complete research');
    } finally {
      setLoading(false);
    }
  };

  const renderHashtagGroup = (
    title: string,
    subtitle: string,
    items: Array<{ tag: string; intent: string; relevance: 'High' | 'Medium' }>,
    copyId: string,
  ) => {
    const formattedAll = items
      .map((i) => (i.tag.startsWith('#') ? i.tag : `#${i.tag}`))
      .join(' ');

    return (
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col">
        <div className="flex items-start justify-between gap-3 mb-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{title}</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{subtitle}</p>
          </div>
          {items.length > 0 && (
            <button
              type="button"
              onClick={() => handleCopy(formattedAll, copyId)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              {copiedKey === copyId ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  Copy Set
                </>
              )}
            </button>
          )}
        </div>

        {items.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">No items generated for this group.</p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {items.map((item, idx) => {
              const tagText = item.tag.startsWith('#') ? item.tag : `#${item.tag}`;
              const rowKey = `${copyId}-${idx}`;
              return (
                <div
                  key={rowKey}
                  className="py-2.5 flex items-start justify-between gap-3 text-xs"
                >
                  <div className="min-w-0">
                    <button
                      type="button"
                      onClick={() => handleCopy(tagText, rowKey)}
                      className="font-mono font-semibold text-violet-700 dark:text-violet-400 hover:underline text-left"
                    >
                      {tagText}
                    </button>
                    <p className="text-slate-600 dark:text-slate-400 mt-0.5 leading-relaxed">
                      {item.intent}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      className={`text-[11px] font-semibold ${
                        item.relevance === 'High'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {item.relevance}
                    </span>
                    {copiedKey === rowKey && <Check className="w-3.5 h-3.5 text-emerald-600" />}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    );
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Hashtag & Social SEO Research
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Discover structured hashtags, niche tags, location tags, and search-friendly caption keywords for {business.name}.
          </p>
        </div>
      </div>

      {/* Research Input Form */}
      <form
        onSubmit={handleGenerate}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5"
      >
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Business Niche / Category
            </label>
            <input
              type="text"
              required
              value={niche}
              onChange={(e) => setNiche(e.target.value)}
              placeholder="e.g., Specialty Coffee & Artisanal Bakery"
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-violet-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Content Topic / Campaign Angle
            </label>
            <input
              type="text"
              required
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="e.g., Behind-the-scenes sourdough fermentation"
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-violet-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Product or Service
            </label>
            <input
              type="text"
              required
              value={product}
              onChange={(e) => setProduct(e.target.value)}
              placeholder="e.g., Weekend Brunch Tasting Menu"
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-violet-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Primary Target Keyword
            </label>
            <input
              type="text"
              required
              value={targetKeyword}
              onChange={(e) => setTargetKeyword(e.target.value)}
              placeholder="e.g., wood-fired dining austin"
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-violet-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Location (optional)
            </label>
            <input
              type="text"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="e.g., Austin, TX"
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-violet-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Primary Platform
            </label>
            <select
              value={platform}
              onChange={(e) => setPlatform(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-violet-500"
            >
              {PLATFORMS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            AI Suggestions only — SocialPulse AI does not fabricate real-time platform search volumes or hashtag post counts.
          </p>
          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-violet-600 hover:bg-violet-700 rounded-lg transition-colors disabled:opacity-60 whitespace-nowrap"
          >
            {loading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Researching...
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" />
                Generate Hashtags & Keywords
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

      {/* Results */}
      {!result ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center">
          <Hash className="w-8 h-8 text-slate-400 mx-auto mb-3" />
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            No hashtag research generated yet
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto mt-1.5 leading-relaxed">
            Enter a content topic and target keyword above to generate categorized hashtags, niche discovery tags, location tags, and social SEO caption phrases.
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {/* Honest AI Disclaimer */}
          <div className="bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 text-xs text-slate-700 dark:text-slate-300 flex items-start justify-between gap-4">
            <div>
              <span className="font-semibold text-slate-900 dark:text-slate-100">
                AI Suggestion Notice:{' '}
              </span>
              {result.sourceDisclaimer ||
                'These hashtags and keywords are AI-generated strategic suggestions based on your brief, not live search-volume telemetry.'}
            </div>
            <button
              type="button"
              onClick={() => {
                const allTags = [
                  ...result.relevantHashtags,
                  ...result.nicheHashtags,
                  ...result.locationHashtags,
                ]
                  .map((t) => (t.tag.startsWith('#') ? t.tag : `#${t.tag}`))
                  .join(' ');
                handleCopy(allTags, 'copy-all-tags');
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-violet-700 dark:text-violet-300 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
            >
              {copiedKey === 'copy-all-tags' ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                  All Tags Copied
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  Copy All Hashtags
                </>
              )}
            </button>
          </div>

          {/* 3 Hashtag Buckets */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {renderHashtagGroup(
              'Relevant Broad Hashtags',
              'High-fit discovery tags for category visibility',
              result.relevantHashtags || [],
              'relevant',
            )}
            {renderHashtagGroup(
              'Niche-Specific Hashtags',
              'Lower-noise community tags with stronger intent',
              result.nicheHashtags || [],
              'niche',
            )}
            {renderHashtagGroup(
              'Location-Based Hashtags',
              'Regional and local discovery tags',
              result.locationHashtags || [],
              'location',
            )}
          </div>

          {/* Keywords & Search-Friendly Phrases */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
              <div className="flex items-center gap-2 mb-3">
                <Search className="w-4 h-4 text-violet-600 dark:text-violet-400" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Industry Keywords
                </h3>
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {(result.industryKeywords || []).map((k, idx) => (
                  <div key={idx} className="py-2.5 text-xs">
                    <button
                      type="button"
                      onClick={() => handleCopy(k.keyword, `ind-${idx}`)}
                      className="font-semibold text-slate-900 dark:text-slate-100 hover:text-violet-600 dark:hover:text-violet-400"
                    >
                      {k.keyword}
                    </button>
                    <p className="text-slate-500 dark:text-slate-400 mt-0.5">{k.intent}</p>
                  </div>
                ))}
              </div>
            </section>

            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
              <div className="flex items-center gap-2 mb-3">
                <Search className="w-4 h-4 text-violet-600 dark:text-violet-400" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Content Keywords
                </h3>
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {(result.contentKeywords || []).map((k, idx) => (
                  <div key={idx} className="py-2.5 text-xs">
                    <button
                      type="button"
                      onClick={() => handleCopy(k.keyword, `cnt-${idx}`)}
                      className="font-semibold text-slate-900 dark:text-slate-100 hover:text-violet-600 dark:hover:text-violet-400"
                    >
                      {k.keyword}
                    </button>
                    <p className="text-slate-500 dark:text-slate-400 mt-0.5">{k.intent}</p>
                  </div>
                ))}
              </div>
            </section>

            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
              <div className="flex items-center gap-2 mb-3">
                <Sparkles className="w-4 h-4 text-violet-600 dark:text-violet-400" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Search-Friendly Phrases
                </h3>
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {(result.searchFriendlyPhrases || []).map((p, idx) => (
                  <div key={idx} className="py-2.5 text-xs">
                    <button
                      type="button"
                      onClick={() => handleCopy(p.phrase, `phr-${idx}`)}
                      className="font-semibold text-slate-900 dark:text-slate-100 hover:text-violet-600 dark:hover:text-violet-400 text-left"
                    >
                      “{p.phrase}”
                    </button>
                    <p className="text-slate-500 dark:text-slate-400 mt-0.5">{p.suggestedUse}</p>
                  </div>
                ))}
              </div>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}

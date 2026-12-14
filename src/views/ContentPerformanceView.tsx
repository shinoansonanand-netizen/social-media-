import React, { useMemo, useState } from 'react';
import {
  Image as ImageIcon,
  Loader2,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import { authFetch } from '../lib/firebase';
import {
  createSocialPost,
  deleteSocialPost,
  logAuditEvent,
  savePostAIAnalysis,
} from '../lib/firestoreService';
import { formatNumber } from '../lib/analyticsUtils';
import { DATA_SOURCE_LABELS, PLATFORM_META } from '../types';
import type { Business, PostAIAnalysis, SocialAccount, SocialPlatform, SocialPost } from '../types';
import { PlatformIcon } from '../components/PlatformIcon';

interface ContentPerformanceViewProps {
  user: User;
  business: Business;
  accounts: SocialAccount[];
  posts: SocialPost[];
  onRefresh: () => Promise<void>;
}

export function ContentPerformanceView({
  user,
  business,
  accounts,
  posts,
  onRefresh,
}: ContentPerformanceViewProps) {
  const [search, setSearch] = useState('');
  const [platformFilter, setPlatformFilter] = useState<'all' | SocialPlatform>('all');
  const [selectedPost, setSelectedPost] = useState<SocialPost | null>(null);
  const [analyzingId, setAnalyzingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Add Manual Post Modal
  const [addOpen, setAddOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [caption, setCaption] = useState('');
  const [platform, setPlatform] = useState<SocialPlatform>('instagram');
  const [format, setFormat] = useState('Reel');
  const [views, setViews] = useState('');
  const [reach, setReach] = useState('');
  const [likes, setLikes] = useState('');
  const [comments, setComments] = useState('');
  const [shares, setShares] = useState('');
  const [saves, setSaves] = useState('');
  const [savingPost, setSavingPost] = useState(false);

  const rankedPosts = useMemo(() => {
    const sorted = [...posts].sort((a, b) => b.engagementRate - a.engagementRate);
    return sorted.map((p, idx) => ({ ...p, rank: idx + 1 }));
  }, [posts]);

  const top5 = rankedPosts.slice(0, 5);
  const bottom5 = rankedPosts.length > 5 ? [...rankedPosts].reverse().slice(0, 5) : [...rankedPosts].reverse();

  const filteredPosts = useMemo(() => {
    return rankedPosts.filter((p) => {
      if (platformFilter !== 'all' && p.platform !== platformFilter) return false;
      if (
        search.trim() &&
        !p.title.toLowerCase().includes(search.toLowerCase()) &&
        !p.caption.toLowerCase().includes(search.toLowerCase())
      ) {
        return false;
      }
      return true;
    });
  }, [rankedPosts, platformFilter, search]);

  const avgEngagementRate = useMemo(() => {
    if (posts.length === 0) return 0;
    return Number(
      (posts.reduce((acc, p) => acc + p.engagementRate, 0) / posts.length).toFixed(2),
    );
  }, [posts]);

  const handleAnalyzeWithAI = async (post: SocialPost) => {
    setAnalyzingId(post.id);
    setError(null);
    setSelectedPost(post);
    try {
      const resp = await authFetch('/api/ai/analyze-post', {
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
          post: {
            platform: post.platform,
            format: post.format,
            title: post.title,
            caption: post.caption,
            publishedAt: post.publishedAt,
            views: post.views,
            reach: post.reach,
            impressions: post.impressions,
            likes: post.likes,
            comments: post.comments,
            shares: post.shares,
            saves: post.saves,
            engagementRate: post.engagementRate,
            dataSource: DATA_SOURCE_LABELS[post.dataSource],
          },
          accountBenchmark: {
            avgEngagementRate,
            totalTrackedPosts: posts.length,
          },
        }),
      });
      const data = (await resp.json()) as Omit<PostAIAnalysis, 'analyzedAt'> & { error?: string };
      if (!resp.ok) throw new Error(data.error || 'AI post analysis failed');

      const fullAnalysis: PostAIAnalysis = {
        ...data,
        analyzedAt: new Date().toISOString(),
      };
      await savePostAIAnalysis(business.id, post.id, fullAnalysis);
      setSelectedPost({ ...post, aiAnalysis: fullAnalysis });
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to analyze post');
    } finally {
      setAnalyzingId(null);
    }
  };

  const handleAddPost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setSavingPost(true);
    try {
      const v = Math.max(0, Number(views) || 0);
      const r = Math.max(0, Number(reach) || v);
      const l = Math.max(0, Number(likes) || 0);
      const c = Math.max(0, Number(comments) || 0);
      const sh = Math.max(0, Number(shares) || 0);
      const sv = Math.max(0, Number(saves) || 0);
      const totalEng = l + c + sh + sv;
      const denom = Math.max(1, r || v);
      const er = Number(((totalEng / denom) * 100).toFixed(2));
      const matchingAccount = accounts.find((a) => a.platform === platform);

      await createSocialPost(business.id, {
        accountId: matchingAccount?.id || `manual_${platform}`,
        platform,
        title: title.trim(),
        caption: caption.trim(),
        format,
        publishedAt: new Date().toISOString().slice(0, 10),
        dataSource: 'manual_entry',
        views: v,
        reach: r,
        impressions: Math.max(r, v),
        likes: l,
        comments: c,
        shares: sh,
        saves: sv,
        engagementRate: er,
        ownerId: user.uid,
      });

      await logAuditEvent(business.id, user, 'LOG_SOCIAL_POST', 'post', '', `Logged post "${title.trim()}"`);
      setAddOpen(false);
      setTitle('');
      setCaption('');
      setViews('');
      setReach('');
      setLikes('');
      setComments('');
      setShares('');
      setSaves('');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save post');
    } finally {
      setSavingPost(false);
    }
  };

  const handleDeletePost = async (postId: string) => {
    await deleteSocialPost(business.id, postId);
    if (selectedPost?.id === postId) setSelectedPost(null);
    await onRefresh();
  };

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
            Content Performance Analyzer
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Rank posts by engagement rate, compare top 5 vs bottom 5, and diagnose hooks, captions,
            and CTAs with Gemini AI
          </p>
        </div>
        <button
          type="button"
          onClick={() => setAddOpen(true)}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-700 rounded-lg transition-colors whitespace-nowrap"
        >
          <Plus className="w-3.5 h-3.5" />
          Log Post Metrics
        </button>
      </div>

      {error && (
        <div className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Top 5 vs Bottom 5 Comparison */}
      {posts.length > 0 && (
        <div className="grid lg:grid-cols-2 gap-6">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
            <h3 className="text-sm font-semibold text-emerald-700 dark:text-emerald-400 mb-3">
              Top {top5.length} Performing Posts
            </h3>
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {top5.map((p) => (
                <div key={p.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <button
                      type="button"
                      onClick={() => setSelectedPost(p)}
                      className="font-medium text-slate-900 dark:text-slate-100 hover:text-violet-600 dark:hover:text-violet-400 text-left truncate block max-w-full"
                    >
                      #{p.rank} {p.title}
                    </button>
                    <p className="text-[11px] text-slate-500">
                      {PLATFORM_META[p.platform].name} · {p.format} · {formatNumber(p.reach)} reach
                    </p>
                  </div>
                  <span className="font-mono tabular-nums font-semibold text-emerald-600 dark:text-emerald-400 shrink-0">
                    {p.engagementRate}%
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
            <h3 className="text-sm font-semibold text-amber-700 dark:text-amber-400 mb-3">
              Bottom {bottom5.length} Performing Posts
            </h3>
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {bottom5.map((p) => (
                <div key={p.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <button
                      type="button"
                      onClick={() => setSelectedPost(p)}
                      className="font-medium text-slate-900 dark:text-slate-100 hover:text-violet-600 dark:hover:text-violet-400 text-left truncate block max-w-full"
                    >
                      #{p.rank} {p.title}
                    </button>
                    <p className="text-[11px] text-slate-500">
                      {PLATFORM_META[p.platform].name} · {p.format} · {formatNumber(p.reach)} reach
                    </p>
                  </div>
                  <span className="font-mono tabular-nums font-semibold text-amber-600 dark:text-amber-400 shrink-0">
                    {p.engagementRate}%
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Search & Platform Filter Bar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search posts by title or caption..."
            className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-violet-500"
          />
        </div>
        <select
          value={platformFilter}
          onChange={(e) => setPlatformFilter(e.target.value as 'all' | SocialPlatform)}
          className="px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
        >
          <option value="all">All Platforms</option>
          {(Object.keys(PLATFORM_META) as SocialPlatform[]).map((p) => (
            <option key={p} value={p}>
              {PLATFORM_META[p].name}
            </option>
          ))}
        </select>
      </div>

      {/* Main Content Split: Posts List + Selected AI Analysis Drawer/Panel */}
      {filteredPosts.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center">
          <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            No posts available yet
          </p>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            Log post metrics manually, connect a social account, or enable Demo Mode to analyze post
            hooks and formats with Gemini AI.
          </p>
        </div>
      ) : (
        <div className="grid xl:grid-cols-12 gap-6 items-start">
          <div className={`${selectedPost ? 'xl:col-span-7' : 'xl:col-span-12'} space-y-3`}>
            {filteredPosts.map((post) => (
              <div
                key={post.id}
                className={`bg-white dark:bg-slate-900 border rounded-xl p-4 transition-colors ${
                  selectedPost?.id === post.id
                    ? 'border-violet-500 dark:border-violet-500'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                <div className="flex flex-col sm:flex-row gap-4">
                  {/* Post Thumbnail or Clean Fallback */}
                  <div className="w-full sm:w-32 h-24 rounded-lg overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-800/70 shrink-0 flex items-center justify-center">
                    {post.mediaUrl ? (
                      <img
                        src={post.mediaUrl}
                        alt={post.title}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="flex flex-col items-center gap-1 text-slate-400 text-[10px]">
                        <ImageIcon className="w-5 h-5" />
                        <span>{post.format}</span>
                      </div>
                    )}
                  </div>

                  {/* Content & Metrics */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                          <PlatformIcon platform={post.platform} className="w-3.5 h-3.5 shrink-0" />
                          <span>{PLATFORM_META[post.platform].name}</span>
                          <span>·</span>
                          <span>{post.format}</span>
                          <span>·</span>
                          <span className="font-mono">{post.publishedAt}</span>
                          <span>·</span>
                          <span>{DATA_SOURCE_LABELS[post.dataSource]}</span>
                        </div>
                        <h4 className="mt-1 text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                          #{post.rank} {post.title}
                        </h4>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDeletePost(post.id)}
                        aria-label="Delete post"
                        className="p-1 text-slate-400 hover:text-red-500 shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 line-clamp-2">
                      {post.caption}
                    </p>

                    <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
                        <span>Views {formatNumber(post.views)}</span>
                        <span>Reach {formatNumber(post.reach)}</span>
                        <span>Likes {formatNumber(post.likes)}</span>
                        <span>Comments {formatNumber(post.comments)}</span>
                        <span>Shares {formatNumber(post.shares)}</span>
                        <span>Saves {formatNumber(post.saves)}</span>
                        <span className="font-semibold text-violet-700 dark:text-violet-400">
                          ER {post.engagementRate}%
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleAnalyzeWithAI(post)}
                        disabled={analyzingId === post.id}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-700 rounded-lg transition-colors whitespace-nowrap disabled:opacity-60"
                      >
                        {analyzingId === post.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Sparkles className="w-3.5 h-3.5" />
                        )}
                        {analyzingId === post.id
                          ? 'Analyzing...'
                          : post.aiAnalysis
                            ? 'Re-Analyze with AI'
                            : 'Analyze with AI'}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>

          {/* Selected Post AI Diagnosis Panel */}
          {selectedPost && (
            <div className="xl:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 sticky top-20">
              <div className="flex items-start justify-between gap-2 pb-4 border-b border-slate-200 dark:border-slate-800">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-violet-600 dark:text-violet-400">
                    Gemini Post Performance Audit
                  </p>
                  <h3 className="mt-0.5 text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {selectedPost.title}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedPost(null)}
                  className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {analyzingId === selectedPost.id ? (
                <div className="py-12 flex flex-col items-center justify-center gap-2 text-xs text-slate-500">
                  <Loader2 className="w-5 h-5 animate-spin text-violet-600" />
                  Evaluating hook, caption, format, and CTA against your {avgEngagementRate}%
                  account benchmark...
                </div>
              ) : selectedPost.aiAnalysis ? (
                <div className="mt-4 space-y-4 text-xs leading-relaxed">
                  <div>
                    <p className="font-semibold text-slate-900 dark:text-slate-100 mb-1">
                      Performance Verdict
                    </p>
                    <p className="text-slate-600 dark:text-slate-300">
                      {selectedPost.aiAnalysis.verdict}
                    </p>
                  </div>
                  <div className="grid gap-3 pt-3 border-t border-slate-100 dark:border-slate-800">
                    <div>
                      <span className="font-semibold text-slate-800 dark:text-slate-200">
                        Hook Effectiveness:{' '}
                      </span>
                      <span className="text-slate-600 dark:text-slate-300">
                        {selectedPost.aiAnalysis.hookAssessment}
                      </span>
                    </div>
                    <div>
                      <span className="font-semibold text-slate-800 dark:text-slate-200">
                        Caption Engagement:{' '}
                      </span>
                      <span className="text-slate-600 dark:text-slate-300">
                        {selectedPost.aiAnalysis.captionAssessment}
                      </span>
                    </div>
                    <div>
                      <span className="font-semibold text-slate-800 dark:text-slate-200">
                        Creative Format Fit:{' '}
                      </span>
                      <span className="text-slate-600 dark:text-slate-300">
                        {selectedPost.aiAnalysis.formatAssessment}
                      </span>
                    </div>
                    <div>
                      <span className="font-semibold text-slate-800 dark:text-slate-200">
                        CTA Strength:{' '}
                      </span>
                      <span className="text-slate-600 dark:text-slate-300">
                        {selectedPost.aiAnalysis.ctaAssessment}
                      </span>
                    </div>
                  </div>
                  <div className="pt-3 border-t border-slate-100 dark:border-slate-800">
                    <p className="font-semibold text-slate-900 dark:text-slate-100 mb-2">
                      How to Improve Future Posts
                    </p>
                    <ul className="space-y-1.5 text-slate-600 dark:text-slate-300">
                      {selectedPost.aiAnalysis.improvements.map((imp, idx) => (
                        <li key={idx}>• {imp}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              ) : (
                <div className="py-8 text-center">
                  <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
                    Run Gemini AI to evaluate why this post reached {selectedPost.engagementRate}%
                    engagement rate compared to your {avgEngagementRate}% average.
                  </p>
                  <button
                    type="button"
                    onClick={() => handleAnalyzeWithAI(selectedPost)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-700 rounded-lg"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    Analyze with AI
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Log Post Modal */}
      {addOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Log Individual Post Metrics
              </h3>
              <button
                type="button"
                onClick={() => setAddOpen(false)}
                className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white"
              >
                Close
              </button>
            </div>
            <form onSubmit={handleAddPost} className="space-y-3.5">
              <div className="grid grid-cols-2 gap-3">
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
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Format
                  </label>
                  <select
                    value={format}
                    onChange={(e) => setFormat(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  >
                    <option>Reel</option>
                    <option>Carousel</option>
                    <option>Short Video</option>
                    <option>Long-Form Video</option>
                    <option>Static Image</option>
                    <option>Text / Thread</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Post Title / Hook Summary
                </label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g., 3 Ways to Reduce Customer Churn"
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Caption & CTA
                </label>
                <textarea
                  rows={3}
                  required
                  value={caption}
                  onChange={(e) => setCaption(e.target.value)}
                  placeholder="Paste the full caption used on the post..."
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="grid grid-cols-3 gap-3">
                {[
                  ['Views', views, setViews],
                  ['Reach', reach, setReach],
                  ['Likes', likes, setLikes],
                  ['Comments', comments, setComments],
                  ['Shares', shares, setShares],
                  ['Saves', saves, setSaves],
                ].map(([label, val, setter]) => (
                  <div key={label as string}>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {label as string}
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={val as string}
                      onChange={(e) => (setter as React.Dispatch<React.SetStateAction<string>>)(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                ))}
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAddOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingPost}
                  className="px-4 py-2 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-700 rounded-lg disabled:opacity-60"
                >
                  {savingPost ? 'Saving...' : 'Save Post'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

import React, { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { User } from 'firebase/auth';
import { formatNumber } from '../lib/analyticsUtils';
import { DATA_SOURCE_LABELS, PLATFORM_META } from '../types';
import type {
  AnalyticsSnapshot,
  Business,
  SocialAccount,
  SocialPlatform,
  SocialPost,
} from '../types';
import { PlatformIcon } from '../components/PlatformIcon';
import { ContentPerformanceView } from './ContentPerformanceView';

type ComparisonMode = 'week' | 'month' | 'quarter';

interface AnalyticsViewProps {
  user?: User;
  business?: Business;
  accounts: SocialAccount[];
  snapshots: AnalyticsSnapshot[];
  posts?: SocialPost[];
  onRefresh?: () => Promise<void>;
}

export function AnalyticsView({
  user,
  business,
  accounts,
  snapshots,
  posts = [],
  onRefresh,
}: AnalyticsViewProps) {
  const [subTab, setSubTab] = useState<'platform' | 'content'>('platform');
  const [selectedPlatform, setSelectedPlatform] = useState<'all' | SocialPlatform>('all');
  const [comparison, setComparison] = useState<ComparisonMode>('week');

  const activeSnapshots = useMemo(() => {
    return selectedPlatform === 'all'
      ? snapshots
      : snapshots.filter((s) => s.platform === selectedPlatform);
  }, [snapshots, selectedPlatform]);

  const periodDelta = useMemo(() => {
    const windowDays = comparison === 'week' ? 7 : comparison === 'month' ? 30 : 90;
    const now = new Date();
    const currentStart = new Date(now);
    currentStart.setDate(now.getDate() - windowDays);
    const prevStart = new Date(currentStart);
    prevStart.setDate(currentStart.getDate() - windowDays);

    const cStr = currentStart.toISOString().slice(0, 10);
    const pStr = prevStart.toISOString().slice(0, 10);

    const cur = activeSnapshots.filter((s) => s.date >= cStr);
    const prev = activeSnapshots.filter((s) => s.date >= pStr && s.date < cStr);

    const sum = (list: AnalyticsSnapshot[], key: keyof AnalyticsSnapshot) =>
      list.reduce((acc, s) => acc + (Number(s[key]) || 0), 0);

    const curReach = sum(cur, 'reach');
    const prevReach = sum(prev, 'reach');
    const curEng = sum(cur, 'engagement');
    const prevEng = sum(prev, 'engagement');
    const curImpr = sum(cur, 'impressions');
    const prevImpr = sum(prev, 'impressions');
    const curClicks = sum(cur, 'websiteClicks');
    const prevClicks = sum(prev, 'websiteClicks');

    const pct = (c: number, p: number) =>
      p > 0 ? `${c >= p ? '+' : ''}${(((c - p) / p) * 100).toFixed(1)}%` : 'No prior baseline';

    return [
      { metric: 'Reach', current: curReach, previous: prevReach, delta: pct(curReach, prevReach) },
      { metric: 'Impressions', current: curImpr, previous: prevImpr, delta: pct(curImpr, prevImpr) },
      { metric: 'Engagement', current: curEng, previous: prevEng, delta: pct(curEng, prevEng) },
      { metric: 'Website Clicks', current: curClicks, previous: prevClicks, delta: pct(curClicks, prevClicks) },
    ];
  }, [activeSnapshots, comparison]);

  const metricLedger = useMemo(() => {
    const total = (key: keyof AnalyticsSnapshot) =>
      activeSnapshots.reduce((acc, s) => acc + (Number(s[key]) || 0), 0);

    const latestFollowers =
      selectedPlatform === 'all'
        ? accounts.reduce((acc, a) => acc + a.followers, 0)
        : accounts.find((a) => a.platform === selectedPlatform)?.followers ?? 0;

    const dataSource =
      selectedPlatform === 'all'
        ? Array.from(new Set(accounts.map((a) => DATA_SOURCE_LABELS[a.dataSource]))).join(', ') || 'None'
        : (() => {
            const acc = accounts.find((a) => a.platform === selectedPlatform);
            return acc ? DATA_SOURCE_LABELS[acc.dataSource] : 'Not Connected';
          })();

    const isYT = selectedPlatform === 'youtube';
    const isIG = selectedPlatform === 'instagram';
    const isX = selectedPlatform === 'x';

    return [
      { name: isYT ? 'Subscribers' : 'Followers', value: formatNumber(latestFollowers), source: dataSource, status: 'Available' },
      { name: 'Total Reach', value: formatNumber(total('reach')), source: dataSource, status: isX ? 'Tier-Restricted on X API' : 'Available' },
      { name: 'Total Impressions', value: formatNumber(total('impressions')), source: dataSource, status: 'Available' },
      { name: 'Likes / Reactions', value: formatNumber(total('likes')), source: dataSource, status: 'Available' },
      { name: 'Comments / Replies', value: formatNumber(total('comments')), source: dataSource, status: 'Available' },
      { name: 'Shares / Reposts', value: formatNumber(total('shares')), source: dataSource, status: 'Available' },
      { name: 'Saves / Bookmarks', value: isIG || selectedPlatform === 'all' ? formatNumber(total('saves')) : '—', source: dataSource, status: isIG || selectedPlatform === 'all' ? 'Available' : 'Unavailable on Platform' },
      { name: 'Video / Reel Views', value: formatNumber(total('videoViews')), source: dataSource, status: 'Available' },
      { name: 'Watch Time (Minutes)', value: isYT || selectedPlatform === 'all' ? formatNumber(total('watchTimeMinutes')) : '—', source: dataSource, status: isYT || selectedPlatform === 'all' ? 'Available' : 'Unavailable via API' },
      { name: 'Profile / Page Visits', value: formatNumber(total('profileVisits')), source: dataSource, status: isX ? 'Unavailable via API' : 'Available' },
      { name: 'Website Clicks', value: formatNumber(total('websiteClicks')), source: dataSource, status: 'Available' },
      { name: 'Story Exit Taps (>24h)', value: '—', source: 'Platform API Policy', status: 'Unavailable via API' },
    ];
  }, [accounts, activeSnapshots, selectedPlatform]);

  const seriesData = useMemo(() => {
    const map = new Map<string, { date: string; reach: number; impressions: number; engagement: number; likes: number; comments: number; shares: number; saves: number }>();
    for (const s of activeSnapshots) {
      const cur = map.get(s.date) || {
        date: s.date,
        reach: 0,
        impressions: 0,
        engagement: 0,
        likes: 0,
        comments: 0,
        shares: 0,
        saves: 0,
      };
      cur.reach += s.reach;
      cur.impressions += s.impressions;
      cur.engagement += s.engagement;
      cur.likes += s.likes;
      cur.comments += s.comments;
      cur.shares += s.shares;
      cur.saves += s.saves;
      map.set(s.date, cur);
    }
    return Array.from(map.values()).sort((a, b) => a.date.localeCompare(b.date));
  }, [activeSnapshots]);

  return (
    <div className="space-y-8">
      {user && business && onRefresh && (
        <div className="inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg">
          <button
            type="button"
            onClick={() => setSubTab('platform')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors ${
              subTab === 'platform'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            Platform Analytics
          </button>
          <button
            type="button"
            onClick={() => setSubTab('content')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors ${
              subTab === 'content'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            Content Performance ({posts.length})
          </button>
        </div>
      )}

      {subTab === 'content' && user && business && onRefresh ? (
        <ContentPerformanceView
          user={user}
          business={business}
          accounts={accounts}
          posts={posts}
          onRefresh={onRefresh}
        />
      ) : (
        <>
          {/* Header & Filters */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div>
              <h2 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
                Advanced Platform Analytics
              </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Period-over-period comparisons and transparent metric availability per social channel
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg">
            {(
              [
                ['week', 'Week vs Prev'],
                ['month', 'Month vs Prev'],
                ['quarter', 'Quarter vs Prev'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setComparison(id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  comparison === id
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Platform Selector Tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        <button
          type="button"
          onClick={() => setSelectedPlatform('all')}
          className={`px-3.5 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
            selectedPlatform === 'all'
              ? 'bg-violet-600 border-violet-600 text-white'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
          }`}
        >
          All Channels ({accounts.length})
        </button>
        {(['instagram', 'facebook', 'youtube', 'linkedin', 'tiktok', 'x'] as SocialPlatform[]).map(
          (p) => {
            const hasAcc = accounts.some((a) => a.platform === p);
            return (
              <button
                key={p}
                type="button"
                onClick={() => setSelectedPlatform(p)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                  selectedPlatform === p
                    ? 'bg-violet-600 border-violet-600 text-white'
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <PlatformIcon platform={p} className="w-3.5 h-3.5" />
                <span>{PLATFORM_META[p].name}</span>
                {!hasAcc && <span className="opacity-50 text-[10px]">(0)</span>}
              </button>
            );
          },
        )}
      </div>

      {/* Period Comparison Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {periodDelta.map((item) => (
          <div
            key={item.metric}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5"
          >
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{item.metric}</p>
            <p className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
              {formatNumber(item.current)}
            </p>
            <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              Prev: {formatNumber(item.previous)} ·{' '}
              <span
                className={
                  item.delta.startsWith('+')
                    ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                    : item.delta.startsWith('-')
                      ? 'text-red-600 dark:text-red-400 font-semibold'
                      : ''
                }
              >
                {item.delta}
              </span>
            </p>
          </div>
        ))}
      </div>

      {/* Charts Grid */}
      <div className="grid lg:grid-cols-2 gap-6">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-1">
            Reach vs Impressions Over Time
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-5">
            {selectedPlatform === 'all' ? 'All active channels' : PLATFORM_META[selectedPlatform].name}
          </p>
          <div className="h-64">
            {seriesData.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={seriesData}>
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
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Line type="monotone" dataKey="reach" name="Reach" stroke="#7C3AED" strokeWidth={2} dot={false} />
                  <Line type="monotone" dataKey="impressions" name="Impressions" stroke="#64748B" strokeWidth={2} dot={false} />
                </LineChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex items-center justify-center text-xs text-slate-400">
                No snapshots recorded for this channel yet.
              </div>
            )}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-1">
            Interaction Composition
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-5">
            Breakdown of likes, comments, shares, and saves
          </p>
          <div className="h-64">
            {seriesData.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={seriesData}>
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
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar dataKey="likes" name="Likes" stackId="a" fill="#7C3AED" />
                  <Bar dataKey="comments" name="Comments" stackId="a" fill="#3B82F6" />
                  <Bar dataKey="shares" name="Shares" stackId="a" fill="#10B981" />
                  <Bar dataKey="saves" name="Saves" stackId="a" fill="#F59E0B" />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex items-center justify-center text-xs text-slate-400">
                No engagement composition data available yet.
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Metric Availability & Provenance Ledger */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Metric Source & Availability Ledger
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Every metric explicitly reports its data source and API availability. Unavailable metrics
            are never fabricated.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-950/40">
                <th className="py-3 px-6">Metric</th>
                <th className="py-3 px-6 text-right">Value</th>
                <th className="py-3 px-6">Data Source</th>
                <th className="py-3 px-6">Availability</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {metricLedger.map((row) => (
                <tr key={row.name} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/30">
                  <td className="py-3 px-6 font-medium text-slate-900 dark:text-slate-100">
                    {row.name}
                  </td>
                  <td className="py-3 px-6 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                    {row.value}
                  </td>
                  <td className="py-3 px-6 text-slate-600 dark:text-slate-400">{row.source}</td>
                  <td className="py-3 px-6">
                    <span
                      className={
                        row.status === 'Available'
                          ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                          : 'text-amber-600 dark:text-amber-400 font-medium'
                      }
                    >
                      {row.status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
        </>
      )}
    </div>
  );
}

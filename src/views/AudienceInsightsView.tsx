import React, { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Loader2, Save, Sparkles } from 'lucide-react';
import type { User } from 'firebase/auth';
import { authFetch } from '../lib/firebase';
import { saveAudienceProfile } from '../lib/firestoreService';
import { DATA_SOURCE_LABELS } from '../types';
import type { AudienceGapAnalysis, AudienceProfile, Business } from '../types';

interface AudienceInsightsViewProps {
  user: User;
  business: Business;
  audienceProfiles: AudienceProfile[];
  onRefresh: () => Promise<void>;
}

export function AudienceInsightsView({
  user,
  business,
  audienceProfiles,
  onRefresh,
}: AudienceInsightsViewProps) {
  const icpProfile = audienceProfiles.find((p) => p.profileType === 'icp');
  const platformProfile = audienceProfiles.find((p) => p.profileType === 'platform_snapshot');

  const [ageRange, setAgeRange] = useState(icpProfile?.ageRange || '25-44');
  const [genderFocus, setGenderFocus] = useState(icpProfile?.genderFocus || 'All genders');
  const [locations, setLocations] = useState((icpProfile?.locations || []).join(', '));
  const [interests, setInterests] = useState((icpProfile?.interests || []).join(', '));
  const [painPoints, setPainPoints] = useState(icpProfile?.painPoints || '');
  const [savingIcp, setSavingIcp] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [gapResult, setGapResult] = useState<AudienceGapAnalysis | null>(
    icpProfile?.aiGapAnalysis || null,
  );
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setAgeRange(icpProfile?.ageRange || '25-44');
    setGenderFocus(icpProfile?.genderFocus || 'All genders');
    setLocations((icpProfile?.locations || []).join(', '));
    setInterests((icpProfile?.interests || []).join(', '));
    setPainPoints(icpProfile?.painPoints || '');
    setGapResult(icpProfile?.aiGapAnalysis || null);
  }, [icpProfile]);

  const handleSaveICP = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingIcp(true);
    setStatusMsg(null);
    setError(null);
    try {
      await saveAudienceProfile(
        business.id,
        {
          profileType: 'icp',
          platform: 'all',
          dataSource: 'manual_entry',
          ageRange: ageRange.trim(),
          genderFocus: genderFocus.trim(),
          locations: locations
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
          interests: interests
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
          painPoints: painPoints.trim(),
          aiGapAnalysis: gapResult || undefined,
          ownerId: user.uid,
        },
        'icp_primary',
      );
      setStatusMsg('Ideal Customer Profile saved.');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save ICP');
    } finally {
      setSavingIcp(false);
    }
  };

  const handleCompareWithAI = async () => {
    setAnalyzing(true);
    setError(null);
    try {
      const icpPayload = {
        ageRange,
        genderFocus,
        locations: locations
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        interests: interests
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        painPoints,
      };
      const resp = await authFetch('/api/ai/audience-gap', {
        method: 'POST',
        body: JSON.stringify({
          businessId: business.id,
          business: {
            id: business.id,
            name: business.name,
            category: business.category,
            location: business.location,
          },
          icp: icpPayload,
          platformAudience: platformProfile
            ? {
                platform: platformProfile.platform,
                dataSource: DATA_SOURCE_LABELS[platformProfile.dataSource],
                demographics: platformProfile.demographicsData,
              }
            : 'No platform demographic API snapshot available yet.',
        }),
      });
      const data = (await resp.json()) as Omit<AudienceGapAnalysis, 'analyzedAt'> & {
        error?: string;
      };
      if (!resp.ok) throw new Error(data.error || 'Audience comparison failed');

      const full: AudienceGapAnalysis = { ...data, analyzedAt: new Date().toISOString() };
      setGapResult(full);
      await saveAudienceProfile(
        business.id,
        {
          profileType: 'icp',
          platform: 'all',
          dataSource: 'manual_entry',
          ...icpPayload,
          aiGapAnalysis: full,
          ownerId: user.uid,
        },
        'icp_primary',
      );
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to run AI audience analysis');
    } finally {
      setAnalyzing(false);
    }
  };

  const demo = platformProfile?.demographicsData;

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
            Audience Insights
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Analyze available platform demographics alongside your Ideal Customer Profile without
            inferring private personal data
          </p>
        </div>

        <button
          type="button"
          onClick={handleCompareWithAI}
          disabled={analyzing}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-700 rounded-lg transition-colors whitespace-nowrap disabled:opacity-60"
        >
          {analyzing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
          {analyzing ? 'Comparing ICP vs Audience...' : 'Compare Audience vs ICP with AI'}
        </button>
      </div>

      {error && (
        <div className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}
      {statusMsg && (
        <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300">
          {statusMsg}
        </div>
      )}

      {/* Platform Demographics Section */}
      {demo ? (
        <div className="space-y-6">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Demographic Source:{' '}
            <strong className="text-slate-800 dark:text-slate-200">
              {platformProfile ? DATA_SOURCE_LABELS[platformProfile.dataSource] : 'Unavailable'}
            </strong>{' '}
            · Platform: {platformProfile?.platform}
          </p>

          <div className="grid lg:grid-cols-3 gap-6">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-4">
                Age Distribution (%)
              </h3>
              <div className="h-48">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={demo.ageGroups || []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" opacity={0.18} />
                    <XAxis dataKey="label" tick={{ fontSize: 11 }} stroke="#64748b" />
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
                    <Bar dataKey="percentage" name="%" fill="#7C3AED" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-4">
                Geographic Distribution (%)
              </h3>
              <div className="space-y-3">
                {(demo.topGeographies || []).map((g) => (
                  <div key={g.label}>
                    <div className="flex justify-between text-xs mb-1">
                      <span className="text-slate-700 dark:text-slate-300">{g.label}</span>
                      <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                        {g.percentage}%
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div
                        className="h-full bg-violet-600 rounded-full"
                        style={{ width: `${g.percentage}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-4">
                Gender Split & Peak Activity
              </h3>
              <div className="space-y-2.5 mb-5">
                {(demo.genderSplit || []).map((g) => (
                  <div key={g.label} className="flex justify-between text-xs">
                    <span className="text-slate-600 dark:text-slate-400">{g.label}</span>
                    <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                      {g.percentage}%
                    </span>
                  </div>
                ))}
              </div>
              <div className="pt-4 border-t border-slate-100 dark:border-slate-800">
                <p className="text-xs font-medium text-slate-500 mb-2">Most Active Days</p>
                <div className="grid grid-cols-7 gap-1 text-center">
                  {(demo.activeDays || []).map((d) => (
                    <div key={d.day} className="text-[10px]">
                      <div
                        className="h-8 rounded bg-violet-600 mb-1"
                        style={{ opacity: Math.max(0.2, d.score / 100) }}
                        title={`${d.day}: ${d.score} activity index`}
                      />
                      <span className="text-slate-500">{d.day}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Active Hours Chart */}
          {demo.activeHours && demo.activeHours.length > 0 && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-1">
                Most Active Audience Hours
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
                Relative audience engagement windows for testing publishing schedules
              </p>
              <div className="h-48">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={demo.activeHours}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" opacity={0.18} />
                    <XAxis dataKey="hour" tick={{ fontSize: 11 }} stroke="#64748b" />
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
                    <Bar dataKey="score" name="Activity Index" fill="#0F172A" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 text-xs text-slate-600 dark:text-slate-400">
          <strong className="text-slate-900 dark:text-slate-100 block mb-1">
            Platform Audience Demographics Unavailable
          </strong>
          No connected API demographic snapshot is currently available for this workspace. Connect a
          supported platform (Instagram Business API or YouTube Analytics API) or enable Demo Mode
          to preview demographic distributions. You can still define your Ideal Customer Profile
          below.
        </div>
      )}

      {/* Ideal Customer Profile Editor + AI Gap Analysis */}
      <div className="grid lg:grid-cols-12 gap-6 items-start">
        <form
          onSubmit={handleSaveICP}
          className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
        >
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Ideal Customer Profile (Manual Entry)
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Define who you want to attract so Gemini can compare target vs actual reach
            </p>
          </div>
          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Target Age Range
              </label>
              <input
                type="text"
                value={ageRange}
                onChange={(e) => setAgeRange(e.target.value)}
                placeholder="e.g., 25-44"
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Gender Focus
              </label>
              <input
                type="text"
                value={genderFocus}
                onChange={(e) => setGenderFocus(e.target.value)}
                placeholder="e.g., All genders"
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Target Geographies (comma-separated)
            </label>
            <input
              type="text"
              value={locations}
              onChange={(e) => setLocations(e.target.value)}
              placeholder="United States, United Kingdom, Canada"
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Core Audience Interests (comma-separated)
            </label>
            <input
              type="text"
              value={interests}
              onChange={(e) => setInterests(e.target.value)}
              placeholder="Design, sustainability, founder insights"
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Key Pain Points & Buying Triggers
            </label>
            <textarea
              rows={3}
              value={painPoints}
              onChange={(e) => setPainPoints(e.target.value)}
              placeholder="Describe what motivates your ideal buyer..."
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            />
          </div>
          <button
            type="submit"
            disabled={savingIcp}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 dark:bg-violet-600 hover:bg-slate-800 dark:hover:bg-violet-700 rounded-lg disabled:opacity-60"
          >
            <Save className="w-3.5 h-3.5" />
            {savingIcp ? 'Saving...' : 'Save Ideal Customer Profile'}
          </button>
        </form>

        <div className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-1">
            AI Audience Alignment Diagnosis
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
            Comparing actual available audience data against your target ICP
          </p>

          {gapResult ? (
            <div className="space-y-4 text-xs leading-relaxed">
              <div className="flex items-baseline gap-2">
                <span className="text-3xl font-bold font-mono tabular-nums text-violet-600 dark:text-violet-400">
                  {gapResult.alignmentScoreEstimate}%
                </span>
                <span className="text-slate-500">Estimated ICP Alignment (AI Estimate)</span>
              </div>
              <p className="text-slate-700 dark:text-slate-300">{gapResult.summary}</p>
              <div className="grid sm:grid-cols-2 gap-4 pt-3 border-t border-slate-100 dark:border-slate-800">
                <div>
                  <p className="font-semibold text-emerald-700 dark:text-emerald-400 mb-1">
                    Aligned Segments
                  </p>
                  <ul className="space-y-1 text-slate-600 dark:text-slate-300">
                    {gapResult.alignedSegments.map((s, i) => (
                      <li key={i}>• {s}</li>
                    ))}
                  </ul>
                </div>
                <div>
                  <p className="font-semibold text-amber-700 dark:text-amber-400 mb-1">
                    Identified Gaps
                  </p>
                  <ul className="space-y-1 text-slate-600 dark:text-slate-300">
                    {gapResult.gapsIdentified.map((s, i) => (
                      <li key={i}>• {s}</li>
                    ))}
                  </ul>
                </div>
              </div>
              <div className="pt-3 border-t border-slate-100 dark:border-slate-800">
                <p className="font-semibold text-slate-900 dark:text-slate-100 mb-1.5">
                  Recommendations to Improve Audience Relevance
                </p>
                <ul className="space-y-1 text-slate-600 dark:text-slate-300">
                  {gapResult.recommendations.map((r, i) => (
                    <li key={i}>• {r}</li>
                  ))}
                </ul>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 pt-2">
                <strong>Data Limitations:</strong> {gapResult.dataLimitations}
              </p>
            </div>
          ) : (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Save your Ideal Customer Profile and click &ldquo;Compare Audience vs ICP with
              AI&rdquo; to evaluate relevance and uncover untapped segments.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

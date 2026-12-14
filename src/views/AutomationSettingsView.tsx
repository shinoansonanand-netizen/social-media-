import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Save, ShieldCheck, Sliders } from 'lucide-react';
import { saveAutomationSettings } from '../lib/firestoreService';
import type { AutomationSettings, Business } from '../types';

interface AutomationSettingsViewProps {
  business: Business;
  ownerId: string;
  isOwner: boolean;
  settings: AutomationSettings;
  onSettingsSaved: (updated: AutomationSettings) => void;
}

const LANGUAGES = ['English', 'Spanish', 'French', 'German', 'Hindi', 'Arabic', 'Portuguese'];

export function AutomationSettingsView({
  business,
  ownerId,
  isOwner,
  settings,
  onSettingsSaved,
}: AutomationSettingsViewProps) {
  const [form, setForm] = useState<AutomationSettings>(settings);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setForm(settings);
  }, [settings]);

  const toggle = (key: keyof AutomationSettings) => {
    setForm((prev) => {
      const nextVal = !prev[key];
      if (key === 'autoPublishEnabled' && nextVal) {
        return { ...prev, autoPublishEnabled: true, requireHumanApproval: false };
      }
      if (key === 'requireHumanApproval' && nextVal) {
        return { ...prev, requireHumanApproval: true, autoPublishEnabled: false };
      }
      return { ...prev, [key]: nextVal };
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setSavedMsg(null);
    try {
      const { id: _ignoreId, ...rest } = form;
      const saved = await saveAutomationSettings(business.id, {
        ...rest,
        autoPublishEnabled: isOwner ? form.autoPublishEnabled : false,
        ownerId,
      });
      onSettingsSaved(saved);
      setSavedMsg(`Automation preferences saved for ${business.name}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save automation settings.');
    } finally {
      setSaving(false);
    }
  };

  const switches: Array<{
    key: keyof AutomationSettings;
    title: string;
    desc: string;
  }> = [
    {
      key: 'autoContentGeneration',
      title: 'Automatic AI Content Generation',
      desc: 'Allow the AI Content Factory to draft weekly posts, carousels, and stories using the client Brand Profile.',
    },
    {
      key: 'autoCaptionGeneration',
      title: 'Automatic 7-Style Multilingual Captions',
      desc: 'Generate Primary, Alternative, Short, Long, Professional, Promotional, and Storytelling captions automatically.',
    },
    {
      key: 'autoHashtagGeneration',
      title: 'Automatic Hashtag & Keyword Selection',
      desc: 'Attach high-relevance niche and location hashtags tailored to each platform.',
    },
    {
      key: 'autoCalendarGeneration',
      title: 'Automatic Intelligent Content Calendar',
      desc: 'Plan 7-day, 15-day, and 30-day multi-platform posting schedules automatically.',
    },
    {
      key: 'scheduledAnalyticsSync',
      title: 'Scheduled Analytics Synchronization',
      desc: 'Keep connected social accounts refreshed on platform-safe sync intervals.',
    },
    {
      key: 'aiPerformanceAnalysis',
      title: 'AI Performance Learning Loop',
      desc: 'Analyze published post engagement to continuously refine future hooks, formats, and timing.',
    },
    {
      key: 'autoContentSuggestions',
      title: 'Proactive AI Marketing Manager Suggestions',
      desc: 'Surface content gaps, seasonal campaigns, and lead-generation opportunities inside the workspace.',
    },
  ];

  return (
    <form onSubmit={handleSave} className="space-y-6 max-w-4xl">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900 dark:text-white tracking-tight">
            Per-Client Automation Settings
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Control exactly how SocialPulse AI automates content, analytics, and publishing for{' '}
            <span className="font-medium text-slate-900 dark:text-slate-100">{business.name}</span>.
          </p>
        </div>
        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-violet-600 hover:bg-violet-700 rounded-lg disabled:opacity-60"
        >
          <Save className="w-4 h-4" />
          {saving ? 'Saving...' : 'Save Settings'}
        </button>
      </div>

      {error && (
        <div className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}
      {savedMsg && (
        <div className="p-3.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          {savedMsg}
        </div>
      )}

      {/* Default Language & Weekly Cadence */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
        <div className="flex items-center gap-2 mb-4">
          <Sliders className="w-4 h-4 text-violet-600 dark:text-violet-400" />
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            Default Production Parameters
          </h3>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Default Content Language
            </label>
            <select
              value={form.defaultLanguage}
              onChange={(e) => setForm((p) => ({ ...p, defaultLanguage: e.target.value }))}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            >
              {LANGUAGES.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Target Posting Cadence (Posts / Week)
            </label>
            <input
              type="number"
              min={1}
              max={21}
              value={form.postingCadencePerWeek}
              onChange={(e) =>
                setForm((p) => ({
                  ...p,
                  postingCadencePerWeek: Math.min(21, Math.max(1, Number(e.target.value) || 5)),
                }))
              }
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 tabular-nums"
            />
          </div>
        </div>
      </div>

      {/* Automation Switches */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-200 dark:divide-slate-800">
        {switches.map((item) => {
          const checked = Boolean(form[item.key]);
          return (
            <div key={item.key} className="p-5 flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-slate-900 dark:text-white">{item.title}</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{item.desc}</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={checked}
                onClick={() => toggle(item.key)}
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                  checked ? 'bg-violet-600' : 'bg-slate-300 dark:bg-slate-700'
                }`}
              >
                <span
                  className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${
                    checked ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>
          );
        })}
      </div>

      {/* Publishing Governance & Safety */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            Publishing Governance & Human Approval
          </h3>
        </div>

        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-slate-900 dark:text-white">
              Require Human Approval Before Publishing (Recommended Default)
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              All AI-generated designs, captions, and videos route to the Approval Center for review
              before any live platform post is triggered.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={form.requireHumanApproval}
            onClick={() => toggle('requireHumanApproval')}
            className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
              form.requireHumanApproval ? 'bg-emerald-600' : 'bg-slate-300 dark:bg-slate-700'
            }`}
          >
            <span
              className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${
                form.requireHumanApproval ? 'translate-x-5' : 'translate-x-0'
              }`}
            />
          </button>
        </div>

        <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-slate-900 dark:text-white">
              Automatic Publishing (Owner-Only Optional Mode)
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              When explicitly enabled by the workspace owner, approved scheduled posts can execute
              via official OAuth platform APIs without a second manual publish click.
            </p>
            {!isOwner && (
              <p className="text-[11px] text-amber-600 dark:text-amber-400 mt-1">
                Only the client workspace owner can enable Auto-Publish.
              </p>
            )}
          </div>
          <button
            type="button"
            role="switch"
            disabled={!isOwner}
            aria-checked={form.autoPublishEnabled}
            onClick={() => toggle('autoPublishEnabled')}
            className={`relative inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors ${
              !isOwner
                ? 'opacity-40 cursor-not-allowed bg-slate-300 dark:bg-slate-700'
                : form.autoPublishEnabled
                  ? 'bg-amber-600 cursor-pointer'
                  : 'bg-slate-300 dark:bg-slate-700 cursor-pointer'
            }`}
          >
            <span
              className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${
                form.autoPublishEnabled ? 'translate-x-5' : 'translate-x-0'
              }`}
            />
          </button>
        </div>

        {form.autoPublishEnabled && (
          <div className="p-3.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 flex items-start gap-2.5 text-xs text-amber-900 dark:text-amber-200">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              Auto-Publish is turned ON for {business.name}. Only platforms with valid official OAuth
              publishing scopes will publish directly; platforms requiring manual posting always
              generate a downloadable publishing kit instead of falsely marking posts published.
            </span>
          </div>
        )}
      </div>
    </form>
  );
}

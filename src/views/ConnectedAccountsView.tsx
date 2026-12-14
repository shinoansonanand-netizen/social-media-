import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FileSpreadsheet,
  KeyRound,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import { authFetch } from '../lib/firebase';
import {
  addNotification,
  batchAddSnapshots,
  deleteSocialAccount,
  logAuditEvent,
  saveSocialAccount,
  updateSocialAccount,
} from '../lib/firestoreService';
import { formatNumber } from '../lib/analyticsUtils';
import { DATA_SOURCE_LABELS, PLATFORM_META } from '../types';
import type {
  Business,
  OAuthPlatformConfigStatus,
  SocialAccount,
  SocialPlatform,
} from '../types';
import { PlatformIcon } from '../components/PlatformIcon';

const ALL_PLATFORMS: SocialPlatform[] = [
  'instagram',
  'facebook',
  'youtube',
  'linkedin',
  'tiktok',
  'x',
];

const SAMPLE_CSV_TEMPLATE = `date,followers,reach,impressions,likes,comments,shares,saves,profile_visits,website_clicks
2026-11-20,12400,8200,11400,480,38,52,85,390,94
2026-11-27,12680,9150,12800,540,46,61,98,425,112
2026-12-04,12990,10400,14100,612,54,74,118,470,131
2026-12-11,13310,11250,15400,688,63,82,134,515,148`;

interface ConnectedAccountsViewProps {
  user: User;
  business: Business;
  accounts: SocialAccount[];
  canManageAccounts?: boolean;
  onRefresh: () => Promise<void>;
}

export function ConnectedAccountsView({
  user,
  business,
  accounts,
  canManageAccounts = true,
  onRefresh,
}: ConnectedAccountsViewProps) {
  const [configStatuses, setConfigStatuses] = useState<Record<string, OAuthPlatformConfigStatus>>({});
  const [expandedGuide, setExpandedGuide] = useState<SocialPlatform | null>(null);
  const [connectingPlatform, setConnectingPlatform] = useState<SocialPlatform | null>(null);
  const [syncingAccountId, setSyncingAccountId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // CSV Import Modal state
  const [csvModalOpen, setCsvModalOpen] = useState(false);
  const [csvPlatform, setCsvPlatform] = useState<SocialPlatform>('instagram');
  const [csvAccountName, setCsvAccountName] = useState('');
  const [csvUsername, setCsvUsername] = useState('');
  const [csvText, setCsvText] = useState('');
  const [importingCsv, setImportingCsv] = useState(false);

  // Manual Account Entry Modal state
  const [manualModalOpen, setManualModalOpen] = useState(false);
  const [manualPlatform, setManualPlatform] = useState<SocialPlatform>('instagram');
  const [manualName, setManualName] = useState('');
  const [manualUsername, setManualUsername] = useState('');
  const [manualFollowers, setManualFollowers] = useState('');
  const [manualReach, setManualReach] = useState('');
  const [manualEngagement, setManualEngagement] = useState('');
  const [savingManual, setSavingManual] = useState(false);

  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  useEffect(() => {
    authFetch('/api/oauth/config-status')
      .then((r) => r.json())
      .then((data: { platforms?: OAuthPlatformConfigStatus[] }) => {
        if (!data.platforms) return;
        const map: Record<string, OAuthPlatformConfigStatus> = {};
        data.platforms.forEach((p) => {
          map[p.platform] = p;
        });
        setConfigStatuses(map);
      })
      .catch(() => {
        // Ignore non-critical config fetch warning
      });
  }, []);

  const stopPolling = () => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  };

  // Strict same-origin OAuth popup listener
  useEffect(() => {
    const onMessage = async (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (!popupRef.current || event.source !== popupRef.current) return;

      if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
        stopPolling();
        popupRef.current = null;
        setConnectingPlatform(null);
        const platform = event.data.platform as SocialPlatform;
        const meta = PLATFORM_META[platform];
        try {
          await saveSocialAccount(business.id, {
            platform,
            accountName: event.data.accountName || `${meta.name} Account`,
            username: event.data.username || `@${platform}`,
            status: 'connected',
            dataSource: 'oauth_api',
            lastSyncedAt: new Date().toISOString(),
            followers: Number(event.data.followers || 0),
            grantedPermissions: Array.isArray(event.data.grantedPermissions)
              ? event.data.grantedPermissions
              : undefined,
            availableMetrics: meta.defaultAvailableMetrics,
            unavailableMetrics: meta.defaultUnavailableMetrics,
            ownerId: user.uid,
          });
          await logAuditEvent(
            business.id,
            user,
            'CONNECT_OAUTH_ACCOUNT',
            'socialAccount',
            platform,
            `Connected ${meta.name} via official OAuth`,
          );
          setStatusMessage({
            type: 'success',
            text: `${meta.name} connected successfully via ${meta.apiName}.`,
          });
          await onRefresh();
        } catch (err) {
          setStatusMessage({
            type: 'error',
            text: err instanceof Error ? err.message : 'Failed to save connected account',
          });
        }
      } else if (event.data?.type === 'OAUTH_AUTH_ERROR') {
        stopPolling();
        popupRef.current = null;
        setConnectingPlatform(null);
        setStatusMessage({
          type: 'error',
          text: event.data.error || 'OAuth authentication was cancelled or failed.',
        });
      }
    };

    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
      stopPolling();
    };
  }, [business.id, user, onRefresh]);

  const handleOAuthConnect = async (platform: SocialPlatform) => {
    setStatusMessage(null);
    setConnectingPlatform(platform);
    try {
      const resp = await authFetch(
        `/api/oauth/${platform}/url?businessId=${encodeURIComponent(business.id)}`,
      );
      const data = (await resp.json()) as { url?: string; error?: string };
      if (!resp.ok || !data.url) {
        setConnectingPlatform(null);
        setExpandedGuide(platform);
        setStatusMessage({
          type: 'error',
          text:
            data.error ||
            `${PLATFORM_META[platform].name} OAuth credentials are not configured yet. Expand setup details below or import CSV data.`,
        });
        return;
      }

      const popup = window.open(data.url, `oauth_${platform}`, 'width=600,height=720');
      if (!popup) {
        setConnectingPlatform(null);
        setStatusMessage({
          type: 'error',
          text: 'Popups were blocked by your browser. Please allow popups for this site to complete OAuth sign-in.',
        });
        return;
      }
      popupRef.current = popup;
      stopPolling();
      pollTimerRef.current = window.setInterval(() => {
        if (!popup.closed) return;
        stopPolling();
        popupRef.current = null;
        setConnectingPlatform(null);
      }, 500);
    } catch (err) {
      setConnectingPlatform(null);
      setStatusMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to start OAuth flow',
      });
    }
  };

  const handleSyncAccount = async (account: SocialAccount) => {
    setSyncingAccountId(account.id);
    setStatusMessage(null);
    try {
      if (account.dataSource === 'oauth_api') {
        const resp = await authFetch('/api/sync/run', {
          method: 'POST',
          body: JSON.stringify({ businessId: business.id, platform: account.platform }),
        });
        const data = (await resp.json()) as {
          synced?: boolean;
          needsReauth?: boolean;
          profile?: { followers?: number; accountName?: string };
          message?: string;
        };

        if (data.needsReauth) {
          await updateSocialAccount(business.id, account.id, { status: 'reauth_required' });
          await addNotification(business.id, {
            title: `${PLATFORM_META[account.platform].name} Reconnection Required`,
            message: data.message || 'OAuth token expired. Please reconnect your account.',
            severity: 'warning',
            read: false,
            ownerId: user.uid,
          });
          setStatusMessage({ type: 'error', text: data.message || 'Reconnection required.' });
        } else if (data.synced) {
          await updateSocialAccount(business.id, account.id, {
            lastSyncedAt: new Date().toISOString(),
            followers: data.profile?.followers ?? account.followers,
          });
          setStatusMessage({ type: 'success', text: data.message || 'Sync complete.' });
        } else {
          setStatusMessage({
            type: 'error',
            text: data.message || 'OAuth token not active in current server session. Please reconnect.',
          });
        }
      } else {
        await updateSocialAccount(business.id, account.id, {
          lastSyncedAt: new Date().toISOString(),
        });
        setStatusMessage({
          type: 'success',
          text: `Updated verification timestamp for ${account.accountName} (${DATA_SOURCE_LABELS[account.dataSource]}). Import a new CSV to append fresh historical snapshots.`,
        });
      }
      await onRefresh();
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Synchronization failed',
      });
    } finally {
      setSyncingAccountId(null);
    }
  };

  const handleDisconnect = async (account: SocialAccount) => {
    setStatusMessage(null);
    try {
      if (account.dataSource === 'oauth_api') {
        await authFetch(`/api/oauth/${account.platform}/disconnect`, {
          method: 'POST',
          body: JSON.stringify({ businessId: business.id }),
        });
      }
      await deleteSocialAccount(business.id, account.id);
      await logAuditEvent(
        business.id,
        user,
        'DISCONNECT_ACCOUNT',
        'socialAccount',
        account.id,
        `Disconnected ${account.accountName} (${account.platform})`,
      );
      setStatusMessage({
        type: 'success',
        text: `Removed ${account.accountName} from ${business.name}.`,
      });
      await onRefresh();
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to disconnect account',
      });
    }
  };

  const handleCsvFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setCsvText(reader.result);
      }
    };
    reader.readAsText(file);
  };

  const handleCsvImportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!csvText.trim()) return;
    setImportingCsv(true);
    setStatusMessage(null);
    try {
      const resp = await authFetch('/api/import/csv', {
        method: 'POST',
        body: JSON.stringify({ businessId: business.id, platform: csvPlatform, csvText }),
      });
      const data = (await resp.json()) as {
        snapshots?: Array<{
          date: string;
          followers: number;
          followerChange: number;
          reach: number;
          impressions: number;
          engagement: number;
          likes: number;
          comments: number;
          shares: number;
          saves: number;
          videoViews: number;
          watchTimeMinutes: number;
          profileVisits: number;
          websiteClicks: number;
          engagementRate: number;
        }>;
        error?: string;
      };
      if (!resp.ok || !data.snapshots) {
        throw new Error(data.error || 'CSV import validation failed');
      }

      const latest = data.snapshots[data.snapshots.length - 1];
      const meta = PLATFORM_META[csvPlatform];
      const acc = await saveSocialAccount(business.id, {
        platform: csvPlatform,
        accountName: csvAccountName.trim() || `${business.name} (${meta.name})`,
        username: csvUsername.trim() || `@${csvPlatform}_import`,
        status: 'connected',
        dataSource: 'csv_import',
        lastSyncedAt: new Date().toISOString(),
        followers: latest.followers,
        availableMetrics: meta.defaultAvailableMetrics,
        unavailableMetrics: ['Live Automatic OAuth Polling (CSV Snapshot)'],
        ownerId: user.uid,
      });

      await batchAddSnapshots(
        business.id,
        data.snapshots.map((s) => ({
          ...s,
          accountId: acc.id,
          platform: csvPlatform,
          dataSource: 'csv_import' as const,
          ownerId: user.uid,
        })),
      );

      await logAuditEvent(
        business.id,
        user,
        'IMPORT_CSV_ANALYTICS',
        'socialAccount',
        acc.id,
        `Imported ${data.snapshots.length} historical rows for ${meta.name}`,
      );

      setCsvModalOpen(false);
      setCsvText('');
      setCsvAccountName('');
      setCsvUsername('');
      setStatusMessage({
        type: 'success',
        text: `Imported ${data.snapshots.length} verified CSV snapshots for ${acc.accountName}.`,
      });
      await onRefresh();
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to import CSV',
      });
    } finally {
      setImportingCsv(false);
    }
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualName.trim() || !manualUsername.trim()) return;
    setSavingManual(true);
    setStatusMessage(null);
    try {
      const followers = Math.max(0, Number(manualFollowers) || 0);
      const reach = Math.max(0, Number(manualReach) || 0);
      const engagement = Math.max(0, Number(manualEngagement) || 0);
      const er = followers > 0 ? Number(((engagement / followers) * 100).toFixed(2)) : 0;
      const meta = PLATFORM_META[manualPlatform];

      const acc = await saveSocialAccount(business.id, {
        platform: manualPlatform,
        accountName: manualName.trim(),
        username: manualUsername.trim(),
        status: 'connected',
        dataSource: 'manual_entry',
        lastSyncedAt: new Date().toISOString(),
        followers,
        availableMetrics: ['Followers', 'Reach', 'Engagement'],
        unavailableMetrics: ['Automatic Live API Sync (Manual Entry)'],
        ownerId: user.uid,
      });

      await batchAddSnapshots(business.id, [
        {
          accountId: acc.id,
          platform: manualPlatform,
          date: new Date().toISOString().slice(0, 10),
          dataSource: 'manual_entry',
          followers,
          followerChange: 0,
          reach,
          impressions: reach,
          engagement,
          likes: Math.round(engagement * 0.7),
          comments: Math.round(engagement * 0.15),
          shares: Math.round(engagement * 0.15),
          saves: 0,
          videoViews: 0,
          watchTimeMinutes: 0,
          profileVisits: 0,
          websiteClicks: 0,
          engagementRate: er,
          ownerId: user.uid,
        },
      ]);

      await logAuditEvent(
        business.id,
        user,
        'ADD_MANUAL_ACCOUNT',
        'socialAccount',
        acc.id,
        `Added manual account ${acc.accountName} (${meta.name})`,
      );

      setManualModalOpen(false);
      setManualName('');
      setManualUsername('');
      setManualFollowers('');
      setManualReach('');
      setManualEngagement('');
      setStatusMessage({
        type: 'success',
        text: `Added ${acc.accountName} with Manual Entry provenance.`,
      });
      await onRefresh();
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to save manual account',
      });
    } finally {
      setSavingManual(false);
    }
  };

  return (
    <div className="space-y-8">
      {/* Header & Import Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
            Connected Accounts
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Official OAuth 2.0 integrations, manual CSV imports, and transparent metric availability
            for {business.name}
          </p>
        </div>

        {canManageAccounts && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setCsvModalOpen(true)}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-700 rounded-lg transition-colors whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5" />
              Import CSV Data
            </button>
            <button
              type="button"
              onClick={() => setManualModalOpen(true)}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Manual Entry
            </button>
          </div>
        )}
      </div>

      <div className="p-3.5 rounded-xl bg-slate-100/80 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300">
        <span className="font-semibold text-slate-900 dark:text-white">Official OAuth 2.0 Security:</span>{' '}
        SocialPulse AI never requests or stores client social media passwords. Accounts connect strictly via official platform OAuth consent with AES-256-GCM encrypted server-side tokens.
      </div>

      {statusMessage && (
        <div
          role="status"
          className={`p-3.5 rounded-lg border text-xs leading-relaxed ${
            statusMessage.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-300'
              : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900 text-red-800 dark:text-red-300'
          }`}
        >
          {statusMessage.text}
        </div>
      )}

      {/* 6 Dedicated Platform Cards */}
      <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-5">
        {ALL_PLATFORMS.map((platform) => {
          const meta = PLATFORM_META[platform];
          const connected = accounts.find((a) => a.platform === platform);
          const cfg = configStatuses[platform];
          const isGuideOpen = expandedGuide === platform;

          return (
            <div
              key={platform}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col justify-between"
            >
              <div>
                {/* Card Top */}
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    {connected?.profileImage ? (
                      <img
                        src={connected.profileImage}
                        alt={connected.accountName}
                        referrerPolicy="no-referrer"
                        className="w-10 h-10 rounded-lg object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                      />
                    ) : (
                      <div className="w-10 h-10 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-700 dark:text-slate-200 shrink-0">
                        <PlatformIcon platform={platform} className="w-5 h-5" />
                      </div>
                    )}
                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {connected ? connected.accountName : meta.name}
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        {connected ? connected.username : meta.apiName}
                      </p>
                    </div>
                  </div>
                  <span
                    className={`text-xs font-medium shrink-0 ${
                      connected?.status === 'connected'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : connected?.status === 'demo'
                          ? 'text-amber-600 dark:text-amber-400'
                          : connected?.status === 'reauth_required'
                            ? 'text-red-600 dark:text-red-400'
                            : 'text-slate-400'
                    }`}
                  >
                    {connected
                      ? connected.status === 'demo'
                        ? 'Demo Sample'
                        : connected.status === 'reauth_required'
                          ? 'Reconnect Needed'
                          : 'Connected'
                      : 'Not Connected'}
                  </span>
                </div>

                {/* Account Stats & Provenance */}
                {connected ? (
                  <div className="mt-4 pt-4 border-t border-slate-100 dark:border-slate-800 space-y-2.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500 dark:text-slate-400">Followers</span>
                      <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                        {formatNumber(connected.followers)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500 dark:text-slate-400">Data Provenance</span>
                      <span className="font-medium text-slate-700 dark:text-slate-200">
                        {DATA_SOURCE_LABELS[connected.dataSource]}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500 dark:text-slate-400">Last Synced</span>
                      <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        {connected.lastSyncedAt
                          ? new Date(connected.lastSyncedAt).toLocaleString()
                          : 'Never'}
                      </span>
                    </div>
                    {connected.grantedPermissions && connected.grantedPermissions.length > 0 && (
                      <div className="pt-1">
                        <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                          Granted OAuth Scopes
                        </p>
                        <p className="text-[11px] font-mono text-slate-600 dark:text-slate-300 break-all">
                          {connected.grantedPermissions.join(', ')}
                        </p>
                      </div>
                    )}
                    <div className="pt-2">
                      <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                        Available Analytics
                      </p>
                      <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                        {(connected.availableMetrics || meta.defaultAvailableMetrics).join(' · ')}
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="mt-4 pt-4 border-t border-slate-100 dark:border-slate-800 space-y-2 text-xs">
                    <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
                      {meta.approvalNotes}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Refresh cadence: {meta.refreshCadence}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      OAuth Credentials:{' '}
                      <span className={cfg?.configured ? 'text-emerald-600 dark:text-emerald-400 font-medium' : 'text-amber-600 dark:text-amber-400 font-medium'}>
                        {cfg?.configured ? 'Configured on Server' : 'Requires App Credentials'}
                      </span>
                    </p>
                  </div>
                )}
              </div>

              {/* Card Actions */}
              <div className="mt-5 pt-4 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
                {canManageAccounts ? (
                  connected ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleSyncAccount(connected)}
                        disabled={syncingAccountId === connected.id}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors whitespace-nowrap disabled:opacity-60"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${syncingAccountId === connected.id ? 'animate-spin' : ''}`}
                        />
                        {syncingAccountId === connected.id ? 'Syncing...' : 'Sync Now'}
                      </button>
                      {connected.dataSource === 'oauth_api' && (
                        <button
                          type="button"
                          onClick={() => handleOAuthConnect(platform)}
                          className="inline-flex items-center justify-center gap-1 px-2.5 py-2 text-xs font-medium text-violet-700 dark:text-violet-300 border border-violet-200 dark:border-violet-800 hover:bg-violet-50 dark:hover:bg-violet-950/40 rounded-lg transition-colors whitespace-nowrap"
                        >
                          <KeyRound className="w-3.5 h-3.5" />
                          Reconnect
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleDisconnect(connected)}
                        className="inline-flex items-center justify-center gap-1 px-2.5 py-2 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-lg transition-colors whitespace-nowrap"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Disconnect
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleOAuthConnect(platform)}
                        disabled={connectingPlatform === platform}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-slate-900 dark:bg-violet-600 hover:bg-slate-800 dark:hover:bg-violet-700 rounded-lg transition-colors whitespace-nowrap disabled:opacity-60"
                      >
                        <KeyRound className="w-3.5 h-3.5" />
                        {connectingPlatform === platform ? 'Opening OAuth...' : `Connect ${meta.name}`}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setCsvPlatform(platform);
                          setCsvModalOpen(true);
                        }}
                        className="px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap"
                      >
                        CSV
                      </button>
                    </div>
                  )
                ) : (
                  <p className="text-[11px] text-slate-400">
                    Read-only view · Account connection requires Account Manager or Admin role.
                  </p>
                )}

                <button
                  type="button"
                  onClick={() => setExpandedGuide(isGuideOpen ? null : platform)}
                  className="w-full flex items-center justify-between text-[11px] font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 pt-1"
                >
                  <span>API Setup & OAuth Callback Details</span>
                  {isGuideOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                </button>

                {isGuideOpen && (
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-[11px] space-y-2 text-slate-600 dark:text-slate-400">
                    <div>
                      <span className="font-semibold text-slate-800 dark:text-slate-200 block">
                        Redirect / Callback URL:
                      </span>
                      <code className="font-mono break-all text-[10px] text-violet-700 dark:text-violet-300">
                        {cfg?.callbackUrl || `${window.location.origin}/auth/callback/${platform}`}
                      </code>
                    </div>
                    <div>
                      <span className="font-semibold text-slate-800 dark:text-slate-200 block">
                        Required Secrets:
                      </span>
                      <span className="font-mono">
                        {(cfg?.requiredEnvVars || []).join(', ') || 'See .env.example'}
                      </span>
                    </div>
                    <a
                      href={meta.developerPortal}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-violet-600 dark:text-violet-400 hover:underline font-medium"
                    >
                      Open Developer Portal
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* CSV Import Modal */}
      {csvModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <FileSpreadsheet className="w-4 h-4 text-violet-600 dark:text-violet-400" />
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Import Platform Analytics CSV
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setCsvModalOpen(false)}
                className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white"
              >
                Close
              </button>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
              Upload or paste exported metrics when official API app approval is pending. Imported
              records are stored with <strong className="text-slate-700 dark:text-slate-200">CSV Import</strong>{' '}
              provenance.
            </p>
            <form onSubmit={handleCsvImportSubmit} className="space-y-4">
              <div className="grid sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Platform
                  </label>
                  <select
                    value={csvPlatform}
                    onChange={(e) => setCsvPlatform(e.target.value as SocialPlatform)}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  >
                    {ALL_PLATFORMS.map((p) => (
                      <option key={p} value={p}>
                        {PLATFORM_META[p].name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Account Name
                  </label>
                  <input
                    type="text"
                    required
                    value={csvAccountName}
                    onChange={(e) => setCsvAccountName(e.target.value)}
                    placeholder="Brand Official"
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Username
                  </label>
                  <input
                    type="text"
                    required
                    value={csvUsername}
                    onChange={(e) => setCsvUsername(e.target.value)}
                    placeholder="@brandhandle"
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Upload .csv file or paste rows (YYYY-MM-DD)
                </label>
                <button
                  type="button"
                  onClick={() => setCsvText(SAMPLE_CSV_TEMPLATE)}
                  className="text-xs font-medium text-violet-600 dark:text-violet-400 hover:underline"
                >
                  Load CSV format example
                </button>
              </div>
              <input
                type="file"
                accept=".csv,text/csv"
                onChange={handleCsvFileChange}
                className="block w-full text-xs text-slate-500 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-slate-100 dark:file:bg-slate-800 file:text-slate-700 dark:file:text-slate-200 hover:file:bg-slate-200"
              />
              <textarea
                rows={7}
                required
                value={csvText}
                onChange={(e) => setCsvText(e.target.value)}
                placeholder="date,followers,reach,impressions,likes,comments,shares,saves,profile_visits,website_clicks"
                className="w-full p-3 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-violet-500"
              />

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setCsvModalOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={importingCsv}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-700 rounded-lg disabled:opacity-60"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {importingCsv ? 'Validating & Importing...' : 'Validate & Import CSV'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Manual Entry Modal */}
      {manualModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100 mb-1">
              Add Manual Account Snapshot
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
              Recorded metrics are clearly tagged as <strong>Manual Entry</strong>.
            </p>
            <form onSubmit={handleManualSubmit} className="space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Platform
                </label>
                <select
                  value={manualPlatform}
                  onChange={(e) => setManualPlatform(e.target.value as SocialPlatform)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                >
                  {ALL_PLATFORMS.map((p) => (
                    <option key={p} value={p}>
                      {PLATFORM_META[p].name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Account Name
                  </label>
                  <input
                    type="text"
                    required
                    value={manualName}
                    onChange={(e) => setManualName(e.target.value)}
                    placeholder="Brand Page"
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Username
                  </label>
                  <input
                    type="text"
                    required
                    value={manualUsername}
                    onChange={(e) => setManualUsername(e.target.value)}
                    placeholder="@brand"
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
                    value={manualFollowers}
                    onChange={(e) => setManualFollowers(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Recent Reach
                  </label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={manualReach}
                    onChange={(e) => setManualReach(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Engagements
                  </label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={manualEngagement}
                    onChange={(e) => setManualEngagement(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setManualModalOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingManual}
                  className="px-4 py-2 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-700 rounded-lg disabled:opacity-60"
                >
                  {savingManual ? 'Saving...' : 'Save Account'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

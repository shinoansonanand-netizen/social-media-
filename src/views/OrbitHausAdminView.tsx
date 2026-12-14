import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Building2,
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  DollarSign,
  Edit3,
  ExternalLink,
  HardDrive,
  KeyRound,
  Loader2,
  Lock,
  PauseCircle,
  PlayCircle,
  Plus,
  RefreshCw,
  Shield,
  ShieldAlert,
  Trash2,
  Users,
} from 'lucide-react';
import { OrbitDriveAdminTab } from '../components/OrbitDriveAdminTab';
import { authFetch } from '../lib/firebase';
import { formatNumber } from '../lib/analyticsUtils';
import {
  ORBIT_HAUS_ORG,
  ORG_ROLE_META,
  PLATFORM_META,
  type AgencyClientRollup,
  type Business,
  type OAuthPlatformConfigStatus,
  type OrgMember,
  type OrgRole,
  type PlatformConfig,
  type SystemAuditLog,
} from '../types';

type AdminTab = 'team' | 'clients' | 'drive' | 'services' | 'usage' | 'logs';

interface AdminIntegrationsPayload {
  oauthPlatforms: OAuthPlatformConfigStatus[];
  tokenEncryptionConfigured: boolean;
  builtInMediaEngines: {
    brandDesignCanvasEngine: { name: string; status: string; description: string };
    videoStudioRenderer: { name: string; status: string; description: string };
  };
  externalMediaProviders: Array<{
    id: string;
    name: string;
    configured: boolean;
    requiredEnvVars: string[];
    notes: string;
  }>;
}

interface UsageSummaryPayload {
  organization: string;
  totalCalls: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalEstimatedCostUsd: number;
  byOperation: Record<string, { calls: number; estimatedCostUsd: number }>;
  recent: Array<{
    id: string;
    operation: string;
    model: string;
    businessName?: string;
    actorEmail: string;
    estimatedInputTokens: number;
    estimatedOutputTokens: number;
    estimatedCostUsd: number;
    timestamp: string;
  }>;
}

interface OrbitHausAdminViewProps {
  currentMember: OrgMember;
  businesses: Business[];
  agencyRollups: AgencyClientRollup[];
  orgMembers: OrgMember[];
  platformConfig: PlatformConfig;
  systemAuditLogs: SystemAuditLog[];
  onUpsertOrgMember: (input: {
    id?: string;
    uid?: string;
    email: string;
    displayName: string;
    title?: string;
    role: OrgRole;
    status: 'active' | 'suspended';
    assignedBusinessIds: string[];
  }) => Promise<void>;
  onDeleteOrgMember: (memberId: string) => Promise<void>;
  onSavePlatformConfig: (config: Omit<PlatformConfig, 'id' | 'updatedAt'>) => Promise<void>;
  onUpdateProjectStatus: (
    businessId: string,
    status: 'active' | 'archived' | 'suspended',
  ) => Promise<void>;
  onDeleteProject: (businessId: string) => Promise<void>;
  onOpenProject: (businessId: string) => void;
  onCreateProjectRequest: () => void;
  onRefreshAgencyData: () => Promise<void>;
}

const ALL_ROLES: OrgRole[] = [
  'super_admin',
  'agency_admin',
  'account_manager',
  'content_creator',
  'designer',
  'analyst',
  'client_viewer',
];

function formatTimestamp(ts: unknown): string {
  if (!ts) return 'Just now';
  if (typeof ts === 'string') {
    const d = new Date(ts);
    return Number.isNaN(d.getTime()) ? ts : d.toLocaleString();
  }
  if (typeof ts === 'object' && 'seconds' in ts && typeof (ts as { seconds: number }).seconds === 'number') {
    return new Date((ts as { seconds: number }).seconds * 1000).toLocaleString();
  }
  return 'Recorded';
}

export function OrbitHausAdminView({
  currentMember,
  businesses,
  agencyRollups,
  orgMembers,
  platformConfig,
  systemAuditLogs,
  onUpsertOrgMember,
  onDeleteOrgMember,
  onSavePlatformConfig,
  onUpdateProjectStatus,
  onDeleteProject,
  onOpenProject,
  onCreateProjectRequest,
  onRefreshAgencyData,
}: OrbitHausAdminViewProps) {
  const isSuperAdmin = currentMember.role === 'super_admin';
  const isAdmin = currentMember.role === 'super_admin' || currentMember.role === 'agency_admin';

  const [activeTab, setActiveTab] = useState<AdminTab>('team');
  const [integrations, setIntegrations] = useState<AdminIntegrationsPayload | null>(null);
  const [usageSummary, setUsageSummary] = useState<UsageSummaryPayload | null>(null);
  const [loadingRemote, setLoadingRemote] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null,
  );

  // Team form state
  const [showMemberForm, setShowMemberForm] = useState(false);
  const [editingMemberId, setEditingMemberId] = useState<string | undefined>(undefined);
  const [memberEmail, setMemberEmail] = useState('');
  const [memberName, setMemberName] = useState('');
  const [memberTitle, setMemberTitle] = useState('');
  const [memberRole, setMemberRole] = useState<OrgRole>('account_manager');
  const [memberStatus, setMemberStatus] = useState<'active' | 'suspended'>('active');
  const [memberAssignedIds, setMemberAssignedIds] = useState<string[]>([]);
  const [savingMember, setSavingMember] = useState(false);
  const [confirmDeleteMemberId, setConfirmDeleteMemberId] = useState<string | null>(null);

  // Client delete confirmation
  const [confirmDeleteBizId, setConfirmDeleteBizId] = useState<string | null>(null);
  const [busyBizId, setBusyBizId] = useState<string | null>(null);

  // Platform config form state
  const [cfgForm, setCfgForm] = useState<PlatformConfig>(platformConfig);
  const [savingConfig, setSavingConfig] = useState(false);

  // Logs filter
  const [logSearch, setLogSearch] = useState('');

  useEffect(() => {
    setCfgForm(platformConfig);
  }, [platformConfig]);

  const fetchAdminTelemetry = useCallback(async () => {
    if (!isAdmin) return;
    setLoadingRemote(true);
    try {
      const [intResp, usageResp] = await Promise.all([
        authFetch('/api/integrations/admin-status'),
        authFetch('/api/admin/usage-summary'),
      ]);
      if (intResp.ok) {
        setIntegrations((await intResp.json()) as AdminIntegrationsPayload);
      }
      if (usageResp.ok) {
        setUsageSummary((await usageResp.json()) as UsageSummaryPayload);
      }
    } catch {
      // Handled gracefully in UI
    } finally {
      setLoadingRemote(false);
    }
  }, [isAdmin]);

  useEffect(() => {
    void fetchAdminTelemetry();
  }, [fetchAdminTelemetry]);

  const assignableRoles = useMemo<OrgRole[]>(() => {
    if (isSuperAdmin) return ALL_ROLES;
    return ALL_ROLES.filter((r) => r !== 'super_admin' && r !== 'agency_admin');
  }, [isSuperAdmin]);

  const rollupByBizId = useMemo(() => {
    const map = new Map<string, AgencyClientRollup>();
    for (const r of agencyRollups) map.set(r.business.id, r);
    return map;
  }, [agencyRollups]);

  const filteredLogs = useMemo(() => {
    const q = logSearch.trim().toLowerCase();
    if (!q) return systemAuditLogs;
    return systemAuditLogs.filter(
      (l) =>
        l.action.toLowerCase().includes(q) ||
        l.actorEmail.toLowerCase().includes(q) ||
        (l.businessName || '').toLowerCase().includes(q) ||
        (l.details || '').toLowerCase().includes(q),
    );
  }, [systemAuditLogs, logSearch]);

  if (!isAdmin) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 max-w-2xl">
        <div className="flex items-center gap-3 text-red-600 dark:text-red-400">
          <ShieldAlert className="w-6 h-6" />
          <h2 className="text-lg font-bold text-slate-900 dark:text-white">
            Restricted to The Orbit Haus Administrators
          </h2>
        </div>
        <p className="mt-3 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
          Your current role is{' '}
          <span className="font-semibold text-slate-900 dark:text-slate-100">
            {ORG_ROLE_META[currentMember.role].label}
          </span>
          . Only The Orbit Haus Super Admin and Agency Admins can access centralized team
          governance, credentials, API monitoring, and organization-wide client controls.
        </p>
      </div>
    );
  }

  const openNewMemberForm = () => {
    setEditingMemberId(undefined);
    setMemberEmail('');
    setMemberName('');
    setMemberTitle('');
    setMemberRole('account_manager');
    setMemberStatus('active');
    setMemberAssignedIds([]);
    setShowMemberForm(true);
  };

  const openEditMemberForm = (m: OrgMember) => {
    setEditingMemberId(m.id);
    setMemberEmail(m.email);
    setMemberName(m.displayName);
    setMemberTitle(m.title || '');
    setMemberRole(m.role);
    setMemberStatus(m.status);
    setMemberAssignedIds(m.assignedBusinessIds || []);
    setShowMemberForm(true);
  };

  const toggleAssignedBiz = (bizId: string) => {
    setMemberAssignedIds((prev) =>
      prev.includes(bizId) ? prev.filter((id) => id !== bizId) : [...prev, bizId],
    );
  };

  const handleSaveMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!memberEmail.trim() || !memberName.trim()) return;
    setSavingMember(true);
    setFeedback(null);
    try {
      await onUpsertOrgMember({
        id: editingMemberId,
        email: memberEmail.trim().toLowerCase(),
        displayName: memberName.trim(),
        title: memberTitle.trim(),
        role: memberRole,
        status: memberStatus,
        assignedBusinessIds: memberAssignedIds,
      });
      setShowMemberForm(false);
      setFeedback({
        type: 'success',
        text: `Saved ${memberName.trim()} (${ORG_ROLE_META[memberRole].label}). Permissions apply immediately across Firestore & API routes.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to save team member.',
      });
    } finally {
      setSavingMember(false);
    }
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSuperAdmin) {
      setFeedback({
        type: 'error',
        text: 'Only The Orbit Haus Super Admin can modify organization-wide platform configuration.',
      });
      return;
    }
    setSavingConfig(true);
    setFeedback(null);
    try {
      await onSavePlatformConfig({
        organizationId: ORBIT_HAUS_ORG.id,
        organizationName: ORBIT_HAUS_ORG.name,
        platformName: ORBIT_HAUS_ORG.platformName,
        geminiTextModel: cfgForm.geminiTextModel,
        geminiTtsModel: cfgForm.geminiTtsModel,
        imageEngineMode: cfgForm.imageEngineMode,
        videoEngineMode: cfgForm.videoEngineMode,
        defaultRequireHumanApproval: cfgForm.defaultRequireHumanApproval,
        allowAutoPublishGlobally: cfgForm.allowAutoPublishGlobally,
        monthlyAiBudgetUsd: Number(cfgForm.monthlyAiBudgetUsd) || 0,
        updatedByEmail: currentMember.email,
      });
      setFeedback({
        type: 'success',
        text: 'Centralized platform settings saved for The Orbit Haus.',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to save platform settings.',
      });
    } finally {
      setSavingConfig(false);
    }
  };

  const handleCopy = (key: string, text: string) => {
    navigator.clipboard.writeText(text).catch(() => {});
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const activeClientsCount = businesses.filter((b) => (b.projectStatus || 'active') === 'active').length;
  const suspendedClientsCount = businesses.filter((b) => b.projectStatus === 'suspended').length;
  const budgetPct =
    platformConfig.monthlyAiBudgetUsd > 0 && usageSummary
      ? Math.min(
          100,
          Math.round((usageSummary.totalEstimatedCostUsd / platformConfig.monthlyAiBudgetUsd) * 100),
        )
      : 0;

  return (
    <div className="space-y-6">
      {/* Admin Console Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-violet-600 dark:text-violet-400">
            <Shield className="w-4 h-4" />
            <span>{ORBIT_HAUS_ORG.name} · Parent Organization Governance</span>
          </div>
          <h2 className="mt-1 text-2xl font-bold text-slate-900 dark:text-white">
            The Orbit Haus Admin Console
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Signed in as <span className="font-medium text-slate-700 dark:text-slate-200">{currentMember.email}</span> ·{' '}
            <span className="font-semibold text-violet-600 dark:text-violet-400">
              {ORG_ROLE_META[currentMember.role].label}
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              void fetchAdminTelemetry();
              void onRefreshAgencyData();
            }}
            disabled={loadingRemote}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingRemote ? 'animate-spin' : ''}`} />
            Refresh Telemetry
          </button>
          <button
            type="button"
            onClick={onCreateProjectRequest}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-700 rounded-lg transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            New Client Project
          </button>
        </div>
      </div>

      {/* Top Executive Metrics Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Client Projects</p>
          <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            {businesses.length}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {activeClientsCount} active · {suspendedClientsCount} suspended
          </p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Orbit Haus Team & Viewers</p>
          <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            {orgMembers.length}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {orgMembers.filter((m) => m.status === 'active').length} active accounts
          </p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">AI Generation Calls</p>
          <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            {formatNumber(usageSummary?.totalCalls || 0)}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {formatNumber((usageSummary?.totalInputTokens || 0) + (usageSummary?.totalOutputTokens || 0))} est. tokens
          </p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Estimated API Spend</p>
          <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            ${(usageSummary?.totalEstimatedCostUsd || 0).toFixed(4)}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Budget cap: ${platformConfig.monthlyAiBudgetUsd}/mo
          </p>
        </div>
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-lg border text-xs flex items-center justify-between gap-3 ${
            feedback.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-300'
              : 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-900 text-red-800 dark:text-red-300'
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-xs underline shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Sub-Tab Bar */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg">
        {(
          [
            ['team', 'Team & 7-Tier RBAC', Users],
            ['clients', 'Client Governance', Building2],
            ['drive', 'Google Drive Storage', HardDrive],
            ['services', 'Centralized Services', KeyRound],
            ['usage', 'AI Usage & Costs', DollarSign],
            ['logs', 'System Activity Logs', Activity],
          ] as const
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            onClick={() => setActiveTab(id)}
            className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              activeTab === id
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
            {label}
          </button>
        ))}
      </div>

      {/* TAB 1: TEAM & 7-TIER RBAC */}
      {activeTab === 'team' && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-5 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  Organization Members & Project Assignments
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Roles are enforced at both Firestore security rules and Express API middleware.
                  {!isSuperAdmin && ' Only Super Admin can manage Super Admin or Agency Admin roles.'}
                </p>
              </div>
              <button
                type="button"
                onClick={openNewMemberForm}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-700 rounded-lg transition-colors shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Team Member / Client Viewer
              </button>
            </div>

            {showMemberForm && (
              <form
                onSubmit={handleSaveMember}
                className="mt-5 p-5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-4"
              >
                <div className="flex items-center justify-between">
                  <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
                    {editingMemberId ? 'Edit Member Access' : 'Add Member to The Orbit Haus'}
                  </h4>
                  <button
                    type="button"
                    onClick={() => setShowMemberForm(false)}
                    className="text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                  >
                    Cancel
                  </button>
                </div>

                <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Full Name *
                    </label>
                    <input
                      type="text"
                      required
                      value={memberName}
                      onChange={(e) => setMemberName(e.target.value)}
                      placeholder="e.g. Maya Patel"
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Email Address *
                    </label>
                    <input
                      type="email"
                      required
                      value={memberEmail}
                      onChange={(e) => setMemberEmail(e.target.value)}
                      placeholder="maya@theorbithaus.com"
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Role (7-Tier RBAC) *
                    </label>
                    <select
                      value={memberRole}
                      onChange={(e) => setMemberRole(e.target.value as OrgRole)}
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                    >
                      {assignableRoles.map((r) => (
                        <option key={r} value={r}>
                          {ORG_ROLE_META[r].label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Status
                    </label>
                    <select
                      value={memberStatus}
                      onChange={(e) => setMemberStatus(e.target.value as 'active' | 'suspended')}
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                    >
                      <option value="active">Active</option>
                      <option value="suspended">Suspended</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Job Title (Optional)
                  </label>
                  <input
                    type="text"
                    value={memberTitle}
                    onChange={(e) => setMemberTitle(e.target.value)}
                    placeholder="e.g. Senior Social Media Strategist"
                    className="w-full sm:max-w-md px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                  />
                </div>

                {memberRole !== 'super_admin' && memberRole !== 'agency_admin' ? (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-2">
                      Assigned Client Projects ({memberAssignedIds.length} selected)
                    </label>
                    {businesses.length === 0 ? (
                      <p className="text-xs text-slate-500">Create a client project first to assign members.</p>
                    ) : (
                      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2">
                        {businesses.map((biz) => {
                          const checked = memberAssignedIds.includes(biz.id);
                          return (
                            <label
                              key={biz.id}
                              className={`flex items-center gap-2.5 p-2.5 rounded-lg border text-xs cursor-pointer transition-colors ${
                                checked
                                  ? 'border-violet-500 bg-violet-50/70 dark:bg-violet-950/30 text-slate-900 dark:text-white'
                                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleAssignedBiz(biz.id)}
                                className="rounded text-violet-600"
                              />
                              <span className="truncate font-medium">{biz.name}</span>
                            </label>
                          );
                        })}
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="text-xs text-violet-600 dark:text-violet-400">
                    {ORG_ROLE_META[memberRole].label} accounts automatically hold agency-wide access across all Orbit Haus client projects.
                  </p>
                )}

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowMemberForm(false)}
                    className="px-3.5 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingMember}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-700 rounded-lg disabled:opacity-60"
                  >
                    {savingMember && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    Save Member Access
                  </button>
                </div>
              </form>
            )}

            <div className="mt-5 overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                    <th className="py-3 pr-4 font-medium">Member</th>
                    <th className="py-3 pr-4 font-medium">Role</th>
                    <th className="py-3 pr-4 font-medium">Assigned Projects</th>
                    <th className="py-3 pr-4 font-medium">Status</th>
                    <th className="py-3 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {orgMembers.map((m) => {
                    const isOwnerRow =
                      m.email.toLowerCase() === ORBIT_HAUS_ORG.superAdminEmail.toLowerCase();
                    const canModifyRow =
                      isSuperAdmin || (m.role !== 'super_admin' && m.role !== 'agency_admin');
                    const assignedNames =
                      m.role === 'super_admin' || m.role === 'agency_admin'
                        ? 'All Orbit Haus Projects'
                        : (m.assignedBusinessIds || [])
                            .map((id) => businesses.find((b) => b.id === id)?.name)
                            .filter(Boolean)
                            .join(', ') || 'None assigned';

                    return (
                      <tr key={m.id}>
                        <td className="py-3.5 pr-4">
                          <div className="font-semibold text-slate-900 dark:text-white">
                            {m.displayName}
                          </div>
                          <div className="text-slate-500 dark:text-slate-400 font-mono text-[11px]">
                            {m.email}
                          </div>
                          {m.title && (
                            <div className="text-[11px] text-slate-400 mt-0.5">{m.title}</div>
                          )}
                        </td>
                        <td className="py-3.5 pr-4">
                          <span className="font-medium text-slate-800 dark:text-slate-200">
                            {ORG_ROLE_META[m.role]?.label || m.role}
                          </span>
                        </td>
                        <td className="py-3.5 pr-4 max-w-xs truncate text-slate-600 dark:text-slate-300">
                          {assignedNames}
                        </td>
                        <td className="py-3.5 pr-4">
                          <span
                            className={`text-xs font-medium ${
                              m.status === 'active'
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-red-600 dark:text-red-400'
                            }`}
                          >
                            {m.status === 'active' ? 'Active' : 'Suspended'}
                          </span>
                        </td>
                        <td className="py-3.5 text-right">
                          {canModifyRow ? (
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => openEditMemberForm(m)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                              >
                                <Edit3 className="w-3 h-3" />
                                Edit
                              </button>
                              {!isOwnerRow &&
                                (confirmDeleteMemberId === m.id ? (
                                  <div className="inline-flex items-center gap-1">
                                    <button
                                      type="button"
                                      onClick={async () => {
                                        await onDeleteOrgMember(m.id);
                                        setConfirmDeleteMemberId(null);
                                      }}
                                      className="px-2 py-1 rounded-md bg-red-600 text-white font-medium"
                                    >
                                      Confirm
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteMemberId(null)}
                                      className="px-2 py-1 rounded-md border border-slate-300 dark:border-slate-700"
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteMemberId(m.id)}
                                    className="p-1.5 rounded-md text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                                    title="Remove member"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                ))}
                            </div>
                          ) : (
                            <span className="text-[11px] text-slate-400">Super Admin locked</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* 7-Tier Role Matrix Reference */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white mb-4">
              The Orbit Haus 7-Tier Role Permissions Matrix
            </h3>
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {ALL_ROLES.map((role) => (
                <div
                  key={role}
                  className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30"
                >
                  <div className="text-xs font-semibold text-slate-900 dark:text-white">
                    {ORG_ROLE_META[role].label}
                  </div>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    {ORG_ROLE_META[role].description}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: CLIENT PROJECT GOVERNANCE */}
      {activeTab === 'clients' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-5 border-b border-slate-200 dark:border-slate-800">
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                All Client Projects Owned by {ORBIT_HAUS_ORG.name}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Every client workspace is permanently owned by The Orbit Haus and strictly isolated from other clients. Suspending a project immediately blocks team writes in Firestore rules.
              </p>
            </div>
          </div>

          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                  <th className="py-3 pr-4 font-medium">Client Project</th>
                  <th className="py-3 pr-4 font-medium">Status</th>
                  <th className="py-3 pr-4 font-medium">Accounts</th>
                  <th className="py-3 pr-4 font-medium">Followers</th>
                  <th className="py-3 pr-4 font-medium">Content Queue</th>
                  <th className="py-3 pr-4 font-medium">Reports</th>
                  <th className="py-3 text-right font-medium">Governance Controls</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {businesses.map((biz) => {
                  const rollup = rollupByBizId.get(biz.id);
                  const status = biz.projectStatus || 'active';
                  const isBusy = busyBizId === biz.id;
                  return (
                    <tr key={biz.id}>
                      <td className="py-3.5 pr-4">
                        <div className="flex items-center gap-2.5">
                          <span
                            className="w-3 h-3 rounded-sm shrink-0 border border-slate-300 dark:border-slate-700"
                            style={{ backgroundColor: biz.primaryColor || '#6D28D9' }}
                          />
                          <div>
                            <div className="font-semibold text-slate-900 dark:text-white">
                              {biz.name}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              {biz.category} {biz.demoMode ? '· Demo Mode' : ''}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3.5 pr-4">
                        <span
                          className={`font-medium capitalize ${
                            status === 'active'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : status === 'suspended'
                                ? 'text-red-600 dark:text-red-400'
                                : 'text-amber-600 dark:text-amber-400'
                          }`}
                        >
                          {status}
                        </span>
                      </td>
                      <td className="py-3.5 pr-4 font-mono tabular-nums text-slate-700 dark:text-slate-200">
                        {rollup?.connectedAccountsCount ?? 0}
                      </td>
                      <td className="py-3.5 pr-4 font-mono tabular-nums text-slate-700 dark:text-slate-200">
                        {formatNumber(rollup?.totalFollowers ?? 0)}
                      </td>
                      <td className="py-3.5 pr-4 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                        {rollup?.pendingApprovalCount ?? 0} review · {rollup?.scheduledPostsCount ?? 0} sched ·{' '}
                        {rollup?.publishedPostsCount ?? 0} pub
                      </td>
                      <td className="py-3.5 pr-4 font-mono tabular-nums text-slate-700 dark:text-slate-200">
                        {rollup?.reportsCount ?? 0}
                      </td>
                      <td className="py-3.5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onOpenProject(biz.id)}
                            className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                          >
                            Open
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={async () => {
                              setBusyBizId(biz.id);
                              try {
                                await onUpdateProjectStatus(
                                  biz.id,
                                  status === 'suspended' ? 'active' : 'suspended',
                                );
                              } finally {
                                setBusyBizId(null);
                              }
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
                          >
                            {status === 'suspended' ? (
                              <>
                                <PlayCircle className="w-3 h-3 text-emerald-500" />
                                Reactivate
                              </>
                            ) : (
                              <>
                                <PauseCircle className="w-3 h-3 text-amber-500" />
                                Suspend
                              </>
                            )}
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={async () => {
                              setBusyBizId(biz.id);
                              try {
                                await onUpdateProjectStatus(
                                  biz.id,
                                  status === 'archived' ? 'active' : 'archived',
                                );
                              } finally {
                                setBusyBizId(null);
                              }
                            }}
                            className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
                          >
                            {status === 'archived' ? 'Restore' : 'Archive'}
                          </button>
                          {confirmDeleteBizId === biz.id ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={async () => {
                                  setBusyBizId(biz.id);
                                  try {
                                    await onDeleteProject(biz.id);
                                    setConfirmDeleteBizId(null);
                                  } finally {
                                    setBusyBizId(null);
                                  }
                                }}
                                className="px-2 py-1 rounded-md bg-red-600 text-white font-medium"
                              >
                                Delete
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteBizId(null)}
                                className="px-2 py-1 rounded-md border border-slate-300 dark:border-slate-700"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteBizId(biz.id)}
                              className="p-1.5 rounded-md text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                              title="Delete project"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: CENTRALIZED SERVICES & PUBLISHING POLICY */}
      {activeTab === 'services' && (
        <div className="space-y-6">
          <form
            onSubmit={handleSaveConfig}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                  <Cpu className="w-4 h-4 text-violet-600 dark:text-violet-400" />
                  Centralized AI Providers & Global Automation Policy
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Managed exclusively by The Orbit Haus Super Admin. API secrets are stored server-side via environment variables — never exposed in client code.
                </p>
              </div>
              {!isSuperAdmin && (
                <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-xs font-medium text-amber-800 dark:text-amber-200">
                  <Lock className="w-3.5 h-3.5 shrink-0" />
                  Read-Only (Super Admin Exclusive)
                </div>
              )}
            </div>

            {!isSuperAdmin && (
              <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300">
                Global AI models, budget caps, and organization-wide auto-publishing defaults can only be modified by The Orbit Haus Super Admin ({ORBIT_HAUS_ORG.superAdminEmail}).
              </div>
            )}

            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Gemini Reasoning & Content Model
                </label>
                <input
                  type="text"
                  disabled={!isSuperAdmin}
                  value={cfgForm.geminiTextModel}
                  onChange={(e) => setCfgForm({ ...cfgForm, geminiTextModel: e.target.value })}
                  className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white disabled:opacity-60 disabled:cursor-not-allowed"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Gemini Voice-Over TTS Model
                </label>
                <input
                  type="text"
                  disabled={!isSuperAdmin}
                  value={cfgForm.geminiTtsModel}
                  onChange={(e) => setCfgForm({ ...cfgForm, geminiTtsModel: e.target.value })}
                  className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white disabled:opacity-60 disabled:cursor-not-allowed"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Monthly AI Cost Budget Cap (USD)
                </label>
                <input
                  type="number"
                  min={0}
                  step={10}
                  disabled={!isSuperAdmin}
                  value={cfgForm.monthlyAiBudgetUsd}
                  onChange={(e) =>
                    setCfgForm({ ...cfgForm, monthlyAiBudgetUsd: Number(e.target.value) })
                  }
                  className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white disabled:opacity-60 disabled:cursor-not-allowed"
                />
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-4">
              <label
                className={`flex items-start gap-3 p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 ${
                  isSuperAdmin ? 'cursor-pointer' : 'opacity-70 cursor-not-allowed'
                }`}
              >
                <input
                  type="checkbox"
                  disabled={!isSuperAdmin}
                  checked={cfgForm.defaultRequireHumanApproval}
                  onChange={(e) =>
                    setCfgForm({ ...cfgForm, defaultRequireHumanApproval: e.target.checked })
                  }
                  className="mt-0.5 rounded text-violet-600 disabled:cursor-not-allowed"
                />
                <div>
                  <div className="text-xs font-semibold text-slate-900 dark:text-white">
                    Require Human Approval by Default
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    Every AI-generated post and video enters Ready for Review before scheduling or publishing.
                  </p>
                </div>
              </label>

              <label
                className={`flex items-start gap-3 p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 ${
                  isSuperAdmin ? 'cursor-pointer' : 'opacity-70 cursor-not-allowed'
                }`}
              >
                <input
                  type="checkbox"
                  disabled={!isSuperAdmin}
                  checked={cfgForm.allowAutoPublishGlobally}
                  onChange={(e) =>
                    setCfgForm({ ...cfgForm, allowAutoPublishGlobally: e.target.checked })
                  }
                  className="mt-0.5 rounded text-violet-600 disabled:cursor-not-allowed"
                />
                <div>
                  <div className="text-xs font-semibold text-slate-900 dark:text-white">
                    Allow Project-Level Auto-Publishing (Master Switch)
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    When disabled, no client project can auto-publish without an explicit manual trigger by an authorized manager.
                  </p>
                </div>
              </label>
            </div>

            <div className="flex justify-end">
              {isSuperAdmin ? (
                <button
                  type="submit"
                  disabled={savingConfig}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-700 rounded-lg disabled:opacity-60"
                >
                  {savingConfig && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Save Global Configuration
                </button>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                  <Lock className="w-3.5 h-3.5" />
                  Super Admin permission required to modify global configuration
                </span>
              )}
            </div>
          </form>

          {/* Official OAuth Integrations & Encryption Status */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  Centralized Official OAuth 2.0 Credentials & Media Engines
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Configure OAuth developer app keys once in server environment secrets; client projects connect securely via OAuth without passwords.
                </p>
              </div>
              <div className="text-xs font-mono">
                AES-256-GCM Token Key:{' '}
                <span
                  className={
                    integrations?.tokenEncryptionConfigured
                      ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                      : 'text-amber-600 dark:text-amber-400 font-semibold'
                  }
                >
                  {integrations?.tokenEncryptionConfigured ? 'Configured' : 'Set OAUTH_TOKEN_ENCRYPTION_KEY'}
                </span>
              </div>
            </div>

            {integrations ? (
              <div className="space-y-5">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                        <th className="py-2.5 pr-4 font-medium">Platform</th>
                        <th className="py-2.5 pr-4 font-medium">Status</th>
                        <th className="py-2.5 pr-4 font-medium">Required Server Env Vars</th>
                        <th className="py-2.5 pr-4 font-medium">OAuth Callback URI</th>
                        <th className="py-2.5 text-right font-medium">Portal</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {integrations.oauthPlatforms.map((p) => (
                        <tr key={p.platform}>
                          <td className="py-3 pr-4 font-semibold text-slate-900 dark:text-white">
                            {PLATFORM_META[p.platform].name}
                          </td>
                          <td className="py-3 pr-4">
                            <span
                              className={`font-medium ${
                                p.configured
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-amber-600 dark:text-amber-400'
                              }`}
                            >
                              {p.configured ? 'Ready' : 'Keys Needed'}
                            </span>
                          </td>
                          <td className="py-3 pr-4 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                            {p.requiredEnvVars.join(', ')}
                          </td>
                          <td className="py-3 pr-4">
                            <div className="flex items-center gap-1.5">
                              <code className="text-[11px] bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded max-w-[260px] truncate">
                                {p.callbackUrl}
                              </code>
                              <button
                                type="button"
                                onClick={() => handleCopy(p.platform, p.callbackUrl)}
                                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                                title="Copy callback URI"
                              >
                                {copiedKey === p.platform ? (
                                  <Check className="w-3.5 h-3.5 text-emerald-500" />
                                ) : (
                                  <Copy className="w-3.5 h-3.5" />
                                )}
                              </button>
                            </div>
                          </td>
                          <td className="py-3 text-right">
                            <a
                              href={p.developerPortal}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 text-violet-600 dark:text-violet-400 hover:underline"
                            >
                              Docs <ExternalLink className="w-3 h-3" />
                            </a>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Built-in & External Media Engines */}
                <div className="grid md:grid-cols-2 gap-4 pt-2">
                  <div className="p-4 rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/40 dark:bg-emerald-950/20">
                    <div className="flex items-center gap-2 text-xs font-semibold text-emerald-800 dark:text-emerald-300">
                      <CheckCircle2 className="w-4 h-4" />
                      {integrations.builtInMediaEngines.brandDesignCanvasEngine.name}
                    </div>
                    <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                      {integrations.builtInMediaEngines.brandDesignCanvasEngine.description}
                    </p>
                  </div>
                  <div className="p-4 rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/40 dark:bg-emerald-950/20">
                    <div className="flex items-center gap-2 text-xs font-semibold text-emerald-800 dark:text-emerald-300">
                      <CheckCircle2 className="w-4 h-4" />
                      {integrations.builtInMediaEngines.videoStudioRenderer.name}
                    </div>
                    <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                      {integrations.builtInMediaEngines.videoStudioRenderer.description}
                    </p>
                  </div>
                </div>
              </div>
            ) : (
              <div className="py-6 text-xs text-slate-500 flex items-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin" />
                Loading centralized service diagnostics...
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: AI USAGE & COST MONITOR */}
      {activeTab === 'usage' && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  Gemini API Usage & Estimated Generation Cost
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Live server-side telemetry across all Orbit Haus AI endpoints (estimates based on token volume).
                </p>
              </div>
              <div className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
                ${(usageSummary?.totalEstimatedCostUsd || 0).toFixed(4)} / $
                {platformConfig.monthlyAiBudgetUsd} monthly budget ({budgetPct}%)
              </div>
            </div>

            <div className="w-full h-2.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
              <div
                className="h-full bg-violet-600 rounded-full transition-all"
                style={{ width: `${budgetPct}%` }}
              />
            </div>

            {usageSummary && Object.keys(usageSummary.byOperation).length > 0 ? (
              <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2">
                {Object.entries(usageSummary.byOperation).map(([op, stats]) => (
                  <div
                    key={op}
                    className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30"
                  >
                    <div className="text-xs font-mono font-semibold text-slate-800 dark:text-slate-100 truncate">
                      {op}
                    </div>
                    <div className="mt-1.5 flex items-baseline justify-between font-mono tabular-nums">
                      <span className="text-sm font-bold text-slate-900 dark:text-white">
                        {stats.calls} calls
                      </span>
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        ${stats.estimatedCostUsd.toFixed(4)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                No AI calls recorded since the last server start. Generate content, run Brand Learning, or request an AI Marketing Manager plan to inspect live usage metrics here.
              </p>
            )}

            {usageSummary && usageSummary.recent.length > 0 && (
              <div className="pt-4 border-t border-slate-200 dark:border-slate-800 overflow-x-auto">
                <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-3">
                  Recent AI Calls
                </h4>
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                      <th className="py-2 pr-3 font-medium">Operation</th>
                      <th className="py-2 pr-3 font-medium">Model</th>
                      <th className="py-2 pr-3 font-medium">Actor</th>
                      <th className="py-2 pr-3 font-medium">Est. Tokens</th>
                      <th className="py-2 pr-3 font-medium">Est. Cost</th>
                      <th className="py-2 text-right font-medium">Time</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono">
                    {usageSummary.recent.map((r) => (
                      <tr key={r.id}>
                        <td className="py-2.5 pr-3 text-slate-900 dark:text-slate-100">{r.operation}</td>
                        <td className="py-2.5 pr-3 text-slate-500">{r.model}</td>
                        <td className="py-2.5 pr-3 text-slate-600 dark:text-slate-300">{r.actorEmail}</td>
                        <td className="py-2.5 pr-3 tabular-nums text-slate-600 dark:text-slate-300">
                          {r.estimatedInputTokens} in / {r.estimatedOutputTokens} out
                        </td>
                        <td className="py-2.5 pr-3 tabular-nums text-emerald-600 dark:text-emerald-400">
                          ${r.estimatedCostUsd.toFixed(5)}
                        </td>
                        <td className="py-2.5 text-right text-slate-400 text-[11px]">
                          {formatTimestamp(r.timestamp)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 5: SYSTEM ACTIVITY LOGS */}
      {activeTab === 'logs' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                Agency-Wide System Logs & Team Activity
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Immutable Firestore audit trail of member role updates, client governance changes, content approvals, and publishing actions.
              </p>
            </div>
            <input
              type="text"
              value={logSearch}
              onChange={(e) => setLogSearch(e.target.value)}
              placeholder="Filter by email, client, or action..."
              className="px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white sm:w-64"
            />
          </div>

          {filteredLogs.length === 0 ? (
            <p className="py-6 text-xs text-slate-500 dark:text-slate-400">
              No matching agency activity events yet.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <th className="py-2.5 pr-3 font-medium">Action</th>
                    <th className="py-2.5 pr-3 font-medium">Client</th>
                    <th className="py-2.5 pr-3 font-medium">Actor & Role</th>
                    <th className="py-2.5 pr-3 font-medium">Details</th>
                    <th className="py-2.5 text-right font-medium">Recorded</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredLogs.map((log) => (
                    <tr key={log.id}>
                      <td className="py-3 pr-3 font-mono font-semibold text-slate-900 dark:text-slate-100">
                        {log.action.replace(/_/g, ' ')}
                      </td>
                      <td className="py-3 pr-3 text-slate-700 dark:text-slate-200">
                        {log.businessName || 'Organization'}
                      </td>
                      <td className="py-3 pr-3">
                        <div className="font-mono text-[11px] text-slate-700 dark:text-slate-200">
                          {log.actorEmail}
                        </div>
                        {log.actorRole && (
                          <div className="text-[11px] text-slate-400">{log.actorRole}</div>
                        )}
                      </td>
                      <td className="py-3 pr-3 text-slate-600 dark:text-slate-300 max-w-md truncate">
                        {log.details || log.resourceType}
                      </td>
                      <td className="py-3 text-right text-[11px] text-slate-400 whitespace-nowrap">
                        {formatTimestamp(log.createdAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
      {/* TAB 6: GOOGLE DRIVE ZERO-COST STORAGE & MIGRATION */}
      {activeTab === 'drive' && (
        <OrbitDriveAdminTab
          businesses={businesses}
          currentMember={currentMember}
          isSuperAdmin={isSuperAdmin}
          onRefreshAgencyData={onRefreshAgencyData}
        />
      )}
    </div>
  );
}

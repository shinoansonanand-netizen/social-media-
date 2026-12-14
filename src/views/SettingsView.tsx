import React, { useEffect, useState } from 'react';
import {
  Building2,
  Check,
  Copy,
  History,
  KeyRound,
  Save,
  ShieldCheck,
  Trash2,
  UserPlus,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import { authFetch } from '../lib/firebase';
import {
  addBusinessMember,
  deleteBusinessWorkspace,
  logAuditEvent,
  removeBusinessMember,
  updateBusinessMemberRole,
  updateBusinessWorkspace,
} from '../lib/firestoreService';
import {
  ORBIT_HAUS_ORG,
  ORG_ROLE_META,
  PLATFORM_META,
  type AuditLogItem,
  type AutomationSettings,
  type Business,
  type BusinessMember,
  type BusinessRole,
  type OAuthPlatformConfigStatus,
  type OrgRole,
} from '../types';
import { AutomationSettingsView } from './AutomationSettingsView';

const ASSIGNABLE_ROLES: Array<Exclude<BusinessRole, 'owner'>> = [
  'admin',
  'manager',
  'analyst',
  'viewer',
];

const ROLE_DESCRIPTIONS: Record<BusinessRole, string> = {
  owner: 'Full workspace ownership, billing, member management, and deletion rights',
  admin: 'Manage integrations, campaigns, team members, and workspace settings',
  manager: 'Create content calendars, campaigns, competitor records, and executive reports',
  analyst: 'View analytics, run AI diagnostics, and export performance reports',
  viewer: 'Read-only access to dashboards and exported reports',
};

interface SettingsViewProps {
  user: User;
  orgRole: OrgRole;
  businesses: Business[];
  activeBusiness: Business;
  members: BusinessMember[];
  auditLogs: AuditLogItem[];
  automationSettings?: AutomationSettings;
  onAutomationSaved?: (updated: AutomationSettings) => void;
  onOpenAdminConsole?: () => void;
  onRefresh: () => Promise<void>;
  onBusinessDeleted: (deletedId: string) => Promise<void>;
}

export function SettingsView({
  user,
  orgRole,
  businesses,
  activeBusiness,
  members,
  auditLogs,
  automationSettings,
  onAutomationSaved,
  onOpenAdminConsole,
  onRefresh,
  onBusinessDeleted,
}: SettingsViewProps) {
  const isAgencyAdmin = orgRole === 'super_admin' || orgRole === 'agency_admin';
  // Business Profile Form
  const [name, setName] = useState(activeBusiness.name);
  const [category, setCategory] = useState(activeBusiness.category);
  const [description, setDescription] = useState(activeBusiness.description || '');
  const [location, setLocation] = useState(activeBusiness.location || '');
  const [targetAudience, setTargetAudience] = useState(activeBusiness.targetAudience || '');
  const [brandTone, setBrandTone] = useState(activeBusiness.brandTone || '');
  const [website, setWebsite] = useState(activeBusiness.website || '');
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileNotice, setProfileNotice] = useState<string | null>(null);

  // Team Member Form
  const [memberEmail, setMemberEmail] = useState('');
  const [memberName, setMemberName] = useState('');
  const [memberRole, setMemberRole] = useState<Exclude<BusinessRole, 'owner'>>('manager');
  const [addingMember, setAddingMember] = useState(false);

  // OAuth status reference
  const [oauthConfigs, setOauthConfigs] = useState<OAuthPlatformConfigStatus[]>([]);
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);
  const [deletingBiz, setDeletingBiz] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setName(activeBusiness.name);
    setCategory(activeBusiness.category);
    setDescription(activeBusiness.description || '');
    setLocation(activeBusiness.location || '');
    setTargetAudience(activeBusiness.targetAudience || '');
    setBrandTone(activeBusiness.brandTone || '');
    setWebsite(activeBusiness.website || '');
    setConfirmDelete(false);
  }, [activeBusiness]);

  useEffect(() => {
    let active = true;
    authFetch('/api/oauth/config-status')
      .then((r) => r.json())
      .then((data: { platforms?: OAuthPlatformConfigStatus[] }) => {
        if (active && Array.isArray(data.platforms)) {
          setOauthConfigs(data.platforms);
        }
      })
      .catch(() => {
        // Non-critical reference table
      });
    return () => {
      active = false;
    };
  }, []);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSavingProfile(true);
    setError(null);
    setProfileNotice(null);
    try {
      await updateBusinessWorkspace(activeBusiness.id, {
        name: name.trim(),
        category: category.trim(),
        description: description.trim(),
        location: location.trim(),
        targetAudience: targetAudience.trim(),
        brandTone: brandTone.trim(),
        website: website.trim(),
      });
      await logAuditEvent(
        activeBusiness.id,
        user,
        'UPDATE_BUSINESS_PROFILE',
        'business',
        activeBusiness.id,
        `Updated business profile for "${name.trim()}"`,
      );
      setProfileNotice('Workspace profile saved.');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update workspace profile');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleAddMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!memberEmail.trim() || !memberName.trim()) return;
    setAddingMember(true);
    setError(null);
    try {
      await addBusinessMember(activeBusiness.id, user.uid, {
        email: memberEmail.trim(),
        displayName: memberName.trim(),
        role: memberRole,
      });
      await logAuditEvent(
        activeBusiness.id,
        user,
        'ADD_TEAM_MEMBER',
        'member',
        memberEmail.trim(),
        `Added ${memberName.trim()} (${memberEmail.trim()}) as ${memberRole}`,
      );
      setMemberEmail('');
      setMemberName('');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add member');
    } finally {
      setAddingMember(false);
    }
  };

  const handleRoleChange = async (member: BusinessMember, nextRole: Exclude<BusinessRole, 'owner'>) => {
    setError(null);
    try {
      await updateBusinessMemberRole(activeBusiness.id, member.uid, nextRole);
      await logAuditEvent(
        activeBusiness.id,
        user,
        'UPDATE_MEMBER_ROLE',
        'member',
        member.uid,
        `Changed role for ${member.email} to ${nextRole}`,
      );
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update role');
    }
  };

  const handleRemoveMember = async (member: BusinessMember) => {
    setError(null);
    try {
      await removeBusinessMember(activeBusiness.id, member.uid);
      await logAuditEvent(
        activeBusiness.id,
        user,
        'REMOVE_TEAM_MEMBER',
        'member',
        member.uid,
        `Removed ${member.email} from workspace`,
      );
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove member');
    }
  };

  const handleDeleteWorkspace = async () => {
    if (businesses.length <= 1) return;
    setDeletingBiz(true);
    setError(null);
    try {
      await deleteBusinessWorkspace(activeBusiness.id);
      await onBusinessDeleted(activeBusiness.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete workspace');
      setDeletingBiz(false);
    }
  };

  const handleCopy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedUrl(text);
      setTimeout(() => setCopiedUrl(null), 1600);
    } catch {
      // Clipboard blocked
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Workspace Settings & Governance
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Client workspace settings for {activeBusiness.name} under {ORBIT_HAUS_ORG.name}.
          </p>
        </div>
        {isAgencyAdmin && onOpenAdminConsole && (
          <button
            type="button"
            onClick={onOpenAdminConsole}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-700 rounded-lg transition-colors self-start sm:self-auto"
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            Open Orbit Haus Admin Console
          </button>
        )}
      </div>

      {/* Parent Organization Ownership & Active Role Card */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="text-xs font-semibold text-violet-600 dark:text-violet-400">
            Parent Organization: {ORBIT_HAUS_ORG.name} · {ORBIT_HAUS_ORG.platformName}
          </div>
          <div className="text-sm font-semibold text-slate-900 dark:text-white">
            Your Access Tier: {ORG_ROLE_META[orgRole].label}
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {ORG_ROLE_META[orgRole].description}
          </p>
        </div>
        <div className="text-xs text-slate-500 dark:text-slate-400 sm:text-right shrink-0">
          <div>Client Status: <span className="font-semibold capitalize text-slate-800 dark:text-slate-200">{activeBusiness.projectStatus || 'active'}</span></div>
          <div className="mt-0.5">Owner: {ORBIT_HAUS_ORG.name}</div>
        </div>
      </div>

      {automationSettings && onAutomationSaved && (
        <AutomationSettingsView
          business={activeBusiness}
          ownerId={user.uid}
          isOwner={isAgencyAdmin || orgRole === 'account_manager'}
          settings={automationSettings}
          onSettingsSaved={onAutomationSaved}
        />
      )}

      {error && (
        <div className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Business Profile */}
      <form
        onSubmit={handleSaveProfile}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5"
      >
        <div className="flex items-center gap-2">
          <Building2 className="w-4 h-4 text-violet-600 dark:text-violet-400" />
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Business & Brand Profile
          </h3>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Business Name
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Category / Industry
            </label>
            <input
              type="text"
              required
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Location
            </label>
            <input
              type="text"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="e.g., Austin, TX"
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Website URL
            </label>
            <input
              type="url"
              value={website}
              onChange={(e) => setWebsite(e.target.value)}
              placeholder="https://example.com"
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Brand Tone
            </label>
            <input
              type="text"
              value={brandTone}
              onChange={(e) => setBrandTone(e.target.value)}
              placeholder="e.g., Warm, authoritative, craft-focused"
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Target Audience
            </label>
            <input
              type="text"
              value={targetAudience}
              onChange={(e) => setTargetAudience(e.target.value)}
              placeholder="e.g., Local professionals & food enthusiasts aged 25-44"
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            />
          </div>
          <div className="md:col-span-2">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Business Description
            </label>
            <textarea
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Briefly describe your products, value proposition, and social media goals..."
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <span className="text-xs text-emerald-700 dark:text-emerald-400">
            {profileNotice || ''}
          </span>
          <button
            type="submit"
            disabled={savingProfile}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-700 rounded-lg disabled:opacity-60"
          >
            <Save className="w-3.5 h-3.5" />
            {savingProfile ? 'Saving...' : 'Save Workspace Profile'}
          </button>
        </div>
      </form>

      {/* Team & Role-Based Access Control */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-violet-600 dark:text-violet-400" />
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Team Members & Role-Based Access Control (RBAC)
          </h3>
        </div>

        <form onSubmit={handleAddMember} className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <input
            type="text"
            required
            value={memberName}
            onChange={(e) => setMemberName(e.target.value)}
            placeholder="Full name"
            className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
          />
          <input
            type="email"
            required
            value={memberEmail}
            onChange={(e) => setMemberEmail(e.target.value)}
            placeholder="teammate@company.com"
            className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
          />
          <select
            value={memberRole}
            onChange={(e) => setMemberRole(e.target.value as Exclude<BusinessRole, 'owner'>)}
            className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
          >
            {ASSIGNABLE_ROLES.map((r) => (
              <option key={r} value={r}>
                {r.charAt(0).toUpperCase() + r.slice(1)}
              </option>
            ))}
          </select>
          <button
            type="submit"
            disabled={addingMember}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-slate-900 dark:bg-violet-600 hover:bg-slate-800 dark:hover:bg-violet-700 rounded-lg disabled:opacity-60"
          >
            <UserPlus className="w-3.5 h-3.5" />
            {addingMember ? 'Adding...' : 'Add Member'}
          </button>
        </form>

        <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200/80 dark:border-slate-800 rounded-lg">
          {members.map((m) => (
            <div
              key={m.id}
              className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
            >
              <div className="min-w-0">
                <p className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {m.displayName}
                </p>
                <p className="text-slate-500 dark:text-slate-400 truncate">{m.email}</p>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  {ROLE_DESCRIPTIONS[m.role]}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {m.role === 'owner' ? (
                  <span className="text-xs font-semibold text-violet-700 dark:text-violet-400">
                    Owner
                  </span>
                ) : (
                  <>
                    <select
                      value={m.role}
                      onChange={(e) =>
                        handleRoleChange(m, e.target.value as Exclude<BusinessRole, 'owner'>)
                      }
                      className="px-2.5 py-1 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    >
                      {ASSIGNABLE_ROLES.map((r) => (
                        <option key={r} value={r}>
                          {r.charAt(0).toUpperCase() + r.slice(1)}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => handleRemoveMember(m)}
                      className="p-1.5 text-slate-400 hover:text-red-600 dark:hover:text-red-400 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
                      title="Remove member"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* OAuth Integration & Developer Callback Reference */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
        <div className="flex items-center gap-2">
          <KeyRound className="w-4 h-4 text-violet-600 dark:text-violet-400" />
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Official OAuth 2.0 Redirect URIs & Server Configuration
          </h3>
        </div>
        <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
          Configure platform OAuth client IDs and secrets via your server environment variables (never in browser code). Register these exact callback URLs in each developer portal:
        </p>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                <th className="py-2.5 pr-4 font-semibold">Platform</th>
                <th className="py-2.5 pr-4 font-semibold">Status</th>
                <th className="py-2.5 pr-4 font-semibold">Callback URL</th>
                <th className="py-2.5 font-semibold">Required Server Env Vars</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {oauthConfigs.map((cfg) => (
                <tr key={cfg.platform}>
                  <td className="py-3 pr-4 font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                    {PLATFORM_META[cfg.platform]?.name || cfg.platform}
                  </td>
                  <td className="py-3 pr-4 whitespace-nowrap">
                    <span
                      className={`font-semibold ${
                        cfg.configured
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-amber-700 dark:text-amber-400'
                      }`}
                    >
                      {cfg.configured ? 'Configured' : 'Needs Credentials'}
                    </span>
                  </td>
                  <td className="py-3 pr-4">
                    <div className="flex items-center gap-2">
                      <code className="font-mono text-[11px] text-slate-700 dark:text-slate-300 break-all">
                        {cfg.callbackUrl}
                      </code>
                      <button
                        type="button"
                        onClick={() => handleCopy(cfg.callbackUrl)}
                        className="p-1 text-slate-400 hover:text-violet-600 shrink-0"
                        title="Copy callback URL"
                      >
                        {copiedUrl === cfg.callbackUrl ? (
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </td>
                  <td className="py-3 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    {cfg.requiredEnvVars.join(', ')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Audit Log */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
        <div className="flex items-center gap-2">
          <History className="w-4 h-4 text-violet-600 dark:text-violet-400" />
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Workspace Audit Log
          </h3>
        </div>
        {auditLogs.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            No workspace actions recorded yet.
          </p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-72 overflow-y-auto">
            {auditLogs.slice(0, 25).map((log) => (
              <div key={log.id} className="py-2.5 flex items-start justify-between gap-4 text-xs">
                <div className="min-w-0">
                  <p className="font-medium text-slate-900 dark:text-slate-100">
                    {log.action.replace(/_/g, ' ')}
                  </p>
                  <p className="text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                    {log.details || `${log.resourceType} ${log.resourceId || ''}`}
                  </p>
                </div>
                <span className="text-[11px] text-slate-400 shrink-0">{log.actorEmail}</span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Danger Zone (Orbit Haus Admins only) */}
      {isAgencyAdmin && businesses.length > 1 && (
        <section className="bg-white dark:bg-slate-900 border border-red-200 dark:border-red-900/60 rounded-xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h3 className="text-sm font-semibold text-red-700 dark:text-red-400">
              Delete Workspace
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Remove “{activeBusiness.name}” from your business list. At least one workspace must remain active.
            </p>
          </div>
          {!confirmDelete ? (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="px-3.5 py-2 text-xs font-semibold text-red-700 dark:text-red-400 border border-red-300 dark:border-red-800 hover:bg-red-50 dark:hover:bg-red-950/50 rounded-lg whitespace-nowrap self-start sm:self-auto"
            >
              Delete Workspace
            </button>
          ) : (
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingBiz}
                onClick={handleDeleteWorkspace}
                className="px-3.5 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg disabled:opacity-60 whitespace-nowrap"
              >
                {deletingBiz ? 'Deleting...' : 'Confirm Permanent Delete'}
              </button>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

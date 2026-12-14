import React, { useState } from 'react';
import {
  Archive,
  ArrowLeft,
  ArrowUpRight,
  Building2,
  Check,
  Edit3,
  Globe,
  MapPin,
  PauseCircle,
  PlayCircle,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { compressImageToDataUrl } from '../lib/imageUploadUtils';
import type { Business, ProjectTab } from '../types';

const PROJECT_TABS: Array<{ id: ProjectTab; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'brand-profile', label: 'Brand Profile' },
  { id: 'social-accounts', label: 'Social Accounts' },
  { id: 'content-factory', label: 'AI Content Factory' },
  { id: 'video-studio', label: 'Video Studio' },
  { id: 'calendar', label: 'Content Calendar' },
  { id: 'approvals', label: 'Approvals' },
  { id: 'analytics', label: 'Analytics' },
  { id: 'campaigns', label: 'Campaigns' },
  { id: 'automation', label: 'Automation Settings' },
];

const MARKETING_OBJECTIVES = [
  'Increase followers',
  'Increase engagement',
  'Generate leads',
  'Generate sales',
  'Increase website traffic',
  'Build brand awareness',
  'Promote products and services',
];

const BUSINESS_CATEGORIES = [
  'Digital Marketing Agency Client',
  'E-Commerce & Retail',
  'Restaurant & Hospitality',
  'Fashion & Apparel Brand',
  'Educational Institution & Coaching',
  'Real Estate & Property',
  'SaaS & Technology',
  'Healthcare & Wellness',
  'Creator / Personal Brand',
];

interface OnboardingPayload {
  name: string;
  category: string;
  description: string;
  website: string;
  location: string;
  contactInfo: string;
  productsAndServices: string;
  uniqueSellingPoints: string;
  targetAudience: string;
  mainCompetitors: string;
  marketingObjectives: string[];
  brandTone: string;
  primaryColor: string;
  secondaryColor: string;
  typographyPreference: string;
  visualStyle: string;
  logoDataUrl: string;
  brandGuidelinesNotes: string;
}

const EMPTY_FORM: OnboardingPayload = {
  name: '',
  category: 'E-Commerce & Retail',
  description: '',
  website: '',
  location: '',
  contactInfo: '',
  productsAndServices: '',
  uniqueSellingPoints: '',
  targetAudience: '',
  mainCompetitors: '',
  marketingObjectives: ['Increase engagement', 'Generate leads', 'Build brand awareness'],
  brandTone: 'Confident, clear, and customer-focused',
  primaryColor: '#6D28D9',
  secondaryColor: '#0F172A',
  typographyPreference: 'Modern Geometric Sans',
  visualStyle: 'Clean Editorial & High-Contrast',
  logoDataUrl: '',
  brandGuidelinesNotes: '',
};

interface ClientProjectsViewProps {
  businesses: Business[];
  activeBusiness: Business;
  canManageProjects: boolean;
  canSuspendOrDelete: boolean;
  onSelectBusiness: (id: string) => void;
  onCreateProject: (input: OnboardingPayload) => Promise<void>;
  onUpdateProject: (id: string, patch: Partial<Business>) => Promise<void>;
  onDeleteProject: (id: string) => Promise<void>;
  renderProjectTab: (tab: ProjectTab) => React.ReactNode;
}

export function ClientProjectsView({
  businesses,
  activeBusiness,
  canManageProjects,
  canSuspendOrDelete,
  onSelectBusiness,
  onCreateProject,
  onUpdateProject,
  onDeleteProject,
  renderProjectTab,
}: ClientProjectsViewProps) {
  const [workspaceOpen, setWorkspaceOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<ProjectTab>('overview');
  const [filterStatus, setFilterStatus] = useState<'active' | 'suspended' | 'archived' | 'all'>('active');
  const [search, setSearch] = useState('');

  // Onboarding / Edit modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [form, setForm] = useState<OnboardingPayload>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const filteredProjects = businesses.filter((b) => {
    const status = b.projectStatus || 'active';
    if (filterStatus !== 'all' && status !== filterStatus) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      return (
        b.name.toLowerCase().includes(q) ||
        (b.category || '').toLowerCase().includes(q) ||
        (b.location || '').toLowerCase().includes(q)
      );
    }
    return true;
  });

  const openCreateModal = () => {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setStep(1);
    setError(null);
    setModalOpen(true);
  };

  const openEditModal = (biz: Business) => {
    setEditingId(biz.id);
    setForm({
      name: biz.name || '',
      category: biz.category || 'E-Commerce & Retail',
      description: biz.description || '',
      website: biz.website || '',
      location: biz.location || '',
      contactInfo: biz.contactInfo || '',
      productsAndServices: biz.productsAndServices || '',
      uniqueSellingPoints: biz.uniqueSellingPoints || '',
      targetAudience: biz.targetAudience || '',
      mainCompetitors: biz.mainCompetitors || '',
      marketingObjectives: biz.marketingObjectives?.length
        ? biz.marketingObjectives
        : ['Increase engagement', 'Build brand awareness'],
      brandTone: biz.brandTone || 'Confident, clear, and customer-focused',
      primaryColor: biz.primaryColor || '#6D28D9',
      secondaryColor: biz.secondaryColor || '#0F172A',
      typographyPreference: biz.typographyPreference || 'Modern Geometric Sans',
      visualStyle: biz.visualStyle || 'Clean Editorial & High-Contrast',
      logoDataUrl: biz.logoDataUrl || '',
      brandGuidelinesNotes: biz.brandGuidelinesNotes || '',
    });
    setStep(1);
    setError(null);
    setModalOpen(true);
  };

  const toggleObjective = (obj: string) => {
    setForm((prev) => ({
      ...prev,
      marketingObjectives: prev.marketingObjectives.includes(obj)
        ? prev.marketingObjectives.filter((o) => o !== obj)
        : [...prev.marketingObjectives, obj],
    }));
  };

  const handleLogoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressImageToDataUrl(file, {
        maxDimension: 420,
        maxBytes: 155_000,
      });
      setForm((prev) => ({ ...prev, logoDataUrl: compressed.dataUrl }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to process logo image.');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) {
      setError('Business name is required.');
      setStep(1);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      if (editingId) {
        await onUpdateProject(editingId, form);
      } else {
        await onCreateProject(form);
        setWorkspaceOpen(true);
        setActiveTab('overview');
      }
      setModalOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save client project.');
    } finally {
      setSaving(false);
    }
  };

  const handleOpenWorkspace = (bizId: string, tab: ProjectTab = 'overview') => {
    onSelectBusiness(bizId);
    setActiveTab(tab);
    setWorkspaceOpen(true);
  };

  // Dedicated 10-Tab Client Project Workspace View
  if (workspaceOpen) {
    return (
      <div className="space-y-6">
        {/* Project Workspace Header */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="p-5 flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-3.5 min-w-0">
              <button
                type="button"
                onClick={() => setWorkspaceOpen(false)}
                className="p-2 text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors shrink-0"
                title="Back to all client projects"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
              <div
                className="w-11 h-11 rounded-xl flex items-center justify-center text-white font-bold text-sm shrink-0 overflow-hidden border border-slate-200 dark:border-slate-700"
                style={{ backgroundColor: activeBusiness.primaryColor || '#6D28D9' }}
              >
                {activeBusiness.logoDataUrl ? (
                  <img
                    src={activeBusiness.logoDataUrl}
                    alt={activeBusiness.name}
                    className="w-full h-full object-contain bg-white p-1"
                  />
                ) : (
                  activeBusiness.name.slice(0, 2).toUpperCase()
                )}
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h2 className="text-lg font-bold text-slate-900 dark:text-white truncate">
                    {activeBusiness.name}
                  </h2>
                  <span className="text-xs text-slate-400">•</span>
                  <span className="text-xs text-slate-500 dark:text-slate-400 truncate">
                    {activeBusiness.category}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {activeBusiness.location && (
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="w-3 h-3" />
                      {activeBusiness.location}
                    </span>
                  )}
                  {activeBusiness.website && (
                    <span className="inline-flex items-center gap-1">
                      <Globe className="w-3 h-3" />
                      {activeBusiness.website.replace(/^https?:\/\//, '')}
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {canManageProjects && (
                <button
                  type="button"
                  onClick={() => openEditModal(activeBusiness)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  Edit Client Info
                </button>
              )}
              <button
                type="button"
                onClick={() => setWorkspaceOpen(false)}
                className="px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg"
              >
                All Clients ({businesses.length})
              </button>
            </div>
          </div>

          {/* Dedicated 10-Tab Bar */}
          <div className="px-3 pt-2 flex items-center gap-1 overflow-x-auto">
            {PROJECT_TABS.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`px-3.5 py-2.5 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'border-violet-600 text-violet-700 dark:text-violet-300'
                      : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Active Project Tab Content */}
        <div>{renderProjectTab(activeTab)}</div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
            Client Projects
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Isolated client workspaces permanently owned by The Orbit Haus — each with dedicated
            social connections, Brand Knowledge Profile, AI Content Factory, Video Studio, Calendar,
            and Approvals.
          </p>
        </div>
        {canSuspendOrDelete && (
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-violet-600 hover:bg-violet-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            Create New Client Project
          </button>
        )}
      </div>

      {/* Filter & Search Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-1">
          {(['active', 'suspended', 'archived', 'all'] as const).map((status) => (
            <button
              key={status}
              type="button"
              onClick={() => setFilterStatus(status)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md capitalize transition-colors ${
                filterStatus === status
                  ? 'bg-slate-900 dark:bg-violet-600 text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {status} (
              {status === 'all'
                ? businesses.length
                : businesses.filter((b) => (b.projectStatus || 'active') === status).length}
              )
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search clients by name or industry..."
            className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-violet-500"
          />
        </div>
      </div>

      {/* Client Project Cards */}
      {filteredProjects.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-12 text-center">
          <Building2 className="w-8 h-8 text-slate-400 mx-auto mb-3" />
          <p className="text-sm font-semibold text-slate-900 dark:text-white">
            No matching client projects
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Create a new client workspace or switch the status filter above.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {filteredProjects.map((biz) => {
            const isCurrent = biz.id === activeBusiness.id;
            const isArchived = biz.projectStatus === 'archived';
            return (
              <div
                key={biz.id}
                className={`bg-white dark:bg-slate-900 rounded-xl border transition-all flex flex-col justify-between p-5 ${
                  isCurrent
                    ? 'border-violet-500 dark:border-violet-500 ring-1 ring-violet-500/20'
                    : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className="w-11 h-11 rounded-xl flex items-center justify-center text-white font-bold text-sm shrink-0 overflow-hidden border border-slate-200 dark:border-slate-700"
                        style={{ backgroundColor: biz.primaryColor || '#6D28D9' }}
                      >
                        {biz.logoDataUrl ? (
                          <img
                            src={biz.logoDataUrl}
                            alt={biz.name}
                            className="w-full h-full object-contain bg-white p-1"
                          />
                        ) : (
                          biz.name.slice(0, 2).toUpperCase()
                        )}
                      </div>
                      <div className="min-w-0">
                        <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                          {biz.name}
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                          {biz.category}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <span
                        className="w-3.5 h-3.5 rounded-full border border-slate-200 dark:border-slate-700"
                        style={{ backgroundColor: biz.primaryColor || '#6D28D9' }}
                        title="Primary Brand Color"
                      />
                      <span
                        className="w-3.5 h-3.5 rounded-full border border-slate-200 dark:border-slate-700"
                        style={{ backgroundColor: biz.secondaryColor || '#0F172A' }}
                        title="Secondary Brand Color"
                      />
                    </div>
                  </div>

                  {biz.description ? (
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-3 line-clamp-2 leading-relaxed">
                      {biz.description}
                    </p>
                  ) : (
                    <p className="text-xs text-slate-400 dark:text-slate-500 mt-3">
                      {biz.targetAudience
                        ? `Target: ${biz.targetAudience}`
                        : 'Configure brand identity and connect official social accounts inside this workspace.'}
                    </p>
                  )}

                  <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
                    {biz.location && <span>{biz.location}</span>}
                    {biz.website && (
                      <span className="truncate max-w-[160px]">
                        {biz.website.replace(/^https?:\/\//, '')}
                      </span>
                    )}
                    <span
                      className={`font-medium ${
                        biz.projectStatus === 'suspended'
                          ? 'text-red-600 dark:text-red-400'
                          : isArchived
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {biz.projectStatus === 'suspended'
                        ? 'Suspended'
                        : isArchived
                          ? 'Archived'
                          : isCurrent
                            ? 'Active Workspace'
                            : 'Ready'}
                    </span>
                  </div>
                </div>

                {/* Card Actions */}
                <div className="mt-5 pt-4 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => handleOpenWorkspace(biz.id, 'overview')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 dark:bg-violet-600 hover:bg-slate-800 dark:hover:bg-violet-700 rounded-lg transition-colors"
                  >
                    Open Project
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </button>

                  <div className="flex items-center gap-1">
                    {canManageProjects && (
                      <button
                        type="button"
                        onClick={() => openEditModal(biz)}
                        title="Edit project details"
                        className="p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-white rounded-md hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {canSuspendOrDelete && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateProject(biz.id, {
                              projectStatus:
                                biz.projectStatus === 'suspended' ? 'active' : 'suspended',
                            })
                          }
                          title={
                            biz.projectStatus === 'suspended'
                              ? 'Reactivate client project'
                              : 'Suspend client project'
                          }
                          className="p-1.5 text-slate-500 hover:text-amber-600 dark:hover:text-amber-400 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          {biz.projectStatus === 'suspended' ? (
                            <PlayCircle className="w-3.5 h-3.5 text-emerald-500" />
                          ) : (
                            <PauseCircle className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateProject(biz.id, {
                              projectStatus: isArchived ? 'active' : 'archived',
                            })
                          }
                          title={isArchived ? 'Restore client project' : 'Archive client project'}
                          className="p-1.5 text-slate-500 hover:text-amber-600 dark:hover:text-amber-400 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          {isArchived ? (
                            <RotateCcw className="w-3.5 h-3.5" />
                          ) : (
                            <Archive className="w-3.5 h-3.5" />
                          )}
                        </button>
                        {businesses.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(biz.id)}
                            title="Delete client project"
                            className="p-1.5 text-slate-500 hover:text-red-600 dark:hover:text-red-400 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {confirmDeleteId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Delete Client Project?
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              This removes the client workspace from your agency dashboard. You can archive the
              project instead if you want to keep its records safely stored.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteId(null)}
                className="px-3.5 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  const id = confirmDeleteId;
                  setConfirmDeleteId(null);
                  await onDeleteProject(id);
                }}
                className="px-3.5 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg"
              >
                Delete Project
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Multi-Step Client Onboarding / Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 overflow-y-auto">
          <div className="w-full max-w-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl overflow-hidden my-6">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  {editingId ? 'Edit Client Project' : 'Create New Client Project'}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Step {step} of 3 —{' '}
                  {step === 1
                    ? 'Business Information'
                    : step === 2
                      ? 'Brand Identity & Visual System'
                      : 'Marketing Objectives'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Stepper Progress */}
            <div className="grid grid-cols-3 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold">
              {[
                { n: 1 as const, label: '1. Business Info' },
                { n: 2 as const, label: '2. Brand Identity' },
                { n: 3 as const, label: '3. Objectives' },
              ].map((s) => (
                <button
                  key={s.n}
                  type="button"
                  onClick={() => setStep(s.n)}
                  className={`py-2.5 text-center border-b-2 transition-colors ${
                    step === s.n
                      ? 'border-violet-600 text-violet-700 dark:text-violet-300 bg-violet-50/40 dark:bg-violet-950/20'
                      : 'border-transparent text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>

            <form onSubmit={handleSubmit} className="p-6 space-y-4 max-h-[70vh] overflow-y-auto">
              {error && (
                <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                  {error}
                </div>
              )}

              {step === 1 && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Business Name *
                      </label>
                      <input
                        type="text"
                        required
                        value={form.name}
                        onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                        placeholder="e.g., MindEdge, Restaurant ABC, Fashion Brand XYZ"
                        className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Business Category
                      </label>
                      <select
                        value={form.category}
                        onChange={(e) => setForm((p) => ({ ...p, category: e.target.value }))}
                        className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                      >
                        {BUSINESS_CATEGORIES.map((c) => (
                          <option key={c}>{c}</option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Business Description
                    </label>
                    <textarea
                      rows={2}
                      value={form.description}
                      onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))}
                      placeholder="What does this client do and why do customers choose them?"
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Website URL
                      </label>
                      <input
                        type="text"
                        value={form.website}
                        onChange={(e) => setForm((p) => ({ ...p, website: e.target.value }))}
                        placeholder="https://example.com"
                        className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Business Location
                      </label>
                      <input
                        type="text"
                        value={form.location}
                        onChange={(e) => setForm((p) => ({ ...p, location: e.target.value }))}
                        placeholder="e.g., London, UK / Global"
                        className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Contact Info
                      </label>
                      <input
                        type="text"
                        value={form.contactInfo}
                        onChange={(e) => setForm((p) => ({ ...p, contactInfo: e.target.value }))}
                        placeholder="email or phone"
                        className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Products & Services
                      </label>
                      <textarea
                        rows={2}
                        value={form.productsAndServices}
                        onChange={(e) =>
                          setForm((p) => ({ ...p, productsAndServices: e.target.value }))
                        }
                        placeholder="Key offerings, packages, signature menu items, or courses..."
                        className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Unique Selling Points (USPs)
                      </label>
                      <textarea
                        rows={2}
                        value={form.uniqueSellingPoints}
                        onChange={(e) =>
                          setForm((p) => ({ ...p, uniqueSellingPoints: e.target.value }))
                        }
                        placeholder="What differentiates this brand from competitors?"
                        className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Target Audience
                      </label>
                      <input
                        type="text"
                        value={form.targetAudience}
                        onChange={(e) => setForm((p) => ({ ...p, targetAudience: e.target.value }))}
                        placeholder="e.g., Busy professionals 26-45 seeking healthy meals"
                        className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Main Competitors
                      </label>
                      <input
                        type="text"
                        value={form.mainCompetitors}
                        onChange={(e) =>
                          setForm((p) => ({ ...p, mainCompetitors: e.target.value }))
                        }
                        placeholder="e.g., Brand A, Brand B, Local Competitor C"
                        className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                      />
                    </div>
                  </div>
                </div>
              )}

              {step === 2 && (
                <div className="space-y-4">
                  <div className="flex items-center gap-4 p-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                    <div className="w-14 h-14 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 flex items-center justify-center overflow-hidden shrink-0">
                      {form.logoDataUrl ? (
                        <img
                          src={form.logoDataUrl}
                          alt="Logo preview"
                          className="w-full h-full object-contain p-1"
                        />
                      ) : (
                        <span className="text-xs font-bold text-slate-400">LOGO</span>
                      )}
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-slate-900 dark:text-white">
                        Upload Business Logo
                      </p>
                      <label className="mt-1.5 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-violet-700 dark:text-violet-300 bg-violet-50 dark:bg-violet-950/50 rounded-md cursor-pointer">
                        <Upload className="w-3.5 h-3.5" />
                        Choose Image
                        <input
                          type="file"
                          accept="image/*"
                          onChange={handleLogoChange}
                          className="sr-only"
                        />
                      </label>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Primary Brand Colour
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          type="color"
                          value={form.primaryColor}
                          onChange={(e) => setForm((p) => ({ ...p, primaryColor: e.target.value }))}
                          className="w-9 h-9 rounded border border-slate-300 dark:border-slate-700 cursor-pointer"
                        />
                        <input
                          type="text"
                          value={form.primaryColor}
                          onChange={(e) => setForm((p) => ({ ...p, primaryColor: e.target.value }))}
                          className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Secondary Brand Colour
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          type="color"
                          value={form.secondaryColor}
                          onChange={(e) =>
                            setForm((p) => ({ ...p, secondaryColor: e.target.value }))
                          }
                          className="w-9 h-9 rounded border border-slate-300 dark:border-slate-700 cursor-pointer"
                        />
                        <input
                          type="text"
                          value={form.secondaryColor}
                          onChange={(e) =>
                            setForm((p) => ({ ...p, secondaryColor: e.target.value }))
                          }
                          className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                        />
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Typography Preference
                      </label>
                      <select
                        value={form.typographyPreference}
                        onChange={(e) =>
                          setForm((p) => ({ ...p, typographyPreference: e.target.value }))
                        }
                        className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                      >
                        <option>Modern Geometric Sans</option>
                        <option>Editorial Luxury Serif</option>
                        <option>Clean Minimal Grotesk</option>
                        <option>Bold Contemporary Display</option>
                        <option>Technical Monospace Accent</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Visual Style
                      </label>
                      <select
                        value={form.visualStyle}
                        onChange={(e) => setForm((p) => ({ ...p, visualStyle: e.target.value }))}
                        className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                      >
                        <option>Clean Editorial & High-Contrast</option>
                        <option>Warm Lifestyle & Authentic</option>
                        <option>Bold Commercial & Promotional</option>
                        <option>Luxury Minimalist & Monochrome</option>
                        <option>Vibrant Energetic & Youthful</option>
                        <option>Corporate Executive & Structured</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Brand Tone & Communication Guidelines
                    </label>
                    <input
                      type="text"
                      value={form.brandTone}
                      onChange={(e) => setForm((p) => ({ ...p, brandTone: e.target.value }))}
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Brand Guidelines Notes
                    </label>
                    <textarea
                      rows={2}
                      value={form.brandGuidelinesNotes}
                      onChange={(e) =>
                        setForm((p) => ({ ...p, brandGuidelinesNotes: e.target.value }))
                      }
                      placeholder="Key brand rules, preferred CTAs, or compliance guidelines..."
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>
              )}

              {step === 3 && (
                <div className="space-y-4">
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    Select the primary marketing objectives for this client. The AI Content Factory,
                    Video Studio, and AI Marketing Manager align every deliverable to these goals.
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {MARKETING_OBJECTIVES.map((obj) => {
                      const active = form.marketingObjectives.includes(obj);
                      return (
                        <button
                          key={obj}
                          type="button"
                          onClick={() => toggleObjective(obj)}
                          className={`flex items-center justify-between px-3.5 py-2.5 text-xs font-medium rounded-lg border transition-colors text-left ${
                            active
                              ? 'border-violet-600 bg-violet-50 dark:bg-violet-950/40 text-violet-800 dark:text-violet-200'
                              : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                          }`}
                        >
                          <span>{obj}</span>
                          {active && <Check className="w-3.5 h-3.5 text-violet-600 shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Footer Controls */}
              <div className="flex items-center justify-between pt-4 border-t border-slate-200 dark:border-slate-800">
                <div>
                  {step > 1 && (
                    <button
                      type="button"
                      onClick={() => setStep((s) => (s === 3 ? 2 : 1))}
                      className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
                    >
                      Back
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setModalOpen(false)}
                    className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
                  >
                    Cancel
                  </button>
                  {step < 3 ? (
                    <button
                      type="button"
                      onClick={() => setStep((s) => (s === 1 ? 2 : 3))}
                      className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 dark:bg-violet-600 hover:bg-slate-800 dark:hover:bg-violet-700 rounded-lg"
                    >
                      Next Step
                    </button>
                  ) : (
                    <button
                      type="submit"
                      disabled={saving}
                      className="px-5 py-2 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-700 rounded-lg disabled:opacity-60"
                    >
                      {saving
                        ? 'Saving Project...'
                        : editingId
                          ? 'Save Project Changes'
                          : 'Create Client Project'}
                    </button>
                  )}
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

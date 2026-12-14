import React, { useMemo, useState } from 'react';
import {
  Activity,
  BarChart3,
  Bell,
  Building2,
  CalendarRange,
  CheckSquare,
  ChevronDown,
  Compass,
  FileBarChart2,
  Film,
  FolderKanban,
  LayoutDashboard,
  Link2,
  LogOut,
  Menu,
  MessageSquare,
  Moon,
  Plus,
  Settings,
  Shield,
  Sparkles,
  Sun,
  Target,
  X,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import {
  ORBIT_HAUS_ORG,
  ORG_ROLE_META,
  type Business,
  type NavSection,
  type NotificationItem,
  type OrgRole,
} from '../types';

interface NavItemDef {
  id: NavSection;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  adminOnly?: boolean;
  viewerAllowed?: boolean;
}

const NAV_ITEMS: NavItemDef[] = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard, viewerAllowed: true },
  { id: 'orbit-admin', label: 'Orbit Haus Admin', icon: Shield, adminOnly: true },
  { id: 'projects', label: 'Client Projects', icon: FolderKanban, viewerAllowed: true },
  { id: 'accounts', label: 'Connected Accounts', icon: Link2 },
  { id: 'content-factory', label: 'AI Content Factory', icon: Sparkles },
  { id: 'video-studio', label: 'Video Studio', icon: Film },
  { id: 'calendar', label: 'Content Calendar', icon: CalendarRange, viewerAllowed: true },
  { id: 'approvals', label: 'Approval Center', icon: CheckSquare, viewerAllowed: true },
  { id: 'marketing-manager', label: 'AI Marketing Manager', icon: Compass },
  { id: 'analytics', label: 'Analytics', icon: BarChart3, viewerAllowed: true },
  { id: 'competitors', label: 'Competitor Analysis', icon: Target },
  { id: 'reports', label: 'Reports', icon: FileBarChart2, viewerAllowed: true },
  { id: 'settings', label: 'Settings', icon: Settings, viewerAllowed: true },
];

interface WorkspaceShellProps {
  user: User;
  orgRole: OrgRole;
  businesses: Business[];
  activeBusiness: Business;
  pendingApprovalsCount: number;
  onSelectBusiness: (id: string) => void;
  onCreateBusiness: (input: {
    name: string;
    category: string;
    location: string;
    targetAudience: string;
  }) => Promise<void>;
  activeSection: NavSection;
  onNavigate: (section: NavSection) => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onOpenChat: () => void;
  onSignOut: () => void;
  notifications: NotificationItem[];
  onMarkNotifRead: (id: string) => void;
  onToggleDemoMode: (enable: boolean) => Promise<void>;
  demoBusy: boolean;
  children: React.ReactNode;
}

export function WorkspaceShell({
  user,
  orgRole,
  businesses,
  activeBusiness,
  pendingApprovalsCount,
  onSelectBusiness,
  onCreateBusiness,
  activeSection,
  onNavigate,
  theme,
  onToggleTheme,
  onOpenChat,
  onSignOut,
  notifications,
  onMarkNotifRead,
  onToggleDemoMode,
  demoBusy,
  children,
}: WorkspaceShellProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [bizDropdownOpen, setBizDropdownOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [newBizModal, setNewBizModal] = useState(false);
  const [bizName, setBizName] = useState('');
  const [bizCategory, setBizCategory] = useState('E-Commerce & Retail');
  const [bizLocation, setBizLocation] = useState('');
  const [bizAudience, setBizAudience] = useState('');
  const [creatingBiz, setCreatingBiz] = useState(false);

  const isAgencyAdmin = orgRole === 'super_admin' || orgRole === 'agency_admin';
  const isClientViewer = orgRole === 'client_viewer';

  const visibleNavItems = useMemo(() => {
    return NAV_ITEMS.filter((item) => {
      if (item.adminOnly && !isAgencyAdmin) return false;
      if (isClientViewer && !item.viewerAllowed) return false;
      return true;
    });
  }, [isAgencyAdmin, isClientViewer]);

  const unreadCount = notifications.filter((n) => !n.read).length;
  const activeNavLabel = NAV_ITEMS.find((n) => n.id === activeSection)?.label || 'Overview';

  const handleCreateBizSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bizName.trim()) return;
    setCreatingBiz(true);
    try {
      await onCreateBusiness({
        name: bizName.trim(),
        category: bizCategory.trim(),
        location: bizLocation.trim(),
        targetAudience: bizAudience.trim(),
      });
      setBizName('');
      setBizLocation('');
      setBizAudience('');
      setNewBizModal(false);
    } finally {
      setCreatingBiz(false);
    }
  };

  const sidebarContent = (
    <div className="flex flex-col h-full bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800">
      {/* Brand Wordmark */}
      <div className="h-16 px-5 flex items-center justify-between border-b border-slate-200 dark:border-slate-800 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-violet-600 flex items-center justify-center shrink-0">
            <Activity className="w-4 h-4 text-white" />
          </div>
          <div className="min-w-0">
            <span className="block text-sm font-bold tracking-tight text-slate-900 dark:text-white leading-tight whitespace-nowrap">
              {ORBIT_HAUS_ORG.platformName}
            </span>
            <span className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 leading-tight truncate">
              by {ORBIT_HAUS_ORG.name}
            </span>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          className="lg:hidden p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-white"
          aria-label="Close navigation menu"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Multi-Client Project Switcher */}
      <div className="p-3 border-b border-slate-200 dark:border-slate-800 relative">
        <button
          type="button"
          onClick={() => setBizDropdownOpen((prev) => !prev)}
          className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/70 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700/80 transition-colors text-left"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className="w-2.5 h-2.5 rounded-sm shrink-0"
              style={{ backgroundColor: activeBusiness.primaryColor || '#6D28D9' }}
            />
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                {activeBusiness.name}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {activeBusiness.category}
              </p>
            </div>
          </div>
          <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
        </button>

        {bizDropdownOpen && (
          <div className="absolute left-3 right-3 top-full mt-1 z-30 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg shadow-lg py-1.5">
            <div className="px-3 py-1 text-[11px] font-medium text-slate-400">
              {ORBIT_HAUS_ORG.name} Client Projects
            </div>
            <div className="max-h-52 overflow-y-auto">
              {businesses.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => {
                    onSelectBusiness(b.id);
                    setBizDropdownOpen(false);
                  }}
                  className={`w-full text-left px-3 py-2 text-xs flex items-center justify-between gap-2 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors ${
                    b.id === activeBusiness.id
                      ? 'text-violet-600 dark:text-violet-400 font-semibold'
                      : 'text-slate-700 dark:text-slate-300'
                  }`}
                >
                  <span className="truncate">{b.name}</span>
                  <span className="text-[11px] text-slate-400 shrink-0">
                    {b.projectStatus === 'suspended'
                      ? 'Suspended'
                      : b.demoMode
                        ? 'Demo'
                        : 'Live'}
                  </span>
                </button>
              ))}
            </div>
            {isAgencyAdmin && (
              <div className="border-t border-slate-200 dark:border-slate-800 mt-1 pt-1 px-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setBizDropdownOpen(false);
                    setNewBizModal(true);
                  }}
                  className="w-full flex items-center gap-2 px-2 py-1.5 text-xs font-medium text-violet-600 dark:text-violet-400 hover:bg-violet-50 dark:hover:bg-violet-950/40 rounded-md transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Client Project
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Navigation Links */}
      <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-0.5" aria-label="Primary navigation">
        {visibleNavItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onNavigate(item.id);
                setMobileMenuOpen(false);
              }}
              className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-sm rounded-lg transition-colors whitespace-nowrap ${
                isActive
                  ? 'bg-violet-50 dark:bg-violet-950/50 text-violet-700 dark:text-violet-300 font-semibold'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800/60 font-medium'
              }`}
            >
              <span className="flex items-center gap-3 min-w-0">
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </span>
              {item.id === 'approvals' && pendingApprovalsCount > 0 && (
                <span className="text-[11px] font-mono tabular-nums font-semibold text-amber-600 dark:text-amber-400 shrink-0">
                  {pendingApprovalsCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Bottom User Account & AI Chat */}
      <div className="p-3 border-t border-slate-200 dark:border-slate-800 space-y-2 shrink-0">
        {!isClientViewer && (
          <button
            type="button"
            onClick={onOpenChat}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold text-white bg-slate-900 dark:bg-violet-600 hover:bg-slate-800 dark:hover:bg-violet-700 rounded-lg transition-colors whitespace-nowrap"
          >
            <MessageSquare className="w-3.5 h-3.5" />
            AI Strategy Chat
          </button>
        )}
        <div className="flex items-center justify-between gap-2 px-2 py-1.5">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
              {user.displayName || user.email?.split('@')[0]}
            </p>
            <p className="text-[11px] text-violet-600 dark:text-violet-400 font-medium truncate">
              {ORG_ROLE_META[orgRole].label}
            </p>
          </div>
          <button
            type="button"
            onClick={onSignOut}
            title="Sign out"
            className="p-1.5 text-slate-500 hover:text-red-600 dark:hover:text-red-400 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-72 max-w-[85vw] h-full">{sidebarContent}</div>
          <div
            className="flex-1 bg-slate-950/50"
            onClick={() => setMobileMenuOpen(false)}
          />
        </div>
      )}

      {/* Main Viewport */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar */}
        <header className="h-16 px-4 sm:px-8 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4 sticky top-0 z-20">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
              aria-label="Open navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-400 dark:text-slate-500 hidden sm:inline truncate max-w-[180px]">
                {activeBusiness.name}
              </span>
              <span className="text-slate-300 dark:text-slate-700 hidden sm:inline">/</span>
              <h1 className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                {activeNavLabel}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {(isAgencyAdmin || orgRole === 'account_manager') && (
              <button
                type="button"
                onClick={() => onToggleDemoMode(!activeBusiness.demoMode)}
                disabled={demoBusy}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                  activeBusiness.demoMode
                    ? 'border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-950'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
                }`}
              >
                {demoBusy
                  ? 'Updating...'
                  : activeBusiness.demoMode
                    ? 'Exit Demo Mode'
                    : 'Try Demo Mode'}
              </button>
            )}

            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} theme`}
              className="p-2 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors"
            >
              {theme === 'light' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
            </button>

            <div className="relative">
              <button
                type="button"
                onClick={() => setNotifOpen((prev) => !prev)}
                aria-label="Notifications"
                className="p-2 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors relative"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 text-[10px] font-semibold bg-violet-600 text-white rounded-full flex items-center justify-center tabular-nums">
                    {unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-2 w-80 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl z-40 overflow-hidden">
                  <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Workspace Notifications
                    </span>
                    <button
                      type="button"
                      onClick={() => setNotifOpen(false)}
                      className="text-xs text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                    >
                      Close
                    </button>
                  </div>
                  <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                    {notifications.length === 0 ? (
                      <div className="p-5 text-center text-xs text-slate-500">
                        No notifications for this client project.
                      </div>
                    ) : (
                      notifications.map((n) => (
                        <div
                          key={n.id}
                          className={`p-3.5 text-xs ${n.read ? 'opacity-65' : 'bg-violet-50/40 dark:bg-violet-950/20'}`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <p className="font-semibold text-slate-900 dark:text-slate-100">
                              {n.title}
                            </p>
                            {!n.read && (
                              <button
                                type="button"
                                onClick={() => onMarkNotifRead(n.id)}
                                className="text-[11px] text-violet-600 dark:text-violet-400 hover:underline shrink-0"
                              >
                                Mark read
                              </button>
                            )}
                          </div>
                          <p className="mt-1 text-slate-600 dark:text-slate-400 leading-relaxed">
                            {n.message}
                          </p>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Suspended Project Banner */}
        {activeBusiness.projectStatus === 'suspended' && (
          <div className="px-4 sm:px-8 py-2.5 bg-red-50 dark:bg-red-950/40 border-b border-red-200 dark:border-red-900/70 text-xs text-red-800 dark:text-red-300">
            <strong>Project Suspended by {ORBIT_HAUS_ORG.name}</strong> — Team content writes and
            publishing are locked until reactivated in the Orbit Haus Admin Console.
          </div>
        )}

        {/* Transparent Demo Mode Notice */}
        {activeBusiness.demoMode && (
          <div className="px-4 sm:px-8 py-2.5 bg-amber-50 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-900/70 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900 dark:text-amber-200">
            <span>
              <strong>Demo Mode active</strong> — Displaying clearly labeled sample demonstration
              data for {activeBusiness.name}, not live platform API metrics.
            </span>
            <button
              type="button"
              onClick={() => onNavigate('accounts')}
              className="font-semibold underline hover:no-underline whitespace-nowrap"
            >
              Connect live account or import CSV
            </button>
          </div>
        )}

        {!user.emailVerified && (
          <div className="px-4 sm:px-8 py-2.5 bg-slate-100 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-300">
            Verify your email address ({user.email}) to enable database writes, or sign in with
            Google for immediate verified access.
          </div>
        )}

        {/* Active View Content */}
        <main className="flex-1 p-4 sm:p-8 max-w-[1440px] w-full mx-auto">{children}</main>
      </div>

      {/* Quick Add Client Project Modal (Admins Only) */}
      {newBizModal && isAgencyAdmin && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2">
                <Building2 className="w-4 h-4 text-violet-600 dark:text-violet-400" />
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Quick Create Client Project
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setNewBizModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-5">
              Created under {ORBIT_HAUS_ORG.name} ownership with isolated social accounts, Brand
              Profile, AI Content Factory, Video Studio, Calendar, and Approvals.
            </p>
            <form onSubmit={handleCreateBizSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Client / Business Name
                </label>
                <input
                  type="text"
                  required
                  value={bizName}
                  onChange={(e) => setBizName(e.target.value)}
                  placeholder="e.g., MindEdge, Ember & Oak Bistro"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-violet-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Category / Industry
                </label>
                <select
                  value={bizCategory}
                  onChange={(e) => setBizCategory(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-violet-500"
                >
                  <option>E-Commerce & Retail</option>
                  <option>Restaurant & Hospitality</option>
                  <option>Fashion & Apparel Brand</option>
                  <option>Educational Institution & Coaching</option>
                  <option>Real Estate & Property</option>
                  <option>SaaS & Technology</option>
                  <option>Digital Marketing Agency Client</option>
                  <option>Healthcare & Wellness</option>
                  <option>Creator / Personal Brand</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Location (optional)
                </label>
                <input
                  type="text"
                  value={bizLocation}
                  onChange={(e) => setBizLocation(e.target.value)}
                  placeholder="e.g., London, UK or Global"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-violet-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Target Audience
                </label>
                <input
                  type="text"
                  value={bizAudience}
                  onChange={(e) => setBizAudience(e.target.value)}
                  placeholder="e.g., Design-conscious consumers aged 25-44"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-violet-500"
                />
              </div>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setNewBizModal(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingBiz}
                  className="px-4 py-2 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-700 rounded-lg disabled:opacity-60"
                >
                  {creatingBiz ? 'Creating...' : 'Create Client Project'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

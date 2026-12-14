import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  ExternalLink,
  FolderCheck,
  FolderOpen,
  HardDrive,
  Info,
  Link2,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Unlink,
} from 'lucide-react';
import {
  cleanupVerifiedBase64Assets,
  deleteClientDriveFile,
  runBase64MigrationBatch,
  scanBase64AssetsAcrossClients,
  type MigrationScanReport,
} from '../lib/driveAssetService';
import {
  ensureClientDriveFolderMap,
  type DriveSubfolderCategory,
} from '../lib/driveFolderService';
import {
  getClientDriveFolders,
  getDriveConfig,
  listMigrationJobs,
} from '../lib/firestoreService';
import {
  connectGoogleDriveOAuth,
  disconnectGoogleDriveOAuth,
  downloadAuthenticatedDriveFile,
  formatBytes,
  listDriveFolderFilesViaApi,
  openDriveRootFolderPicker,
  refreshDriveStatus,
  subscribeDriveSession,
  verifyDriveRootAndSystemFolders,
  type DriveSessionSnapshot,
} from '../lib/googleDriveService';
import {
  ORBIT_HAUS_ORG,
  type Business,
  type ClientDriveFolderMap,
  type DriveConfigDoc,
  type DriveMigrationJob,
  type OrgMember,
} from '../types';

interface OrbitDriveAdminTabProps {
  businesses: Business[];
  currentMember: OrgMember;
  isSuperAdmin: boolean;
  onRefreshAgencyData: () => Promise<void>;
}

const SUBFOLDER_LABELS: Array<{ key: DriveSubfolderCategory; label: string }> = [
  { key: 'brandAssets', label: 'BrandAssets' },
  { key: 'brandGuidelines', label: 'BrandGuidelines' },
  { key: 'products', label: 'Products' },
  { key: 'services', label: 'Services' },
  { key: 'generatedImages', label: 'GeneratedImages' },
  { key: 'carousels', label: 'Carousels' },
  { key: 'stories', label: 'Stories' },
  { key: 'videos', label: 'Videos' },
  { key: 'audio', label: 'Audio' },
  { key: 'subtitles', label: 'Subtitles' },
  { key: 'campaigns', label: 'Campaigns' },
  { key: 'reports', label: 'Reports' },
  { key: 'exports', label: 'Exports' },
];

export function OrbitDriveAdminTab({
  businesses,
  currentMember,
  isSuperAdmin,
  onRefreshAgencyData,
}: OrbitDriveAdminTabProps) {
  const [driveSession, setDriveSession] = useState<DriveSessionSnapshot | null>(null);
  const [driveConfig, setDriveConfig] = useState<DriveConfigDoc | null>(null);
  const [migrationJobs, setMigrationJobs] = useState<DriveMigrationJob[]>([]);

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(
    null,
  );

  // Client folder inspector state
  const [selectedClientId, setSelectedClientId] = useState<string>(businesses[0]?.id || '');
  const [clientFolderMap, setClientFolderMap] = useState<ClientDriveFolderMap | null>(null);
  const [selectedSubfolder, setSelectedSubfolder] = useState<DriveSubfolderCategory>('brandAssets');
  const [folderFiles, setFolderFiles] = useState<
    Array<{
      id: string;
      name: string;
      mimeType: string;
      size: number;
      modifiedTime?: string;
    }>
  >([]);
  const [loadingFiles, setLoadingFiles] = useState(false);

  // Migration state
  const [scanReport, setScanReport] = useState<MigrationScanReport | null>(null);
  const [activeJob, setActiveJob] = useState<DriveMigrationJob | null>(null);
  const [migrationRunning, setMigrationRunning] = useState(false);
  const pauseRequestedRef = useRef(false);

  // Mandatory confirmation dialogs
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [confirmCleanupModal, setConfirmCleanupModal] = useState(false);
  const [filePendingDelete, setFilePendingDelete] = useState<{
    id: string;
    name: string;
    businessId: string;
  } | null>(null);
  const [cleanupProgressText, setCleanupProgressText] = useState('');

  useEffect(() => subscribeDriveSession(setDriveSession), []);

  useEffect(() => {
    if (!selectedClientId && businesses.length > 0) {
      setSelectedClientId(businesses[0].id);
    }
  }, [businesses, selectedClientId]);

  const loadPersistedDriveMetadata = useCallback(async () => {
    try {
      const [cfg, jobs] = await Promise.all([getDriveConfig(), listMigrationJobs()]);
      setDriveConfig(cfg);
      setMigrationJobs(jobs);
    } catch (err) {
      console.warn('Could not load persisted Drive config:', err);
    }
  }, []);

  useEffect(() => {
    void loadPersistedDriveMetadata();
  }, [loadPersistedDriveMetadata]);

  useEffect(() => {
    if (!selectedClientId) return;
    let cancelled = false;
    void (async () => {
      try {
        const existing = await getClientDriveFolders(selectedClientId);
        if (!cancelled) setClientFolderMap(existing);
      } catch {
        if (!cancelled) setClientFolderMap(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedClientId]);

  const handleConnectDrive = async () => {
    setBusyAction('connect');
    setFeedback(null);
    try {
      const status = await connectGoogleDriveOAuth(currentMember.email);
      await loadPersistedDriveMetadata();
      if (!status.matchesExpectedOwner) {
        setFeedback({
          type: 'error',
          text: `Connected as ${status.connectedEmail}, which differs from the expected Orbit Haus Drive owner (${ORBIT_HAUS_ORG.driveOwnerEmail}). Reconnect using ${ORBIT_HAUS_ORG.driveOwnerEmail} to ensure access to the root folder.`,
        });
      } else if (!status.rootFolderVerified) {
        setFeedback({
          type: 'info',
          text: `Connected as ${status.connectedEmail}. Click "Select Root Folder (Google Picker)" or "Verify Root & System Folders" to grant drive.file access to the SocialPulse AI folder.`,
        });
      } else {
        setFeedback({
          type: 'success',
          text: `Connected to Google Drive as ${status.connectedEmail}. Root folder "${status.rootFolderName}" verified!`,
        });
      }
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Google Drive OAuth connection failed.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handlePickAndVerifyRootFolder = async () => {
    setBusyAction('picker');
    setFeedback(null);
    try {
      const picked = await openDriveRootFolderPicker();
      if (!picked) {
        setBusyAction(null);
        return;
      }
      if (picked.id !== ORBIT_HAUS_ORG.driveRootFolderId) {
        setFeedback({
          type: 'error',
          text: `Selected folder "${picked.name}" (${picked.id}) does not match the mandatory SocialPulse AI root folder ID (${ORBIT_HAUS_ORG.driveRootFolderId}). Please select the exact "SocialPulse AI" folder.`,
        });
        setBusyAction(null);
        return;
      }
      const saved = await verifyDriveRootAndSystemFolders(picked.id, currentMember.email);
      setDriveConfig(saved);
      setFeedback({
        type: 'success',
        text: `Root folder "${saved.rootFolderName}" (${saved.rootFolderId}) verified and System + Clients directories provisioned.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Google Picker folder verification failed.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleVerifyRootDirect = async () => {
    setBusyAction('verify');
    setFeedback(null);
    try {
      const saved = await verifyDriveRootAndSystemFolders(
        ORBIT_HAUS_ORG.driveRootFolderId,
        currentMember.email,
      );
      setDriveConfig(saved);
      setFeedback({
        type: 'success',
        text: `Verified root folder "${saved.rootFolderName}" and ensured System/MigrationLogs, AuditExports, Backups, and Clients directories.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to verify root folder structure.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleRefreshStatus = async () => {
    setBusyAction('refresh');
    setFeedback(null);
    try {
      await refreshDriveStatus(currentMember.email);
      await loadPersistedDriveMetadata();
      setFeedback({ type: 'success', text: 'Refreshed Google Drive account and quota metrics.' });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to refresh Drive status.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleConfirmDisconnect = async () => {
    setBusyAction('disconnect');
    try {
      await disconnectGoogleDriveOAuth(currentMember.email);
      await loadPersistedDriveMetadata();
      setFolderFiles([]);
      setConfirmDisconnect(false);
      setFeedback({
        type: 'info',
        text: 'Disconnected Google Drive session. In-memory access token cleared.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleEnsureClientFolders = async () => {
    if (!selectedClientId) return;
    setBusyAction('ensure_client');
    setFeedback(null);
    try {
      const map = await ensureClientDriveFolderMap(
        selectedClientId,
        currentMember.uid || currentMember.id,
        true,
      );
      setClientFolderMap(map);
      setFeedback({
        type: 'success',
        text: `Verified all 13 isolated Google Drive folders for client "${selectedClientId}".`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to provision client Drive folders.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleLoadSubfolderFiles = useCallback(
    async (category: DriveSubfolderCategory, mapOverride?: ClientDriveFolderMap | null) => {
      const map = mapOverride || clientFolderMap;
      if (!map || !driveSession?.hasActiveToken) return;
      const targetFolderId = map[category];
      if (!targetFolderId) return;
      setLoadingFiles(true);
      try {
        const files = await listDriveFolderFilesViaApi(targetFolderId);
        setFolderFiles(files);
      } catch (err) {
        setFeedback({
          type: 'error',
          text: err instanceof Error ? err.message : 'Could not list files in Drive subfolder.',
        });
      } finally {
        setLoadingFiles(false);
      }
    },
    [clientFolderMap, driveSession?.hasActiveToken],
  );

  const handleConfirmDeleteDriveFile = async () => {
    if (!filePendingDelete) return;
    setBusyAction('delete_file');
    try {
      await deleteClientDriveFile(filePendingDelete.businessId, filePendingDelete.id);
      setFolderFiles((prev) => prev.filter((f) => f.id !== filePendingDelete.id));
      setFeedback({
        type: 'success',
        text: `Deleted "${filePendingDelete.name}" permanently from Google Drive.`,
      });
      setFilePendingDelete(null);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to delete Drive file.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleScanBase64 = async () => {
    setBusyAction('scan');
    setFeedback(null);
    try {
      const report = await scanBase64AssetsAcrossClients(businesses);
      setScanReport(report);
      setFeedback({
        type: 'info',
        text: `Scanned ${report.scannedClients} clients: found ${report.legacyPendingCount} pending base64 assets and ${report.migratedOrVerifiedWithLegacyCopyCount} Drive-verified assets awaiting optional cleanup.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to scan legacy base64 assets.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleStartOrResumeMigration = async () => {
    if (!scanReport) return;
    if (!driveSession?.hasActiveToken) {
      setFeedback({
        type: 'error',
        text: 'Connect Google Drive first before running Stage 1 migration.',
      });
      return;
    }
    pauseRequestedRef.current = false;
    setMigrationRunning(true);
    setFeedback(null);
    try {
      const result = await runBase64MigrationBatch({
        candidates: scanReport.candidates,
        ownerId: currentMember.uid || currentMember.id,
        actorEmail: currentMember.email,
        resumeFromJob: activeJob?.status === 'paused' ? activeJob : null,
        shouldPause: () => pauseRequestedRef.current,
        onJobUpdate: (updated) => setActiveJob(updated),
      });
      setActiveJob(result);
      await loadPersistedDriveMetadata();
      const refreshedReport = await scanBase64AssetsAcrossClients(businesses);
      setScanReport(refreshedReport);
      await onRefreshAgencyData();
      setFeedback({
        type: result.status === 'failed' ? 'error' : 'success',
        text: result.notes || `Migration job ${result.status}.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Migration batch encountered an error.',
      });
    } finally {
      setMigrationRunning(false);
    }
  };

  const handleConfirmStage2Cleanup = async () => {
    if (!scanReport) return;
    setBusyAction('cleanup');
    setCleanupProgressText('Live-verifying files on Google Drive before cleanup...');
    try {
      const res = await cleanupVerifiedBase64Assets({
        candidates: scanReport.candidates,
        actorEmail: currentMember.email,
        onProgress: (done, total) =>
          setCleanupProgressText(`Cleaned ${done} of ${total} verified legacy base64 fields...`),
      });
      setConfirmCleanupModal(false);
      await loadPersistedDriveMetadata();
      const refreshedReport = await scanBase64AssetsAcrossClients(businesses);
      setScanReport(refreshedReport);
      await onRefreshAgencyData();
      setFeedback({
        type: res.errors.length > 0 ? 'info' : 'success',
        text: `Stage 2 Cleanup complete: cleared ${res.cleanedCount} verified legacy base64 fields (${res.skippedUnverifiedCount} skipped due to failed live verification).`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Stage 2 cleanup failed.',
      });
    } finally {
      setBusyAction(null);
      setCleanupProgressText('');
    }
  };

  const quota = driveSession?.storageQuota || (driveConfig?.lastQuotaLimitBytes
    ? {
        limitBytes: driveConfig.lastQuotaLimitBytes,
        usageBytes: driveConfig.lastQuotaBytes || 0,
        usageInDriveBytes: driveConfig.lastQuotaBytes || 0,
        usageInDriveTrashBytes: 0,
        percentUsed: Number(
          (((driveConfig.lastQuotaBytes || 0) / driveConfig.lastQuotaLimitBytes) * 100).toFixed(1),
        ),
        warningLevel:
          (driveConfig.lastQuotaBytes || 0) / driveConfig.lastQuotaLimitBytes >= 0.9
            ? ('critical' as const)
            : (driveConfig.lastQuotaBytes || 0) / driveConfig.lastQuotaLimitBytes >= 0.75
              ? ('warning' as const)
              : ('ok' as const),
      }
    : null);

  const tokenRemainingMin =
    driveSession?.hasActiveToken && driveSession.expiresAt
      ? Math.max(0, Math.round((driveSession.expiresAt - Date.now()) / 60_000))
      : 0;

  return (
    <div className="space-y-6">
      {feedback && (
        <div
          className={`p-3.5 rounded-lg border text-xs flex items-center justify-between gap-3 ${
            feedback.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-300'
              : feedback.type === 'error'
                ? 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-900 text-red-800 dark:text-red-300'
                : 'bg-violet-50 dark:bg-violet-950/30 border-violet-200 dark:border-violet-900 text-violet-800 dark:text-violet-300'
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

      {/* 1. Connection & Root Folder Governance */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <div className="xl:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <HardDrive className="w-4 h-4 text-violet-600 dark:text-violet-400" />
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  Google Drive Zero-Cost Storage Connection
                </h3>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Private backend-proxied storage inside The Orbit Haus&apos;s dedicated Google Drive
                account (₹0/month — zero public sharing links, no Firebase Blaze upgrade).
              </p>
            </div>
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold border ${
                driveSession?.hasActiveToken
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900 text-emerald-700 dark:text-emerald-300'
                  : 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900 text-amber-700 dark:text-amber-300'
              }`}
            >
              {driveSession?.hasActiveToken
                ? `Connected (${tokenRemainingMin}m left)`
                : 'Session Disconnected'}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <p className="text-[11px] font-medium text-slate-500">Expected Drive Owner</p>
              <p className="font-mono text-slate-900 dark:text-slate-100 mt-1 break-all">
                {ORBIT_HAUS_ORG.driveOwnerEmail}
              </p>
              {driveSession?.connectedEmail && (
                <p
                  className={`text-[11px] mt-1 ${
                    driveSession.matchesExpectedOwner
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-red-600 dark:text-red-400 font-semibold'
                  }`}
                >
                  Active: {driveSession.connectedEmail}{' '}
                  {driveSession.matchesExpectedOwner ? '(Matched)' : '(Account Mismatch!)'}
                </p>
              )}
            </div>
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <p className="text-[11px] font-medium text-slate-500">Mandatory Root Folder ID</p>
              <div className="flex items-center gap-1.5 mt-1">
                <span className="font-mono text-slate-900 dark:text-slate-100 truncate">
                  {ORBIT_HAUS_ORG.driveRootFolderId}
                </span>
                <a
                  href={ORBIT_HAUS_ORG.driveRootFolderUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="text-violet-600 dark:text-violet-400 hover:underline shrink-0"
                  title="Open root folder in Google Drive"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
              <p className="text-[11px] mt-1 text-slate-500">
                {driveSession?.rootFolderVerified || driveConfig?.rootFolderVerified
                  ? `Verified: ${driveSession?.rootFolderName || driveConfig?.rootFolderName || 'SocialPulse AI'}`
                  : 'Pending root folder verification'}
              </p>
            </div>
          </div>

          {/* Action Controls */}
          <div className="flex flex-wrap items-center gap-2">
            {isSuperAdmin ? (
              <>
                <button
                  type="button"
                  onClick={handleConnectDrive}
                  disabled={Boolean(busyAction)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-700 rounded-lg disabled:opacity-60"
                >
                  {busyAction === 'connect' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Link2 className="w-3.5 h-3.5" />
                  )}
                  {driveSession?.hasActiveToken ? 'Reconnect Google Drive' : 'Connect Google Drive'}
                </button>
                <button
                  type="button"
                  onClick={handlePickAndVerifyRootFolder}
                  disabled={!driveSession?.hasActiveToken || Boolean(busyAction)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg disabled:opacity-50"
                >
                  {busyAction === 'picker' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <FolderOpen className="w-3.5 h-3.5" />
                  )}
                  Select Root Folder (Google Picker)
                </button>
                <button
                  type="button"
                  onClick={handleVerifyRootDirect}
                  disabled={!driveSession?.hasActiveToken || Boolean(busyAction)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg disabled:opacity-50"
                >
                  {busyAction === 'verify' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <FolderCheck className="w-3.5 h-3.5" />
                  )}
                  Verify Folder Structure
                </button>
                <button
                  type="button"
                  onClick={handleRefreshStatus}
                  disabled={!driveSession?.hasActiveToken || Boolean(busyAction)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${busyAction === 'refresh' ? 'animate-spin' : ''}`} />
                  Refresh
                </button>
                {driveSession?.hasActiveToken && (
                  <button
                    type="button"
                    onClick={() => setConfirmDisconnect(true)}
                    disabled={Boolean(busyAction)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-red-600 dark:text-red-400 border border-red-200 dark:border-red-900 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-lg"
                  >
                    <Unlink className="w-3.5 h-3.5" />
                    Disconnect
                  </button>
                )}
              </>
            ) : (
              <p className="text-xs text-amber-700 dark:text-amber-300">
                Only The Orbit Haus Super Administrator can connect, reconfigure, or disconnect the
                parent Google Drive integration.
              </p>
            )}
          </div>

          {/* Security & Token Architecture Transparency */}
          <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-400 space-y-1">
            <p className="font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
              Zero-Cost OAuth Token Security Policy
            </p>
            <p>
              Uses a dedicated secondary OAuth popup so connecting{' '}
              <span className="font-mono">{ORBIT_HAUS_ORG.driveOwnerEmail}</span> never logs out
              your main Super Admin account. Access tokens live strictly in browser memory (~55 min)
              and are never stored in <span className="font-mono">localStorage</span>,{' '}
              <span className="font-mono">sessionStorage</span>, or Firestore.
            </p>
          </div>
        </div>

        {/* 2. Storage Quota & Alerts Card */}
        <div className="xl:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              <Database className="w-4 h-4 text-violet-600 dark:text-violet-400" />
              Google Drive Quota & Guardrails
            </h3>
            {quota && (
              <span
                className={`text-xs font-mono font-semibold ${
                  quota.warningLevel === 'critical'
                    ? 'text-red-600'
                    : quota.warningLevel === 'warning'
                      ? 'text-amber-600'
                      : 'text-emerald-600'
                }`}
              >
                {quota.percentUsed}% used
              </span>
            )}
          </div>

          {quota ? (
            <div className="space-y-3">
              <div className="w-full h-2.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div
                  className={`h-full transition-all duration-300 ${
                    quota.warningLevel === 'critical'
                      ? 'bg-red-600'
                      : quota.warningLevel === 'warning'
                        ? 'bg-amber-500'
                        : 'bg-emerald-600'
                  }`}
                  style={{ width: `${Math.min(100, quota.percentUsed)}%` }}
                />
              </div>
              <div className="grid grid-cols-3 gap-2 text-xs">
                <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <p className="text-[10px] text-slate-500">Used</p>
                  <p className="font-mono font-semibold text-slate-900 dark:text-white mt-0.5">
                    {formatBytes(quota.usageBytes)}
                  </p>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <p className="text-[10px] text-slate-500">Limit</p>
                  <p className="font-mono font-semibold text-slate-900 dark:text-white mt-0.5">
                    {formatBytes(quota.limitBytes)}
                  </p>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <p className="text-[10px] text-slate-500">In Trash</p>
                  <p className="font-mono font-semibold text-slate-900 dark:text-white mt-0.5">
                    {formatBytes(quota.usageInDriveTrashBytes)}
                  </p>
                </div>
              </div>

              {quota.warningLevel === 'critical' && (
                <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    Critical Storage Alert (&ge;90%): Empty Google Drive Trash or archive old client
                    exports before uploading large videos.
                  </span>
                </div>
              )}
              {quota.warningLevel === 'warning' && (
                <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-xs text-amber-800 dark:text-amber-300 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    Storage Warning (&ge;75%): Monitor quota usage and clean unused temporary exports.
                  </span>
                </div>
              )}
            </div>
          ) : (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Connect Google Drive to view live storage quota, usage breakdown, and 75%/90% threshold
              alerts.
            </p>
          )}

          {/* System Folder Registry */}
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-1.5 text-[11px]">
            <p className="font-semibold text-slate-700 dark:text-slate-300">
              System Folder Registry (Firestore `driveConfig/orbit_haus`)
            </p>
            <div className="grid grid-cols-2 gap-1.5 font-mono text-[10px] text-slate-600 dark:text-slate-400">
              <div>Clients/: {driveConfig?.clientsFolderId ? 'Verified' : 'Not synced'}</div>
              <div>System/: {driveConfig?.systemFolderId ? 'Verified' : 'Not synced'}</div>
              <div>MigrationLogs/: {driveConfig?.migrationLogsFolderId ? 'Verified' : 'Not synced'}</div>
              <div>AuditExports/: {driveConfig?.auditExportsFolderId ? 'Verified' : 'Not synced'}</div>
            </div>
            <p className="text-[10px] text-slate-500 pt-1">
              Server upload guardrails: Images &le;15MB · Docs &le;25MB · Audio &le;50MB · Videos
              &le;200MB · ZIP &le;100MB · Magic-byte verified · Executables/HTML/SVG blocked.
            </p>
          </div>
        </div>
      </div>

      {/* 3. Client Folder Isolation & Private File Inspector */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Client Isolated Folder Inspector (13 Subfolders / Client)
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Every client&apos;s media is strictly isolated under{' '}
              <span className="font-mono">SocialPulse AI/Clients/&lt;clientId&gt;/</span> with
              tenant-verified private proxy streaming.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={selectedClientId}
              onChange={(e) => {
                setSelectedClientId(e.target.value);
                setFolderFiles([]);
              }}
              className="px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
            >
              {businesses.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} ({b.id.slice(0, 8)})
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={handleEnsureClientFolders}
              disabled={!selectedClientId || !driveSession?.hasActiveToken || Boolean(busyAction)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 dark:bg-violet-600 hover:bg-slate-800 dark:hover:bg-violet-700 rounded-lg disabled:opacity-50"
            >
              {busyAction === 'ensure_client' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FolderCheck className="w-3.5 h-3.5" />
              )}
              Ensure 13 Folders
            </button>
          </div>
        </div>

        {clientFolderMap ? (
          <div className="space-y-4">
            <div className="flex flex-wrap gap-1.5">
              {SUBFOLDER_LABELS.map((sf) => (
                <button
                  key={sf.key}
                  type="button"
                  onClick={() => {
                    setSelectedSubfolder(sf.key);
                    void handleLoadSubfolderFiles(sf.key);
                  }}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md border transition-colors ${
                    selectedSubfolder === sf.key
                      ? 'bg-violet-600 text-white border-violet-600'
                      : 'bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {sf.label}/
                </button>
              ))}
            </div>

            {!driveSession?.hasActiveToken ? (
              <p className="text-xs text-slate-500">
                Folder IDs are cached in Firestore. Connect Google Drive above to browse or download
                live files inside <span className="font-mono">{selectedSubfolder}/</span>.
              </p>
            ) : loadingFiles ? (
              <div className="py-6 flex items-center justify-center gap-2 text-xs text-slate-500">
                <Loader2 className="w-4 h-4 animate-spin" />
                Loading private files from Google Drive...
              </div>
            ) : folderFiles.length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
                No files found in {selectedSubfolder}/ yet (click a folder tab above to refresh).
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                      <th className="py-2 pr-3 font-medium">File Name</th>
                      <th className="py-2 pr-3 font-medium">MIME Type</th>
                      <th className="py-2 pr-3 font-medium">Size</th>
                      <th className="py-2 text-right font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {folderFiles.map((f) => (
                      <tr key={f.id}>
                        <td className="py-2.5 pr-3 font-medium text-slate-900 dark:text-slate-100">
                          {f.name}
                        </td>
                        <td className="py-2.5 pr-3 font-mono text-[11px] text-slate-500">
                          {f.mimeType}
                        </td>
                        <td className="py-2.5 pr-3 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                          {formatBytes(f.size)}
                        </td>
                        <td className="py-2.5 text-right space-x-2 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() =>
                              void downloadAuthenticatedDriveFile(selectedClientId, f.id, f.name)
                            }
                            className="inline-flex items-center gap-1 text-violet-600 dark:text-violet-400 hover:underline"
                          >
                            <Download className="w-3.5 h-3.5" />
                            Download
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setFilePendingDelete({
                                id: f.id,
                                name: f.name,
                                businessId: selectedClientId,
                              })
                            }
                            className="inline-flex items-center gap-1 text-red-600 dark:text-red-400 hover:underline"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Delete
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            No Google Drive folder map recorded yet for this client. Connect Drive and click
            &quot;Ensure 13 Folders&quot; (or upload any asset inside the client workspace).
          </p>
        )}
      </div>

      {/* 4. Two-Stage Base64-to-Drive Safe Migration Dashboard */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">
              Two-Stage Safe Base64-to-Google-Drive Migration
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              <strong>Stage 1</strong> uploads legacy Firestore base64 logos, brand assets, and post
              images to Google Drive with SHA-256 deduplication and live verification while{' '}
              <strong>preserving all original base64 fields</strong>. <strong>Stage 2</strong>{' '}
              clears verified legacy base64 strings only after explicit Super Admin confirmation.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleScanBase64}
              disabled={Boolean(busyAction) || migrationRunning}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg disabled:opacity-50"
            >
              {busyAction === 'scan' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Search className="w-3.5 h-3.5" />
              )}
              Scan All Clients
            </button>
            {isSuperAdmin && scanReport && scanReport.legacyPendingCount > 0 && !migrationRunning && (
              <button
                type="button"
                onClick={handleStartOrResumeMigration}
                disabled={!driveSession?.hasActiveToken}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-700 rounded-lg disabled:opacity-50"
              >
                <Play className="w-3.5 h-3.5" />
                {activeJob?.status === 'paused' ? 'Resume Stage 1 Migration' : 'Start Stage 1 Migration'}
              </button>
            )}
            {migrationRunning && (
              <button
                type="button"
                onClick={() => {
                  pauseRequestedRef.current = true;
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-amber-800 bg-amber-100 hover:bg-amber-200 rounded-lg"
              >
                <Pause className="w-3.5 h-3.5" />
                Pause Batch
              </button>
            )}
            {isSuperAdmin &&
              scanReport &&
              scanReport.migratedOrVerifiedWithLegacyCopyCount > 0 &&
              !migrationRunning && (
                <button
                  type="button"
                  onClick={() => setConfirmCleanupModal(true)}
                  disabled={!driveSession?.hasActiveToken || Boolean(busyAction)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg disabled:opacity-50"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Stage 2: Clean Verified Base64 ({scanReport.migratedOrVerifiedWithLegacyCopyCount})
                </button>
              )}
          </div>
        </div>

        {scanReport && (
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3 text-xs">
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <p className="text-[11px] text-slate-500">Clients Scanned</p>
              <p className="text-lg font-bold font-mono text-slate-900 dark:text-white mt-0.5">
                {scanReport.scannedClients}
              </p>
            </div>
            <div className="p-3 rounded-lg bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900">
              <p className="text-[11px] text-amber-700 dark:text-amber-300">Pending Base64</p>
              <p className="text-lg font-bold font-mono text-amber-900 dark:text-amber-200 mt-0.5">
                {scanReport.legacyPendingCount}
              </p>
            </div>
            <div className="p-3 rounded-lg bg-emerald-50/70 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-900">
              <p className="text-[11px] text-emerald-700 dark:text-emerald-300">Verified on Drive</p>
              <p className="text-lg font-bold font-mono text-emerald-900 dark:text-emerald-200 mt-0.5">
                {scanReport.migratedOrVerifiedWithLegacyCopyCount}
              </p>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <p className="text-[11px] text-slate-500">Already Cleaned</p>
              <p className="text-lg font-bold font-mono text-slate-900 dark:text-white mt-0.5">
                {scanReport.alreadyCleanedCount}
              </p>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <p className="text-[11px] text-slate-500">Firestore Base64 Size</p>
              <p className="text-lg font-bold font-mono text-slate-900 dark:text-white mt-0.5">
                {formatBytes(scanReport.estimatedFirestoreBytes)}
              </p>
            </div>
          </div>
        )}

        {activeJob && (
          <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-900 dark:text-white capitalize">
                Job {activeJob.id} · {activeJob.status}
              </span>
              <span className="font-mono text-violet-600 dark:text-violet-400">
                {activeJob.processedCount}/{activeJob.totalCandidates} processed ·{' '}
                {activeJob.verifiedCount} verified · {activeJob.failedCount} failed
              </span>
            </div>
            <div className="w-full h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-violet-600 transition-all duration-300"
                style={{
                  width: `${
                    activeJob.totalCandidates > 0
                      ? Math.round((activeJob.processedCount / activeJob.totalCandidates) * 100)
                      : 0
                  }%`,
                }}
              />
            </div>
            {activeJob.errors && activeJob.errors.length > 0 && (
              <div className="text-[11px] text-red-600 dark:text-red-400 space-y-0.5 pt-1">
                {activeJob.errors.slice(0, 5).map((e, idx) => (
                  <div key={idx}>• {e}</div>
                ))}
              </div>
            )}
          </div>
        )}

        {migrationJobs.length > 0 && (
          <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
            <p className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
              Recent Migration & Cleanup Jobs
            </p>
            <div className="space-y-1.5 text-[11px]">
              {migrationJobs.slice(0, 6).map((j) => (
                <div
                  key={j.id}
                  className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                >
                  <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                    {j.id} ({j.status})
                  </span>
                  <span className="text-slate-600 dark:text-slate-400 flex-1 truncate">
                    {j.notes || `${j.migratedCount} migrated, ${j.cleanedCount} cleaned`}
                  </span>
                  <span className="text-slate-400">
                    {j.startedAt ? new Date(j.startedAt).toLocaleString() : ''}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* 5. Zero-Cost Setup & Rollback Guide */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 text-xs text-slate-600 dark:text-slate-400 space-y-2">
        <p className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
          <Info className="w-4 h-4 text-violet-600" />
          Zero-Cost Setup & Rollback Procedure (₹0/month)
        </p>
        <p>
          <strong>Setup:</strong> Sign in as Super Admin, click <em>Connect Google Drive</em> using{' '}
          <span className="font-mono">{ORBIT_HAUS_ORG.driveOwnerEmail}</span>, approve{' '}
          <span className="font-mono">drive.file</span> +{' '}
          <span className="font-mono">drive.metadata.readonly</span>, then click{' '}
          <em>Select Root Folder (Google Picker)</em> to select{' '}
          <span className="font-mono">SocialPulse AI ({ORBIT_HAUS_ORG.driveRootFolderId})</span>.
        </p>
        <p>
          <strong>Rollback:</strong> Because Stage 1 migration preserves all original Firestore
          base64 strings and all Drive metadata fields are strictly additive, disconnecting Google
          Drive safely falls back to existing Firestore records without data loss.
        </p>
      </div>

      {/* Confirmation Dialog: Disconnect Google Drive */}
      {confirmDisconnect && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
              Disconnect Google Drive Session?
            </h4>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              This clears the in-memory Google Drive access token immediately. Stored files in
              Google Drive are NOT deleted, and you can reconnect anytime.
            </p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDisconnect(false)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDisconnect}
                disabled={busyAction === 'disconnect'}
                className="px-3.5 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg"
              >
                Confirm Disconnect
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Dialog: Delete Drive File */}
      {filePendingDelete && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
              <div>
                <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Permanently Delete Google Drive File?
                </h4>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                  File: <span className="font-semibold text-slate-900 dark:text-white">{filePendingDelete.name}</span>
                  <span className="block font-mono text-[11px] text-slate-400 mt-0.5">
                    Drive ID: {filePendingDelete.id}
                  </span>
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setFilePendingDelete(null)}
                disabled={busyAction === 'delete_file'}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteDriveFile}
                disabled={busyAction === 'delete_file'}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg"
              >
                {busyAction === 'delete_file' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Confirm Permanent Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Dialog: Stage 2 Verified Base64 Cleanup */}
      {confirmCleanupModal && scanReport && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-lg w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-start gap-3">
              <div className="p-2 rounded-lg bg-red-50 dark:bg-red-950/50 text-red-600 shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Confirm Stage 2 Verified Base64 Cleanup
                </h4>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                  This will clear legacy Firestore base64 strings for{' '}
                  <strong>{scanReport.migratedOrVerifiedWithLegacyCopyCount}</strong> Drive-migrated
                  assets after performing a fresh live existence check on Google Drive for each file.
                  Any item that fails live Drive verification will be skipped automatically.
                </p>
              </div>
            </div>
            {cleanupProgressText && (
              <div className="p-3 rounded-lg bg-violet-50 dark:bg-violet-950/40 text-xs text-violet-700 dark:text-violet-300 flex items-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                {cleanupProgressText}
              </div>
            )}
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmCleanupModal(false)}
                disabled={busyAction === 'cleanup'}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmStage2Cleanup}
                disabled={busyAction === 'cleanup'}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg disabled:opacity-60"
              >
                {busyAction === 'cleanup' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5" />
                )}
                Confirm Cleanup
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

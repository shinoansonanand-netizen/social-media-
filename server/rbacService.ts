import type { Response, NextFunction } from 'express';
import firebaseConfig from '../firebase-applet-config.json' with { type: 'json' };
import { ORBIT_HAUS_ORG, type OrgRole } from '../src/types/index.ts';
import type { AuthenticatedRequest } from './authMiddleware.ts';

export interface ResolvedOrgAccess {
  role: OrgRole;
  status: 'active' | 'suspended';
  assignedBusinessIds: string[];
  organizationId: string;
  organizationName: string;
}

export interface ServerAiUsageRecord {
  id: string;
  operation: string;
  model: string;
  businessId?: string;
  businessName?: string;
  actorUid: string;
  actorEmail: string;
  estimatedInputTokens: number;
  estimatedOutputTokens: number;
  estimatedCostUsd: number;
  timestamp: string;
}

const VALID_ROLES = new Set<OrgRole>([
  'super_admin',
  'agency_admin',
  'account_manager',
  'content_creator',
  'designer',
  'analyst',
  'client_viewer',
]);

// Short-lived in-memory cache (15s) to reduce redundant Firestore REST lookups during rapid bursts
const roleCache = new Map<string, { access: ResolvedOrgAccess; expiresAt: number }>();

const globalUsageStore = globalThis as typeof globalThis & {
  __orbitHausAiUsage?: ServerAiUsageRecord[];
};
if (!globalUsageStore.__orbitHausAiUsage) {
  globalUsageStore.__orbitHausAiUsage = [];
}

function parseFirestoreString(field: unknown): string | undefined {
  if (field && typeof field === 'object' && 'stringValue' in field) {
    return String((field as { stringValue: unknown }).stringValue);
  }
  return undefined;
}

function parseFirestoreBoolean(field: unknown): boolean | undefined {
  if (field && typeof field === 'object' && 'booleanValue' in field) {
    return Boolean((field as { booleanValue: unknown }).booleanValue);
  }
  return undefined;
}

function parseFirestoreStringArray(field: unknown): string[] {
  if (
    field &&
    typeof field === 'object' &&
    'arrayValue' in field &&
    (field as { arrayValue?: { values?: unknown[] } }).arrayValue?.values
  ) {
    return (field as { arrayValue: { values: unknown[] } }).arrayValue.values
      .map((v) => parseFirestoreString(v))
      .filter((s): s is string => Boolean(s));
  }
  return [];
}

function firestoreBaseUrl(): string {
  const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}/databases/${encodeURIComponent(dbId)}/documents`;
}

export async function firestoreGetDocument(
  relativePath: string,
  bearerHeader: string,
): Promise<{ exists: boolean; status: number; fields?: Record<string, unknown> }> {
  const cleanPath = relativePath
    .split('/')
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  const resp = await fetch(`${firestoreBaseUrl()}/${cleanPath}`, {
    headers: { Authorization: bearerHeader },
  });
  if (resp.status === 404) {
    return { exists: false, status: 404 };
  }
  if (!resp.ok) {
    return { exists: false, status: resp.status };
  }
  const json = (await resp.json()) as { fields?: Record<string, unknown> };
  return { exists: true, status: 200, fields: json.fields || {} };
}

export async function firestoreListDocuments(
  relativeCollectionPath: string,
  bearerHeader: string,
): Promise<{ ok: boolean; status: number; docs: Array<{ id: string; fields: Record<string, unknown> }> }> {
  const cleanPath = relativeCollectionPath
    .split('/')
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  const resp = await fetch(`${firestoreBaseUrl()}/${cleanPath}?pageSize=50`, {
    headers: { Authorization: bearerHeader },
  });
  if (!resp.ok) {
    return { ok: false, status: resp.status, docs: [] };
  }
  const json = (await resp.json()) as {
    documents?: Array<{ name?: string; fields?: Record<string, unknown> }>;
  };
  const docs = (json.documents || []).map((d) => {
    const parts = (d.name || '').split('/');
    return {
      id: parts[parts.length - 1] || '',
      fields: d.fields || {},
    };
  });
  return { ok: true, status: 200, docs };
}

const VALID_ID_RE = /^[a-zA-Z0-9_\-]{1,128}$/;

export function extractBusinessId(req: AuthenticatedRequest): string | null {
  const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
  const nestedBusiness =
    body['business'] && typeof body['business'] === 'object'
      ? (body['business'] as Record<string, unknown>)
      : {};
  const candidates = [
    body['businessId'],
    nestedBusiness['id'],
    req.query?.['businessId'],
    req.headers?.['x-business-id'],
  ];
  for (const c of candidates) {
    if (typeof c === 'string') {
      const trimmed = c.trim();
      if (VALID_ID_RE.test(trimmed)) {
        return trimmed;
      }
    }
  }
  return null;
}

export interface BusinessDocSummary {
  exists: boolean;
  organizationId?: string;
  projectStatus?: string;
  ownerId?: string;
  assignedMemberUids?: string[];
}

export function evaluateBusinessAccess(params: {
  uid: string;
  access: ResolvedOrgAccess;
  businessId: string;
  businessDoc: BusinessDocSummary;
  allowSuspendedForAdmin?: boolean;
}): { allowed: boolean; statusCode: number; reason?: string } {
  const { uid, access, businessId, businessDoc, allowSuspendedForAdmin = true } = params;

  if (access.status !== 'active') {
    return {
      allowed: false,
      statusCode: 403,
      reason: 'Your Orbit Haus account access is currently suspended. Contact Super Admin.',
    };
  }

  if (!businessDoc.exists) {
    return {
      allowed: false,
      statusCode: 404,
      reason: 'Client project not found or you do not have permission to access it.',
    };
  }

  if (
    businessDoc.organizationId &&
    businessDoc.organizationId !== ORBIT_HAUS_ORG.id
  ) {
    return {
      allowed: false,
      statusCode: 403,
      reason: 'Client project does not belong to The Orbit Haus organization.',
    };
  }

  if (businessDoc.projectStatus === 'suspended') {
    const canBypass = allowSuspendedForAdmin && access.role === 'super_admin';
    if (!canBypass) {
      return {
        allowed: false,
        statusCode: 403,
        reason: 'This client project is currently suspended by The Orbit Haus.',
      };
    }
  }

  if (access.role === 'super_admin') {
    return { allowed: true, statusCode: 200 };
  }

  if (access.role === 'agency_admin') {
    return { allowed: true, statusCode: 200 };
  }

  // Account managers, content creators, designers, analysts, and client viewers
  // may ONLY access client projects explicitly assigned to them.
  const isAssignedInOrg = access.assignedBusinessIds.includes(businessId);
  const isAssignedOnBusiness = Boolean(businessDoc.assignedMemberUids?.includes(uid));

  if (!isAssignedInOrg && !isAssignedOnBusiness) {
    return {
      allowed: false,
      statusCode: 403,
      reason:
        'Cross-client access denied. You are not assigned to this client project in The Orbit Haus directory.',
    };
  }

  return { allowed: true, statusCode: 200 };
}

export async function resolveOrgAccess(req: AuthenticatedRequest): Promise<ResolvedOrgAccess> {
  const user = req.user;
  if (!user) {
    return {
      role: 'client_viewer',
      status: 'suspended',
      assignedBusinessIds: [],
      organizationId: ORBIT_HAUS_ORG.id,
      organizationName: ORBIT_HAUS_ORG.name,
    };
  }

  // Authoritative Super Admin bootstrap for The Orbit Haus parent owner
  if (
    user.emailVerified &&
    user.email.toLowerCase() === ORBIT_HAUS_ORG.superAdminEmail.toLowerCase()
  ) {
    return {
      role: 'super_admin',
      status: 'active',
      assignedBusinessIds: ['*'],
      organizationId: ORBIT_HAUS_ORG.id,
      organizationName: ORBIT_HAUS_ORG.name,
    };
  }

  const cached = roleCache.get(user.uid);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.access;
  }

  const bearer = req.headers.authorization || '';

  let resolved: ResolvedOrgAccess = {
    role: 'client_viewer',
    status: 'active',
    assignedBusinessIds: [],
    organizationId: ORBIT_HAUS_ORG.id,
    organizationName: ORBIT_HAUS_ORG.name,
  };

  try {
    const docResp = await firestoreGetDocument(`orgMembers/${user.uid}`, bearer);
    if (docResp.exists && docResp.fields) {
      const fields = docResp.fields;
      const roleVal = parseFirestoreString(fields['role']) as OrgRole | undefined;
      const statusVal = parseFirestoreString(fields['status']);
      const assigned = parseFirestoreStringArray(fields['assignedBusinessIds']);

      if (roleVal && VALID_ROLES.has(roleVal)) {
        resolved = {
          role: roleVal,
          status: statusVal === 'suspended' ? 'suspended' : 'active',
          assignedBusinessIds: assigned,
          organizationId: ORBIT_HAUS_ORG.id,
          organizationName: ORBIT_HAUS_ORG.name,
        };
      }
    }
  } catch (err) {
    console.warn('[RBAC] Role lookup fallback to least-privilege client_viewer:', err);
  }

  roleCache.set(user.uid, { access: resolved, expiresAt: Date.now() + 15_000 });
  return resolved;
}

export function requireOrgRoles(allowedRoles: OrgRole[]) {
  return async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
    try {
      const access = await resolveOrgAccess(req);
      req.orgAccess = access;

      if (access.status !== 'active') {
        res.status(403).json({
          error: 'Your Orbit Haus account access is currently suspended. Contact Super Admin.',
        });
        return;
      }

      if (!allowedRoles.includes(access.role)) {
        res.status(403).json({
          error: `Insufficient permissions. Your role (${access.role}) is not authorized for this operation.`,
        });
        return;
      }

      next();
    } catch (err) {
      console.error('[RBAC Middleware Error]:', err);
      res.status(403).json({ error: 'Unable to verify organization role permissions.' });
    }
  };
}

export function requireBusinessAccess(options?: { allowSuspendedForAdmin?: boolean }) {
  return async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.user || !req.user.emailVerified) {
        res.status(403).json({ error: 'Verified authentication is required.' });
        return;
      }

      const businessId = extractBusinessId(req);
      if (!businessId) {
        res.status(400).json({
          error: 'A valid client project businessId is required for this operation.',
        });
        return;
      }

      const access = req.orgAccess || (await resolveOrgAccess(req));
      req.orgAccess = access;

      if (access.status !== 'active') {
        res.status(403).json({
          error: 'Your Orbit Haus account access is currently suspended. Contact Super Admin.',
        });
        return;
      }

      // Verify project existence & authorization against Firestore using caller's verified token
      const bearer = req.headers.authorization || '';
      const bizResp = await firestoreGetDocument(`businesses/${businessId}`, bearer);

      if (bizResp.status === 403) {
        res.status(403).json({
          error: 'Cross-client access denied. You do not have permission to access this client project.',
        });
        return;
      }

      const fields = bizResp.fields || {};
      const decision = evaluateBusinessAccess({
        uid: req.user.uid,
        access,
        businessId,
        businessDoc: {
          exists: bizResp.exists,
          organizationId: parseFirestoreString(fields['organizationId']),
          projectStatus: parseFirestoreString(fields['projectStatus']),
          ownerId: parseFirestoreString(fields['ownerId']),
          assignedMemberUids: parseFirestoreStringArray(fields['assignedMemberUids']),
        },
        allowSuspendedForAdmin: options?.allowSuspendedForAdmin ?? true,
      });

      if (!decision.allowed) {
        res.status(decision.statusCode).json({ error: decision.reason || 'Access denied.' });
        return;
      }

      req.verifiedBusinessId = businessId;
      next();
    } catch (err) {
      console.error('[Business Access Middleware Error]:', err);
      res.status(403).json({ error: 'Unable to verify client project authorization.' });
    }
  };
}

export interface PublishingPolicyInput {
  actorRole: OrgRole;
  actorStatus: 'active' | 'suspended';
  projectStatus?: string;
  contentExists: boolean;
  contentPlatform?: string;
  requestedPlatform: string;
  contentStatus?: string;
  requireHumanApproval: boolean;
  autoPublishEnabled: boolean;
  allowAutoPublishGlobally: boolean;
  hasConnectedOwnedAccount: boolean;
}

export function evaluatePublishingPolicy(
  input: PublishingPolicyInput,
): { allowed: boolean; statusCode: number; code?: string; reason?: string } {
  const PUBLISHING_ROLES: OrgRole[] = ['super_admin', 'agency_admin', 'account_manager'];

  if (input.actorStatus !== 'active') {
    return {
      allowed: false,
      statusCode: 403,
      code: 'ACCOUNT_SUSPENDED',
      reason: 'Publishing blocked: your Orbit Haus account is suspended.',
    };
  }

  if (!PUBLISHING_ROLES.includes(input.actorRole)) {
    return {
      allowed: false,
      statusCode: 403,
      code: 'INSUFFICIENT_PUBLISHING_ROLE',
      reason: `Publishing blocked: role (${input.actorRole}) does not have publishing permission.`,
    };
  }

  if (input.projectStatus === 'suspended' || input.projectStatus === 'archived') {
    return {
      allowed: false,
      statusCode: 403,
      code: 'PROJECT_INACTIVE',
      reason: `Publishing blocked: client project is ${input.projectStatus}.`,
    };
  }

  if (!input.contentExists) {
    return {
      allowed: false,
      statusCode: 404,
      code: 'CONTENT_NOT_FOUND',
      reason: 'Publishing blocked: target content item was not found in this client project.',
    };
  }

  if (input.contentPlatform && input.contentPlatform !== input.requestedPlatform) {
    return {
      allowed: false,
      statusCode: 400,
      code: 'PLATFORM_MISMATCH',
      reason: `Publishing blocked: content platform (${input.contentPlatform}) does not match requested platform (${input.requestedPlatform}).`,
    };
  }

  if (input.contentStatus === 'published') {
    return {
      allowed: false,
      statusCode: 409,
      code: 'ALREADY_PUBLISHED',
      reason: 'Publishing blocked: this content item has already been published.',
    };
  }

  const nonPublishableStates = new Set([
    'ai_generating',
    'queued',
    'generating_script',
    'rendering',
    'failed',
  ]);
  if (!input.contentStatus || nonPublishableStates.has(input.contentStatus)) {
    return {
      allowed: false,
      statusCode: 403,
      code: 'CONTENT_NOT_READY',
      reason: `Publishing blocked: content status (${input.contentStatus || 'unknown'}) is not ready for publishing.`,
    };
  }

  const autoPublishPermitted =
    !input.requireHumanApproval &&
    input.autoPublishEnabled &&
    input.allowAutoPublishGlobally;

  const humanApprovedStates = new Set(['approved', 'scheduled']);
  if (!autoPublishPermitted && !humanApprovedStates.has(input.contentStatus)) {
    return {
      allowed: false,
      statusCode: 403,
      code: 'APPROVAL_REQUIRED',
      reason: `Publishing blocked: human approval is required before publishing. Current content status is "${input.contentStatus}". Approve or schedule the item in Approval Center first.`,
    };
  }

  if (!input.hasConnectedOwnedAccount) {
    return {
      allowed: false,
      statusCode: 403,
      code: 'ACCOUNT_OWNERSHIP_REQUIRED',
      reason: `Publishing blocked: no active connected OAuth social account owned by this client project was found for ${input.requestedPlatform}. Connect the official account under Social Accounts or use the manual export kit.`,
    };
  }

  return { allowed: true, statusCode: 200 };
}

export async function validatePublishingPreconditions(
  req: AuthenticatedRequest,
  params: {
    businessId: string;
    contentId: string;
    contentKind: 'post' | 'video';
    platform: string;
  },
): Promise<{ allowed: boolean; statusCode: number; code?: string; reason?: string }> {
  const bearer = req.headers.authorization || '';
  const access = req.orgAccess || (await resolveOrgAccess(req));
  const contentCollection = params.contentKind === 'video' ? 'generatedVideos' : 'generatedPosts';

  const [bizResp, contentResp, autoResp, cfgResp, accountsResp] = await Promise.all([
    firestoreGetDocument(`businesses/${params.businessId}`, bearer),
    firestoreGetDocument(
      `businesses/${params.businessId}/${contentCollection}/${params.contentId}`,
      bearer,
    ),
    firestoreGetDocument(`businesses/${params.businessId}/automationSettings/default`, bearer),
    firestoreGetDocument(`platformConfig/central`, bearer),
    firestoreListDocuments(`businesses/${params.businessId}/socialAccounts`, bearer),
  ]);

  if (bizResp.status === 403 || contentResp.status === 403) {
    return {
      allowed: false,
      statusCode: 403,
      code: 'FORBIDDEN',
      reason: 'Publishing blocked: insufficient Firestore access to this client project or content item.',
    };
  }

  const projectStatus = parseFirestoreString(bizResp.fields?.['projectStatus']) || 'active';
  const contentPlatform = parseFirestoreString(contentResp.fields?.['platform']);
  const contentStatus = parseFirestoreString(contentResp.fields?.['status']);

  // Fail-closed defaults: require human approval = true, auto-publish = false
  const projectRequireApproval =
    parseFirestoreBoolean(autoResp.fields?.['requireHumanApproval']) ?? true;
  const projectAutoPublish =
    parseFirestoreBoolean(autoResp.fields?.['autoPublishEnabled']) ?? false;
  const globalRequireApproval =
    parseFirestoreBoolean(cfgResp.fields?.['defaultRequireHumanApproval']) ?? true;
  const globalAutoPublish =
    parseFirestoreBoolean(cfgResp.fields?.['allowAutoPublishGlobally']) ?? false;

  const effectiveRequireHumanApproval = projectRequireApproval || globalRequireApproval;

  const hasConnectedOwnedAccount = accountsResp.ok
    ? accountsResp.docs.some((docItem) => {
        const plat = parseFirestoreString(docItem.fields['platform']);
        const st = parseFirestoreString(docItem.fields['status']);
        const ds = parseFirestoreString(docItem.fields['dataSource']);
        return plat === params.platform && st === 'connected' && ds === 'oauth_api';
      })
    : false;

  return evaluatePublishingPolicy({
    actorRole: access.role,
    actorStatus: access.status,
    projectStatus,
    contentExists: contentResp.exists,
    contentPlatform,
    requestedPlatform: params.platform,
    contentStatus,
    requireHumanApproval: effectiveRequireHumanApproval,
    autoPublishEnabled: projectAutoPublish,
    allowAutoPublishGlobally: globalAutoPublish,
    hasConnectedOwnedAccount,
  });
}

export function clearRoleCacheForUid(uid: string) {
  roleCache.delete(uid);
}

export function recordServerAiUsage(input: {
  operation: string;
  model: string;
  businessId?: string;
  businessName?: string;
  actorUid: string;
  actorEmail: string;
  promptChars: number;
  outputChars: number;
}): ServerAiUsageRecord {
  const estimatedInputTokens = Math.max(80, Math.round(input.promptChars / 4));
  const estimatedOutputTokens = Math.max(40, Math.round(input.outputChars / 4));
  // Transparent estimated API cost calculation ($0.10 / 1M input, $0.40 / 1M output baseline)
  const estimatedCostUsd = Number(
    ((estimatedInputTokens / 1_000_000) * 0.1 + (estimatedOutputTokens / 1_000_000) * 0.4).toFixed(
      5,
    ),
  );

  const record: ServerAiUsageRecord = {
    id: `usage_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    operation: input.operation,
    model: input.model,
    businessId: input.businessId,
    businessName: input.businessName,
    actorUid: input.actorUid,
    actorEmail: input.actorEmail,
    estimatedInputTokens,
    estimatedOutputTokens,
    estimatedCostUsd,
    timestamp: new Date().toISOString(),
  };

  globalUsageStore.__orbitHausAiUsage!.unshift(record);
  if (globalUsageStore.__orbitHausAiUsage!.length > 500) {
    globalUsageStore.__orbitHausAiUsage!.length = 500;
  }
  return record;
}

export function getServerAiUsageSummary() {
  const records = globalUsageStore.__orbitHausAiUsage || [];
  const totalCalls = records.length;
  const totalInputTokens = records.reduce((s, r) => s + r.estimatedInputTokens, 0);
  const totalOutputTokens = records.reduce((s, r) => s + r.estimatedOutputTokens, 0);
  const totalEstimatedCostUsd = Number(
    records.reduce((s, r) => s + r.estimatedCostUsd, 0).toFixed(4),
  );
  const byOperation: Record<string, { calls: number; estimatedCostUsd: number }> = {};
  for (const r of records) {
    if (!byOperation[r.operation]) {
      byOperation[r.operation] = { calls: 0, estimatedCostUsd: 0 };
    }
    byOperation[r.operation].calls += 1;
    byOperation[r.operation].estimatedCostUsd = Number(
      (byOperation[r.operation].estimatedCostUsd + r.estimatedCostUsd).toFixed(5),
    );
  }
  return {
    organization: ORBIT_HAUS_ORG.name,
    totalCalls,
    totalInputTokens,
    totalOutputTokens,
    totalEstimatedCostUsd,
    byOperation,
    recent: records.slice(0, 30),
  };
}

/**
 * Verifies that a Google Drive file ID belongs to the authorized client businessId
 * before allowing authenticated proxy streaming, verification, or deletion.
 * Checks Drive appProperties first, then falls back to Firestore document references.
 */
export async function verifyDriveFileBelongsToBusiness(params: {
  req: AuthenticatedRequest;
  businessId: string;
  driveFileId: string;
  driveAppProperties?: Record<string, string>;
}): Promise<{ allowed: boolean; reason?: string }> {
  const { req, businessId, driveFileId, driveAppProperties } = params;

  // 1. Authoritative appProperties check stamped during Orbit Haus upload
  const taggedBiz = driveAppProperties?.['orbitBusinessId'];
  if (taggedBiz) {
    if (taggedBiz === businessId) {
      return { allowed: true };
    }
    return {
      allowed: false,
      reason: 'Cross-client Drive file access denied. This file belongs to a different client project.',
    };
  }

  // 2. Fallback: verify file ID is referenced in Firestore under this specific businessId
  const bearer = req.headers.authorization || '';
  if (!bearer) {
    return { allowed: false, reason: 'Missing authentication token for file ownership check.' };
  }

  const [bizDoc, assetsResp, postsResp, videosResp] = await Promise.all([
    firestoreGetDocument(`businesses/${businessId}`, bearer),
    firestoreListDocuments(`businesses/${businessId}/clientAssets`, bearer),
    firestoreListDocuments(`businesses/${businessId}/generatedPosts`, bearer),
    firestoreListDocuments(`businesses/${businessId}/generatedVideos`, bearer),
  ]);

  if (bizDoc.exists && bizDoc.fields) {
    if (parseFirestoreString(bizDoc.fields['logoDriveFileId']) === driveFileId) {
      return { allowed: true };
    }
  }

  if (assetsResp.ok) {
    const matched = assetsResp.docs.some(
      (d) => parseFirestoreString(d.fields['driveFileId']) === driveFileId,
    );
    if (matched) return { allowed: true };
  }

  if (postsResp.ok) {
    const matched = postsResp.docs.some((d) => {
      if (parseFirestoreString(d.fields['renderedImageDriveFileId']) === driveFileId) return true;
      if (parseFirestoreString(d.fields['carouselZipDriveFileId']) === driveFileId) return true;
      const slideIds = parseFirestoreStringArray(d.fields['carouselSlideDriveFileIds']);
      return slideIds.includes(driveFileId);
    });
    if (matched) return { allowed: true };
  }

  if (videosResp.ok) {
    const matched = videosResp.docs.some((d) => {
      return (
        parseFirestoreString(d.fields['videoDriveFileId']) === driveFileId ||
        parseFirestoreString(d.fields['audioDriveFileId']) === driveFileId ||
        parseFirestoreString(d.fields['subtitleDriveFileId']) === driveFileId
      );
    });
    if (matched) return { allowed: true };
  }

  return {
    allowed: false,
    reason: 'Drive file is not associated with this client project.',
  };
}


import { ORBIT_HAUS_ORG, type OrgMember, type OrgRole } from '../types';

const CLAIMABLE_ROLES = new Set<OrgRole>([
  'agency_admin',
  'account_manager',
  'content_creator',
  'designer',
  'analyst',
  'client_viewer',
]);

export function buildPendingInviteDocId(email: string): string {
  const normalized = email.trim().toLowerCase();
  return `member_${normalized.replace(/[^a-z0-9]/g, '_').slice(0, 64)}`;
}

export interface InviteClaimValidationResult {
  valid: boolean;
  reason?: string;
  claimedMember?: Omit<OrgMember, 'createdAt' | 'updatedAt'>;
}

/**
 * Pure validator mirroring firestore.rules `canClaimOwnInvitation`.
 * Prevents claiming another user's invitation, duplicate claiming,
 * unverified claiming, or privilege escalation (e.g. claiming super_admin
 * or mutating role / assignedBusinessIds).
 */
export function validateInviteClaim(params: {
  callerUid: string;
  callerEmail: string;
  callerEmailVerified: boolean;
  callerDisplayName?: string;
  existingUidMemberExists: boolean;
  inviteDoc: OrgMember | null;
  requestedRole?: OrgRole;
  requestedAssignedBusinessIds?: string[];
}): InviteClaimValidationResult {
  const {
    callerUid,
    callerEmail,
    callerEmailVerified,
    callerDisplayName,
    existingUidMemberExists,
    inviteDoc,
    requestedRole,
    requestedAssignedBusinessIds,
  } = params;

  if (!callerUid || !callerEmail) {
    return { valid: false, reason: 'Authenticated user UID and email are required.' };
  }
  if (!callerEmailVerified) {
    return { valid: false, reason: 'Email must be verified before claiming an invitation.' };
  }
  if (existingUidMemberExists) {
    return { valid: false, reason: 'Invitation already claimed for this account UID.' };
  }
  if (!inviteDoc) {
    return { valid: false, reason: 'No pending invitation found for this email.' };
  }
  if (inviteDoc.id === callerUid || !/^member_[a-z0-9_]{1,64}$/.test(inviteDoc.id)) {
    return { valid: false, reason: 'Document is not a pending invitation record.' };
  }
  if (inviteDoc.email.trim().toLowerCase() !== callerEmail.trim().toLowerCase()) {
    return { valid: false, reason: 'Invitation email does not match verified account email.' };
  }
  if (inviteDoc.status !== 'active') {
    return { valid: false, reason: 'This invitation is suspended and cannot be claimed.' };
  }
  if (!CLAIMABLE_ROLES.has(inviteDoc.role)) {
    return {
      valid: false,
      reason: `Role "${inviteDoc.role}" cannot be claimed via team invitation.`,
    };
  }
  if (requestedRole && requestedRole !== inviteDoc.role) {
    return {
      valid: false,
      reason: 'Privilege escalation blocked: claimed role must match invitation role.',
    };
  }
  if (
    requestedAssignedBusinessIds &&
    JSON.stringify(requestedAssignedBusinessIds) !== JSON.stringify(inviteDoc.assignedBusinessIds || [])
  ) {
    return {
      valid: false,
      reason: 'Privilege escalation blocked: assigned projects must match invitation.',
    };
  }

  return {
    valid: true,
    claimedMember: {
      id: callerUid,
      uid: callerUid,
      email: inviteDoc.email.trim().toLowerCase(),
      displayName: inviteDoc.displayName || callerDisplayName || callerEmail.split('@')[0] || 'Member',
      title: inviteDoc.title || '',
      role: inviteDoc.role,
      status: inviteDoc.status,
      assignedBusinessIds: [...(inviteDoc.assignedBusinessIds || [])],
      organizationId: ORBIT_HAUS_ORG.id,
      invitedFromId: inviteDoc.id,
    },
  };
}

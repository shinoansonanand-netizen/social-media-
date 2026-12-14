# SocialPulse AI — Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **PII Isolation**: `/users/{userId}` documents contain user email and preferences and are readable/writable strictly by `request.auth.uid == userId` (or verified platform admin).
2. **Workspace Isolation (Master Gate)**: All business subcollections (`socialAccounts`, `analyticsSnapshots`, `posts`, `competitors`, `audienceProfiles`, `contentIdeas`, `campaigns`, `aiRecommendations`, `conversations`, `reports`, `notifications`, `auditLogs`) require verified ownership of the parent `/businesses/{businessId}` document OR an active RBAC record in `/businesses/{businessId}/members/{request.auth.uid}`.
3. **Role Hierarchy (RBAC)**:
   - `owner`, `admin`: Full workspace read/write, member management, business deletion.
   - `manager`, `analyst`: Create/update analytics, posts, competitors, content ideas, campaigns, reports, and AI runs; cannot manage roles or delete the business.
   - `viewer`: Read-only access to workspace data; cannot mutate any document.
4. **Immutability & Temporal Integrity**: `ownerId` and `createdAt` cannot be modified after creation. `createdAt == request.time` on create; `updatedAt == request.time` on update.
5. **Append-Only Audit Logs**: `/businesses/{businessId}/auditLogs/{logId}` supports `create` and `read` for authorized members, and strictly forbids `update` and `delete`.
6. **Terminal State Locking**: Completed campaigns (`status == 'completed'`) cannot be mutated by non-admin users once finalized.

## 2. The "Dirty Dozen" Adversarial Payloads (Must All Return PERMISSION_DENIED)
1. **Cross-Tenant Read**: User B attempts `get` on `/businesses/bizA/socialAccounts/acc1`.
2. **Unfiltered List Scraping**: User B attempts `list` on `/businesses` without matching `ownerId`.
3. **PII Snooping**: User B attempts `get` on `/users/userA`.
4. **Identity Spoofing**: User A creates a business with `ownerId: "userB"`.
5. **Shadow / Ghost Field Injection**: User A creates a business with extra key `isEnterpriseOverride: true`.
6. **Self-Assigned Privilege Escalation**: A `viewer` member attempts to update `/businesses/bizA/members/viewerUid` to `role: "admin"`.
7. **Timestamp Forgery**: User A creates a campaign with a backdated client timestamp instead of `request.time`.
8. **Immutable Owner Tampering**: User A updates a post and attempts to alter `ownerId` or `createdAt`.
9. **Resource Poisoning (Oversized ID)**: User A writes to `/businesses/aaaa...200chars...` violating `isValidId()`.
10. **Value Poisoning (Oversized String)**: User A updates a campaign name with a 500-character string (`maxLength: 160`).
11. **Audit Log Tampering**: User A attempts to `update` or `delete` an entry in `/businesses/bizA/auditLogs/log1`.
12. **Terminal State Mutation**: Non-admin user attempts to modify a campaign whose existing status is `'completed'`.

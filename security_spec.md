# Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Default-Deny Catch-All**: Every path not explicitly matched is rejected (`allow read, write: if false;`).
2. **Identity & Privilege Integrity**: Admin write privileges require `request.auth != null && request.auth.token.email_verified == true` AND either the bootstrapped Chief Administrator email (`yakubusanishagari@gmail.com`) or a matching document in `/admins/{request.auth.uid}`. Non-admin users can never self-assign admin status or mutate `/admins/{uid}`.
3. **PII Isolation**: Collections holding personal emails, phones, addresses, or statements (`citizen_submissions`, `empowerment_applications`, `citizen_petitions`, `agents`, `agent_id_cards`) deny all anonymous/public reads and restrict `get`/`list` strictly to `isAdmin()` or the authenticated `ownerUid` matching `request.auth.uid`. Public QR verification reads ONLY `/agent_card_verifications/{token}` via `get` (never `list`) and contains zero phone, email, address, or NIN fields.
4. **Immutable Ownership & Timestamps**: `ownerUid` and `createdAt` cannot be modified after creation (`incoming().ownerUid == existing().ownerUid`, `incoming().createdAt == existing().createdAt`). Creation requires `createdAt == request.time` and `updatedAt == request.time`.
5. **Bounded Sizes & Path Hardening**: Every single-document operation validates `isValidId(docId)` (`^[a-zA-Z0-9_-]+$`, `<= 128`), and every string/array field enforces explicit `.size()` boundaries to prevent payload/storage exhaustion.
6. **Admin-Only Verification State Transitions**: Agents cannot self-approve their `idCardStatus`, `verificationStatus`, or `evidenceVerifiedStatus`; all approval, rejection, and revocation transitions require `isAdmin()`.
7. **Append-Only Audit Trail**: `/audit_logs/{logId}` rejects all updates and deletes (`allow update, delete: if false;`) and restricts reads to `isAdmin()`.

## 2. The "Dirty Dozen" Attack Payloads (All Must Return PERMISSION_DENIED)
1. **Unauthenticated Write to Projects**: Anonymous client creates `/portal_projects/proj-evil` -> Denied (`isAdmin()` false).
2. **Unverified Email Admin Spoof**: Token with `email: "yakubusanishagari@gmail.com"` and `email_verified: false` -> Denied (`email_verified == true` required).
3. **Shadow Field Injection on Submission**: Citizen creates `/citizen_submissions/sub-1` with extra ghost field `isApprovedAdmin: true` -> Denied (`hasOnly(...)` fails).
4. **Identity Spoofing on Application**: Signed-in citizen `uid-A` attempts to create `/empowerment_applications/app-1` with `ownerUid: "uid-B"` -> Denied (`incoming().ownerUid == request.auth.uid` fails).
5. **Cross-Tenant PII Read**: Citizen or agent `uid-A` attempts `get` or `list` on `/agents` or `/agent_id_cards` owned by `uid-B` -> Denied (`resource.data.ownerUid == request.auth.uid` fails).
6. **Privilege Escalation**: Non-admin user writes `/admins/uid-A` with `{ role: "Chief Administrator" }` -> Denied (only `isAdmin()` can manage `/admins`).
7. **ID Poisoning**: Attempt to write `/election_reports/a..%2F..1500chars` -> Denied (`isValidId()` regex + length check fails).
8. **Value Type Poisoning**: Update `/portal_projects/proj-1` setting `title: 12345` or `title` length `> 200` -> Denied (`isValidPortalProject()` fails).
9. **Client Timestamp Forgery**: Create document with `createdAt: "1999-01-01T00:00:00Z"` instead of server `request.time` -> Denied.
10. **Immortal Field Mutation**: Update `/election_reports/rep-1` changing `createdAt` or `ownerUid` -> Denied.
11. **Agent Self-Approval Bypass**: Agent `uid-A` updates `/agent_id_cards/card-1` setting `verificationStatus: "APPROVED"` or `/election_reports/rep-1` setting `verificationStatus: "VERIFIED"` -> Denied (`isAdmin()` required for status approval).
12. **Audit Log Tampering & Public QR Enumeration**: Non-admin attempts `list` on `/agent_card_verifications` or `update`/`delete` on `/audit_logs/{logId}` -> Denied.

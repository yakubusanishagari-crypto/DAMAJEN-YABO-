# Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Default-Deny Catch-All**: Every path not explicitly matched is rejected (`allow read, write: if false;`).
2. **Identity & Privilege Integrity**: Admin write privileges require `request.auth != null && request.auth.token.email_verified == true` AND either the bootstrapped Chief Administrator email (`yakubusanishagari@gmail.com`) or a matching document in `/admins/{request.auth.uid}`. Non-admin users can never self-assign admin status or mutate `/admins/{uid}`.
3. **PII Isolation**: Collections holding personal emails, phones, addresses, or statements (`citizen_submissions`, `empowerment_applications`, `citizen_petitions`) deny all anonymous/public reads and restrict `get`/`list` strictly to `isAdmin()` or the authenticated `ownerUid` matching `request.auth.uid`.
4. **Immutable Ownership & Timestamps**: `ownerUid` and `createdAt` cannot be modified after creation (`incoming().ownerUid == existing().ownerUid`, `incoming().createdAt == existing().createdAt`). Creation requires `createdAt == request.time` and `updatedAt == request.time`.
5. **Bounded Sizes & Path Hardening**: Every single-document operation validates `isValidId(docId)` (`^[a-zA-Z0-9_-]+$`, `<= 128`), and every string/array field enforces explicit `.size()` boundaries to prevent payload/storage exhaustion.

## 2. The "Dirty Dozen" Attack Payloads (All Must Return PERMISSION_DENIED)
1. **Unauthenticated Write to Projects**: Anonymous client creates `/portal_projects/proj-evil` -> Denied (`isAdmin()` false).
2. **Unverified Email Admin Spoof**: Token with `email: "yakubusanishagari@gmail.com"` and `email_verified: false` -> Denied (`email_verified == true` required).
3. **Shadow Field Injection on Submission**: Citizen creates `/citizen_submissions/sub-1` with extra ghost field `isApprovedAdmin: true` -> Denied (`hasOnly(...)` fails).
4. **Identity Spoofing on Application**: Signed-in citizen `uid-A` attempts to create `/empowerment_applications/app-1` with `ownerUid: "uid-B"` -> Denied (`incoming().ownerUid == request.auth.uid` fails).
5. **Cross-Tenant PII Read**: Citizen `uid-A` attempts `get` or `list` on `/empowerment_applications` owned by `uid-B` -> Denied (`resource.data.ownerUid == request.auth.uid` fails).
6. **Privilege Escalation**: Non-admin user writes `/admins/uid-A` with `{ role: "Chief Administrator" }` -> Denied (only `isAdmin()` can manage `/admins`).
7. **ID Poisoning**: Attempt to write `/portal_projects/a..%2F..1500chars` -> Denied (`isValidId()` regex + length check fails).
8. **Value Type Poisoning**: Update `/portal_projects/proj-1` setting `title: 12345` or `title` length `> 200` -> Denied (`isValidPortalProject()` fails).
9. **Client Timestamp Forgery**: Create document with `createdAt: "1999-01-01T00:00:00Z"` instead of server `request.time` -> Denied.
10. **Immortal Field Mutation**: Update `/empowerment_applications/app-1` changing `createdAt` or `ownerUid` -> Denied.
11. **Unbounded Array Injection**: Admin or attacker pushes 500 elements into `portal_projects.images` -> Denied (`images.size() <= 20`).
12. **Citizen Status Bypass**: Citizen updates their own `/empowerment_applications/app-1` setting `status: "APPROVED"` -> Denied (status transitions restricted to `isAdmin()`).

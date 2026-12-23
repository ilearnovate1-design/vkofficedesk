# VK Office Desk — Security Specification

## 1. Data Invariants
1. Every document write requires a verified authenticated user (`request.auth != null && request.auth.token.email_verified == true`).
2. Authoritative roles live exclusively in `/staffRoles/{uid}` (plus the verified bootstrapped admin email `kolawoles445@gmail.com`). Users can never self-assign `Admin` or `Management` roles.
3. Staff PII (`email`, `phone`, `emergencyContact`) is isolated in `/staffPrivate/{uid}` and is never exposed to other regular `Staff` members.
4. Regular `Staff` can only read and list tasks assigned to them, their own attendance, their own weekly reports, and records with `accessLevel == 'all'`.
5. Task updates in `/tasks/{taskId}/updates/{updateId}` require the parent task to exist and the caller to be either `isManagement()` or the task's `assigneeId`.
6. Once a task reaches `status == 'Completed'`, non-Admin users cannot modify it (terminal state lock with Admin override).
7. Once a weekly report reaches `status == 'Reviewed'`, the author cannot modify it (Admin/Management override).
8. Every `createdAt` and `updatedAt` timestamp must strictly equal `request.time`.
9. Every `create` payload enforces exact allowed and required keys; every `update` action enforces `affectedKeys().hasOnly(...)` AND runs the full `isValid[Entity](incoming())` validator.
10. Every document ID path variable is validated with `isValidId()` on single-document operations (`get`, `create`, `update`, `delete`).

## 2. The "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. **Self-Role Escalation**: Staff user creates `/staffRoles/{ownUid}` with `{ role: "Admin" }`.
2. **Email Spoof**: Unverified user (`email_verified: false`) claims `email: "kolawoles445@gmail.com"` and reads `/staffPrivate/{otherUid}`.
3. **PII Snooping**: Regular Staff reads `/staffPrivate/{otherUid}`.
4. **Shadow Field Injection**: Management creates `/tasks/t1` with extra ghost field `{ isVerified: true }`.
5. **Cross-Owner Task Spoof**: Staff creates `/tasks/t2` with `createdBy: "someone-else"`.
6. **Unauthorized Task Reassign**: Assignee updates `/tasks/t1` changing `assigneeId` or `priority`.
7. **Post-Completion Tamper**: Assignee updates `/tasks/t1` after `status == "Completed"`.
8. **Fake Admin Attendance Correction**: Staff updates `/attendance/a1` setting `correctionReason` or `correctedBy`.
9. **Confidential Record Leak**: Staff queries `/records` expecting `accessLevel == "admin"` documents.
10. **Orphaned Task Update**: User creates `/tasks/nonexistent/updates/u1`.
11. **Value Poisoning**: User updates `/inventory/i1` with `quantity: "lots"` or 10KB `name`.
12. **Client Timestamp Forge**: User creates `/weeklyReports/r1` with client-supplied past `createdAt`.

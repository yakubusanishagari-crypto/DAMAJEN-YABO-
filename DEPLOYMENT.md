# Permanent Vercel Deployment & Data Persistence Runbook

This guide keeps **one existing Vercel project**, **one permanent production domain**, and **one authoritative Supabase project** (`https://nfnoeejwdtcrmynxffud.supabase.co`) across every future update.

## Why Different URLs Happen
- Exporting a new copy of this app or running `vercel` / `npx vercel --prod` from an **unlinked folder** (without `.vercel/project.json` or without pushing to your connected GitHub repo) tells Vercel to create a **brand-new project** with a new `*.vercel.app` URL and empty Environment Variables.
- **Never** create a new Vercel project for updates. Always push commits to the connected GitHub repository or explicitly link to the **existing** Vercel project first.

## Required Environment Variables (Preserve Exact Names)
Set these in your **existing** Vercel Project → **Settings → Environment Variables** for **Production** (and Preview if testing against staging/live cautiously):

- `VITE_SUPABASE_URL=https://nfnoeejwdtcrmynxffud.supabase.co`
- `VITE_SUPABASE_ANON_KEY=<your-anon-key>`
- `SUPABASE_SERVICE_ROLE_KEY=<your-service-role-key>` *(Server-side only — never expose in `VITE_*`)*

Optional:
- `SESSION_SECRET=<random-long-secret>` *(keeps signed admin/agent sessions valid across redeploys)*
- `ADMIN_INITIAL_PASSWORD=` *(leave empty once your admin password is set)*

## Safe Future Update Procedure
1. **Sync changes to the existing GitHub repository** (same repo already connected to your existing Vercel project).
   - Never run `vercel` from an unlinked export without linking first:
     ```bash
     npx vercel link --project <YOUR_EXISTING_VERCEL_PROJECT_NAME>
     ```
     (`.vercel/` is gitignored so machine-local links never drift.)
2. **Run local verification before pushing:**
   ```bash
   npm run lint
   npm run build
   npm test
   ```
3. **Preview before production:**
   - Open a PR / push to a non-production branch to inspect the **Preview Deployment** URL.
   - Preview deployments never overwrite your production domain.
4. **Promote to the existing production URL:**
   - Merge or push approved commits to your configured **Production Branch** (typically `main`).
   - Vercel automatically rebuilds and updates your **existing** production domain only if the build succeeds. A failed build leaves the previous working production deployment live.
5. **Apply Supabase permissions safely (one-time if not yet applied):**
   - Run `supabase/migrations/0007_least_privilege_service_role_audit.sql` in Supabase SQL Editor for `nfnoeejwdtcrmynxffud.supabase.co` (grants `SELECT, INSERT, UPDATE` only to `service_role` on the 38 active tables; keeps RLS enabled; does not grant `DELETE` or `TRUNCATE`).

## Before & After Record Count Verification (Read-Only SQL)
Run in Supabase SQL Editor before and after a production deployment to confirm zero data loss:

```sql
SELECT 'admin_users' AS table_name, COUNT(*) AS row_count FROM public.admin_users
UNION ALL SELECT 'polling_unit_agents', COUNT(*) FROM public.polling_unit_agents
UNION ALL SELECT 'agent_id_cards', COUNT(*) FROM public.agent_id_cards
UNION ALL SELECT 'election_reports', COUNT(*) FROM public.election_reports
UNION ALL SELECT 'ec8a_documents', COUNT(*) FROM public.ec8a_documents
UNION ALL SELECT 'news_articles', COUNT(*) FROM public.news_articles
UNION ALL SELECT 'projects', COUNT(*) FROM public.projects
UNION ALL SELECT 'gallery_items', COUNT(*) FROM public.gallery_items
UNION ALL SELECT 'empowerment_programs', COUNT(*) FROM public.empowerment_programs
UNION ALL SELECT 'program_applications', COUNT(*) FROM public.program_applications
UNION ALL SELECT 'citizen_petitions', COUNT(*) FROM public.citizen_petitions
UNION ALL SELECT 'media_vault_assets', COUNT(*) FROM public.media_vault_assets
UNION ALL SELECT 'portal_settings', COUNT(*) FROM public.portal_settings
UNION ALL SELECT 'portal_backups', COUNT(*) FROM public.portal_backups
ORDER BY table_name;
```

Also verify live backend health:
- `GET https://<your-production-domain>/api/health`
  - Confirm `supabase.projectHost` is `"nfnoeejwdtcrmynxffud.supabase.co"`
  - Confirm `database.reachable` is `true` and `database.hydrated` is `true`
  - Confirm `supabase.hasServiceRoleKey` is `true`

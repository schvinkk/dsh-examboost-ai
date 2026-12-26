# ExamBoost platform migration: GitHub + Cloudflare + Supabase

## Target topology

- GitHub: canonical source, pull requests, tests and deployment workflows.
- Cloudflare Worker + its existing Assets binding: serve the main site and canonical ExamBoost frontend from one origin.
- Cloudflare Worker: same-origin API gateway; preserve the existing account key and forward it to the Supabase Edge Function.
- Supabase: Postgres is the durable source of truth. The legacy app extracts PDF/DOCX/images in the browser and stores extracted text/passages; generated paper HTML is stored with paper records. The original app does not persist binary uploads, so a Storage bucket is not required to preserve existing behavior.
- Reuse the main site's existing account system (`ai-auth` / `llm_users`). Do not introduce a second login or ask users to create a separate Supabase Auth account.
- No Render runtime, paid VM, persistent disk, or external paid hosting in the final topology.

## Data inventory from app/edata.py

The existing Store defines these 19 user datasets in `ALL_DATA_FILES`:

| Dataset key | Existing JSON file |
| --- | --- |
| stats | stats.json |
| mistakes | mistakes.json |
| knowledge | knowledge.json |
| cards | cards.json |
| plan | plan.json |
| checkin | checkin.json |
| notes | notes.json |
| sources_custom | sources_custom.json |
| pan_favorites | pan_favorites.json |
| questions_custom | questions_custom.json |
| questions_ai | questions_ai.json |
| exam_log | exam_log.json |
| profile | profile.json |
| materials | materials.json |
| papers | papers.json |
| market_installed | market_installed.json |
| k12_questions | k12_questions.json |
| paper_templates | paper_templates.json |
| reports | reports.json |

`llm_config.json` is intentionally excluded from user-data backups because it may contain provider credentials. Secrets are migrated separately and are never included in a browser-downloadable learning-data archive.

## Important legacy findings

1. The original export handler covered only 8 datasets and omitted 11.
2. The old SyncStore partitions data by a browser-supplied device identifier. That is not a user identity and is not suitable for cross-device account data.
3. Render had no environment-variable keys configured, so the optional old Supabase SyncStore could not be assumed active.
4. The current backend is a Python `ThreadingHTTPServer` with JSON-file storage. It cannot run unchanged as a Supabase Edge Function; every route and domain rule must be ported and tested.
5. The previous main-site `#examRoot` copy contained markup but did not load the standalone ExamBoost `app.js`. The main-site PR has been merged and deployed: the duplicate markup is replaced by a same-origin iframe at `/examboost-app/`, served by the Cloudflare Worker.

## K12 data licensing

The K12 taxonomy and question-bank assets are from `cn-math-taxonomy`, licensed under **CC BY-NC 4.0**. Keep the attribution in `app/data_k12/DATA-SOURCE.md` with the application. The data may be used for personal learning, teaching and research; commercial distribution or paid services that include these assets require separate permission. Hosting the files on Cloudflare/Supabase does not change the license. A commercial edition must remove these assets or replace them with appropriately licensed data.

## Account and database boundary

The main site already authenticates users through the Supabase Edge Function `ai-auth`. Its `/auth/me` endpoint validates the user's `sk_proxy_*` key and returns the numeric `llm_users.id`.

The active ExamBoost data table is `public.eb_account_data`:
- composite key: `(account_id, dataset)`;
- `account_id` references `public.llm_users(id)`;
- RLS is enabled;
- `anon` and `authenticated` have no table privileges or policies;
- trusted server roles `service_role` and `llm_proxy_app` have table grants and bypass RLS; the ExamBoost Edge Function uses only its server-side `service_role` key. Neither server role is exposed to the browser.

The Edge Function validates the existing account key by calling `ai-auth /auth/me`, derives `account_id` from that trusted response, and only then accesses `eb_account_data` using its server-side service-role credential. It never trusts a client-supplied account ID and never sends the service-role key to the browser. The main-site account key is relayed as an account-auth token in memory, never as a paid relay key; the Cloudflare legacy bridge explicitly strips `X-Relay-Key`.

An earlier iteration created an `auth.users`-based `eb_user_data` table. It had zero rows, was not used by the active implementation, and has now been removed along with its unused RPCs in migration `202612260006`.

## Current implementation status

- [x] Inventory all 19 user-data datasets; keep provider credentials out of learning-data backups.
- [x] Implement complete 19-dataset export/import with dataset counts, canonical SHA-256 validation and account-scoped reset.
- [x] Create `eb_account_data` and `eb_account_settings`; both have RLS enabled and no anon/authenticated table grants. Service-role access stays inside the Edge Function.
- [x] Reuse the main site's existing `ai-auth` / `llm_users` identity. The Edge Function validates `sk_proxy_*` through `/auth/me` and derives the account ID server-side.
- [x] Deploy Supabase Edge Function `examboost-data` **version 24 (ACTIVE)**. Gateway JWT verification is intentionally disabled because the function independently validates the main-site account key.
- [x] Port all API route families used by the current frontend: question banks, K12, answers, mistakes, FSRS/review, knowledge, plans, check-ins, notes, profiles, materials, sources, papers/templates, offline export, reports, generated tools and AI routes.
- [x] Preserve the existing file workflow: PDF/DOCX/image extraction runs in the browser; extracted text and passages are stored in Postgres. The original app did not persist binary uploads, so private Storage is not required for feature parity.
- [x] Implement free-first AI providers (Kilo/Pollinations) and per-account private custom provider settings. The migration path does not invoke the paid account-balance relay or `llm-proxy`.
- [x] Deploy the main-site Cloudflare Worker **latest deployed version** with the canonical ExamBoost frontend pinned to `f7990ae7c7d758f4888c8e5ee0364bf8339e8284`. Existing `ASSETS` and `RATE` Durable Object bindings are preserved.
- [x] Enable the Supabase frontend cutover flag. ExamBoost data requests go through the same-origin Cloudflare Worker to Supabase; missing login or unmigrated routes fail closed.
- [x] Remove Render from the request path. The old `/examboost-legacy-api` path returns HTTP 410; the deployed Worker contains no Render origin or fallback.
- [x] Pass live smoke tests on the real domain: Worker health, main-site iframe, canonical app HTML/JS, unauthenticated rejection (401), temporary test-account registration, authenticated profile write/read, 19-dataset export/checksum, account reset and legacy-bridge rejection (410). Temporary smoke accounts were deleted afterward.
- [x] Pass GitHub Actions site validation, Worker syntax checks and ExamBoost Python/Node/Deno checks.
- [ ] Run a dedicated two-account adversarial isolation test and broader route-by-route E2E checks for answer/FSRS, paper, material and AI-generation flows.
- [ ] After final acceptance, delete the now-unused Render service and revoke its Render token. There are no production users or production learning records, so no Render data import is required.

## Remaining work before Render deletion

1. Run two-account isolation tests against the deployed Worker and Edge Function, including attempts to read or mutate the other account's profile, questions, materials, papers and backup.
2. Exercise representative end-to-end study workflows: answer recording, FSRS scheduling, materials import/generation, paper assembly/rendering and one free AI request.
3. Confirm the production domain continues to serve the app with the Render service stopped or unavailable. The Worker already returns 410 for the legacy path and has no Render upstream.
4. Once those checks pass, delete the Render service and revoke its token. Do not create a new Render deployment.

## Release gate

The unified GitHub + Cloudflare + Supabase deployment is live and the single-account authenticated storage/backup smoke test passes. The remaining acceptance items are two-account isolation and representative learning/AI workflow E2E tests. Because no real users exist, the old Render filesystem is test-only and does not need to be migrated. Render is no longer in the live request path; it can be deleted after the remaining acceptance checks.

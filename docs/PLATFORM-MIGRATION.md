# ExamBoost platform migration: GitHub + Cloudflare + Supabase

## Target topology

- GitHub: canonical source, pull requests, tests and deployment workflows.
- Cloudflare Pages: serve the actual ExamBoost frontend as part of the main site.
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
5. The previous main-site `#examRoot` copy contained markup but did not load the standalone ExamBoost `app.js`. The migration PR now replaces that duplicate markup with a same-origin iframe that serves the canonical app from `/examboost-app/`; this is committed on the separate main-site Draft PR and is not yet deployed to production.

## K12 data licensing

The K12 taxonomy and question-bank assets are from `cn-math-taxonomy`, licensed under **CC BY-NC 4.0**. Keep the attribution in `app/data_k12/DATA-SOURCE.md` with the application. The data may be used for personal learning, teaching and research; commercial distribution or paid services that include these assets require separate permission. Hosting the files on Cloudflare/Supabase does not change the license. A commercial edition must remove these assets or replace them with appropriately licensed data.

## Account and database boundary

The main site already authenticates users through the Supabase Edge Function `ai-auth`. Its `/auth/me` endpoint validates the user's `sk_proxy_*` key and returns the numeric `llm_users.id`.

The active ExamBoost data table is `public.eb_account_data`:
- composite key: `(account_id, dataset)`;
- `account_id` references `public.llm_users(id)`;
- RLS is enabled;
- `anon` and `authenticated` have no table privileges or policies;
- only `service_role` can access it, and that key is used only inside the Edge Function.

The Edge Function validates the existing account key by calling `ai-auth /auth/me`, derives `account_id` from that trusted response, and only then accesses `eb_account_data` using its server-side service-role credential. It never trusts a client-supplied account ID and never sends the service-role key to the browser. The main-site account key is relayed as an account-auth token in memory, never as a paid relay key; the Cloudflare legacy bridge explicitly strips `X-Relay-Key`.

An earlier iteration created an `auth.users`-based `eb_user_data` table. It had zero rows, was not used by the active implementation, and has now been removed along with its unused RPCs in migration `202612260006`.

## Current implementation status

- [x] Inventory all 19 user-data datasets and exclude credential files from backup.
- [x] Implement full 19-dataset export, counts and cross-runtime SHA-256; the ExamBoost merge deployed this handler to the Render test service. No production users exist yet, so the migration plan is to create clean test accounts and validate round-trip backup/restore rather than treat ephemeral Render test data as production records.
- [x] Fix the backup button to send the current browser's `X-EB-Device` header, so the export is scoped to the correct legacy partition.
- [x] Add an offline validator and server-side import check that reject missing datasets, inconsistent counts, credential-shaped fields and checksum mismatches.
- [x] Create `eb_account_data` with RLS enabled and service-role-only database privileges.
- [x] Add atomic per-dataset upsert and all-19-dataset import RPCs.
- [x] Deploy `examboost-data` Edge Function version 22 (`verify_jwt=false` by design because it validates the site's `sk_proxy_*` key via `ai-auth /auth/me`). The service-role key remains server-side. This is deployed code, but the real account/user flows have not yet passed end-to-end tests.
- [x] Port backend implementations for built-in questions/facets, question-bank statistics, K12 topics/graphs/diagnostics/questions/search, answer grading/batches, mistakes, review queue, knowledge, plan, stats, check-in, notes, profile, FSRS status/reviews, paper assembly/save/list/print, AI paper generation, AI template recognition, AI template-based generation, template save/delete/list, offline-bank HTML export and generated quiz HTML. Static banks are pinned to a Git commit and loaded from Cloudflare-cached assets with GitHub raw fallback. These are not marked end-to-end complete until request/response and account-isolation tests pass.
- [x] Port writes for answers, mistakes, knowledge, check-in, notes, profile, study-plan generation, custom source links, pan favorites, material text import, question import and account-scoped reset; answer recording uses one atomic multi-dataset write.
- [x] Port free-first AI provider chain, per-account private custom provider settings, chat, explanation, question generation, material analysis and grounded source-based question generation, AI grading, search-solve, knowledge review, variant generation, AI paper generation, AI template recognition and AI template-based paper generation. The default chain uses free Kilo/Pollinations; the metered account-balance relay and `llm-proxy` are not called by this migration path. User-supplied custom provider keys are stored in private `eb_account_settings`, outside the portable learning-data backup.
- [x] Add Python backup tests, Node domain contract tests, cross-runtime checksum tests and browser JavaScript syntax checks.
- [x] Add a feature-flagged frontend adapter reading the existing `xz_acct.key`; complete 19-dataset export and checksum-validated import controls are wired. The adapter now fails closed when Supabase mode is enabled: missing login or an unmigrated route cannot silently fall back to Render.
- [x] Add the main-site Draft integration: canonical frontend iframe, same-origin static assets, scoped service worker, account-key relay, cached question/K12 data routes and a temporary legacy API bridge to Render. This Worker branch has passed GitHub syntax/site checks but is not deployed to production.
- [ ] Deploy and smoke-test the main-site Worker integration on the real domain; verify iframe, key relay, CSS/JS/assets, API proxy and mobile scrolling.
- [x] Port all inventoried Python API route families, including offline-bank export, generated tools, text-material import/list/detail/delete, local-file extraction preview, sources/hub, pan-search, report, market metadata, open resources, paper rendering and all AI endpoints. Dynamic question/material/paper/note routes are routed through the Supabase adapter when the feature flag is enabled.
- [x] Preserve the legacy file workflow: PDF/DOCX/image text extraction runs client-side; `/api/analyze-file` previews extracted text; `/api/materials` persists extracted text and passages in Postgres; generated paper HTML is stored in the paper dataset. No binary file upload or independent generated-file persistence existed in the original app, so introducing Storage would be a new feature, not a parity requirement.
- [ ] Create dedicated prelaunch test accounts and verify the complete 19-dataset export/import round trip against known fixture records and checksum. No production users or production learning records exist; do not make test-data preservation a blocker to the architecture cutover.
- [ ] Pass two-account isolation tests and full route-by-route end-to-end parity tests against the deployed Cloudflare Worker and Supabase Edge Function.
- [ ] Switch production traffic only after all release gates pass.

## Required implementation sequence

1. Keep the Render test service available only as a temporary rollback/reference until the Cloudflare + Supabase test deployment passes. Because there are no production users, the cutover may use clean test accounts and seeded fixtures; no future production records may be written to Render.
2. Deploy the canonical iframe/Worker integration while the Supabase route flag remains false; validate the same-origin app and legacy bridge first. Reuse the existing account session; do not create a second login system.
3. Route data requests through the Cloudflare Worker to the authenticated Edge Function.
4. Port every remaining Python route and domain module, preserving request/response contracts and business behavior.
5. Move uploaded materials and generated documents to a private Supabase Storage bucket. Verify ownership before issuing short-lived signed URLs.
6. Run fixture-based parity tests for every route, including status codes, response shape, side effects and error behavior.
7. Test two distinct existing accounts and prove that one account cannot read, overwrite, delete or infer the other's data.
8. Export the real legacy device partition, validate all 19 datasets and checksums, import to the authenticated account, then reconcile counts and sample records.
9. Enable only individually verified Supabase routes, monitor, then remove the Render bridge after all routes and real data are migrated. Only then remove Render and revoke its token.

## Release gate

Do not switch production or delete Render until all are true:
- a complete backup from the live data store has been downloaded and independently parsed;
- all 19 datasets are accounted for with counts and checksums;
- two-account isolation and account-scoped reset tests pass;
- the existing site account login works end-to-end with the new API;
- all core study workflows and the legacy client-side file-extraction/material workflows pass end-to-end;
- two-account isolation tests pass;
- Cloudflare Pages and Worker deployments are green;
- a tested rollback path exists.

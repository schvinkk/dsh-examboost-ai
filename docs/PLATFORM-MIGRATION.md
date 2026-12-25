# ExamBoost platform migration: GitHub + Cloudflare + Supabase

## Target topology

- GitHub: canonical source, pull requests, tests and deployment workflows.
- Cloudflare Pages: serve the actual ExamBoost frontend as part of the main site.
- Cloudflare Worker: same-origin API gateway; preserve the existing account key and forward it to the Supabase Edge Function.
- Supabase: Postgres is the durable source of truth; private Storage holds uploaded materials and generated documents.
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
5. The main site's current `#examRoot` contains markup but does not load the standalone ExamBoost `app.js`. The actual application logic remains in `dsh-examboost-ai/app/static/app.js`; final integration must use that canonical source rather than leave a nonfunctional duplicate shell.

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

The Edge Function validates the existing account key by calling `ai-auth /auth/me`, derives `account_id` from that trusted response, and only then accesses `eb_account_data` using its server-side service-role credential. It never trusts a client-supplied account ID and never sends the service-role key to the browser.

An earlier iteration created an `auth.users`-based `eb_user_data` table. It had zero rows, was not used by the active implementation, and has now been removed along with its unused RPCs in migration `202612260006`.

## Current implementation status

- [x] Inventory all 19 user-data datasets and exclude credential files from backup.
- [x] Expand legacy export to all 19 datasets with record counts and a cross-runtime SHA-256 checksum.
- [x] Fix the backup button to send the current browser's `X-EB-Device` header, so the export is scoped to the correct legacy partition.
- [x] Add an offline validator and server-side import check that reject missing datasets, inconsistent counts, credential-shaped fields and checksum mismatches.
- [x] Create `eb_account_data` with RLS enabled and service-role-only database privileges.
- [x] Add atomic per-dataset upsert and all-19-dataset import RPCs.
- [x] Deploy `examboost-data` Edge Function version 18. It validates the existing site account key through `ai-auth`, derives the account ID server-side, verifies complete backup checksums, and keeps service-role access server-side.
- [x] Port authenticated data routes for built-in questions, facets, question-bank statistics, K12 metadata/topics/graphs/diagnostics/questions/search, answer grading, answer batches, mistakes, review queue, knowledge, plan, stats, check-in, notes, profile, FSRS status and FSRS review submissions. Static banks are pinned to a Git commit; the Edge Function prefers Cloudflare cached assets and falls back to pinned GitHub raw files.
- [x] Port writes for answers, mistakes, knowledge, check-in, notes, profile and study-plan generation, using one atomic multi-dataset write for answer recording.
- [x] Add Python backup tests, Node domain contract tests, cross-runtime checksum tests and browser JavaScript syntax checks.
- [x] Add a feature-flagged frontend adapter that reads the main site's existing `xz_acct.key` and routes the first migrated endpoints through the same-origin Worker; the flag remains OFF until import and end-to-end checks pass.
- [ ] Wire the canonical ExamBoost frontend to the main site's existing `xz_acct.key` account session and Cloudflare Worker route.
- [ ] Port the remaining Python API and domain modules: paper workshop, materials, AI orchestration and file storage.
- [ ] Import a real, independently validated backup into the correct site account and reconcile every dataset count.
- [ ] Pass two-account isolation tests and full route-by-route end-to-end parity tests.
- [ ] Switch production traffic only after all release gates pass.

## Required implementation sequence

1. Preserve the live Render service until the complete legacy backup has been downloaded and validated.
2. Connect the canonical frontend to the existing account session; do not create a second login system.
3. Route data requests through the Cloudflare Worker to the authenticated Edge Function.
4. Port every remaining Python route and domain module, preserving request/response contracts and business behavior.
5. Move uploaded materials and generated documents to a private Supabase Storage bucket. Verify ownership before issuing short-lived signed URLs.
6. Run fixture-based parity tests for every route, including status codes, response shape, side effects and error behavior.
7. Test two distinct existing accounts and prove that one account cannot read, overwrite, delete or infer the other's data.
8. Export the real legacy device partition, validate all 19 datasets and checksums, import to the authenticated account, then reconcile counts and sample records.
9. Only after all checks pass, switch the main site to the new backend, monitor, then remove Render and revoke its token.

## Release gate

Do not switch production or delete Render until all are true:
- a complete backup from the live data store has been downloaded and independently parsed;
- all 19 datasets are accounted for with counts and checksums;
- import results reconcile exactly with the backup;
- the existing site account login works end-to-end with the new API;
- all core study workflows and file workflows pass end-to-end;
- two-account isolation tests pass;
- Cloudflare Pages and Worker deployments are green;
- a tested rollback path exists.

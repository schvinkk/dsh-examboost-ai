# ExamBoost platform migration: GitHub + Cloudflare + Supabase

## Target topology

- GitHub: canonical source, pull requests, tests and deployment workflows.
- Cloudflare Pages: serve the existing static application (HTML/CSS/JS and question-bank assets).
- Cloudflare Worker: same-origin API gateway only; validate requests and forward to Supabase Edge Functions. No user data in Worker KV as the source of truth.
- Supabase: Auth, Postgres and private Storage. Postgres is the durable source of truth; Storage holds uploaded source materials and generated files.
- No Render runtime, paid VM, persistent disk, or external paid hosting in the final topology.

## Data inventory from app/edata.py

The existing Store defines these 19 user datasets in ALL_DATA_FILES:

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

llm_config.json is intentionally not included in user-data migration: it can contain provider credentials and must be handled as a separate secrets migration. Never export API keys into a browser-downloadable learning-data archive.

## Important legacy findings

1. The old export handler is incomplete. It exports only stats, mistakes, knowledge, cards, plan, checkin, notes and questions_custom; it omits 11 datasets from ALL_DATA_FILES.
2. The existing optional SyncStore uses a browser-supplied device identifier as its partition key. That is not an authenticated identity and is not sufficient for production user isolation.
3. Render's service was observed with no environment variable keys configured. Therefore the optional Supabase SyncStore cannot be assumed active on that deployment.
4. The current server is a Python ThreadingHTTPServer with filesystem JSON storage. It cannot run unchanged as a Supabase Edge Function. Preserve feature parity by porting each API operation and business rule, not by replacing the application with a reduced demo.

## New database boundary

The additive migration `supabase/migrations/202612260001_exam_boost_user_data.sql` creates `public.eb_user_data`. Its composite primary key is (user_id, dataset); user_id references auth.users and RLS restricts every operation to auth.uid(). It is intentionally separate from the pre-existing `eb_device_data` table and does not alter other apps' tables.

The additive table migration and atomic upsert RPC have now been applied to the connected Supabase project. The Edge Function `examboost-data` is deployed as version 2 with gateway JWT verification enabled. The frontend is not yet wired to it; this is backend foundation, not a completed app migration. Never use the anon key as an authorization substitute, never trust a client-supplied user_id, and never expose service_role credentials to browser code.

## Current implementation status\n\n- [x] Create isolated Supabase table with RLS for all 19 dataset names.\n- [x] Add atomic revisioned upsert RPC deriving the owner from auth.uid().
- [x] Add atomic all-19-dataset import RPC; invalid or incomplete archives are rejected before any write.
- [x] Use cross-runtime canonical JSON so Python backups and the Edge Function can verify the same SHA-256 checksum.\n- [x] Deploy authenticated Edge Function for per-dataset GET/PUT and complete-backup import and SHA-256 verification; deployed version 10 with JWT verification enabled, explicit origin allowlist and SHA-256 import verification.
- [x] Port authenticated study read routes for mistakes, review queue, knowledge, plan, stats, check-in, notes, profile and FSRS status; deploy as Edge Function version 10.
- [x] Port authenticated writes for mistakes, knowledge, check-in, notes, learner profile and study-plan generation.
- [x] Add deterministic domain tests for study statistics, streak calculation, due-card filtering, profile normalization and study-data mutations.\n- [x] Expand legacy JSON export to all 19 datasets, include dataset names/counts and SHA-256, and preserve old top-level export fields.
- [x] Fix the in-app backup button to send the current browser's `X-EB-Device` header; a plain anchor download silently selected the wrong/default partition.\n- [ ] Wire Supabase Auth into the frontend and remove X-EB-Device as an authorization mechanism.\n- [ ] Route the frontend API through Cloudflare and port the remaining Python endpoints.\n- [ ] Build and pass full route-parity and two-user isolation tests; validate import against a real user backup.\n\n## Required implementation sequence

1. Complete the export/import contract before touching the legacy runtime:
   - export all 19 datasets, including empty datasets;
   - include format_version, app_version, exported_at, dataset list, record counts and SHA-256 checksum;
   - exclude llm_config.json and all credentials;
   - import must validate the full archive before writing anything and must support dry-run;
   - preserve the original device identifier only as migration provenance, never as the new authorization principal.
2. Implement Supabase Auth (email magic link or passwordless OTP) and session refresh. Anonymous device identity must not grant access to another user's rows.
3. Implement Edge Functions for the complete existing API surface, porting domain logic from core.py, epaper.py, eqbank.py, eqiz.py, ek12.py and fsrs.py. Maintain route-by-route parity and contract tests.
4. Move uploaded source files and generated documents to a private Supabase Storage bucket. Store metadata and ownership in Postgres; issue short-lived signed URLs only after ownership checks.
5. Serve the existing frontend from Cloudflare Pages. Add a Worker route for /api/* to the Edge Function origin with strict origin handling, method allowlists, size limits and no credential logging.
6. Run parity tests against a captured fixture: every old API route, status code, response shape, data mutation, and feature workflow. Add two-user isolation tests proving user A cannot read or modify user B's data.
7. Only after backup, import, parity, and isolation checks pass: switch the production site, monitor, then remove Render service and revoke its token.

## Release gate

Do not switch production or delete Render until all of these are true:
- a complete backup from the live data store has been downloaded and independently parsed;
- all 19 dataset keys are accounted for, with counts and checksums;
- the Supabase import dry-run and actual import reconcile exactly;
- login, refresh, logout and account isolation tests pass;
- core study workflows and file workflows pass end-to-end;
- Cloudflare Pages and Worker deployment are green;
- rollback path is documented and tested.

This document is a migration contract, not a claim that the migration is complete. The legacy service remains untouched while the replacement is built and verified.

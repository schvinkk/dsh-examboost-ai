# ExamBoost API parity inventory

Source: `app/server.py` and `app/static/app.js` on the migration branch. The new Supabase Edge Function v22 implements the backend route families listed below. The frontend adapter routes the exact and dynamic paths to the Edge Function when the embedded feature flag is enabled. A route is not considered production-accepted until live status/response, side effects, account isolation and rollback are tested.

## GET routes implemented in Edge Function v22

- `/api/health`, `/api/config`, `/api/status`
- `/api/facets`, `/api/questions`, `/api/question/<id>`, `/api/bank/stats`, `/api/offline-bank`
- `/api/mistakes`, `/api/review`, `/api/knowledge`, `/api/plan`, `/api/stats`, `/api/checkin`, `/api/notes`, `/api/profile`, `/api/fsrs/status`
- `/api/ai/providers`, `/api/ai/config`, `/api/ai/test`
- `/api/sources`, `/api/sources/hub`, `/api/pan-search`
- `/api/export`, `/api/materials`, `/api/material/<id>`
- `/api/k12/meta`, `/api/k12/topics`, `/api/k12/topic/<id>`, `/api/k12/diagnose/<id>`, `/api/k12/questions`, `/api/k12/search`
- `/api/market`, `/api/open-resources`, `/api/templates`, `/api/report`, `/api/papers`, `/api/paper/<id>?render=1`

## POST routes implemented in Edge Function v22

- `/api/answer`, `/api/answer-batch`
- `/api/mistakes`, `/api/mistakes/clear`, `/api/mistakes/delete`, `/api/review/submit`, `/api/knowledge`, `/api/plan`, `/api/checkin`, `/api/notes`, `/api/notes/delete`, `/api/profile`, `/api/reset`
- `/api/ai/config`, `/api/ai/chat`, `/api/ai/explain`, `/api/ai/generate`, `/api/ai/analyze-material`, `/api/ai/grade`, `/api/ai/search-solve`, `/api/ai/knowledge-review`, `/api/ai/variant`, `/api/ai/generate-paper`
- `/api/questions/import`, `/api/generate-tool`, `/api/analyze-file`, `/api/materials`, `/api/material/<id>/generate`
- `/api/sources`, `/api/sources/delete`, `/api/pan-search`
- `/api/paper/assemble`, `/api/papers`, `/api/paper/render`, `/api/paper/recognize-template`, `/api/templates`, `/api/templates/delete`, `/api/paper/from-template`

## DELETE routes implemented in Edge Function v22

- `/api/question/<id>`, `/api/material/<id>`, `/api/notes/<id>`

## Domain behavior retained

- `core.py`: profile, recommendations, mastery and study-planning rules, ported into `domain.mjs`.
- `eqbank.py`, `eqiz.py`: built-in/custom question bank, quiz generation and offline paper, ported into the Edge Function.
- `fsrs.py`: FSRS-5 spaced repetition scheduling.
- `epaper.py`: paper assembly, templates, recognition, rendering and grading workflows.
- `ek12.py`: K12 taxonomy, topic and question search; source assets remain pinned to immutable commits.
- `ellm.py`: free-first provider discovery, chat, generation and fallback; the new path does not invoke the paid account-balance relay. A user-configured custom provider may charge according to that provider's own pricing.

## File handling parity

The legacy UI extracts PDF/DOCX/image text in the browser. The extracted text is previewed through `/api/analyze-file`, then saved as text and passages in the `materials` dataset. Original binary uploads were not persisted by the legacy backend. Generated paper HTML is stored with paper records. This behavior is preserved; adding Supabase Storage for binary uploads would be a new product feature, not a prerequisite for parity.

## Remaining release gates (not yet passed)

- [ ] Run real authenticated requests through the deployed Cloudflare Worker to Edge Function v22 for every route family, including dynamic paths and error cases.
- [ ] Test two existing accounts: account A cannot read, overwrite, delete or infer account B's records, settings, custom questions, materials, papers or backups.
- [ ] Create clean prelaunch test accounts and verify a full 19-dataset export/import round trip with fixture records, counts and SHA-256. There are no production users, so a full export of the Render test filesystem is not a production-data migration prerequisite.
- [ ] Enable the feature flag only after the above tests and rollback test pass.
- [ ] Enable the Supabase route flag only after live route-family smoke tests and two-account isolation pass; then remove the legacy Render bridge, deploy the Worker, monitor the unified stack, and only then delete Render and revoke its token.

## CI evidence

Latest migration-branch Python tests, Node domain tests, browser JavaScript syntax check and Deno type check pass. These are code-level checks, not substitutes for live E2E or real-data migration.

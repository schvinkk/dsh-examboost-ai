# ExamBoost API parity inventory

Source: `app/server.py` on the migration branch. This is the porting checklist; a route is not complete merely because its URL exists in the new Edge Function.

## GET routes

- [ ] `/api/health`
- [ ] `/api/config`
- [ ] `/api/status`
- [ ] `/api/facets`
- [ ] `/api/questions`
- [ ] `/api/question` and `/api/question/<id>`
- [ ] `/api/mistakes`
- [ ] `/api/review`
- [ ] `/api/knowledge`
- [ ] `/api/plan`
- [ ] `/api/stats`
- [ ] `/api/checkin`
- [ ] `/api/notes`
- [ ] `/api/ai/providers`
- [ ] `/api/ai/config`
- [ ] `/api/ai/test`
- [ ] `/api/sources`
- [ ] `/api/pan-search`
- [ ] `/api/export`
- [ ] `/api/offline-bank`
- [ ] `/api/bank/stats`
- [ ] `/api/profile`
- [ ] `/api/materials`
- [ ] `/api/sources/hub`
- [ ] `/api/fsrs/status`
- [ ] `/api/k12/meta`
- [ ] `/api/k12/topics`
- [ ] `/api/k12/questions`
- [ ] `/api/k12/search`
- [ ] `/api/market`
- [ ] `/api/open-resources`
- [ ] `/api/templates`
- [ ] `/api/report`
- [ ] `/api/papers`

## POST routes

- [ ] `/api/answer`
- [ ] `/api/answer-batch`
- [ ] `/api/mistakes`
- [ ] `/api/mistakes/clear`
- [ ] `/api/mistakes/delete`
- [ ] `/api/review/submit`
- [ ] `/api/knowledge`
- [ ] `/api/plan`
- [ ] `/api/checkin`
- [ ] `/api/notes`
- [ ] `/api/notes/delete`
- [ ] `/api/ai/chat`
- [ ] `/api/ai/config`
- [ ] `/api/ai/generate`
- [ ] `/api/ai/explain`
- [ ] `/api/ai/analyze-material`
- [ ] `/api/sources`
- [ ] `/api/sources/delete`
- [ ] `/api/pan-search`
- [ ] `/api/generate-tool`
- [ ] `/api/questions/import`
- [ ] `/api/ai/generate-paper`
- [ ] `/api/paper/assemble`
- [ ] `/api/papers`
- [ ] `/api/paper/render`
- [ ] `/api/paper/recognize-template`
- [ ] `/api/templates`
- [ ] `/api/templates/delete`
- [ ] `/api/paper/from-template`
- [ ] `/api/ai/grade`
- [ ] `/api/ai/search-solve`
- [ ] `/api/ai/knowledge-review`
- [ ] `/api/ai/variant`
- [ ] `/api/profile`
- [ ] `/api/analyze-file`
- [ ] `/api/materials`
- [ ] `/api/reset`

## Domain modules that must retain behavior

- `core.py`: profile, recommendations, mastery and study-planning rules.
- `eqbank.py`, `eqiz.py`: built-in/custom question bank, quiz generation and offline paper.
- `fsrs.py`: spaced repetition scheduling.
- `epaper.py`: paper assembly, templates, recognition, rendering and grading workflows.
- `ek12.py`: K12 taxonomy, topic and question search.
- `ellm.py`: provider discovery, chat, generation and model fallback.

## Backend ports implemented (not yet end-to-end wired)

The Supabase Edge Function v21 contains backend implementations for these routes:

- GET: `/api/facets`, `/api/questions`, `/api/question/<id>`, `/api/bank/stats`, `/api/ai/providers`, `/api/ai/config`, `/api/ai/test`, `/api/k12/meta`, `/api/k12/topics`, `/api/k12/topic/<id>`, `/api/k12/diagnose/<id>`, `/api/k12/questions`, `/api/k12/search`, `/api/mistakes`, `/api/review`, `/api/knowledge`, `/api/plan`, `/api/stats`, `/api/checkin`, `/api/notes`, `/api/profile`, `/api/fsrs/status`, `/api/papers`, `/api/templates`, `/api/paper/<id>?render=1`, `/api/sources`, `/api/pan-search`, `/api/materials`, `/api/material/<id>`, `/api/sources/hub`, `/api/report`, `/api/market`, `/api/open-resources`.
- POST: `/api/ai/config`, `/api/ai/chat`, `/api/ai/explain`, `/api/ai/generate`, `/api/ai/analyze-material`, `/api/ai/grade`, `/api/ai/search-solve`, `/api/ai/knowledge-review`, `/api/ai/variant`, `/api/ai/generate-paper`, `/api/paper/recognize-template`, `/api/questions/import`, `/api/material/<id>/generate`, `/api/generate-tool`, `/api/answer`, `/api/answer-batch`, `/api/review/submit`, `/api/mistakes`, `/api/mistakes/clear`, `/api/mistakes/delete`, `/api/knowledge`, `/api/plan`, `/api/checkin`, `/api/notes`, `/api/notes/delete`, `/api/profile`, `/api/paper/assemble`, `/api/papers`, `/api/paper/render`, `/api/templates`, `/api/templates/delete`, `/api/paper/from-template`, `/api/sources`, `/api/sources/delete`, `/api/pan-search`, `/api/materials`, `/api/analyze-file`, `/api/reset`.
- DELETE: `/api/question/<id>`, `/api/material/<id>`, `/api/notes/<id>`.

Known incomplete features:
- Private Storage file upload, OCR extraction and generated-document persistence are not yet ported; text-based material import and analysis are supported.
- Offline-bank export and a few generated tools/file workflows are still on the legacy bridge.
- File upload, private Storage lifecycle, OCR and generated-document persistence are not yet ported.
- `/api/offline-bank` and custom question import route are not yet ported.

Known incomplete paper features:
- `/api/paper/recognize-template` returns 503 because the AI recognition call has not been ported.
- `/api/paper/from-template` currently supports `source=bank`; AI generation returns 503.
- `/api/ai/generate-paper` is not yet ported.

Built-in question JSON is pinned to an immutable public Git commit and served through Cloudflare-cached assets; K12 taxonomy/question assets use the same cache pattern and retain CC BY-NC 4.0 restrictions.

Python tests, 24 Node domain contract tests, browser JS syntax check and Deno type check pass on commit `69552acf8e8a9d6f6881f8815e2c46ed9034788d`. These do not substitute for live API end-to-end tests. Every migrated route remains unchecked in the main matrix until request/response status, error, side effects, authentication and two-account isolation are tested against the deployed Worker and Edge Function. The site Worker integration is a Draft PR and the feature flag remains disabled.

## Acceptance rule

For each route, add request/response fixtures and verify method, auth, validation, status code, response shape, side effects and failure behavior. Also run a two-account test: account A cannot read, overwrite, delete, or infer account B's data. No route may silently fall back to a shared device ID or public table.

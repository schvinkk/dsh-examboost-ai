# Supabase backend

Project ref: `kcbnsjcrhnekkltdxuhi`

- Edge Function: `examboost-data` (active deployed version 24)
- Gateway JWT verification is disabled intentionally because the handler validates the main-site account token itself.
- Database migrations for ExamBoost are tracked in `supabase/migrations/` and were verified in the live project's migration history on 2026-12-26.
- Keep Supabase service-role credentials in Edge Function secrets; never expose them in the browser, GitHub, or Cloudflare Worker.

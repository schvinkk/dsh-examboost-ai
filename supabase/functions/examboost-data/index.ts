// ExamBoost authenticated per-user data API.
// Caller JWT is forwarded to PostgREST; RLS and auth.uid() are the authorization boundary.
const DATASETS = new Set([
  "stats", "mistakes", "knowledge", "cards", "plan", "checkin", "notes",
  "sources_custom", "pan_favorites", "questions_custom", "questions_ai",
  "exam_log", "profile", "materials", "papers", "market_installed",
  "k12_questions", "paper_templates", "reports",
]);
const ALLOWED_ORIGINS = new Set([
  "https://xiaokai-useful-box.us.ci",
  "https://schvinkk.github.io",
]);
const json = (body: unknown, status = 200, origin = "") =>
  new Response(JSON.stringify(body), { status, headers: {
    "content-type": "application/json; charset=utf-8", "cache-control": "no-store",
    ...(origin ? { "access-control-allow-origin": origin, vary: "Origin" } : {}),
  }});
Deno.serve(async (req: Request) => {
  const requestOrigin = req.headers.get("origin") ?? "";
  if (requestOrigin && !ALLOWED_ORIGINS.has(requestOrigin)) return json({ error: "origin_not_allowed" }, 403);
  const origin = requestOrigin && ALLOWED_ORIGINS.has(requestOrigin) ? requestOrigin : "";
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: {
    ...(origin ? { "access-control-allow-origin": origin, vary: "Origin" } : {}),
    "access-control-allow-methods": "GET, PUT, OPTIONS",
    "access-control-allow-headers": "authorization, apikey, content-type",
    "access-control-max-age": "86400",
  }});
  if (req.method !== "GET" && req.method !== "PUT") return json({ error: "method_not_allowed" }, 405, origin);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const authorization = req.headers.get("authorization") ?? "";
  if (!supabaseUrl || !anonKey || !authorization.startsWith("Bearer ")) return json({ error: "authentication_required" }, 401, origin);

  // Validate session; ignore any user_id submitted by the client.
  const authResponse = await fetch(`${supabaseUrl}/auth/v1/user`, { headers: { apikey: anonKey, authorization } });
  if (!authResponse.ok) return json({ error: "invalid_session" }, 401, origin);
  const user = await authResponse.json();
  if (!user?.id) return json({ error: "invalid_session" }, 401, origin);

  const url = new URL(req.url);
  const dataset = url.searchParams.get("dataset") ?? "";
  if (!DATASETS.has(dataset)) return json({ error: "invalid_dataset" }, 400, origin);
  const restUrl = new URL(`${supabaseUrl}/rest/v1/eb_user_data`);
  restUrl.searchParams.set("user_id", `eq.${user.id}`);
  restUrl.searchParams.set("dataset", `eq.${dataset}`);
  restUrl.searchParams.set("select", "dataset,data,schema_version,revision,updated_at");

  if (req.method === "GET") {
    const response = await fetch(restUrl, { headers: { apikey: anonKey, authorization } });
    return new Response(await response.text() || "[]", { status: response.status, headers: {
      "content-type": "application/json; charset=utf-8", "cache-control": "no-store",
      ...(origin ? { "access-control-allow-origin": origin, vary: "Origin" } : {}),
    }});
  }

  const raw = await req.text();
  if (raw.length > 1_000_000) return json({ error: "payload_too_large" }, 413, origin);
  let body: { data?: unknown };
  try { body = JSON.parse(raw); } catch { return json({ error: "invalid_json" }, 400, origin); }
  if (!Object.prototype.hasOwnProperty.call(body, "data")) return json({ error: "data_required" }, 400, origin);

  // RPC is SECURITY INVOKER and derives user_id from auth.uid(); revision increments atomically.
  const response = await fetch(`${supabaseUrl}/rest/v1/rpc/eb_upsert_user_dataset`, {
    method: "POST",
    headers: { apikey: anonKey, authorization, "content-type": "application/json" },
    body: JSON.stringify({ p_dataset: dataset, p_data: body.data, p_schema_version: 1 }),
  });
  return new Response(await response.text() || "[]", { status: response.status, headers: {
    "content-type": "application/json; charset=utf-8", "cache-control": "no-store",
    ...(origin ? { "access-control-allow-origin": origin, vary: "Origin" } : {}),
  }});
});

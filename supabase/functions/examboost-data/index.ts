// ExamBoost authenticated per-user data API.
// Uses the caller's JWT for PostgREST so database RLS remains the authorization boundary.
const DATASETS = new Set([
  "stats", "mistakes", "knowledge", "cards", "plan", "checkin", "notes",
  "sources_custom", "pan_favorites", "questions_custom", "questions_ai",
  "exam_log", "profile", "materials", "papers", "market_installed",
  "k12_questions", "paper_templates", "reports",
]);

const json = (body: unknown, status = 200, origin = "*") =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "access-control-allow-origin": origin,
      "vary": "Origin",
    },
  });

Deno.serve(async (req: Request) => {
  const configuredOrigin = Deno.env.get("EXAMBOOST_ALLOWED_ORIGIN") ?? "";
  const requestOrigin = req.headers.get("origin") ?? "";
  const origin = configuredOrigin && requestOrigin === configuredOrigin ? requestOrigin : configuredOrigin || "*";

  if (req.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "access-control-allow-origin": origin,
        "access-control-allow-methods": "GET, PUT, OPTIONS",
        "access-control-allow-headers": "authorization, apikey, content-type",
        "access-control-max-age": "86400",
        vary: "Origin",
      },
    });
  }
  if (requestOrigin && configuredOrigin && requestOrigin !== configuredOrigin) {
    return json({ error: "origin_not_allowed" }, 403, origin);
  }
  if (req.method !== "GET" && req.method !== "PUT") {
    return json({ error: "method_not_allowed" }, 405, origin);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const authorization = req.headers.get("authorization") ?? "";
  if (!supabaseUrl || !anonKey || !authorization.startsWith("Bearer ")) {
    return json({ error: "authentication_required" }, 401, origin);
  }

  // Validate the JWT with Supabase Auth. Never accept a user_id supplied by the client.
  const authResponse = await fetch(`${supabaseUrl}/auth/v1/user`, {
    headers: { apikey: anonKey, authorization },
  });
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
    const response = await fetch(restUrl, {
      headers: { apikey: anonKey, authorization },
    });
    const payload = await response.text();
    return new Response(payload || "[]", {
      status: response.status,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
        "access-control-allow-origin": origin,
        vary: "Origin",
      },
    });
  }

  const raw = await req.text();
  if (raw.length > 1_000_000) return json({ error: "payload_too_large" }, 413, origin);
  let body: { data?: unknown };
  try {
    body = JSON.parse(raw);
  } catch {
    return json({ error: "invalid_json" }, 400, origin);
  }
  if (!Object.prototype.hasOwnProperty.call(body, "data")) {
    return json({ error: "data_required" }, 400, origin);
  }

  const upsert = await fetch(`${supabaseUrl}/rest/v1/eb_user_data?on_conflict=user_id,dataset`, {
    method: "POST",
    headers: {
      apikey: anonKey,
      authorization,
      "content-type": "application/json",
      prefer: "resolution=merge-duplicates,return=representation",
    },
    body: JSON.stringify([{
      user_id: user.id,
      dataset,
      data: body.data,
      schema_version: 1,
      revision: 1,
      updated_at: new Date().toISOString(),
    }]),
  });
  const result = await upsert.text();
  return new Response(result || "[]", {
    status: upsert.status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "access-control-allow-origin": origin,
      vary: "Origin",
    },
  });
});

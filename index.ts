// Supabase Edge Function: garage-ai
// Writes vehicle-specific repair guides and tool/part lists for GarageMate.
// Secrets needed: ANTHROPIC_API_KEY. Optional: ANTHROPIC_MODEL, AI_DAILY_LIMIT, ALLOWED_ORIGIN.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.95.0";

const MODEL = Deno.env.get("ANTHROPIC_MODEL") ?? "claude-sonnet-5-5";
const DAILY_LIMIT = Number(Deno.env.get("AI_DAILY_LIMIT") ?? "20");
const cors = {
  "Access-Control-Allow-Origin": Deno.env.get("ALLOWED_ORIGIN") ?? "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "method_not_allowed" }, 405);
  try {
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: { user }, error: authErr } = await admin.auth.getUser(token);
    if (authErr || !user) return reply({ error: "unauthorized" }, 401);

    const { prompt } = await req.json();
    if (typeof prompt !== "string" || !prompt.trim() || prompt.length > 8000) return reply({ error: "bad_request" }, 400);

    const since = new Date(Date.now() - 864e5).toISOString();
    const { count } = await admin.from("garagemate_ai_usage")
      .select("id", { count: "exact", head: true }).eq("user_id", user.id).gte("created_at", since);
    if ((count ?? 0) >= DAILY_LIMIT) return reply({ error: "rate_limited" }, 429);
    await admin.from("garagemate_ai_usage").insert({ user_id: user.id });

    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": Deno.env.get("ANTHROPIC_API_KEY")!,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({ model: MODEL, max_tokens: 3500, messages: [{ role: "user", content: prompt }] }),
    });
    if (!r.ok) { console.error("Anthropic error", r.status, await r.text()); return reply({ error: "upstream" }, 502); }
    const out = await r.json();
    const text = (out.content ?? []).filter((b: { type: string }) => b.type === "text").map((b: { text: string }) => b.text).join("");
    const a = text.indexOf("{"), b = text.lastIndexOf("}");
    if (a < 0 || b <= a) return reply({ error: "bad_model_output" }, 502);
    return reply({ json: JSON.parse(text.slice(a, b + 1)) });
  } catch (e) {
    console.error(e);
    return reply({ error: "failed" }, 500);
  }
});

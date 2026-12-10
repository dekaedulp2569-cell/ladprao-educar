// Edge Function: line-quota
// Returns current LINE message quota status (admin only)
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
// Using built‑in fetch (no external import)

const supabaseUrl = process.env.SUPABASE_URL!;
const supabaseServiceRole = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const supabase = createClient(supabaseUrl, supabaseServiceRole);

export const handler = async (event: any) => {
  // Verify admin (simple check: user should be authenticated via JWT with role admin)
  const auth = event.headers?.authorization || "";
  const { data: user, error } = await supabase.auth.getUser(auth.replace("Bearer ", ""));
  if (error || !user) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 });
  }
  // Assume admin flag in user app_metadata.role
  if (user.user?.app_metadata?.role !== "admin") {
    return new Response(JSON.stringify({ error: "Forbidden" }), { status: 403 });
  }

  // Call LINE API to get quota
  const lineChannelAccessToken = process.env.LINE_CHANNEL_ACCESS_TOKEN!;
  const resp = await fetch("https://api.line.me/v2/bot/message/quota", {
    headers: { Authorization: `Bearer ${lineChannelAccessToken}` },
  });
  const data = await resp.json();
  // data: {type: 'limited', value: number}
  const limit = data.value ?? 0;
  // Count sent messages this month from line_send_log where ok = true
  const { data: sent, error: sentErr } = await supabase
    .from("line_send_log")
    .select("id", { count: "exact", head: true })
    .eq("ok", true)
    .gte("sent_at", new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString());
  const used = sent?.length ?? 0;
  const remaining = Math.max(limit - used, 0);
  const percent = limit > 0 ? Math.round((used / limit) * 100) : 0;

  const result = { limit, used, remaining, percent };
  return new Response(JSON.stringify(result), { status: 200, headers: { "Content-Type": "application/json" } });
};

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

Deno.serve(async (request) => {
  const secret = Deno.env.get("CRON_SECRET");
  if (!secret || request.headers.get("x-cron-secret") !== secret) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (request.method !== "POST") {
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }

  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) {
    return Response.json({ error: "Server configuration missing" }, { status: 500 });
  }

  // Subtract a calendar day from Chicago's current date, including across DST.
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date());
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const yesterday = new Date(Date.UTC(part("year"), part("month") - 1, part("day") - 1))
    .toISOString().slice(0, 10);

  const client = createClient(url, key, { auth: { persistSession: false } });
  const { data, error } = await client.rpc("record_daily_activity_status", { check_date: yesterday });
  if (error) {
    console.error("Daily activity update failed:", error.message);
    return Response.json({ error: "Daily activity update failed" }, { status: 500 });
  }
  return Response.json({ date: yesterday, rows_written: data });
});

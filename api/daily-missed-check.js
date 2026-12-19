// Vercel supplies CRON_SECRET as a bearer token on scheduled requests.
export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.authorization !== `Bearer ${secret}`) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  if (req.method !== "GET") {
    return res.status(405).json({ error: "Method not allowed" });
  }
  const url = process.env.SUPABASE_FUNCTION_URL;
  if (!url) return res.status(500).json({ error: "Server configuration missing" });

  try {
    const response = await fetch(url, { method: "POST", headers: { "x-cron-secret": secret } });
    const body = await response.text();
    res.setHeader("Content-Type", "application/json");
    return res.status(response.status).send(body);
  } catch (error) {
    console.error("Daily activity request failed:", error);
    return res.status(502).json({ error: "Daily activity request failed" });
  }
}

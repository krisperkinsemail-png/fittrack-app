import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";
import { timingSafeEqual } from "node:crypto";

import { deliverNotifications } from "./dispatch.js";

Deno.serve(async (request) => {
  const secret = Deno.env.get("PUSH_WEBHOOK_SECRET") || "";
  const supplied = request.headers.get("x-push-secret") || "";
  const expectedBytes = new TextEncoder().encode(secret);
  const suppliedBytes = new TextEncoder().encode(supplied);
  if (!secret || expectedBytes.length !== suppliedBytes.length || !timingSafeEqual(expectedBytes, suppliedBytes)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (request.method !== "POST") return Response.json({ error: "Method not allowed" }, { status: 405 });
  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const publicKey = Deno.env.get("PUSH_VAPID_PUBLIC_KEY");
  const privateKey = Deno.env.get("PUSH_VAPID_PRIVATE_KEY");
  const subject = Deno.env.get("PUSH_VAPID_SUBJECT");
  if (!url || !serviceKey || !publicKey || !privateKey || !subject) return Response.json({ error: "Server configuration missing" }, { status: 500 });

  let messageId: unknown;
  try { messageId = (await request.json()).message_id; } catch { return Response.json({ error: "Invalid request" }, { status: 400 }); }
  if (typeof messageId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(messageId)) {
    return Response.json({ error: "Invalid request" }, { status: 400 });
  }

  const supabase = createClient(url, serviceKey, { auth: { persistSession: false } });
  const { data: message, error: lookupError } = await supabase.from("encrypted_messages").select("sender_id").eq("id", messageId).maybeSingle();
  if (lookupError) return Response.json({ error: "Message lookup failed" }, { status: 500 });
  if (!message) return Response.json({ error: "Message not found" }, { status: 404 });
  const { data: subscriptions, error: subscriptionsError } = await supabase.from("message_push_subscriptions").select("user_id,endpoint,p256dh,auth_key,muted").neq("user_id", message.sender_id).eq("muted", false);
  if (subscriptionsError) return Response.json({ error: "Subscription lookup failed" }, { status: 500 });
  webpush.setVapidDetails(subject, publicKey, privateKey);
  const result = await deliverNotifications(subscriptions, message.sender_id,
    (subscription: { endpoint: string; keys: { p256dh: string; auth: string } }, payload: string) => webpush.sendNotification(subscription, payload, { TTL: 3600 }),
    async (endpoint: string) => { await supabase.from("message_push_subscriptions").delete().eq("endpoint", endpoint); });
  return Response.json(result);
});

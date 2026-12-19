// Restrict destinations to known browser push services to prevent arbitrary server requests.
export function trustedPushEndpoint(value) {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    return url.protocol === "https:" && !url.username && !url.password && !url.port &&
      (host === "fcm.googleapis.com" || host === "updates.push.services.mozilla.com" ||
       host === "web.push.apple.com" || host.endsWith(".push.apple.com") ||
       host === "notify.windows.com" || host.endsWith(".notify.windows.com"));
  } catch { return false; }
}

export async function deliverNotifications(subscriptions, senderId, send, removeExpired) {
  let sent = 0;
  let failed = 0;
  for (const subscription of subscriptions) {
    if (subscription.user_id === senderId || subscription.muted) continue;
    if (!trustedPushEndpoint(subscription.endpoint)) { failed++; continue; }
    try {
      // Never include message content or the sender in the notification.
      await send({ endpoint: subscription.endpoint, keys: { p256dh: subscription.p256dh, auth: subscription.auth_key } }, JSON.stringify({ title: "AI Fit", body: "New update" }));
      sent++;
    } catch (error) {
      failed++;
      if (error && typeof error === "object" && (error.statusCode === 404 || error.statusCode === 410)) {
        try { await removeExpired(subscription.endpoint); } catch { /* Delivery is best effort. */ }
      }
    }
  }
  return { sent, failed };
}

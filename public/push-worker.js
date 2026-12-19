// Keep lock-screen notifications discreet; the message stays encrypted in Supabase.
self.addEventListener("push", (event) => {
  event.waitUntil(self.registration.showNotification("AI Fit", {
    body: "New update",
    icon: "/app-icon.png",
    badge: "/app-icon.png",
    tag: "aifit-update",
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const current = windows.find((client) => new URL(client.url).origin === self.location.origin);
    if (current) return current.focus();
    return self.clients.openWindow("/");
  })());
});

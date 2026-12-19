import test from "node:test";
import assert from "node:assert/strict";
import { deliverNotifications, trustedPushEndpoint } from "../supabase/functions/message-push/dispatch.js";

test("notifications go only to the other user and contain no message content", async () => {
  const sent = [];
  const removed = [];
  const subscriptions = [
    { user_id: "sender", endpoint: "https://fcm.googleapis.com/sender", p256dh: "a", auth_key: "b" },
    { user_id: "recipient", endpoint: "https://web.push.apple.com/recipient", p256dh: "c", auth_key: "d" },
    { user_id: "recipient", endpoint: "https://attacker.example/", p256dh: "e", auth_key: "f" },
    { user_id: "recipient", endpoint: "https://fcm.googleapis.com/expired", p256dh: "g", auth_key: "h" },
    { user_id: "recipient", endpoint: "https://fcm.googleapis.com/muted", p256dh: "i", auth_key: "j", muted: true },
  ];
  const result = await deliverNotifications(subscriptions, "sender", async (subscription, payload) => {
    if (subscription.endpoint.endsWith("expired")) throw { statusCode: 410 };
    sent.push({ subscription, payload });
  }, async (endpoint) => removed.push(endpoint));
  assert.deepEqual(result, { sent: 1, failed: 2 });
  assert.equal(sent[0].subscription.endpoint, "https://web.push.apple.com/recipient");
  assert.deepEqual(JSON.parse(sent[0].payload), { title: "AI Fit", body: "New update" });
  assert.deepEqual(removed, ["https://fcm.googleapis.com/expired"]);
});

test("push destinations cannot redirect requests to untrusted hosts", () => {
  assert.equal(trustedPushEndpoint("https://fcm.googleapis.com/path"), true);
  for (const endpoint of ["http://fcm.googleapis.com/path", "https://fcm.googleapis.com.attacker.example/", "https://127.0.0.1/", "https://user:pass@web.push.apple.com/", "https://web.push.apple.com:444/"]) {
    assert.equal(trustedPushEndpoint(endpoint), false);
  }
});

test("the service worker shows a discreet alert and opens the normal app", async () => {
  const vm = await import("node:vm");
  const { readFileSync } = await import("node:fs");
  const listeners = {};
  const shown = [];
  const opened = [];
  const worker = {
    addEventListener: (name, fn) => { listeners[name] = fn; },
    registration: { showNotification: async (...args) => shown.push(args) },
    location: { origin: "https://aifit.solutions" },
    clients: { matchAll: async () => [], openWindow: async (path) => opened.push(path) },
  };
  vm.runInNewContext(readFileSync(new URL("../public/push-worker.js", import.meta.url), "utf8"), { self: worker, URL });
  let pending;
  listeners.push({ data: { text: () => "sensitive content" }, waitUntil: (promise) => { pending = promise; } });
  await pending;
  assert.equal(shown[0][0], "AI Fit");
  assert.equal(shown[0][1].body, "New update");
  assert.equal(JSON.stringify(shown).includes("sensitive content"), false);
  let closed = false;
  listeners.notificationclick({ notification: { close: () => { closed = true; } }, waitUntil: (promise) => { pending = promise; } });
  await pending;
  assert.equal(closed, true);
  assert.deepEqual(opened, ["/"]);
});

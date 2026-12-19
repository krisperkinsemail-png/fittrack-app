import { useEffect, useState } from "react";
import { supabase } from "../lib/supabase";

function publicKeyBytes(value) {
  const raw = atob(value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - value.length % 4) % 4));
  return Uint8Array.from(raw, (char) => char.charCodeAt(0));
}

export function NotificationSettings({ userId, children }) {
  const [registration, setRegistration] = useState(null);
  const [subscription, setSubscription] = useState(null);
  const [enabled, setEnabled] = useState(false);
  const [muted, setMuted] = useState(false);
  const [permission, setPermission] = useState(() => typeof Notification === "undefined" ? "unsupported" : Notification.permission);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const publicKey = import.meta.env.VITE_WEB_PUSH_PUBLIC_KEY;
  const supported = typeof window !== "undefined" && window.isSecureContext && "serviceWorker" in navigator && "PushManager" in window && permission !== "unsupported";

  useEffect(() => {
    if (!supported || !publicKey) return;
    let active = true;
    navigator.serviceWorker.ready.then(async (worker) => {
      const current = await worker.pushManager.getSubscription();
      if (!active) return;
      setRegistration(worker); setSubscription(current);
      if (current) {
        const { data, error } = await supabase.from("message_push_subscriptions").select("endpoint,muted").eq("user_id", userId).eq("endpoint", current.endpoint).maybeSingle();
        if (active && !error) { setEnabled(Boolean(data)); setMuted(Boolean(data?.muted)); }
      }
    }).catch(() => active && setStatus("Notifications aren't available on this device."));
    return () => { active = false; };
  }, [userId, supported, publicKey]);

  async function requestPermission() {
    setStatus("");
    const result = await Notification.requestPermission();
    setPermission(result);
    if (result === "granted") setStatus("Tap Enable notifications to finish setup.");
    else setStatus("Allow notifications in your device settings to turn them on.");
  }

  async function enable() {
    setBusy(true); setStatus("");
    try {
      // Start the browser prompt directly from the tap, before waiting on network calls.
      const current = subscription || await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKeyBytes(publicKey) });
      setSubscription(current);
      const data = current.toJSON();
      if (!data.endpoint || !data.keys?.p256dh || !data.keys?.auth) throw new Error("This browser didn't provide a complete notification subscription.");
      const { error } = await supabase.from("message_push_subscriptions").upsert({ user_id: userId, endpoint: data.endpoint, p256dh: data.keys.p256dh, auth_key: data.keys.auth, muted: false }, { onConflict: "endpoint" });
      if (error) throw new Error("Could not save this device. If another account enabled notifications here, disable them from that account first.");
      setEnabled(true); setMuted(false); setStatus("Notifications enabled on this device.");
    } catch (error) { setStatus(error.message || "Could not enable notifications. Please try again."); }
    finally { setBusy(false); }
  }

  async function disable() {
    setBusy(true); setStatus("");
    try {
      if (subscription) {
        const { error } = await supabase.from("message_push_subscriptions").delete().eq("user_id", userId).eq("endpoint", subscription.endpoint);
        if (error) throw error;
        await subscription.unsubscribe();
      }
      setSubscription(null); setEnabled(false); setMuted(false); setStatus("Notifications disabled on this device.");
    } catch { setStatus("Could not disable notifications. Please try again."); }
    finally { setBusy(false); }
  }

  async function toggleMute() {
    if (!subscription) return;
    setBusy(true); setStatus("");
    try {
      const nextMuted = !muted;
      const { data, error } = await supabase.from("message_push_subscriptions").update({ muted: nextMuted }).eq("user_id", userId).eq("endpoint", subscription.endpoint).select("muted").maybeSingle();
      if (error || !data) throw error || new Error("Subscription not found");
      setMuted(data.muted);
      setStatus(data.muted ? "Notifications muted on this device." : "Notifications unmuted on this device.");
    } catch { setStatus("Could not update notifications. Please try again."); }
    finally { setBusy(false); }
  }

  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
  const installed = window.matchMedia("(display-mode: standalone)").matches || navigator.standalone;
  return <div className="notification-settings">
    <div className="button-row">
      <button type="button" className="secondary-button" disabled={!enabled || busy} onClick={toggleMute}>{muted ? "Unmute notifications" : "Mute notifications"}</button>
      <button type="button" className="secondary-button" aria-expanded={settingsOpen} onClick={() => setSettingsOpen(!settingsOpen)}>Settings</button>
    </div>
    {status && <p className="muted" role="status">{status}</p>}
    {settingsOpen && <section className="messages-settings section-stack" aria-label="Message settings">
      <h3>Settings</h3>
      {children}
      <h4>Notifications</h4>
      {!supported ? <p className="muted">{ios && !installed ? "To enable notifications, add AI Fit to your Home Screen and open it there." : "Notifications aren't available on this device."}</p> : !publicKey ?
        <p className="muted">Notifications aren't available yet.</p> : permission === "denied" ? <p className="muted">Notifications are blocked in your device settings.</p> : permission === "default" ?
        <button type="button" className="secondary-button" onClick={requestPermission}>Allow notifications</button> : enabled ?
        <button type="button" className="secondary-button" disabled={busy} onClick={disable}>Disable notifications</button> :
        <button type="button" className="secondary-button" disabled={busy || !registration} onClick={enable}>Enable notifications</button>}
    </section>}
  </div>;
}

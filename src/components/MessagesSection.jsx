import { useEffect, useRef, useState } from "react";
import { supabase } from "../lib/supabase";
import { PasswordInput } from "./PasswordInput";
import { NotificationSettings } from "./NotificationSettings";
import { createKeys, decryptMessage, encryptMessage, fingerprint, publicKey, readUnlockedPrivateKey, rewrapKey, unlockKey } from "../lib/messagingCrypto";
import { beginMessagePasskey, finishMessagePasskey, hasMessagePasskey, passkeyAvailable, removeMessagePasskey, unlockWithMessagePasskey } from "../lib/messagePasskey";
import { mergeMessageHistory } from "../lib/messageHistory";

export default function MessagesSection({ userId, onClose }) {
  const [records, setRecords] = useState(null);
  const [privateKey, setPrivateKey] = useState(null);
  const [pendingKeys, setPendingKeys] = useState(null);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [recovery, setRecovery] = useState("");
  const [recovering, setRecovering] = useState(false);
  const [peerCode, setPeerCode] = useState("");
  const [trustedPeer, setTrustedPeer] = useState("");
  const [text, setText] = useState("");
  const [messages, setMessages] = useState([]);
  const [editing, setEditing] = useState(null);
  const [editText, setEditText] = useState("");
  const [hasOlder, setHasOlder] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [deviceUnlock, setDeviceUnlock] = useState(() => hasMessagePasskey(userId));
  const [pendingDeviceUnlock, setPendingDeviceUnlock] = useState(null);
  const listRef = useRef(null);
  const scrollToBottom = useRef(true);
  const historyPosition = useRef(null);
  const initialPageLoaded = useRef(false);
  const messagesRef = useRef([]);
  useEffect(() => { messagesRef.current = messages; }, [messages]);

  async function loadKeys() {
    const [priv, pubs] = await Promise.all([
      supabase.from("messaging_private_keys").select("password_key,recovery_key").eq("user_id", userId).maybeSingle(),
      supabase.from("messaging_public_keys").select("user_id,public_key"),
    ]);
    if (priv.error || pubs.error) throw new Error(priv.error?.message || pubs.error?.message);
    const keys = await Promise.all(pubs.data.map(async (row) => ({ ...row, key: await publicKey(row.public_key) })));
    setRecords({ private: priv.data, keys });
  }
  useEffect(() => { loadKeys().catch((e) => setError(e.message)); }, [userId]);
  const own = records?.keys.find((key) => key.user_id === userId);
  const peer = records?.keys.find((key) => key.user_id !== userId);
  const storageKey = `aifit.messaging.trusted.${userId}`;
  useEffect(() => { setTrustedPeer(localStorage.getItem(storageKey) || ""); }, [storageKey]);
  const peerVerified = Boolean(peer && trustedPeer === fingerprint(peer.key));
  useEffect(() => {
    if (!privateKey || peer) return;
    const timer = setInterval(() => loadKeys().catch((e) => setError(e.message)), 30000);
    return () => clearInterval(timer);
  }, [privateKey, peer?.user_id]);

  async function readPage(before, ids) {
    let query = supabase.from("encrypted_messages").select("id,sender_id,ciphertext,created_at,edited_at").order("created_at", { ascending: false }).order("id", { ascending: false }).limit(100);
    if (ids) query = query.in("id", ids);
    if (before) query = query.or(`created_at.lt.${before.created_at},and(created_at.eq.${before.created_at},id.lt.${before.id})`);
    const { data, error: fetchError } = await query;
    if (fetchError) throw fetchError;
    return Promise.all(data.map(async (row) => {
      try { return { ...row, body: await decryptMessage(row.ciphertext, privateKey, row.sender_id === userId ? own.key : peer.key) }; }
      catch { return { ...row, body: "Message could not be verified or decrypted.", invalid: true }; }
    }));
  }

  function mergeMessages(rows) {
    setMessages((current) => mergeMessageHistory(current, rows));
  }

  useEffect(() => {
    if (historyPosition.current && listRef.current) {
      listRef.current.scrollTop = historyPosition.current.top + listRef.current.scrollHeight - historyPosition.current.height;
      historyPosition.current = null;
    } else if (scrollToBottom.current && listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
      scrollToBottom.current = false;
    }
  }, [messages]);

  useEffect(() => {
    if (!privateKey || !own || !peerVerified) return;
    let active = true;
    async function refresh() {
      const rows = await readPage();
      const recentIds = new Set(rows.map((row) => row.id));
      const olderIds = messagesRef.current.filter((row) => !recentIds.has(row.id)).map((row) => row.id);
      for (let i = 0; i < olderIds.length; i += 100) rows.push(...await readPage(null, olderIds.slice(i, i + 100)));
      if (active) {
        if (!initialPageLoaded.current) { setHasOlder(rows.length === 100); initialPageLoaded.current = true; scrollToBottom.current = true; }
        else if (listRef.current && listRef.current.scrollHeight - listRef.current.scrollTop - listRef.current.clientHeight < 80) scrollToBottom.current = true;
        mergeMessages(rows);
      }
    }
    refresh().catch((e) => active && setError(e.message));
    const timer = setInterval(() => refresh().catch((e) => active && setError(e.message)), 15000);
    return () => { active = false; clearInterval(timer); };
  }, [privateKey, own?.public_key, peer?.public_key, peerVerified, userId]);

  async function run(action) {
    setBusy(true); setError("");
    try { await action(); } catch (e) { setError(e.message || "Something went wrong. Please try again."); }
    finally { setBusy(false); }
  }
  async function prepare(event) {
    event.preventDefault();
    if (password.length < 10) { setError("Use a password of at least 10 characters."); return; }
    if (password !== confirmPassword) { setError("The passwords do not match."); return; }
    await run(async () => setPendingKeys(await createKeys(password)));
  }
  async function register() {
    await run(async () => {
      const { error: saveError } = await supabase.rpc("register_messaging_keys", { public_value: pendingKeys.publicKey, password_value: pendingKeys.passwordKey, recovery_value: pendingKeys.recoveryKey });
      if (saveError) throw saveError;
      setPrivateKey(await unlockKey(pendingKeys.passwordKey, password));
      setPendingKeys(null); setPassword(""); setConfirmPassword(""); await loadKeys();
    });
  }
  async function unlock(event) {
    event.preventDefault();
    await run(async () => {
      if (recovering && password.length < 10) throw new Error("Use a new password of at least 10 characters.");
      if (recovering && password !== confirmPassword) throw new Error("The passwords do not match.");
      const key = await unlockKey(recovering ? records.private.recovery_key : records.private.password_key, recovering ? recovery.replace(/\s/g, "").toLowerCase() : password);
      if (!own || fingerprint(key) !== fingerprint(own.key)) throw new Error("The private key does not match your registered identity.");
      if (recovering) {
        const { error: updateError } = await supabase.from("messaging_private_keys").update({ password_key: await rewrapKey(key, password) }).eq("user_id", userId);
        if (updateError) throw updateError;
      }
      setPrivateKey(key); setPassword(""); setConfirmPassword(""); setRecovery(""); setRecovering(false);
    });
  }
  async function send(event) {
    event.preventDefault();
    if (!text.trim() || !peerVerified) return;
    await run(async () => {
      const ciphertext = await encryptMessage(text.trim(), privateKey, [own.key, peer.key]);
      const { error: sendError } = await supabase.from("encrypted_messages").insert({ sender_id: userId, ciphertext });
      if (sendError) throw sendError;
      setText("");
      scrollToBottom.current = true;
      mergeMessages(await readPage());
    });
  }
  async function saveEdit(event) {
    event.preventDefault();
    if (!editing || !editText.trim() || !peerVerified) return;
    await run(async () => {
      const ciphertext = await encryptMessage(editText.trim(), privateKey, [own.key, peer.key]);
      let query = supabase.from("encrypted_messages").update({ ciphertext }).eq("id", editing.id).eq("sender_id", userId);
      query = editing.edited_at ? query.eq("edited_at", editing.edited_at) : query.is("edited_at", null);
      const { data, error: updateError } = await query.select("id,sender_id,ciphertext,created_at,edited_at").maybeSingle();
      if (updateError) throw updateError;
      if (!data) throw new Error("This message changed on another device. Reload it before editing again.");
      mergeMessages([{ ...data, body: editText.trim() }]);
      setEditing(null); setEditText("");
    });
  }
  async function enableDeviceUnlock() {
    await run(async () => {
      if (!pendingDeviceUnlock) {
        setPendingDeviceUnlock(await beginMessagePasskey(userId));
        return;
      }
      await finishMessagePasskey(userId, privateKey, pendingDeviceUnlock);
      setPendingDeviceUnlock(null);
      setDeviceUnlock(true);
    });
  }
  async function unlockDevice() {
    await run(async () => {
      const key = await readUnlockedPrivateKey(await unlockWithMessagePasskey(userId));
      if (!own || fingerprint(key) !== fingerprint(own.key)) throw new Error("The saved key does not match your account. Use your password.");
      setPrivateKey(key); setPassword(""); setRecovery(""); setRecovering(false);
    });
  }
  async function loadOlder() {
    if (!messages.length) return;
    await run(async () => {
      scrollToBottom.current = false;
      const rows = await readPage(messages[0]);
      if (listRef.current) historyPosition.current = { top: listRef.current.scrollTop, height: listRef.current.scrollHeight };
      setHasOlder(rows.length === 100);
      mergeMessages(rows);
    });
  }
  function lockMessages() {
    setPrivateKey(null); setMessages([]); setEditing(null); setEditText(""); setHasOlder(false); setPendingDeviceUnlock(null); initialPageLoaded.current = false; scrollToBottom.current = true; historyPosition.current = null;
    onClose();
  }
  return <section className={privateKey ? "card messages-card messages-card--fullscreen" : "card messages-card"}>
    {privateKey ? <div className="section-heading"><div><p className="eyebrow">Private conversation</p><h2>Messages</h2></div></div> : <div className="section-heading"><h2>Enter password</h2></div>}
    {error && <p className="messages-error" role="alert">{error}</p>}
    {!records ? <p className="muted">Loading…</p> : pendingKeys ? <div className="section-stack">
      <h3>Save your recovery key</h3><p>Save this key in your password manager before continuing. It will not be shown again. You need it if you forget your password.</p>
      <code className="messages-key">{pendingKeys.recovery}</code>
      <button type="button" disabled={busy} className="primary-button" onClick={register}>I saved my recovery key</button>
    </div> : !records.private ? <form className="form-grid" onSubmit={prepare}>
      <p>Create a password. Your recovery key will be shown next.</p>
      <PasswordInput label="Password" autoComplete="new-password" minLength={10} value={password} onChange={(e) => setPassword(e.target.value)} required />
      <PasswordInput label="Confirm password" autoComplete="new-password" minLength={10} value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} required />
      <button className="primary-button" disabled={busy}>{busy ? "Setting up…" : "Continue"}</button>
    </form> : !privateKey ? <form className="form-grid" onSubmit={unlock}>
      {recovering && <label>Recovery key<input type="text" autoComplete="off" value={recovery} onChange={(e) => setRecovery(e.target.value)} required /></label>}
      <PasswordInput key={recovering ? "recovery" : "unlock"} label={recovering ? "New password" : "Password"} autoComplete={recovering ? "new-password" : "current-password"} value={password} onChange={(e) => setPassword(e.target.value)} required />
      {recovering && <PasswordInput label="Confirm new password" autoComplete="new-password" minLength={10} value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} required />}
      <button className="primary-button" disabled={busy}>{busy ? "Please wait…" : recovering ? "Recover access" : "Continue"}</button>
      {!recovering && deviceUnlock && passkeyAvailable() && <button type="button" className="secondary-button" disabled={busy} onClick={unlockDevice}>Use Face ID or device unlock</button>}
      <button type="button" className="secondary-button" onClick={() => { setRecovering(!recovering); setError(""); }}>{recovering ? "Use password" : "Forgot password?"}</button>
    </form> : <div className="section-stack">
      <NotificationSettings userId={userId}>
        <p className="muted">Text is encrypted on your device. Messages refresh every 15 seconds.</p>
        <p className="muted">Your verification code: <code className="messages-key">{own && fingerprint(own.key)}</code></p>
        {passkeyAvailable() && (deviceUnlock
          ? <button type="button" className="secondary-button" onClick={() => { removeMessagePasskey(userId); setDeviceUnlock(false); }}>Remove device unlock</button>
          : <button type="button" className="secondary-button" disabled={busy} onClick={enableDeviceUnlock}>{pendingDeviceUnlock ? "Finish setting up device unlock" : "Enable Face ID or device unlock"}</button>)}
      </NotificationSettings>
      {!peer ? <p>Waiting for the other person to set up messaging.</p> : !peerVerified ? <form className="form-grid" onSubmit={(event) => { event.preventDefault(); const code = peerCode.replace(/\s/g, "").toUpperCase(); if (code !== fingerprint(peer.key)) { setError("The code does not match. Check it with the other person."); return; } localStorage.setItem(storageKey, code); setTrustedPeer(code); setError(""); }}>
        <p>Ask the other person for their verification code in person or by phone. Enter it here before sending or reading messages. You can find your own code in Settings.</p>
        {trustedPeer && <p className="messages-error">The other person's code changed. Verify it again before continuing.</p>}
        <label>Their verification code<input value={peerCode} onChange={(e) => setPeerCode(e.target.value)} autoComplete="off" required /></label><button className="primary-button">Verify</button>
      </form> : <>
        <div className="messages-list" ref={listRef} aria-live="polite">{hasOlder && <button type="button" className="secondary-button" disabled={busy} onClick={loadOlder}>Load older messages</button>}{messages.length ? messages.map((message) => <article className={message.sender_id === userId ? "messages-bubble messages-bubble--own" : "messages-bubble"} key={message.id}>
          {editing?.id === message.id ? <form className="form-grid" onSubmit={saveEdit}><label>Edit message<textarea maxLength={4000} rows={3} value={editText} onChange={(event) => setEditText(event.target.value)} required /></label><div className="button-row"><button className="primary-button" disabled={busy || !editText.trim()}>Save</button><button type="button" className="secondary-button" disabled={busy} onClick={() => { setEditing(null); setEditText(""); }}>Cancel</button></div></form> : <p>{message.body}</p>}
          <small>{message.sender_id === userId ? "You" : "Them"} · {new Date(message.created_at).toLocaleString()}{message.edited_at ? " · Edited" : ""}</small>
          {message.sender_id === userId && !message.invalid && editing?.id !== message.id && <button type="button" className="messages-edit" disabled={busy} onClick={() => { setEditing({ id: message.id, edited_at: message.edited_at }); setEditText(message.body); setError(""); }}>Edit</button>}
        </article>) : <p className="muted">No messages yet.</p>}</div>
        <form className="form-grid" onSubmit={send}><label>Message<textarea maxLength={4000} rows={3} value={text} onChange={(e) => setText(e.target.value)} required /></label><button className="primary-button" disabled={busy || !text.trim()}>{busy ? "Sending…" : "Send"}</button></form>
      </>}
      <button type="button" className="secondary-button" onClick={lockMessages}>Back to Goals and lock</button>
    </div>}
  </section>;
}

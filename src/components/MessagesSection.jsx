import { useEffect, useRef, useState } from "react";
import { supabase } from "../lib/supabase";
import { PasswordInput } from "./PasswordInput";
import { NotificationSettings } from "./NotificationSettings";
import { createKeys, decryptMessage, encryptMessage, fingerprint, publicKey, readUnlockedPrivateKey, rewrapKey, unlockKey } from "../lib/messagingCrypto";
import { beginMessagePasskey, finishMessagePasskey, hasMessagePasskey, passkeyAvailable, removeMessagePasskey, unlockWithMessagePasskey } from "../lib/messagePasskey";
import { mergeMessageHistory, reconcileMessageHistory } from "../lib/messageHistory";
import { decodeMessageContent, encodeMessageContent, findReplyTarget } from "../lib/messageContent";
import { isSendShortcut } from "../lib/messageKeyboard";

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
  const [replyTo, setReplyTo] = useState(null);
  const [referencedMessages, setReferencedMessages] = useState({});
  const [readReceipts, setReadReceipts] = useState({});
  const [receiptsEnabled, setReceiptsEnabled] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const [deleting, setDeleting] = useState(null);
  const [editing, setEditing] = useState(null);
  const [editText, setEditText] = useState("");
  const [hasOlder, setHasOlder] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [deviceUnlock, setDeviceUnlock] = useState(() => hasMessagePasskey(userId));
  const [pendingDeviceUnlock, setPendingDeviceUnlock] = useState(null);
  const listRef = useRef(null);
  const composerRef = useRef(null);
  const scrollToBottom = useRef(true);
  const historyPosition = useRef(null);
  const initialPageLoaded = useRef(false);
  const messagesRef = useRef([]);
  const refreshRef = useRef(null);
  const refreshInFlight = useRef(false);
  const deletedLocally = useRef(new Set());
  const recordedReads = useRef(new Set());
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
  const findReferencedMessage = (id) => findReplyTarget(messages, referencedMessages, id, deletedLocally.current);
  useEffect(() => {
    if (!privateKey) return;
    let active = true;
    supabase.from("message_read_preferences").select("enabled").eq("user_id", userId).maybeSingle().then(({ data, error: preferenceError }) => {
      if (!active) return;
      if (preferenceError) setError("Could not load read receipt settings.");
      else setReceiptsEnabled(data?.enabled ?? true);
    });
    return () => { active = false; };
  }, [privateKey, userId]);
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
      try { return { ...row, ...decodeMessageContent(await decryptMessage(row.ciphertext, privateKey, row.sender_id === userId ? own.key : peer.key)) }; }
      catch { return { ...row, body: "Message could not be verified or decrypted.", invalid: true }; }
    }));
  }

  function mergeMessages(rows) {
    setMessages((current) => mergeMessageHistory(current, rows.filter((row) => !deletedLocally.current.has(row.id))));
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
      if (refreshInFlight.current) return;
      refreshInFlight.current = true;
      if (active) setRefreshing(true);
      try {
        const trackedIds = new Set(messagesRef.current.map((row) => row.id));
        const rows = await readPage();
        const firstPageSize = rows.length;
        const recentIds = new Set(rows.map((row) => row.id));
        const olderIds = [...trackedIds].filter((id) => !recentIds.has(id));
        for (let i = 0; i < olderIds.length; i += 100) rows.push(...await readPage(null, olderIds.slice(i, i + 100)));
        const loadedIds = new Set(rows.map((row) => row.id));
        const referencedIds = [...new Set(rows.map((row) => row.replyTo).filter((id) => id && !loadedIds.has(id)))];
        const references = {};
        for (let i = 0; i < referencedIds.length; i += 100) {
          const related = await readPage(null, referencedIds.slice(i, i + 100));
          related.forEach((row) => { if (!deletedLocally.current.has(row.id)) references[row.id] = row; });
        }
        const ownIds = rows.filter((row) => row.sender_id === userId).map((row) => row.id);
        const receipts = {};
        for (let i = 0; i < ownIds.length; i += 100) {
          const result = await supabase.from("message_read_receipts").select("message_id,message_edited_at").in("message_id", ownIds.slice(i, i + 100));
          if (result.error) throw result.error;
          result.data.forEach((receipt) => { receipts[receipt.message_id] = { editedAt: receipt.message_edited_at }; });
        }
        if (active) {
          if (!initialPageLoaded.current) { setHasOlder(firstPageSize === 100); initialPageLoaded.current = true; scrollToBottom.current = true; }
          else if (listRef.current && listRef.current.scrollHeight - listRef.current.scrollTop - listRef.current.clientHeight < 80) scrollToBottom.current = true;
          setMessages((current) => reconcileMessageHistory(current, rows, trackedIds, deletedLocally.current));
          setReadReceipts(receipts);
          setReferencedMessages(references);
        }
      } catch (refreshError) {
        if (active) setError(refreshError.message || "Could not refresh. Please try again.");
      } finally {
        refreshInFlight.current = false;
        if (active) setRefreshing(false);
      }
    }
    refreshRef.current = refresh;
    const onVisible = () => { if (document.visibilityState === "visible") refresh(); };
    refresh();
    const timer = setInterval(onVisible, 15000);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => { active = false; refreshRef.current = null; clearInterval(timer); document.removeEventListener("visibilitychange", onVisible); window.removeEventListener("focus", onVisible); };
  }, [privateKey, own?.public_key, peer?.public_key, peerVerified, userId]);

  useEffect(() => {
    const list = listRef.current;
    if (!privateKey || !peerVerified || receiptsEnabled !== true || !list || !("IntersectionObserver" in window)) return;
    let active = true;
    const pending = new Set();
    const observer = new IntersectionObserver((entries) => {
      if (document.visibilityState !== "visible") return;
      const items = entries.filter((entry) => entry.isIntersecting).map((entry) => {
        const row = messagesRef.current.find((message) => message.id === entry.target.dataset.messageId);
        if (!row || row.sender_id === userId || row.invalid) return null;
        const version = `${row.id}:${row.edited_at || ""}`;
        if (recordedReads.current.has(version) || pending.has(version)) return null;
        pending.add(version);
        return { message_id: row.id, message_edited_at: row.edited_at, version };
      }).filter(Boolean);
      if (!items.length) return;
      supabase.rpc("record_messages_read", { items: items.map(({ message_id, message_edited_at }) => ({ message_id, message_edited_at })) }).then(({ error: receiptError }) => {
        items.forEach((item) => pending.delete(item.version));
        if (!receiptError && active) items.forEach((item) => recordedReads.current.add(item.version));
      });
    }, { root: list, threshold: 0 });
    const observe = () => {
      observer.disconnect();
      if (document.visibilityState === "visible") list.querySelectorAll("[data-message-id]").forEach((element) => observer.observe(element));
    };
    observe();
    document.addEventListener("visibilitychange", observe);
    return () => { active = false; observer.disconnect(); document.removeEventListener("visibilitychange", observe); };
  }, [messages, privateKey, peerVerified, receiptsEnabled, userId]);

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
    if (busy || !text.trim() || !peerVerified) return;
    await run(async () => {
      if (replyTo && !messagesRef.current.some((message) => message.id === replyTo && !message.invalid)) throw new Error("The original message is no longer available. Cancel the reply and try again.");
      const ciphertext = await encryptMessage(encodeMessageContent(text.trim(), replyTo), privateKey, [own.key, peer.key]);
      const { error: sendError } = await supabase.from("encrypted_messages").insert({ sender_id: userId, ciphertext });
      if (sendError) throw sendError;
      setText("");
      setReplyTo(null);
      scrollToBottom.current = true;
      mergeMessages(await readPage());
    });
  }
  async function saveEdit(event) {
    event.preventDefault();
    if (!editing || !editText.trim() || !peerVerified) return;
    await run(async () => {
      const ciphertext = await encryptMessage(encodeMessageContent(editText.trim(), editing.replyTo), privateKey, [own.key, peer.key]);
      let query = supabase.from("encrypted_messages").update({ ciphertext }).eq("id", editing.id).eq("sender_id", userId);
      query = editing.edited_at ? query.eq("edited_at", editing.edited_at) : query.is("edited_at", null);
      const { data, error: updateError } = await query.select("id,sender_id,ciphertext,created_at,edited_at").maybeSingle();
      if (updateError) throw updateError;
      if (!data) throw new Error("This message changed on another device. Reload it before editing again.");
      mergeMessages([{ ...data, body: editText.trim(), replyTo: editing.replyTo }]);
      setEditing(null); setEditText("");
    });
  }
  async function deleteMessage(id) {
    await run(async () => {
      const { data, error: deleteError } = await supabase.from("encrypted_messages").delete().eq("id", id).eq("sender_id", userId).select("id").maybeSingle();
      if (deleteError) throw deleteError;
      if (!data) throw new Error("This message could not be deleted. Refresh and try again.");
      deletedLocally.current.add(id);
      setMessages((current) => current.filter((message) => message.id !== id));
      setReferencedMessages((current) => { const next = { ...current }; delete next[id]; return next; });
      setDeleting(null);
    });
  }
  async function toggleReceipts() {
    if (receiptsEnabled === null) return;
    await run(async () => {
      const next = !receiptsEnabled;
      const { error: preferenceError } = await supabase.from("message_read_preferences").upsert({ user_id: userId, enabled: next }, { onConflict: "user_id" });
      if (preferenceError) throw preferenceError;
      setReceiptsEnabled(next);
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
    setPrivateKey(null); setMessages([]); setReplyTo(null); setReferencedMessages({}); setText(""); setReadReceipts({}); setReceiptsEnabled(null); setEditing(null); setDeleting(null); setEditText(""); setHasOlder(false); setPendingDeviceUnlock(null); initialPageLoaded.current = false; scrollToBottom.current = true; historyPosition.current = null; deletedLocally.current.clear(); recordedReads.current.clear();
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
        <p className="muted">Read receipts let the other user know when you view a message.</p>
        <button type="button" className="secondary-button" role="switch" aria-checked={receiptsEnabled === true} disabled={busy || receiptsEnabled === null} onClick={toggleReceipts}>Read receipts: {receiptsEnabled === null ? "Loading…" : receiptsEnabled ? "On" : "Off"}</button>
        {passkeyAvailable() && (deviceUnlock
          ? <button type="button" className="secondary-button" onClick={() => { removeMessagePasskey(userId); setDeviceUnlock(false); }}>Remove device unlock</button>
          : <button type="button" className="secondary-button" disabled={busy} onClick={enableDeviceUnlock}>{pendingDeviceUnlock ? "Finish setting up device unlock" : "Enable Face ID or device unlock"}</button>)}
      </NotificationSettings>
      <button type="button" className="secondary-button" disabled={refreshing} onClick={() => { setError(""); if (peerVerified) refreshRef.current?.(); else loadKeys().catch((e) => setError(e.message)); }}>{refreshing ? "Refreshing…" : "Refresh"}</button>
      {!peer ? <p>Waiting for the other person to set up messaging.</p> : !peerVerified ? <form className="form-grid" onSubmit={(event) => { event.preventDefault(); const code = peerCode.replace(/\s/g, "").toUpperCase(); if (code !== fingerprint(peer.key)) { setError("The code does not match. Check it with the other person."); return; } localStorage.setItem(storageKey, code); setTrustedPeer(code); setError(""); }}>
        <p>Ask the other person for their verification code in person or by phone. Enter it here before sending or reading messages. You can find your own code in Settings.</p>
        {trustedPeer && <p className="messages-error">The other person's code changed. Verify it again before continuing.</p>}
        <label>Their verification code<input value={peerCode} onChange={(e) => setPeerCode(e.target.value)} autoComplete="off" required /></label><button className="primary-button">Verify</button>
      </form> : <>
        <div className="messages-list" ref={listRef} aria-live="polite">{hasOlder && <button type="button" className="secondary-button" disabled={busy} onClick={loadOlder}>Load older messages</button>}{messages.length ? messages.map((message) => <article data-message-id={message.id} className={message.sender_id === userId ? "messages-bubble messages-bubble--own" : "messages-bubble"} key={message.id}>
          {message.replyTo && (() => { const original = findReferencedMessage(message.replyTo); return <div className="messages-reply-quote"><small>{original && !original.invalid ? `Reply to ${original.sender_id === userId ? "you" : "the other user"}` : "Original message unavailable"}</small>{original && !original.invalid && <p>{original.body}</p>}</div>; })()}
          {editing?.id === message.id ? <form className="form-grid" onSubmit={saveEdit}><label>Edit message<textarea maxLength={4000} rows={3} value={editText} onChange={(event) => setEditText(event.target.value)} required /></label><div className="button-row"><button className="primary-button" disabled={busy || !editText.trim()}>Save</button><button type="button" className="secondary-button" disabled={busy} onClick={() => { setEditing(null); setEditText(""); }}>Cancel</button></div></form> : <p>{message.body}</p>}
          <small>{message.sender_id === userId ? "You" : "Them"} · {new Date(message.created_at).toLocaleString()}{message.edited_at ? " · Edited" : ""}{message.sender_id === userId && readReceipts[message.id] && readReceipts[message.id].editedAt === (message.edited_at || null) ? " · Read" : ""}</small>
          {!message.invalid && editing?.id !== message.id && <button type="button" className="messages-edit" disabled={busy} onClick={() => { setReplyTo(message.id); setError(""); composerRef.current?.focus(); }}>Reply</button>}
          {message.sender_id === userId && !message.invalid && editing?.id !== message.id && <button type="button" className="messages-edit" disabled={busy} onClick={() => { setEditing({ id: message.id, edited_at: message.edited_at, replyTo: message.replyTo }); setEditText(message.body); setError(""); }}>Edit</button>}
          {message.sender_id === userId && editing?.id !== message.id && (deleting === message.id ? <div className="button-row"><span>Delete for both users?</span><button type="button" className="secondary-button" disabled={busy} onClick={() => deleteMessage(message.id)}>Delete</button><button type="button" className="secondary-button" disabled={busy} onClick={() => setDeleting(null)}>Cancel</button></div> : <button type="button" className="messages-edit" disabled={busy} onClick={() => setDeleting(message.id)}>Delete</button>)}
        </article>) : <p className="muted">No messages yet.</p>}</div>
        <form className="form-grid" onSubmit={send}>
          {replyTo && (() => { const original = findReferencedMessage(replyTo); return <div className="messages-reply-composer"><div><small>{original && !original.invalid ? `Replying to ${original.sender_id === userId ? "your message" : "the other user"}` : "Original message unavailable"}</small>{original && !original.invalid && <p>{original.body}</p>}</div><button type="button" className="secondary-button" onClick={() => setReplyTo(null)} aria-label="Cancel reply">Cancel</button></div>; })()}
          <label>Message<textarea ref={composerRef} maxLength={4000} rows={3} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(event) => { if (isSendShortcut(event.nativeEvent, window.matchMedia("(hover: hover) and (pointer: fine)").matches)) { event.preventDefault(); if (!event.repeat && !busy) event.currentTarget.form?.requestSubmit(); } }} required /></label><span className="message-composer-hint muted">Enter to send · Shift+Enter for a new line</span><button className="primary-button" disabled={busy || !text.trim() || (replyTo && !findReferencedMessage(replyTo))}>{busy ? "Sending…" : "Send"}</button>
        </form>
      </>}
      <button type="button" className="secondary-button" onClick={lockMessages}>Back to Goals and lock</button>
    </div>}
  </section>;
}

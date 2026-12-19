import { useEffect, useState } from "react";
import { supabase } from "../lib/supabase";
import { PasswordInput } from "./PasswordInput";
import { createKeys, decryptMessage, encryptMessage, fingerprint, publicKey, rewrapKey, unlockKey } from "../lib/messagingCrypto";

export default function MessagesSection({ userId }) {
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
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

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
    if (!privateKey || !own || !peerVerified) return;
    let active = true;
    async function refresh() {
      const { data, error: fetchError } = await supabase.from("encrypted_messages").select("id,sender_id,ciphertext,created_at").order("created_at", { ascending: false }).order("id", { ascending: false }).limit(100);
      if (fetchError) throw fetchError;
      const decoded = await Promise.all(data.map(async (row) => {
        try {
          const sender = row.sender_id === userId ? own : peer;
          return { ...row, body: await decryptMessage(row.ciphertext, privateKey, sender.key) };
        } catch { return { ...row, body: "Message could not be verified or decrypted." }; }
      }));
      if (active) setMessages(decoded.reverse());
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
    if (password.length < 10) { setError("Use a messaging password of at least 10 characters."); return; }
    if (password !== confirmPassword) { setError("The messaging passwords do not match."); return; }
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
      if (recovering && password.length < 10) throw new Error("Use a new messaging password of at least 10 characters.");
      if (recovering && password !== confirmPassword) throw new Error("The messaging passwords do not match.");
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
      const { data, error: fetchError } = await supabase.from("encrypted_messages").select("id,sender_id,ciphertext,created_at").order("created_at", { ascending: false }).order("id", { ascending: false }).limit(100);
      if (fetchError) throw fetchError;
      const decoded = await Promise.all(data.map(async (row) => { try { return { ...row, body: await decryptMessage(row.ciphertext, privateKey, row.sender_id === userId ? own.key : peer.key) }; } catch { return { ...row, body: "Message could not be verified or decrypted." }; } }));
      setMessages(decoded.reverse());
    });
  }
  return <section className="card messages-card">
    <div className="section-heading"><div><p className="eyebrow">Private conversation</p><h2>Messages</h2></div><p className="muted">Text is encrypted on your device. Messages refresh every 15 seconds.</p></div>
    {error && <p className="messages-error" role="alert">{error}</p>}
    {!records ? <p className="muted">Loading messaging settings…</p> : pendingKeys ? <div className="section-stack">
      <h3>Save your recovery key</h3><p>Save this key in your password manager before continuing. It will not be shown again. You need it if you forget your messaging password.</p>
      <code className="messages-key">{pendingKeys.recovery}</code>
      <button type="button" disabled={busy} className="primary-button" onClick={register}>I saved my recovery key</button>
    </div> : !records.private ? <form className="form-grid" onSubmit={prepare}>
      <p>Create a separate messaging password. Your recovery key will be shown next.</p>
      <PasswordInput label="Messaging password" autoComplete="new-password" minLength={10} value={password} onChange={(e) => setPassword(e.target.value)} required />
      <PasswordInput label="Confirm messaging password" autoComplete="new-password" minLength={10} value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} required />
      <button className="primary-button" disabled={busy}>{busy ? "Creating keys…" : "Set up messaging"}</button>
    </form> : !privateKey ? <form className="form-grid" onSubmit={unlock}>
      {recovering && <label>Recovery key<input type="text" autoComplete="off" value={recovery} onChange={(e) => setRecovery(e.target.value)} required /></label>}
      <PasswordInput key={recovering ? "recovery" : "unlock"} label={recovering ? "New messaging password" : "Messaging password"} autoComplete={recovering ? "new-password" : "current-password"} value={password} onChange={(e) => setPassword(e.target.value)} required />
      {recovering && <PasswordInput label="Confirm new messaging password" autoComplete="new-password" minLength={10} value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} required />}
      <button className="primary-button" disabled={busy}>{busy ? "Unlocking…" : recovering ? "Recover and unlock" : "Unlock messages"}</button>
      <button type="button" className="secondary-button" onClick={() => { setRecovering(!recovering); setError(""); }}>{recovering ? "Use password" : "Forgot messaging password?"}</button>
    </form> : <div className="section-stack">
      <p className="muted">Your verification code: <code className="messages-key">{own && fingerprint(own.key)}</code></p>
      {!peer ? <p>Waiting for the other person to set up messaging.</p> : !peerVerified ? <form className="form-grid" onSubmit={(event) => { event.preventDefault(); const code = peerCode.replace(/\s/g, "").toUpperCase(); if (code !== fingerprint(peer.key)) { setError("The code does not match. Check it with the other person."); return; } localStorage.setItem(storageKey, code); setTrustedPeer(code); setError(""); }}>
        <p>Ask the other person for their verification code in person or by phone. Enter it here before sending or reading messages.</p>
        {trustedPeer && <p className="messages-error">The other person's code changed. Verify it again before continuing.</p>}
        <label>Their verification code<input value={peerCode} onChange={(e) => setPeerCode(e.target.value)} autoComplete="off" required /></label><button className="primary-button">Verify</button>
      </form> : <>
        <div className="messages-list" aria-live="polite">{messages.length ? messages.map((message) => <article className={message.sender_id === userId ? "messages-bubble messages-bubble--own" : "messages-bubble"} key={message.id}><p>{message.body}</p><small>{message.sender_id === userId ? "You" : "Them"} · {new Date(message.created_at).toLocaleString()}</small></article>) : <p className="muted">No messages yet.</p>}</div>
        <form className="form-grid" onSubmit={send}><label>Message<textarea maxLength={4000} rows={3} value={text} onChange={(e) => setText(e.target.value)} required /></label><button className="primary-button" disabled={busy || !text.trim()}>{busy ? "Sending…" : "Send"}</button></form>
      </>}
      <button type="button" className="secondary-button" onClick={() => { setPrivateKey(null); setMessages([]); }}>Lock messages</button>
    </div>}
  </section>;
}

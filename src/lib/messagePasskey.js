// A passkey's PRF output unlocks a device-local encrypted copy of the messaging key.
const storageName = (userId) => `aifit.passkey.${userId}`;
const encode = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const decode = (text) => Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - text.length % 4) % 4)), (c) => c.charCodeAt(0));
const random = (length) => crypto.getRandomValues(new Uint8Array(length));

export function passkeyAvailable() {
  return window.isSecureContext && typeof window.PublicKeyCredential !== "undefined" && !!navigator.credentials;
}
export function hasMessagePasskey(userId) {
  return Boolean(localStorage.getItem(storageName(userId)));
}
export function removeMessagePasskey(userId) {
  localStorage.removeItem(storageName(userId));
}

async function passkeySecret(credentialId, salt) {
  const credential = await navigator.credentials.get({ publicKey: {
    challenge: random(32), rpId: location.hostname, allowCredentials: [{ type: "public-key", id: credentialId }],
    userVerification: "required", timeout: 60000, extensions: { prf: { eval: { first: salt } } },
  } });
  const secret = credential?.getClientExtensionResults().prf?.results?.first;
  if (!secret) throw new Error("This device or passkey does not support secure biometric unlock. Use your password instead.");
  return new Uint8Array(secret);
}

async function wrappingKey(secret, salt) {
  const material = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt, info: new TextEncoder().encode("AI Fit messaging passkey v1") }, material, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

export async function beginMessagePasskey(userId) {
  if (!passkeyAvailable()) throw new Error("Secure device unlock is not available on this browser.");
  const salt = random(32);
  const credential = await navigator.credentials.create({ publicKey: {
    challenge: random(32), rp: { name: "AI Fit", id: location.hostname },
    user: { id: new TextEncoder().encode(userId), name: `AI Fit ${userId}`, displayName: "AI Fit" },
    pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
    authenticatorSelection: { authenticatorAttachment: "platform", residentKey: "preferred", userVerification: "required" },
    timeout: 60000, attestation: "none", extensions: { prf: {} },
  } });
  if (!credential) throw new Error("Passkey setup was cancelled.");
  return { credentialId: new Uint8Array(credential.rawId), salt };
}

// A second tap lets mobile browsers open the verification prompt reliably.
export async function finishMessagePasskey(userId, privateKey, { credentialId, salt }) {
  const secret = await passkeySecret(credentialId, salt);
  const key = await wrappingKey(secret, salt);
  secret.fill(0);
  const iv = random(12);
  const plaintext = new TextEncoder().encode(privateKey.armor());
  try {
    const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plaintext);
    localStorage.setItem(storageName(userId), JSON.stringify({ version: 1, credentialId: encode(credentialId), salt: encode(salt), iv: encode(iv), ciphertext: encode(ciphertext) }));
  } finally { plaintext.fill(0); }
}

export async function unlockWithMessagePasskey(userId) {
  const saved = JSON.parse(localStorage.getItem(storageName(userId)) || "null");
  if (!saved || saved.version !== 1) throw new Error("Secure device unlock is not set up here. Use your password.");
  const salt = decode(saved.salt);
  const secret = await passkeySecret(decode(saved.credentialId), salt);
  const key = await wrappingKey(secret, salt);
  secret.fill(0);
  try {
    const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv: decode(saved.iv) }, key, decode(saved.ciphertext));
    return new TextDecoder().decode(plaintext);
  } catch { throw new Error("Secure device unlock failed. Use your password instead."); }
}

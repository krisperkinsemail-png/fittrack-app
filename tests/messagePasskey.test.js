import test from "node:test";
import assert from "node:assert/strict";
import { createKeys, fingerprint, readUnlockedPrivateKey, unlockKey } from "../src/lib/messagingCrypto.js";
import { beginMessagePasskey, finishMessagePasskey, hasMessagePasskey, removeMessagePasskey, unlockWithMessagePasskey } from "../src/lib/messagePasskey.js";

test("device unlock protects the existing key and preserves password recovery", async () => {
  const store = new Map();
  const credentialId = new Uint8Array([1, 2, 3]);
  let secret = crypto.getRandomValues(new Uint8Array(32));
  globalThis.window = { isSecureContext: true, PublicKeyCredential: function() {} };
  globalThis.location = { hostname: "localhost" };
  globalThis.localStorage = { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, value), removeItem: (key) => store.delete(key) };
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { credentials: {
    create: async ({ publicKey }) => { assert.equal(publicKey.authenticatorSelection.userVerification, "required"); return { rawId: credentialId }; },
    get: async ({ publicKey }) => { assert.equal(publicKey.userVerification, "required"); assert.deepEqual(publicKey.allowCredentials[0].id, credentialId); return { getClientExtensionResults: () => ({ prf: { results: { first: secret.slice().buffer } } }) }; },
  } } });
  const keys = await createKeys("password with sufficient length");
  const original = await unlockKey(keys.passwordKey, "password with sufficient length");
  const pending = await beginMessagePasskey("account-1");
  assert.equal(hasMessagePasskey("account-1"), false);
  await finishMessagePasskey("account-1", original, pending);
  assert.equal(hasMessagePasskey("account-1"), true);
  assert.equal(JSON.stringify([...store.values()]).includes("PRIVATE KEY"), false);
  const restored = await readUnlockedPrivateKey(await unlockWithMessagePasskey("account-1"));
  assert.equal(fingerprint(restored), fingerprint(original));
  secret = crypto.getRandomValues(new Uint8Array(32));
  await assert.rejects(() => unlockWithMessagePasskey("account-1"));
  assert.equal(fingerprint(await unlockKey(keys.recoveryKey, keys.recovery)), fingerprint(original));
  removeMessagePasskey("account-1");
  assert.equal(hasMessagePasskey("account-1"), false);
});

import test from "node:test";
import assert from "node:assert/strict";
import { createKeys, decryptMessage, encryptMessage, fingerprint, publicKey, rewrapKey, unlockKey } from "../src/lib/messagingCrypto.js";

test("two participants can verify encrypted messages and recover their keys", async () => {
  const alice = await createKeys("alice long password for messages");
  const bob = await createKeys("bob long password for messages");
  const alicePrivate = await unlockKey(alice.passwordKey, "alice long password for messages");
  const bobPrivate = await unlockKey(bob.recoveryKey, bob.recovery);
  const alicePublic = await publicKey(alice.publicKey);
  const bobPublic = await publicKey(bob.publicKey);
  assert.equal(fingerprint(alicePrivate), fingerprint(alicePublic));
  const encrypted = await encryptMessage("A private message", alicePrivate, [alicePublic, bobPublic]);
  assert.doesNotMatch(encrypted, /A private message/);
  assert.equal(await decryptMessage(encrypted, bobPrivate, alicePublic), "A private message");
  assert.equal(await decryptMessage(encrypted, alicePrivate, alicePublic), "A private message");
  await assert.rejects(() => decryptMessage(encrypted, bobPrivate, bobPublic));
  await assert.rejects(() => unlockKey(bob.passwordKey, "incorrect password"));
  const rewrapped = await rewrapKey(bobPrivate, "replacement messaging password");
  assert.equal(fingerprint(await unlockKey(rewrapped, "replacement messaging password")), fingerprint(bobPublic));
});

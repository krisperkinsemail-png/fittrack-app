import test from "node:test";
import assert from "node:assert/strict";
import { encodeMessageContent, decodeMessageContent, findReplyTarget } from "../src/lib/messageContent.js";
import { createKeys, unlockKey, publicKey, encryptMessage, decryptMessage } from "../src/lib/messagingCrypto.js";

test("replies round-trip through encryption without exposing the reference or quoted text", async () => {
  const originalId = "12345678-1234-4123-8123-123456789abc";
  const pair = await createKeys("a sufficiently long password");
  const privateKey = await unlockKey(pair.passwordKey, "a sufficiently long password");
  const publicKeyValue = await publicKey(pair.publicKey);
  const content = encodeMessageContent("A reply", originalId);
  assert.equal(content.includes("original message text"), false);
  const encrypted = await encryptMessage(content, privateKey, [publicKeyValue]);
  assert.equal(encrypted.includes(originalId), false);
  assert.deepEqual(decodeMessageContent(await decryptMessage(encrypted, privateKey, publicKeyValue)), { body: "A reply", replyTo: originalId });
  const edited = encodeMessageContent("Corrected reply", originalId);
  const encryptedEdit = await encryptMessage(edited, privateKey, [publicKeyValue]);
  assert.deepEqual(decodeMessageContent(await decryptMessage(encryptedEdit, privateKey, publicKeyValue)), { body: "Corrected reply", replyTo: originalId });
});

test("reply previews resolve older messages but do not retain deleted text", () => {
  const original = { id: "original", body: "private original text" };
  assert.equal(findReplyTarget([], { original }, "original"), original);
  assert.equal(findReplyTarget([], {}, "original"), null);
  assert.equal(findReplyTarget([original], { original }, "original", new Set(["original"])), null);
});

test("legacy messages and prefix-like text remain readable", () => {
  assert.deepEqual(decodeMessageContent("hello"), { body: "hello", replyTo: null });
  assert.deepEqual(decodeMessageContent("\u001eAIFIT_MESSAGE_V1:not-json"), { body: "\u001eAIFIT_MESSAGE_V1:not-json", replyTo: null });
  const text = "\u001eAIFIT_MESSAGE_V1:hello";
  assert.deepEqual(decodeMessageContent(encodeMessageContent(text)), { body: text, replyTo: null });
  assert.throws(() => encodeMessageContent("test", "invalid"));
});

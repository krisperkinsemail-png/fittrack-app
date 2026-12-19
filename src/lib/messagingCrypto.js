import * as pgp from "openpgp";

export async function createKeys(password) {
  const recovery = Array.from(crypto.getRandomValues(new Uint8Array(24)), (n) => n.toString(16).padStart(2, "0")).join("");
  const { privateKey, publicKey } = await pgp.generateKey({ type: "curve25519", userIDs: [{ name: "AI Fit messaging" }], passphrase: password });
  const unlocked = await pgp.decryptKey({ privateKey: await pgp.readPrivateKey({ armoredKey: privateKey }), passphrase: password });
  const recovered = await pgp.encryptKey({ privateKey: unlocked, passphrase: recovery });
  return { publicKey, passwordKey: privateKey, recoveryKey: recovered.armor(), recovery };
}

export async function unlockKey(armoredKey, password) {
  return pgp.decryptKey({ privateKey: await pgp.readPrivateKey({ armoredKey }), passphrase: password });
}
export async function rewrapKey(privateKey, password) {
  return (await pgp.encryptKey({ privateKey, passphrase: password })).armor();
}
export async function publicKey(armoredKey) {
  return pgp.readKey({ armoredKey });
}
export function fingerprint(key) { return key.getFingerprint().toUpperCase(); }
export async function encryptMessage(text, privateKey, recipients) {
  return pgp.encrypt({ message: await pgp.createMessage({ text }), encryptionKeys: recipients, signingKeys: privateKey });
}
export async function decryptMessage(ciphertext, privateKey, sender) {
  const result = await pgp.decrypt({ message: await pgp.readMessage({ armoredMessage: ciphertext }), decryptionKeys: privateKey, verificationKeys: sender, expectSigned: true });
  if (!result.signatures.length) throw new Error("Missing signature");
  await result.signatures[0].verified;
  return result.data;
}

export async function readUnlockedPrivateKey(armoredKey) {
  const key = await pgp.readPrivateKey({ armoredKey });
  if (!key.isDecrypted()) throw new Error("The saved key is locked. Use your password.");
  return key;
}

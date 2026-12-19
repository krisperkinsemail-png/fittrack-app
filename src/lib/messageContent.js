// Reply references live inside the encrypted, signed message rather than in the database.
const prefix = "\u001eAIFIT_MESSAGE_V1:";
const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function encodeMessageContent(text, replyTo = null) {
  if (replyTo && !idPattern.test(replyTo)) throw new Error("The selected message is invalid.");
  if (!replyTo && !text.startsWith(prefix)) return text;
  return prefix + JSON.stringify({ text, replyTo });
}

export function decodeMessageContent(value) {
  if (value.startsWith(prefix)) {
    try {
      const parsed = JSON.parse(value.slice(prefix.length));
      if (typeof parsed.text === "string" && (parsed.replyTo === null || (typeof parsed.replyTo === "string" && idPattern.test(parsed.replyTo)))) {
        return { body: parsed.text, replyTo: parsed.replyTo };
      }
    } catch { /* Treat legacy or malformed text as an ordinary message. */ }
  }
  return { body: value, replyTo: null };
}

export function findReplyTarget(messages, references, id, removed = new Set()) {
  if (!id || removed.has(id)) return null;
  return messages.find((message) => message.id === id) || references[id] || null;
}

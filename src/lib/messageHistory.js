// A late poll must not replace an edited message with an older version.
export function mergeMessageHistory(current, incoming) {
  const all = new Map(current.map((message) => [message.id, message]));
  incoming.forEach((message) => {
    const previous = all.get(message.id);
    if (!previous || (message.edited_at || "") >= (previous.edited_at || "")) all.set(message.id, message);
  });
  return [...all.values()].sort((a, b) => a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : a.id.localeCompare(b.id));
}

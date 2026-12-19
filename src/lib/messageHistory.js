// A late poll must not replace an edited message with an older version.
export function mergeMessageHistory(current, incoming) {
  const all = new Map(current.map((message) => [message.id, message]));
  incoming.forEach((message) => {
    const previous = all.get(message.id);
    if (!previous || (message.edited_at || "") >= (previous.edited_at || "")) all.set(message.id, message);
  });
  return [...all.values()].sort((a, b) => a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : a.id.localeCompare(b.id));
}

// Only remove missing rows that were actually checked during this refresh.
export function reconcileMessageHistory(current, incoming, trackedIds, deletedIds) {
  const returnedIds = new Set(incoming.map((message) => message.id));
  return mergeMessageHistory(
    current.filter((message) => !deletedIds.has(message.id) && (!trackedIds.has(message.id) || returnedIds.has(message.id))),
    incoming.filter((message) => !deletedIds.has(message.id))
  );
}

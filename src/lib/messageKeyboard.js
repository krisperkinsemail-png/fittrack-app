// Mobile keyboards keep their normal newline behavior.
export function isSendShortcut(event, hasFinePointer) {
  return hasFinePointer && event.key === "Enter" && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey && !event.isComposing && event.keyCode !== 229;
}

import test from "node:test";
import assert from "node:assert/strict";
import { isSendShortcut } from "../src/lib/messageKeyboard.js";

test("Enter sends on desktop without interfering with new lines or text composition", () => {
  const enter = { key: "Enter", shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, isComposing: false, keyCode: 13 };
  assert.equal(isSendShortcut(enter, true), true);
  assert.equal(isSendShortcut({ ...enter, shiftKey: true }, true), false);
  assert.equal(isSendShortcut({ ...enter, isComposing: true }, true), false);
  assert.equal(isSendShortcut({ ...enter, keyCode: 229 }, true), false);
  assert.equal(isSendShortcut({ ...enter, ctrlKey: true }, true), false);
  assert.equal(isSendShortcut(enter, false), false);
});

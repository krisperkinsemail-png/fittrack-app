import test from "node:test";
import assert from "node:assert/strict";
import { mergeMessageHistory, reconcileMessageHistory } from "../src/lib/messageHistory.js";

test("an edit keeps its chronological position and survives stale polls", () => {
  const first = { id: "a", created_at: "2026-12-19T10:00:00+00:00", edited_at: null, body: "original" };
  const second = { id: "b", created_at: "2026-12-19T10:01:00+00:00", edited_at: null, body: "later" };
  const edit = { ...first, edited_at: "2026-12-19T11:00:00+00:00", body: "corrected" };
  const history = mergeMessageHistory([second, first], [edit]);
  assert.deepEqual(history.map((row) => row.body), ["corrected", "later"]);
  assert.deepEqual(mergeMessageHistory(history, [first]), history);
  const nextEdit = { ...edit, edited_at: "2026-12-19T11:01:00+00:00", body: "corrected again" };
  assert.equal(mergeMessageHistory(history, [nextEdit])[0].body, "corrected again");
});

test("refresh removes deleted messages without discarding a concurrent send", () => {
  const make = (id) => ({ id, created_at: `2026-12-19T10:0${id}+00:00`, edited_at: null });
  const current = [make("1"), make("2"), make("3")];
  const reconciled = reconcileMessageHistory(current, [make("1"), make("2")], new Set(["1", "2"]), new Set(["2"]));
  assert.deepEqual(reconciled.map((message) => message.id), ["1", "3"]);
  const remoteDelete = reconcileMessageHistory(reconciled, [make("3")], new Set(["1", "3"]), new Set());
  assert.deepEqual(remoteDelete.map((message) => message.id), ["3"]);
});

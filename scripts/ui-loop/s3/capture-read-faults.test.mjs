import { test } from "node:test";
import assert from "node:assert/strict";
import { createCaptureReadFault } from "./capture-read-faults.mjs";
const query = (id, path) => ({
  type: "ModifyQuerySet",
  modifications: [{ type: "Add", queryId: id, udfPath: path, args: [] }],
});
test("capture fault names are exact; absent fault preserves the normal pipeline", () => {
  assert.equal(createCaptureReadFault(undefined), undefined);
  for (const spec of [
    null,
    {},
    "any-query",
    "finishedGoods/workflow:getProduct",
  ])
    assert.throws(() => createCaptureReadFault(spec));
});
test("unknown or write-capable frame classifications cannot enter simulation", () => {
  for (const spec of ["unreachable", "product-query-error"])
    for (const classification of [undefined, "mutation", "deny", "action"])
      assert.throws(() =>
        createCaptureReadFault(spec).client(
          query(1, "finishedGoods/workflow:getProduct"),
          classification,
        ),
      );
});
test("unreachable fault closes only classified query subscriptions, not connect or authentication", () => {
  const fault = createCaptureReadFault("unreachable");
  assert.equal(fault.client({ type: "Connect" }, "read"), "forward");
  assert.equal(fault.client({ type: "Authenticate" }, "read"), "forward");
  assert.equal(
    fault.client(query(1, "finishedGoods/workflow:getProduct"), "read"),
    "close-read",
  );
});
test("only matched read subscription results become simulated failures; removals and reused IDs clear matching", () => {
  const fault = createCaptureReadFault("product-query-error");
  fault.client(query(1, "finishedGoods/workflow.js:getProduct"), "read");
  fault.client(query(2, "finishedGoods/workflow:getPallet"), "read");
  const message = {
    type: "Transition",
    modifications: [
      {
        type: "QueryUpdated",
        queryId: 1,
        value: { fake: "one" },
        journal: "fake",
      },
      { type: "QueryUpdated", queryId: 2, value: { fake: "two" } },
    ],
  };
  const changed = fault.server(message);
  assert.equal(changed.modifications[0].type, "QueryFailed");
  assert.equal(changed.modifications[0].journal, "fake");
  assert.deepEqual(changed.modifications[1], message.modifications[1]);
  assert.equal(message.modifications[0].type, "QueryUpdated");
  for (const type of ["MutationResponse", "ActionResponse", "Unknown"]) {
    const response = { ...message, type };
    assert.equal(fault.server(response), response);
  }
  fault.client(
    { type: "ModifyQuerySet", modifications: [{ type: "Remove", queryId: 1 }] },
    "read",
  );
  assert.deepEqual(fault.server(message), message);
  fault.client(query(1, "finishedGoods/workflow:getProduct"), "read");
  fault.client(query(1, "finishedGoods/workflow:getPallet"), "read");
  assert.deepEqual(fault.server(message), message);
});

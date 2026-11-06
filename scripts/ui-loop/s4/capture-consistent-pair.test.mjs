import { test } from "node:test";
import assert from "node:assert/strict";
import { captureConsistentPair } from "./capture-consistent-pair.mjs";

const settled = { building: "empty", registered: "empty", busy: false };
const loading = { building: "loading", registered: "empty", busy: true };

function fixture(states, arias) {
  const retained = [],
    accepted = [];
  let shots = 0,
    waits = 0;
  return {
    retained,
    accepted,
    counts: () => ({ shots, waits }),
    options: {
      waitUntilReady: async () => {
        waits++;
      },
      readState: async () => states.shift(),
      ready: (state) =>
        state?.building === "empty" &&
        state.registered === "empty" &&
        !state.busy,
      readAria: async () => arias.shift(),
      screenshot: async () => Buffer.from(`test-adapter-shot-${++shots}`),
      observe: async () => async () => ({
        pendingSeen: false,
        textChanged: false,
      }),
      retainAttempt: async (record, assets) =>
        retained.push({ record, assets }),
      accept: async (assets) => accepted.push(assets),
    },
  };
}

test("retains a loading-versus-empty mismatch and accepts only a fresh consistent retry", async () => {
  const f = fixture(
    [settled, loading, settled, settled],
    ["empty", "loading", "empty", "empty"],
  );
  const records = await captureConsistentPair(f.options);
  assert.deepEqual(
    records.map((r) => r.accepted),
    [false, true],
  );
  assert.equal(f.retained.length, 2);
  assert.equal(f.accepted.length, 1);
  assert.equal(f.retained[0].assets.aria, "loading");
  assert.equal(f.accepted[0].png.toString(), "test-adapter-shot-2");
  assert.deepEqual(f.counts(), { shots: 2, waits: 2 });
});

test("does not take a screenshot when the immediate named-state gate is loading", async () => {
  const f = fixture([loading, settled, settled], ["empty", "empty", "empty"]);
  const records = await captureConsistentPair(f.options);
  assert.equal(records[0].accepted, false);
  assert.equal(f.retained[0].assets.png, undefined);
  assert.deepEqual(f.counts(), { shots: 1, waits: 2 });
});

test("rejects different ARIA content even when both semantic states appear settled", async () => {
  const f = fixture([settled, settled], ["old row", "new row"]);
  await assert.rejects(
    captureConsistentPair({ ...f.options, attempts: 1 }),
    /No consistent/,
  );
  assert.equal(f.accepted.length, 0);
  assert.equal(f.retained.length, 1);
});

test("rejects a transient refresh between matching empty-state bookends", async () => {
  const f = fixture(
    [settled, settled, settled, settled],
    ["empty", "empty", "empty", "empty"],
  );
  let attempt = 0;
  const records = await captureConsistentPair({
    ...f.options,
    observe: async () => {
      const transient = ++attempt === 1;
      return async () => ({ pendingSeen: transient, textChanged: transient });
    },
  });
  assert.deepEqual(
    records.map((r) => r.accepted),
    [false, true],
  );
  assert.equal(f.accepted[0].png.toString(), "test-adapter-shot-2");
  assert.equal(f.retained[0].assets.beforeAria, f.retained[0].assets.aria);
});

test("retains partial pixels when the following ARIA read fails and stops observation", async () => {
  const f = fixture([settled], ["empty"]);
  let reads = 0,
    stopped = 0;
  await assert.rejects(
    captureConsistentPair({
      ...f.options,
      readAria: async () => {
        if (++reads === 2) throw new Error("ARIA read failed");
        return "empty";
      },
      observe: async () => async () => {
        stopped++;
        return { pendingSeen: false, textChanged: false };
      },
    }),
    /ARIA read failed/,
  );
  assert.equal(stopped, 1);
  assert.equal(f.accepted.length, 0);
  assert.deepEqual(f.counts(), { shots: 1, waits: 1 });
  assert.equal(f.retained.length, 1);
  assert.equal(f.retained[0].record.accepted, false);
  assert.equal(f.retained[0].assets.png.toString(), "test-adapter-shot-1");
  assert.equal(f.retained[0].assets.beforeAria, "empty");
  assert.equal(f.retained[0].assets.aria, undefined);
});

test("retains named readiness failure without taking or publishing a PNG", async () => {
  const f = fixture([loading], ["Loading"]);
  f.options.waitUntilReady = async () => {
    throw new Error("Named gate timed out");
  };
  await assert.rejects(
    captureConsistentPair(f.options),
    /Named gate timed out/,
  );
  assert.equal(f.counts().shots, 0);
  assert.equal(f.accepted.length, 0);
  assert.equal(f.retained.length, 1);
  assert.equal(f.retained[0].record.before.building, "loading");
  assert.equal(f.retained[0].record.accepted, false);
});

// Pure configuration checks; no environment file, browser, auth or network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { stage3AppBase } from "./recorded-build.mjs";
test("default stage base uses the localhost request-cookie positive control", () => {
  const previous = process.env.UI_LOOP_BASE_URL;
  delete process.env.UI_LOOP_BASE_URL;
  try {
    assert.equal(stage3AppBase(), "http://localhost:3173");
  } finally {
    if (previous === undefined) delete process.env.UI_LOOP_BASE_URL;
    else process.env.UI_LOOP_BASE_URL = previous;
  }
});
test("explicit local overrides keep exact assigned port and reject backend or external targets", () => {
  assert.equal(stage3AppBase("http://localhost:3173"), "http://localhost:3173");
  assert.equal(stage3AppBase("http://127.0.0.1:3173"), "http://127.0.0.1:3173");
  for (const value of [
    "http://localhost:3370",
    "http://localhost:3371",
    "https://outside.example",
    "http://localhost:3173/api",
    "http://user@localhost:3173",
    "http://localhost:3173?other=1",
  ])
    assert.throws(() => stage3AppBase(value));
});

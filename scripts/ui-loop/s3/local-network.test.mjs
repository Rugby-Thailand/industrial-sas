import { test } from "node:test";
import assert from "node:assert/strict";
import { grantAppLocalNetwork } from "./local-network.mjs";

test("local network permission is awaited and scoped only to the exact loopback app origin", async () => {
  for (const base of ["http://localhost:3173", "http://127.0.0.1:3173"]) {
    let complete = false;
    await grantAppLocalNetwork(
      {
        grantPermissions: async (permissions, options) => {
          assert.deepEqual(permissions, ["local-network-access"]);
          assert.deepEqual(options, { origin: base });
          await Promise.resolve();
          complete = true;
        },
      },
      base,
    );
    assert.equal(complete, true);
  }
});
test("noncanonical, nonloopback, credentialed, path/query/fragment bases never grant permission", async () => {
  let calls = 0;
  for (const base of [
    "http://localhost",
    "https://localhost:3173",
    "http://example.invalid:3173",
    "http://user:pass@localhost:3173",
    "http://localhost:3173/",
    "http://localhost:3173/path",
    "http://localhost:3173?fake=value",
    "http://localhost:3173#fake",
    "http://LOCALHOST:3173",
    "*",
  ]) {
    await assert.rejects(() =>
      grantAppLocalNetwork({ grantPermissions: async () => calls++ }, base),
    );
  }
  assert.equal(calls, 0);
});
test("permission failure propagates before the caller can create its first page", async () => {
  await assert.rejects(
    () =>
      grantAppLocalNetwork(
        {
          grantPermissions: async () => {
            throw Error("permission unavailable");
          },
        },
        "http://localhost:3173",
      ),
    /permission unavailable/,
  );
});

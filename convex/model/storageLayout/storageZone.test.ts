import { describe, expect, it } from "vitest";

import {
  makeStorageZoneQrValue,
  nextStorageRecordRevision,
} from "./storageZone";

describe("storage zones", () => {
  it("creates a stable scanner identifier", () => {
    expect(makeStorageZoneQrValue("loc_123")).toBe("ISAS:LOCATION:1:loc_123");
  });

  it("moves version and time on, also when the stored time is ahead", () => {
    const ahead = Date.now() + 60_000;
    expect(nextStorageRecordRevision({ version: 4, updatedAt: ahead })).toEqual(
      {
        version: 5,
        updatedAt: ahead + 1,
      },
    );
    expect(nextStorageRecordRevision({ updatedAt: 0 }).version).toBe(1);
  });
});

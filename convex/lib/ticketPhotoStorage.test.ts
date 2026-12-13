import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  jobPhotoStorage,
  parseJobPhotoStorage,
  signTicketPhotoUpload,
  signTicketPhotoView,
  ticketPhotoKey,
  ticketPhotoPrefix,
} from "./ticketPhotoStorage";

describe("JOB_PHOTO_STORAGE", () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each([
    [undefined, "convex"],
    ["", "convex"],
    ["convex", "convex"],
    ["R2", "convex"],
    ["s3", "convex"],
    ["r2", "r2"],
    [" r2\n", "r2"],
  ] as const)("reads %j as %s", (value, expected) => {
    expect(parseJobPhotoStorage(value)).toBe(expected);
  });

  it("defaults to Convex Storage when unset", () => {
    vi.stubEnv("JOB_PHOTO_STORAGE", undefined);
    expect(jobPhotoStorage()).toBe("convex");
    vi.stubEnv("JOB_PHOTO_STORAGE", "r2");
    expect(jobPhotoStorage()).toBe("r2");
  });
});

describe("ticketPhotoKey", () => {
  it("puts each photo under its organization with a fresh UUID", () => {
    const first = ticketPhotoKey("org123");
    expect(first).toMatch(
      /^org\/org123\/job-tickets\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(first.startsWith(ticketPhotoPrefix("org123"))).toBe(true);
    expect(ticketPhotoKey("org123")).not.toBe(first);
  });
});

describe("ticket photo signing", () => {
  beforeEach(() => {
    vi.stubEnv("R2_BUCKET", "photos-test");
    vi.stubEnv("R2_ENDPOINT", "https://account.r2.test");
    vi.stubEnv("R2_ACCESS_KEY_ID", "test-access-key");
    vi.stubEnv("R2_SECRET_ACCESS_KEY", "test-secret-key");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it("signs the content type and length so R2 refuses any other body", async () => {
    const url = new URL(
      await signTicketPhotoUpload("org/o/job-tickets/k", "image/jpeg", 1234),
    );
    expect(url.host).toBe("photos-test.account.r2.test");
    expect(url.pathname).toBe("/org/o/job-tickets/k");
    expect(url.searchParams.get("X-Amz-Expires")).toBe("120");
    expect(url.searchParams.get("X-Amz-SignedHeaders")).toBe(
      "content-length;content-type;host",
    );
  });

  it("reuses a private immutable GET until the next UTC hour", async () => {
    vi.useFakeTimers();
    const key = "org/o/job-tickets/k";
    vi.setSystemTime(new Date("2026-11-30T23:00:00Z"));
    const first = await signTicketPhotoView(key);
    const params = new URL(first.url).searchParams;
    expect(params.get("X-Amz-Date")).toBe("20261130T230000Z");
    expect(params.get("X-Amz-Expires")).toBe("7200");
    expect(params.get("response-cache-control")).toBe(
      "private, max-age=31536000, immutable",
    );
    expect(first.expiresAt).toBe(Date.parse("2026-12-01T01:00:00Z"));
    vi.setSystemTime(new Date("2026-11-30T23:59:59.999Z"));
    expect(await signTicketPhotoView(key)).toEqual(first);
    vi.setSystemTime(new Date("2026-12-01T00:00:00Z"));
    const next = await signTicketPhotoView(key);
    expect(next.url).not.toBe(first.url);
    expect(next.expiresAt).toBe(first.expiresAt + 3_600_000);
  });

  it("reads configuration at signing time", async () => {
    const key = "org/o/job-tickets/k";
    await signTicketPhotoView(key);
    vi.stubEnv("R2_SECRET_ACCESS_KEY", "");
    await expect(signTicketPhotoView(key)).rejects.toThrow("not configured");
  });
});

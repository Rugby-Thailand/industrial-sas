import { describe, expect, it, vi } from "vitest";

import { fileName, readTimeFile, TimeFileError } from "./timeFile";

const FILTER = { from: "2026-12-01", to: "2026-12-31", departmentId: "d1" };
const part = (csv: string, rows: number, nextCursor: string | null) => ({
  ok: true,
  requestId: "q",
  value: { written: true, csv, rows, nextCursor },
});
type Input = Parameters<typeof readTimeFile>[0];
const read = (send: unknown, patch: Partial<Input> = {}) =>
  readTimeFile({
    send: send as Input["send"],
    kind: "SUMMARY",
    filter: FILTER as Input["filter"],
    onProgress: vi.fn(),
    stopped: () => false,
    ...patch,
  });

describe("a time file", () => {
  it("is every part in order, each asked for with the cursor before it", async () => {
    const send = vi
      .fn()
      .mockResolvedValueOnce(part("\uFEFFname\r\nก\r\n", 1, "c1"))
      .mockResolvedValueOnce(part("ข\r\n", 1, "c2"))
      .mockResolvedValueOnce(part("ค\r\nง\r\n", 2, null));
    const onProgress = vi.fn();
    expect(await read(send, { onProgress })).toEqual({
      csv: "\uFEFFname\r\nก\r\nข\r\nค\r\nง\r\n",
      rows: 4,
    });
    expect(send.mock.calls.map(([args]) => args.cursor)).toEqual([
      undefined,
      "c1",
      "c2",
    ]);
    expect(send.mock.calls[2]![0]).toMatchObject({
      ...FILTER,
      report: "SUMMARY",
      unit: "HOURS",
    });
    // A part is one write each, so no two carry the same number.
    expect(new Set(send.mock.calls.map(([args]) => args.requestId)).size).toBe(
      3,
    );
    expect(onProgress.mock.calls.map(([at]) => at)).toEqual([
      { people: 20, rows: 1 },
      { people: 40, rows: 2 },
    ]);
  });

  it.each([
    [
      "a part is refused",
      {
        ok: true,
        requestId: "q",
        value: { written: false, error: { code: "LIMIT_EXCEEDED" } },
      },
      "LIMIT_EXCEEDED",
    ],
    ["the permission is gone", { ok: false }, "PERMISSION_DENIED"],
    ["the same part comes again", part("ข\r\n", 1, "c1"), "UNKNOWN"],
  ])("is no file at all when %s", async (_what, second, code) => {
    const send = vi
      .fn()
      .mockResolvedValueOnce(part("ก\r\n", 1, "c1"))
      .mockResolvedValue(second);
    const failure = await read(send).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(TimeFileError);
    expect((failure as TimeFileError).code).toBe(code);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("asks for no more once the page is left", async () => {
    const send = vi.fn().mockResolvedValue(part("ก\r\n", 1, "c1"));
    expect(await read(send, { stopped: () => true })).toBeNull();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("is named after what is in it and its days", () => {
    expect(fileName("LEAVE", FILTER)).toBe("leave-2026-12-01_2026-12-31.csv");
  });
});

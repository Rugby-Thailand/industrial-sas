import { expect, it } from "vitest";
import { fieldsBefore, undoRecord, untouchedSince } from "./undo";

const TABLE = "finishedGoodsPallets";
const parts = (one: number, two: number) => [
  { jobId: "one", pieces: one },
  { jobId: "two", pieces: two },
];

it("notices that the pieces of a job changed, also with as many in all", () => {
  const was = { quantity: 400, status: "STORED", jobs: parts(300, 100) };
  const is = { ...was, holdReason: "DAMAGED" };
  const held = undoRecord(TABLE, "p", was, is)!;
  expect(untouchedSince(held, is)).toBe(true);
  expect(untouchedSince(held, { ...is, jobs: parts(200, 200) })).toBe(false);
});

it("gives a pallet its jobs back, or none", () => {
  const alone = { quantity: 300, status: "STORED" };
  const shared = { ...alone, quantity: 400, jobs: parts(300, 100) };
  const merged = undoRecord(TABLE, "p", alone, shared)!;
  expect(untouchedSince(merged, shared)).toBe(true);
  expect(fieldsBefore(merged)).toEqual({ quantity: 300, jobs: undefined });
});

it("still takes back what was written before jobs could share a pallet", () => {
  const was = { quantity: 400, status: "STORED" };
  const is = { ...was, quantity: 380 };
  const record = undoRecord(TABLE, "p", was, is)!;
  // As it was written then, so one that waits in the book still fits.
  expect(record.digest).toBe("1xmw4iveexi");
  expect(untouchedSince(record, is)).toBe(true);
  // One that got another job since is not as that change left it.
  expect(untouchedSince(record, { ...is, jobs: parts(380, 0) })).toBe(false);
});

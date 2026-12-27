import { describe, expect, it } from "vitest";

import {
  arrivalChanges,
  arrivalFor,
  arrivedOf,
  backOf,
  jobsArrived,
  missingOf,
  type SentPallet,
} from "./arrivals";

const sent: SentPallet = {
  ...{ palletId: "p", pieces: 400 },
  jobs: [
    { jobId: "a", pieces: 300 },
    { jobId: "b", pieces: 100 },
  ],
};
const short = (pieces: number, jobs: SentPallet["jobs"], back?: string) => ({
  ...sent,
  short: { pieces, jobs, ...(back ? { back: { palletId: back } } : {}) },
});
const ten = [{ jobId: "b", pieces: 10 }];

describe("whether it is asked", () => {
  it("is the rule, unless this customer always counts", () => {
    expect(arrivalFor("off", null)).toBe("off");
    expect(arrivalFor("skip", {})).toBe("skip");
    expect(arrivalFor("must", { floor: { arrive: false } })).toBe("must");
    for (const rule of ["off", "skip", "must"] as const)
      expect(arrivalFor(rule, { floor: { arrive: true } })).toBe("must");
  });
});

describe("what a sending says of a pallet", () => {
  it("is all of it until somebody said less", () => {
    expect([arrivedOf(sent), missingOf(sent), backOf(sent)]).toEqual([
      400, 0, 0,
    ]);
  });

  it("is missing, or came back, never both", () => {
    const missing = short(10, ten);
    expect([arrivedOf(missing), missingOf(missing), backOf(missing)]).toEqual([
      390, 10, 0,
    ]);
    const back = short(10, ten, "new");
    expect([arrivedOf(back), missingOf(back), backOf(back)]).toEqual([
      390, 0, 10,
    ]);
  });

  it("names the jobs whose pieces the customer has", () => {
    expect(jobsArrived(sent, "a")).toEqual(["a", "b"]);
    expect(jobsArrived(short(100, [{ jobId: "b", pieces: 100 }]), "a")).toEqual(
      ["a"],
    );
    // Papers from before pallets were shared name no job.
    const old = { palletId: "p", pieces: 400 };
    expect(jobsArrived(old, "a")).toEqual(["a"]);
    expect(jobsArrived(old, undefined)).toEqual([]);
    expect(jobsArrived({ ...old, short: { pieces: 400 } }, "a")).toEqual([]);
  });
});

describe("what changes for the jobs", () => {
  it("is what is missing now, against what was said before", () => {
    expect(arrivalChanges([sent], [short(10, ten)])).toEqual([
      { palletId: "p", jobId: "b", left: -10, missing: 10 },
    ]);
    expect(arrivalChanges([short(10, ten)], [sent])).toEqual([
      { palletId: "p", jobId: "b", left: 10, missing: -10 },
    ]);
    expect(arrivalChanges([short(10, ten)], [short(10, ten)])).toEqual([]);
  });

  it("is nothing missing when a part came back under a new number", () => {
    expect(arrivalChanges([sent], [short(10, ten, "new")])).toEqual([
      { palletId: "p", jobId: "b", left: -10, missing: 0 },
    ]);
  });

  it("is said by the pallet itself when it came back whole", () => {
    expect(arrivalChanges([sent], [short(400, sent.jobs, "p")])).toEqual([]);
  });
});

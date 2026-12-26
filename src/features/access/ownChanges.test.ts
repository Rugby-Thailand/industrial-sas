import { describe, expect, it } from "vitest";

import { CODE } from "../../../convex/model/authorization/featureRegistry";
import {
  changedTo,
  codesLaidOver,
  difference,
  laidOver,
  type OwnChanges,
} from "./ownChanges";

const { read, update } = CODE.hrPrivate;
const PEOPLE = CODE.hrPeople.read;

describe("one's own changes over a list that others change", () => {
  it("keeps what one added and removed, and nothing else from before", () => {
    const own = changedTo(null, ["a", "b", "c"], ["a", "c", "mine"]);
    expect(laidOver(own, ["a", "b", "c"])).toEqual(["a", "c", "mine"]);
    // Somebody else removed c and added theirs.
    expect(laidOver(own, ["a", "b", "theirs"])).toEqual([
      "a",
      "theirs",
      "mine",
    ]);
    expect(difference(own.start, ["a", "b", "theirs"])).toEqual({
      added: ["theirs"],
      removed: ["c"],
    });
  });

  it("remembers where the change began while it goes on", () => {
    const first = changedTo(null, ["a"], ["a", "mine"]);
    const second = changedTo(first, ["a", "theirs"], ["theirs", "mine"]);
    expect(second).toEqual({ start: ["a"], added: ["mine"], removed: ["a"] });
  });

  it("is nothing any more when somebody else did the same", () => {
    const own = changedTo(null, ["a", "b"], ["b", "c"]);
    expect(laidOver(own, ["b", "c"])).toEqual(["b", "c"]);
  });

  it("changes nothing without a change", () => {
    expect(laidOver(null, ["a"])).toEqual(["a"]);
    expect(codesLaidOver(null, [update])).toEqual([update]);
  });

  const own = (more: Partial<OwnChanges>): OwnChanges => ({
    start: [],
    added: [],
    removed: [],
    ...more,
  });

  it("gives Read with a code that needs it when somebody else took Read away", () => {
    expect(codesLaidOver(own({ added: [update] }), [PEOPLE]).sort()).toEqual(
      [PEOPLE, update, read].sort(),
    );
  });

  it("takes what needs Read when one took Read away", () => {
    expect(
      codesLaidOver(own({ removed: [read] }), [PEOPLE, read, update]),
    ).toEqual([PEOPLE]);
  });
});

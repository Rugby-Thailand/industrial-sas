import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { on, openDesk, pallet, place, setUpPlacing } from "../testing/placing";
import { useMergedLayer } from "../desk/DeskContext";
import { PalletRow } from "./PalletRow";
import { useWords } from "./useWords";

setUpPlacing();
const one = pallet("1");
const world = { places: [place("A1")], standing: [on("A1", one)] };

describe("a pallet in a list", () => {
  function Outlined() {
    return <output>{useMergedLayer().highlight}</output>;
  }
  it("is outlined on the map while somebody points at it", () => {
    openDesk(
      <>
        <PalletRow pallet={one} />
        <Outlined />
      </>,
      world,
    );
    const row = screen.getByRole("listitem");
    const outlined = () => screen.getByRole("status").textContent;
    expect(outlined()).toBe("");
    fireEvent.pointerEnter(row);
    expect(outlined()).toBe("1");
    fireEvent.pointerLeave(row);
    expect(outlined()).toBe("");
  });
});

describe("the time of a change", () => {
  function Time({ at }: { readonly at: string }) {
    return <time>{useWords().moment(Date.parse(at))}</time>;
  }
  // The stand-in day is 10 January 2027, in the time zone of Bangkok.
  it.each([
    ["2027-01-09T17:30:00Z", "00:30"],
    ["2027-01-09T16:30:00Z", "9 Jan, 23:30"],
    ["2026-12-31T16:30:00Z", "31 Dec 2026, 23:30"],
  ])("%s is %s", (at, text) => {
    openDesk(<Time at={at} />, world);
    expect(document.querySelector("time")).toHaveTextContent(text);
  });
});

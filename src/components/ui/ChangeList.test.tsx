import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ChangeList } from "./ChangeList";

describe("ChangeList", () => {
  it("reads each change as what it was, then what it becomes", () => {
    render(
      <ChangeList
        label="Changes"
        beforeLabel="Now"
        afterLabel="After saving"
        changes={[
          { id: "address", label: "Address", before: "—", after: "88 Rama IX" },
          { id: "phone", label: "Phone", before: "02 1", after: "02 2" },
        ]}
      />,
    );
    const rows = within(
      screen.getByRole("list", { name: "Changes" }),
    ).getAllByRole("listitem");
    expect(rows.map((row) => row.textContent)).toEqual([
      "AddressNow—After saving88 Rama IX",
      "PhoneNow02 1After saving02 2",
    ]);
  });

  it("shows nothing without changes", () => {
    const { container } = render(
      <ChangeList
        label="Changes"
        beforeLabel="Now"
        afterLabel="New"
        changes={[]}
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});

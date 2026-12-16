import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { DescriptionList } from "./DescriptionList";

describe("DescriptionList", () => {
  it("keeps rows single-column on phones with tighter spacing", () => {
    const { container } = render(
      <DescriptionList
        items={[
          { id: "code", label: "Code", value: "CUS-01" },
          {
            id: "note",
            label: "Notes",
            value: "Long policy prose stays full width",
          },
        ]}
      />,
    );
    const list = container.querySelector("dl")!;
    expect(list).toHaveClass("grid-cols-1", "gap-y-2");
    expect(screen.getByText("Code")).toHaveClass("text-xs", "sm:text-sm");
  });

  it("uses a two-column phone grid in grid layout and spans fullWidth or single items", () => {
    const { container, rerender } = render(
      <DescriptionList
        layout="grid"
        items={[
          { id: "code", label: "Code", value: "CUS-01" },
          { id: "status", label: "Status", value: "Active" },
          {
            id: "address",
            label: "Address",
            value: "123 Industrial Rd, Bangkok",
            fullWidth: true,
          },
        ]}
      />,
    );
    const list = container.querySelector("dl")!;
    expect(list).toHaveClass("grid-cols-2");
    expect(screen.getByText("Address").parentElement).toHaveClass(
      "col-span-2",
      "sm:contents",
    );
    expect(screen.getByText("Code").parentElement).not.toHaveClass(
      "col-span-2",
    );

    rerender(
      <DescriptionList
        layout="grid"
        items={[{ id: "only", label: "Only", value: "Single item" }]}
      />,
    );
    expect(container.querySelector("dl")).toHaveClass("grid-cols-1");
  });

  it("keeps dense layout inline at every width without shrinking labels", () => {
    const { container } = render(
      <DescriptionList
        layout="dense"
        items={[{ id: "tax", label: "Tax ID", value: "0105561001234" }]}
      />,
    );
    const list = container.querySelector("dl")!;
    expect(list).not.toHaveClass("grid-cols-2");
    expect(screen.getByText("Tax ID")).not.toHaveClass("text-xs");
    expect(screen.getByText("Tax ID").parentElement).toHaveClass("contents");
  });
});

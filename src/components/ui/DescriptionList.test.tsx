import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { DescriptionList } from "./DescriptionList";

describe("DescriptionList", () => {
  it("stacks rows while the list is narrow, whatever the screen", () => {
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
    expect(screen.getByText("Code")).toHaveClass("text-xs", "@sm:text-sm");
    expect(list.parentElement).toHaveClass("@container");
  });

  it("uses a two-column grid while narrow in grid layout and spans fullWidth or single items", () => {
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
      "col-span-full",
      "@sm:contents",
    );
    expect(screen.getByText("Code").parentElement).not.toHaveClass(
      "col-span-full",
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

  it("puts the label over the value in columns and pairs up four facts", () => {
    const facts = ["X", "Y", "Height", "Turn"].map((label) => ({
      label,
      value: "1",
    }));
    const { container, rerender } = render(
      <DescriptionList layout="columns" items={facts} testId="facts" />,
    );
    expect(screen.getByTestId("facts")).toHaveClass("@container");
    expect(container.querySelector("dl")).toHaveClass("@max-md:grid-cols-2");
    expect(screen.getByText("X")).toHaveClass("text-xs");
    expect(screen.getByText("X").parentElement).not.toHaveClass("@sm:contents");

    rerender(<DescriptionList layout="columns" items={facts.slice(1)} />);
    expect(container.querySelector("dl")).not.toHaveClass(
      "@max-md:grid-cols-2",
    );
  });

  it("gives each fact a ruled line, its value at the end, in lines layout", () => {
    const { container } = render(
      <DescriptionList
        layout="lines"
        items={[
          { id: "code", label: "Code", value: "EMP-01" },
          { id: "site", label: "Workplace", value: "HQ" },
        ]}
      />,
    );
    const list = container.querySelector("dl")!;
    expect(list).toHaveClass("divide-y");
    expect(list).not.toHaveClass("grid");
    expect(screen.getByText("Code")).toHaveClass("shrink-0");
    expect(screen.getByText("EMP-01")).toHaveClass("ml-auto", "text-right");
  });
});

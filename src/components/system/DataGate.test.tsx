import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "@tests/fixtures/intl-render";

import { DataGate } from "./DataGate";

describe("DataGate", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("keeps authorization request ids in the denied presentation", () => {
    renderWithIntl(
      <DataGate
        outcome={{
          ok: false,
          requestId: "req_denied_42",
          denial: {
            kind: "AUTHORIZATION_DENIED",
            code: "FORBIDDEN",
            requestId: "req_denied_42",
            message: "Access denied",
          },
        }}
      >
        {() => <span>ready</span>}
      </DataGate>,
      { locale: "en" },
    );

    expect(screen.getByRole("alert")).toHaveTextContent("req_denied_42");
  });

  it("copies a denied read's opaque reference without revealing the record", async () => {
    const requestId = "0d793225-209a-438e-9fa5-a9b0615370f8";
    const writeText = vi.fn(async (_text: string) => undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    renderWithIntl(
      <DataGate
        outcome={{
          ok: false,
          requestId,
          denial: {
            kind: "AUTHORIZATION_DENIED",
            code: "FORBIDDEN",
            requestId,
            message: "Access denied",
          },
        }}
      >
        {() => <span>Hidden record</span>}
      </DataGate>,
      { locale: "en" },
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Copy support reference" }),
    );
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledExactlyOnceWith(requestId),
    );
    expect(screen.queryByText("Hidden record")).toBeNull();
  });

  it("does not render ready content while the query is unresolved", () => {
    renderWithIntl(
      <DataGate outcome={undefined}>{() => <span>ready</span>}</DataGate>,
      { locale: "en" },
    );

    expect(screen.queryByText("ready")).not.toBeInTheDocument();
    expect(screen.getByTestId("panel-LOADING")).toBeInTheDocument();
  });
});

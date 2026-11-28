import { fireEvent, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";

import { pickMessages, ROUTE_NAMESPACES } from "@/i18n/clientMessages";
import { messagesFor } from "@/i18n/messages";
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

  it.each(["en", "th"] as const)(
    "localizes denial recovery under the People route provider (%s)",
    async (locale) => {
      const catalogue = messagesFor(locale);
      const onError = vi.fn();
      const requestId = "0d793225-209a-438e-9fa5-a9b0615370f8";
      vi.stubGlobal("navigator", {
        ...navigator,
        clipboard: { writeText: vi.fn().mockRejectedValue(new Error()) },
      });
      renderWithIntl(
        <NextIntlClientProvider
          locale={locale}
          messages={pickMessages(catalogue, ROUTE_NAMESPACES["(desktop)/hr"])}
          onError={onError}
        >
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
          </DataGate>
        </NextIntlClientProvider>,
        { locale },
      );
      expect(screen.getByRole("alert")).toHaveTextContent(requestId);
      fireEvent.click(
        screen.getByRole("button", {
          name: catalogue.Panel.copySupportReference,
        }),
      );
      expect(
        await screen.findByText(catalogue.Panel.copyRequestManually),
      ).toBeVisible();
      expect(onError).not.toHaveBeenCalled();
    },
  );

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

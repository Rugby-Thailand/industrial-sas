import { fireEvent, screen, waitFor } from "@testing-library/react";
import type { ComponentProps } from "react";
import { beforeEach, expect, it, vi } from "vitest";

import {
  getTestMutation,
  registerTestMutation,
} from "@tests/fixtures/convex-mutation";
import { renderWithIntl } from "@tests/fixtures/intl-render";

const state = vi.hoisted(() => ({ save: vi.fn() }));
vi.mock("convex/react", () => ({
  useQuery: () => ({
    ok: true,
    requestId: "q",
    value: [
      {
        docType: "OVERTIME",
        prefix: "OT",
        period: "MONTH",
        digits: 4,
        version: 0,
      },
      {
        docType: "WARNING",
        prefix: "WL",
        period: "YEAR",
        digits: 3,
        version: 2,
      },
    ],
  }),
  useMutation: getTestMutation,
}));
vi.mock("@/components/providers/HrAccessProvider", () => ({
  useHrAccess: () => ({
    status: "READY",
    identityKey: "org-a:user-a",
    today: "2026-12-26",
  }),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: (props: ComponentProps<"a">) => <a {...props} />,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { hrRefs } from "@/lib/convex/hrApi";
import { DocumentNumbers } from "./DocumentNumbers";

const refused = (code: string) => ({
  ok: true,
  value: { written: false, error: { code, field: "prefix" } },
});

beforeEach(() => {
  vi.clearAllMocks();
  registerTestMutation(hrRefs.saveDocumentFormat, state.save);
  sessionStorage.clear();
  renderWithIntl(
    <NavigationGuardProvider>
      <DocumentNumbers />
    </NavigationGuardProvider>,
    { locale: "en", preserveProviders: true },
  );
});

it("shows every document's number and changes one while it is on screen", async () => {
  expect(
    screen.getAllByRole("listitem").map((item) => item.textContent),
  ).toEqual(["OTOT-202612-0001", "Warning letterWL-2026-001"]);
  fireEvent.click(screen.getByRole("button", { name: /Warning letter/ }));
  const example = await screen.findByLabelText("Example number");
  expect(example).toHaveTextContent("WL-2026-001");
  const save = screen.getByRole("button", { name: "Save" });
  expect(save).toBeDisabled();

  const prefix = screen.getByRole("textbox", { name: /Starts with/ });
  fireEvent.change(prefix, { target: { value: "wn-1" } });
  expect(prefix).toHaveValue("WN1");
  fireEvent.click(screen.getByRole("radio", { name: "Never" }));
  fireEvent.change(screen.getByRole("slider", { name: "Digits" }), {
    target: { value: "3" },
  });
  expect(example).toHaveTextContent("WN1-000001");

  state.save.mockResolvedValueOnce(refused("DOCUMENT_PREFIX_USED"));
  fireEvent.click(save);
  await waitFor(() =>
    expect(prefix).toHaveAccessibleDescription(
      /Another document type uses these letters/,
    ),
  );
  expect(state.save.mock.calls[0]![0]).toMatchObject({
    docType: "WARNING",
    prefix: "WN1",
    period: "NONE",
    digits: 6,
    expectedVersion: 2,
  });

  state.save.mockResolvedValueOnce({
    ok: true,
    value: { written: true, documentId: "d" },
  });
  fireEvent.change(prefix, { target: { value: "WN2" } });
  fireEvent.click(save);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

it("asks for the letters before it saves", async () => {
  fireEvent.click(screen.getByRole("button", { name: /Warning letter/ }));
  const prefix = await screen.findByRole("textbox", { name: /Starts with/ });
  fireEvent.change(prefix, { target: { value: "" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(prefix).toHaveFocus();
  expect(prefix).toHaveAccessibleDescription(/1 to 8 letters/);
  expect(state.save).not.toHaveBeenCalled();
});

import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { renderWithIntl } from "@tests/fixtures/intl-render";

// Inviting the ticked people, with the server and our own route played here.

const state = vi.hoisted(() => ({
  items: [] as object[],
  may: true,
}));
vi.mock("convex/react", () => ({
  useQuery: (_: unknown, args: unknown) =>
    args === "skip"
      ? undefined
      : { ok: true, requestId: "q", value: { ok: true, items: state.items } },
  useMutation: () => vi.fn(),
}));
vi.mock("@/components/providers/HrAccessProvider", () => ({
  useHrAccess: () => ({ status: "READY", permissions: [] }),
  useHrCan: () => state.may,
}));

import { InvitePeople } from "./InvitePeople";

const person = (id: string, displayName: string, over: object = {}) => ({
  id,
  code: id.toUpperCase(),
  displayName,
  state: "NONE",
  ...over,
});
let asked: { employeeId: string; email: string }[];
let answers: object[];
beforeEach(() => {
  asked = [];
  answers = [];
  state.may = true;
  state.items = [
    person("e1", "Malee"),
    person("e2", "Nok"),
    person("e3", "Wipa", { state: "SENT", email: "wipa@example.com" }),
    person("e4", "Anan", { state: "ACCOUNT" }),
    person("e5", "Tana", {
      state: "FAILED",
      email: "tana@example.com",
      problem: "INVITE_LIMIT",
    }),
  ];
  vi.stubGlobal(
    "fetch",
    vi.fn((_: string, { body }: { body: string }) => {
      asked.push(JSON.parse(body) as (typeof asked)[number]);
      return Promise.resolve({
        json: () => Promise.resolve(answers.shift() ?? { ok: true }),
      });
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

function open() {
  renderWithIntl(
    <InvitePeople employeeIds={["e1", "e2", "e3", "e4", "e5"]} />,
    { locale: "en", hrWorkflow: "employees" },
  );
  fireEvent.click(screen.getByRole("button", { name: "Invite to the app" }));
  return within(screen.getByRole("dialog"));
}
const type = (name: RegExp, value: string) =>
  fireEvent.change(screen.getByRole("textbox", { name }), {
    target: { value },
  });

it("asks an email only for who needs one, and sends to whoever has it", async () => {
  const dialog = open();
  expect(dialog.getAllByRole("textbox")).toHaveLength(3);
  expect(dialog.getByText(/wipa@example.com/)).toBeVisible();
  expect(dialog.getByText(/1 other person needs no invitation/)).toBeVisible();
  // The one that failed keeps its address and says why.
  expect(dialog.getByText(/no accounts left/)).toBeVisible();
  type(/Malee/, "malee@example.com");
  fireEvent.click(dialog.getByRole("button", { name: "Send 2 invitations" }));
  await waitFor(() => expect(asked).toHaveLength(2));
  expect(asked.map(({ employeeId, email }) => [employeeId, email])).toEqual([
    ["e1", "malee@example.com"],
    ["e5", "tana@example.com"],
  ]);
});

it("sends nothing while an address is wrong", async () => {
  const dialog = open();
  type(/Malee/, "malee@example.com");
  type(/Nok/, "nok@");
  fireEvent.click(dialog.getByRole("button", { name: "Send 3 invitations" }));
  expect(await dialog.findByText("This is not an email address")).toBeVisible();
  expect(asked).toEqual([]);
});

it("goes on past one person's problem, and stops at one that is everybody's", async () => {
  answers = [
    { ok: false, code: "INVITE_ALREADY_MEMBER" },
    { ok: false, code: "INVITE_LIMIT" },
  ];
  const dialog = open();
  type(/Malee/, "malee@example.com");
  type(/Nok/, "nok@example.com");
  fireEvent.click(dialog.getByRole("button", { name: "Send 3 invitations" }));
  expect(await dialog.findByText(/already has an account here/)).toBeVisible();
  await waitFor(() =>
    expect(dialog.getAllByText(/no accounts left/)).toHaveLength(2),
  );
  expect(asked.map(({ employeeId }) => employeeId)).toEqual(["e1", "e2"]);
});

it("is not offered without both rights", () => {
  state.may = false;
  renderWithIntl(<InvitePeople employeeIds={["e1"]} />, {
    locale: "en",
    hrWorkflow: "employees",
  });
  expect(screen.queryByRole("button")).toBeNull();
});

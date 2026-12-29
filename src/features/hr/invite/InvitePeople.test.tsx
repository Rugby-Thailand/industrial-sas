import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { getTestMutation } from "@tests/fixtures/convex-mutation";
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
  useMutation: getTestMutation,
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
let asked: { employeeId: string; email: string; replaces?: string }[];
let answers: object[];
/** What the live list says while an answer is on its way. */
let meanwhile: (employeeId: string) => void;
beforeEach(() => {
  asked = [];
  answers = [];
  meanwhile = () => undefined;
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
      const question = JSON.parse(body) as (typeof asked)[number];
      asked.push(question);
      meanwhile(question.employeeId);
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
  expect(await dialog.findByText("Not sent yet")).toBeVisible();
  expect(dialog.getAllByText(/no accounts left/)).toHaveLength(1);
  expect(asked.map(({ employeeId }) => employeeId)).toEqual(["e1", "e2"]);
});

it("never calls an unsure one invited, and lets HR go on with those after it", async () => {
  const become = (id: string, over: object) => {
    state.items = state.items.map((item) =>
      (item as { id: string }).id === id ? { ...item, ...over } : item,
    );
  };
  // The server keeps the row before Clerk is asked, and Clerk never answers.
  meanwhile = (id) =>
    become(id, {
      state: "SENDING",
      invitationId: `i-${id}`,
      email: `${id}@example.com`,
    });
  answers = [{ ok: false, code: "INVITE_UNSURE" }];
  const dialog = open();
  type(/Malee/, "e1@example.com");
  type(/Nok/, "e2@example.com");
  fireEvent.click(dialog.getByRole("button", { name: "Send 3 invitations" }));
  expect(
    await dialog.findByText("Not sure it was sent · e1@example.com"),
  ).toBeVisible();
  expect(dialog.queryByText("Invited · e1@example.com")).toBeNull();
  // Everybody after it says so, and keeps the address that was typed.
  expect(dialog.getAllByText("Not sent yet")).toHaveLength(2);
  expect(dialog.getByRole("textbox", { name: /Nok/ })).toHaveValue(
    "e2@example.com",
  );
  expect(asked).toHaveLength(1);

  meanwhile = (id) => become(id, { state: "SENT", email: `${id}@example.com` });
  fireEvent.click(dialog.getByRole("button", { name: "Send 2 invitations" }));
  await waitFor(() =>
    expect(asked.map(({ employeeId }) => employeeId)).toEqual([
      "e1",
      "e2",
      "e5",
    ]),
  );
  expect(await dialog.findByText("Invited · e5@example.com")).toBeVisible();
  expect(dialog.queryByText("Not sent yet")).toBeNull();
  fireEvent.click(dialog.getByRole("button", { name: "Send again" }));
  expect(await dialog.findByText("Invited · e1@example.com")).toBeVisible();
  // The one that may still be out is taken back first.
  expect(asked.at(-1)).toMatchObject({ employeeId: "e1", replaces: "i-e1" });
});

it("is not offered without both rights", () => {
  state.may = false;
  renderWithIntl(<InvitePeople employeeIds={["e1"]} />, {
    locale: "en",
    hrWorkflow: "employees",
  });
  expect(screen.queryByRole("button")).toBeNull();
});

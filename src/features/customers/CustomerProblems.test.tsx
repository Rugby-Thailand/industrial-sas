/** Problems: saving one by hand, from words and from a picture, and the month. */
import { registerTestMutation } from "@tests/fixtures/convex-mutation";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import {
  nativeBack,
  publishQueries,
  server,
} from "@tests/fixtures/inventory-ui";
import { chooseOption } from "@tests/fixtures/select-control";
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { getFunctionName, type FunctionReference } from "convex/server";
import { axe } from "jest-axe";
import { useSyncExternalStore } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { trackAppHistory } from "@/lib/browser/appHistory";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { NewProblemSheet, type ProblemStart } from "./ProblemForm";
import { useRecordEditor } from "./CustomerRecordSheet";
import { ProblemsScreen } from "./ProblemsScreen";

vi.mock("@/components/providers/EffectiveGrantsContext", async (original) =>
  (await import("@tests/fixtures/effective-grants")).effectiveGrantsModule(
    original,
    () => [...server.permissions],
  ),
);
vi.mock("next/navigation", () => ({
  usePathname: () => window.location.pathname,
  useSearchParams: () =>
    new URLSearchParams(
      useSyncExternalStore(
        (listener) => {
          window.addEventListener("popstate", listener);
          return () => window.removeEventListener("popstate", listener);
        },
        () => window.location.search,
        () => "",
      ),
    ),
}));

const { problems, problemAi, linking, records } = api.customers;
const PAGE = "/en/master-data/customers/problems";
const READ = "masterData.customer.read";
const EDIT = "masterData.customer.manage";

const answer = (
  query: FunctionReference<"query">,
  value: unknown | ((args: Record<string, unknown>) => unknown),
) => {
  server.answers[getFunctionName(query)] =
    typeof value === "function"
      ? (value as (args: Record<string, unknown>) => unknown)
      : () => value;
};
const live = (change: () => void) =>
  act(() => {
    change();
    publishQueries();
  });

const me = { userId: "user-a", name: "Nid", isMe: true, left: false };
const row = (id: string, extra: object = {}) => ({
  problemId: id,
  customer: { customerId: "siam", name: "Siam Steel" },
  kind: "MISSING",
  words: `Words of ${id}`,
  quantity: 200,
  receivedOn: "2026-12-30",
  photos: 1,
  status: "OPEN",
  responsible: me,
  ...extra,
});
const open = {
  problemId: "problem-1",
  customer: {
    customerId: "siam",
    code: "C-7",
    name: "Siam Steel",
    archived: false,
  },
  kind: "MISSING",
  words: "200 pieces are missing",
  quantity: 200,
  receivedOn: "2026-12-30",
  jobs: ["FO-9"],
  products: [{ productId: "lid" }],
  files: [] as string[],
  chatPhotos: [] as { messageId: string; state: string }[],
  status: "OPEN",
  responsible: me,
  version: 3,
  createdAt: 1,
  createdBy: "Nid",
};
const month = {
  problems: 3,
  pieces: 250,
  withoutPieces: 1,
  truncated: false,
  kinds: [
    { kind: "MISSING", problems: 2, pieces: 250 },
    { kind: "OTHER", problems: 1, pieces: 0 },
  ],
  customers: [
    { customerId: "siam", name: "Siam Steel", problems: 2, pieces: 200 },
    { customerId: "gone", name: null, problems: 1, pieces: 50 },
  ],
  moreCustomers: 0,
  products: [{ productId: "lid", name: "Lid", problems: 1 }],
  moreProducts: 2,
  hiddenProducts: 1,
  productsTruncated: false,
  noProduct: 1,
};

const saved = {
  ok: true,
  value: { ok: true, documentId: "problem-1", replayed: false },
};
const found = (value: object) => ({ ok: true, value: { ok: true, value } });

let stop: () => void;
let previews = 0;
beforeEach(() => {
  server.permissions = [READ, EDIT];
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    "/en/master-data/customers",
  );
  stop = trackAppHistory();
  answer(problems.list, { problems: [row("problem-1")] });
  answer(problems.get, open);
  answer(problems.people, {
    people: [
      { userId: "user-b", name: "Mali", isMe: false },
      { userId: "user-a", name: "Nid", isMe: true },
    ],
    more: false,
  });
  answer(
    linking.searchCustomerOptions,
    ({ search }: Record<string, unknown>) => ({
      items: search
        ? [{ customerId: "siam", name: "Siam Steel", code: "C-7" }]
        : Array.from({ length: 9 }, (_entry, index) => ({
            customerId: `c-${index}`,
            name: `Customer ${index}`,
            code: `C-${index}`,
          })),
      hasMore: false,
    }),
  );
  answer(records.listCustomerProductChoices, { products: [], complete: true });
  vi.stubGlobal(
    "URL",
    Object.assign(URL, {
      createObjectURL: () => `blob:${(previews += 1)}`,
      revokeObjectURL: () => {},
    }),
  );
});
afterEach(() => {
  stop();
  vi.unstubAllGlobals();
});

const show = (ui: React.ReactElement, locale: "en" | "th" = "en") =>
  renderWithIntl(<NavigationGuardProvider>{ui}</NavigationGuardProvider>, {
    locale,
    workspace: false,
  });
function openPage(query = "") {
  window.history.pushState({}, "", `${PAGE}${query}`);
  const view = show(<ProblemsScreen />);
  return { ...view, user: userEvent.setup() };
}
const press = (name: string | RegExp, inside?: HTMLElement) =>
  (inside ? within(inside) : screen).getByRole("button", { name });
const pageBack = () =>
  screen.getByRole("button", { name: "Back", hidden: true });
const here = () => window.location.pathname + window.location.search;
const closed = () =>
  waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
async function openForm() {
  const view = openPage();
  await view.user.click(press("Save a problem"));
  const sheet = await screen.findByRole("dialog", { name: "Save a problem" });
  return { ...view, sheet };
}
const words = (sheet: HTMLElement) =>
  within(sheet).getByRole("textbox", { name: /^What did the customer say/ });

/** Every upload of a photo, until `fail` says that the signal is lost. */
function uploads() {
  const put = vi.fn(async (_url: string, _init: RequestInit) => ({ ok: true }));
  vi.stubGlobal("fetch", put);
  let started = 0;
  const start = vi.fn(async (_file: unknown) => ({
    ok: true,
    value: {
      status: "pending",
      documentId: `photo-${(started += 1)}`,
      uploadUrl: "https://files.test/put",
      contentType: "image/png",
    },
  }));
  registerTestMutation(problems.startPhoto, start);
  registerTestMutation(
    problems.signPhotos,
    async ({ fileIds }: { fileIds: string[] }) => ({
      ok: true,
      value: fileIds.map((documentId) => ({
        documentId,
        url: `https://files.test/${documentId}`,
        expiresAt: 1,
      })),
    }),
  );
  return { put, start };
}
/** The three things that have to be there, as a person puts them in. */
async function fillIn(
  user: ReturnType<typeof userEvent.setup>,
  sheet: HTMLElement,
  text = "Wet boxes",
) {
  if (text) await user.type(words(sheet), text);
  await user.click(press("Bad quality", sheet));
  await user.type(within(sheet).getByRole("searchbox"), "siam");
  await user.click(
    await within(sheet).findByRole("button", { name: /Siam Steel/ }),
  );
}
/** Something the test lets happen later. */
function later<Value>() {
  let arrive: (value: Value) => void = () => {};
  const value = new Promise<Value>((resolve) => (arrive = resolve));
  return { value, arrive: (given: Value) => act(async () => arrive(given)) };
}
const refused = (code: string) => ({ ok: true, value: { ok: false, code } });
const screenshot = (name = "chat.png") =>
  new File(["picture"], name, { type: "image/png" });
const pastePicture = (file = screenshot()) =>
  fireEvent.paste(document.body, {
    clipboardData: { files: [file], getData: () => "" },
  });

describe("saving a problem", () => {
  it("needs only words, kind and customer, and says what is missing", async () => {
    const save = vi.fn(async (_args: unknown) => saved);
    registerTestMutation(problems.save, save);
    const { user, sheet } = await openForm();
    expect(press("Save", sheet)).toBeDisabled();
    expect(sheet).toHaveTextContent(
      "Still needed: what the customer said, what is wrong, the customer",
    );
    // Nine customers are too many to choose from without a search.
    expect(within(sheet).queryByRole("list", { name: /found/ })).toBeNull();

    await user.type(words(sheet), "The lids do not fit");
    await user.click(press("Bad quality", sheet));
    expect(sheet).toHaveTextContent("Still needed: the customer");
    await user.type(
      within(sheet).getByRole("searchbox", { name: "Find a customer" }),
      "siam",
    );
    await user.click(
      await within(sheet).findByRole("button", { name: /Siam Steel/ }),
    );
    expect(sheet).not.toHaveTextContent("Still needed");
    await user.click(press("Save", sheet));
    await closed();
    expect(save).toHaveBeenCalledExactlyOnceWith({
      requestId: expect.any(String),
      customerId: "siam",
      expectedVersion: 0,
      receivedOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      kind: "BAD_QUALITY",
      words: "The lids do not fit",
      jobs: [],
      productIds: [],
      files: [],
    });
    expect(here()).toBe(PAGE);
  });

  it("works for somebody who may read no warehouse, on the factory's day", async () => {
    server.organization = undefined;
    vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2026, 11, 31, 18) });
    const save = vi.fn(async (_args: unknown) => saved);
    registerTestMutation(problems.save, save);
    answer(problems.month, { ...month, problems: 7 });
    try {
      const { user } = openPage("?tab=month");
      // Already the next year there.
      expect(
        screen.getByRole("heading", { name: "January 2027" }),
      ).toBeVisible();
      expect(screen.getByLabelText("The month in numbers")).toHaveTextContent(
        /Problems.*7/,
      );
      await user.click(press("Save a problem"));
      const sheet = await screen.findByRole("dialog");
      await fillIn(user, sheet);
      await user.click(press("Save", sheet));
      await closed();
      expect(save).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ receivedOn: "2027-01-01" }),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("takes no wrong number of pieces", async () => {
    const { user, sheet } = await openForm();
    await user.type(words(sheet), "Missing");
    await user.click(press("Missing", sheet));
    await user.type(within(sheet).getByRole("searchbox"), "siam");
    await user.click(
      await within(sheet).findByRole("button", { name: /Siam Steel/ }),
    );
    const pieces = within(sheet).getByRole("textbox", { name: "Pieces" });
    await user.type(pieces, "2.5");
    expect(pieces).toHaveAccessibleDescription(/whole number/);
    expect(press("Save", sheet)).toBeDisabled();
    await user.clear(pieces);
    await user.type(pieces, "1,200");
    expect(press("Save", sheet)).toBeEnabled();
  });

  it("fills the form from pasted words, marks what is not sure, and keeps what was typed", async () => {
    let tell: (value: unknown) => void = () => {};
    const propose = vi.fn(
      (_args: unknown) => new Promise((resolve) => (tell = resolve)),
    );
    registerTestMutation(problemAi.propose, propose);
    const { user, sheet } = await openForm();
    await user.click(words(sheet));
    await user.paste("Siam: we miss 200 of FO-9");
    expect(propose).toHaveBeenCalledExactlyOnceWith({
      text: "Siam: we miss 200 of FO-9",
    });
    expect(sheet).toHaveTextContent("Reading… You can go on.");
    // The form is not locked meanwhile.
    await user.click(press("Too many", sheet));
    await act(async () =>
      tell(
        found({
          kind: { value: "MISSING", sure: true },
          quantity: { value: 200, sure: false },
          customer: { customerId: "siam", name: "Siam Steel", sure: true },
          jobs: { value: ["FO-9"], sure: true },
        }),
      ),
    );
    expect(press("Too many", sheet)).toHaveAttribute("aria-pressed", "true");
    expect(press("Missing", sheet)).toHaveAttribute("aria-pressed", "false");
    const pieces = within(sheet).getByRole("textbox", { name: "Pieces" });
    expect(pieces).toHaveValue("200");
    expect(pieces).toHaveAccessibleDescription("Please check");
    expect(sheet).toHaveTextContent("Siam Steel");
    expect(
      within(sheet).getByRole("textbox", { name: "Job number" }),
    ).toHaveValue("FO-9");
    expect(words(sheet)).toHaveValue("Siam: we miss 200 of FO-9");
    expect(press("Save", sheet)).toBeEnabled();
    // Touching the number is the check.
    await user.type(pieces, "0");
    expect(pieces).not.toHaveAccessibleDescription();
  });

  it("works by hand when AI can't read it, with nothing lost", async () => {
    registerTestMutation(problemAi.propose, async () => {
      throw new Error("offline");
    });
    const { user, sheet } = await openForm();
    await user.type(words(sheet), "We miss 200");
    await user.click(press("Fill in the rest", sheet));
    expect(
      await within(sheet).findByText(/can’t be read right now/),
    ).toBeVisible();
    expect(words(sheet)).toHaveValue("We miss 200");
    expect(press("Missing", sheet)).toBeEnabled();
  });

  it("reads a pasted screenshot and saves it with the problem", async () => {
    const { put, start } = uploads();
    const propose = vi.fn(async (_args: unknown) =>
      found({
        kind: { value: "MISSING", sure: true },
        words: { value: "ของขาด 200 ชิ้น", sure: true },
        customer: { customerId: "siam", name: "Siam Steel", sure: false },
      }),
    );
    registerTestMutation(problemAi.propose, propose);
    const save = vi.fn(async (_args: unknown) => saved);
    registerTestMutation(problems.save, save);
    const { user, sheet } = await openForm();
    pastePicture();
    expect(
      await within(sheet).findByRole("img", { name: "Photo 1" }),
    ).toBeVisible();
    await waitFor(() => expect(words(sheet)).toHaveValue("ของขาด 200 ชิ้น"));
    expect(start).toHaveBeenCalledExactlyOnceWith({
      contentType: "image/png",
      size: 7,
    });
    expect(put).toHaveBeenCalledOnce();
    expect(propose).toHaveBeenCalledExactlyOnceWith({
      photo: { url: "https://files.test/photo-1", contentType: "image/png" },
    });
    expect(sheet).toHaveTextContent("Please check");
    await user.click(press("Save", sheet));
    await closed();
    expect(save).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ files: ["photo-1"], customerId: "siam" }),
    );
  });

  it("asks nothing about a photo that was taken out, and fills in nothing of it", async () => {
    const { put } = uploads();
    const sign = vi.fn(async (_args: unknown) => ({
      ok: true,
      value: [{ documentId: "photo-1", url: "https://files.test/1" }],
    }));
    registerTestMutation(problems.signPhotos, sign);
    const propose = vi.fn(async (_args: unknown) => found({}));
    registerTestMutation(problemAi.propose, propose);
    const { user, sheet } = await openForm();
    const remove = () => user.click(press("Remove Photo 1", sheet));
    const photo = () => within(sheet).findByRole("img", { name: "Photo 1" });

    // While it is being sent.
    const sent = later<{ ok: boolean }>();
    put.mockReturnValueOnce(sent.value);
    pastePicture();
    await photo();
    await waitFor(() => expect(put).toHaveBeenCalledOnce());
    await remove();
    await sent.arrive({ ok: true });
    expect(sign).not.toHaveBeenCalled();

    // While its link is being made.
    const signed = later<Awaited<ReturnType<typeof sign>>>();
    sign.mockReturnValueOnce(signed.value);
    pastePicture();
    await photo();
    await waitFor(() => expect(sign).toHaveBeenCalledOnce());
    await remove();
    await signed.arrive({
      ok: true,
      value: [{ documentId: "photo-2", url: "https://files.test/2" }],
    });
    expect(propose).not.toHaveBeenCalled();

    // While it is being read.
    const read = later<ReturnType<typeof found>>();
    propose.mockReturnValueOnce(read.value as never);
    pastePicture();
    await photo();
    await waitFor(() => expect(propose).toHaveBeenCalledOnce());
    await remove();
    await read.arrive(
      found({
        kind: { value: "MISSING", sure: true },
        words: { value: "Of the photo that is gone", sure: true },
      }),
    );
    expect(words(sheet)).toHaveValue("");
    expect(press("Missing", sheet)).toHaveAttribute("aria-pressed", "false");
    expect(sheet).not.toHaveTextContent(/Reading|Filled in/);
  });

  it("asks nothing once nothing is missing", async () => {
    const { put } = uploads();
    const propose = vi.fn(async (_args: unknown) => found({}));
    registerTestMutation(problemAi.propose, propose);
    const { user, sheet } = await openForm();
    const first = later<{ ok: boolean }>();
    put.mockReturnValueOnce(first.value);
    pastePicture();
    await waitFor(() => expect(put).toHaveBeenCalledOnce());
    // Filled in by hand while the photo was on its way.
    await fillIn(user, sheet);
    await first.arrive({ ok: true });
    // And one that is added after that is only a photo.
    pastePicture();
    await within(sheet).findByRole("img", { name: "Photo 2" });
    expect(sheet).not.toHaveTextContent("Reading");
    await waitFor(() => expect(put).toHaveBeenCalledTimes(2));
    await act(async () => {});
    expect(propose).not.toHaveBeenCalled();
  });

  it("asks nothing after it was closed", async () => {
    const { put } = uploads();
    const sign = vi.fn(async (_args: unknown) => ({ ok: true, value: [] }));
    registerTestMutation(problems.signPhotos, sign);
    const { user } = await openForm();
    // A photo that arrives although nobody waits for it.
    const sent = later<{ ok: boolean }>();
    put.mockReturnValueOnce(sent.value);
    pastePicture();
    await waitFor(() => expect(put).toHaveBeenCalledOnce());
    await nativeBack();
    await user.click(
      await screen.findByRole("button", { name: /^(Discard|Leave)/ }),
    );
    await closed();
    await sent.arrive({ ok: true });
    expect(sign).not.toHaveBeenCalled();
  });

  it("keeps the first 2,000 characters of a long message, says so, and reads those", async () => {
    const propose = vi.fn(async (_args: unknown) => found({}));
    registerTestMutation(problemAi.propose, propose);
    const { user, sheet } = await openForm();
    const long = `${"a".repeat(1_999)}😀 and more`;
    const kept = "a".repeat(1_999);
    const note = "Only the first 2,000 characters were kept.";
    await user.click(words(sheet));
    await user.paste(long);
    expect(words(sheet)).toHaveValue(kept);
    expect(words(sheet)).toHaveAccessibleDescription(note);
    expect(propose).toHaveBeenLastCalledWith({ text: kept });
    await user.clear(words(sheet));
    expect(words(sheet)).not.toHaveAccessibleDescription();
    // Pasted beside the fields.
    act(() => words(sheet).blur());
    fireEvent.paste(document.body, {
      clipboardData: { files: [], getData: () => long },
    });
    expect(words(sheet)).toHaveValue(kept);
    expect(words(sheet)).toHaveAccessibleDescription(note);
    await waitFor(() => expect(propose).toHaveBeenCalledTimes(2));
    expect(propose).toHaveBeenLastCalledWith({ text: kept });
  });

  it("does not take a typed letter for a paste", async () => {
    const propose = vi.fn(async (_args: unknown) => found({}));
    registerTestMutation(problemAi.propose, propose);
    const { user, sheet } = await openForm();
    await user.type(words(sheet), "Same");
    // The same words over themselves change nothing.
    fireEvent.paste(words(sheet), {
      clipboardData: { files: [], getData: () => "Same" },
    });
    await user.type(words(sheet), "!");
    expect(words(sheet)).toHaveValue("Same!");
    expect(propose).not.toHaveBeenCalled();
  });

  it("keeps everything when a photo can't be sent, and Save sends it again", async () => {
    const { put } = uploads();
    registerTestMutation(problemAi.propose, async () => found({}));
    const save = vi.fn(async (_args: unknown) => saved);
    registerTestMutation(problems.save, save);
    const { user, sheet } = await openForm();
    put.mockRejectedValue(new Error("no signal"));
    await user.type(words(sheet), "Wet boxes");
    await user.click(press("Bad quality", sheet));
    await user.type(within(sheet).getByRole("searchbox"), "siam");
    await user.click(
      await within(sheet).findByRole("button", { name: /Siam Steel/ }),
    );
    await user.upload(
      within(sheet).getByLabelText("Add a photo", { selector: "input" }),
      screenshot(),
    );
    await within(sheet).findByRole("button", { name: /^Try again/ });
    await user.click(press("Save", sheet));
    expect(
      await within(sheet).findByText(/could not be uploaded/),
    ).toBeVisible();
    expect(save).not.toHaveBeenCalled();
    expect(words(sheet)).toHaveValue("Wet boxes");

    put.mockResolvedValue({ ok: true });
    await user.click(press("Save", sheet));
    await closed();
    expect(save).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ words: "Wet boxes", files: ["photo-3"] }),
    );
  });

  it("asks before Back drops words that were not saved", async () => {
    const { user, sheet } = await openForm();
    await user.type(words(sheet), "Not saved yet");
    await nativeBack();
    await user.click(
      await screen.findByRole("button", { name: "Keep editing" }),
    );
    expect(words(sheet)).toHaveValue("Not saved yet");
    await nativeBack();
    await user.click(
      await screen.findByRole("button", { name: /^(Discard|Leave)/ }),
    );
    await closed();
    expect(here()).toBe(PAGE);
  });

  it("keeps Save above the phone's keyboard", async () => {
    const viewport = Object.assign(new EventTarget(), {
      height: window.innerHeight,
      offsetTop: 0,
      scale: 1,
    });
    vi.stubGlobal("visualViewport", viewport);
    const { sheet } = await openForm();
    expect(sheet).toHaveStyle({ paddingBottom: "0px" });
    act(() => {
      viewport.height -= 300;
      viewport.dispatchEvent(new Event("resize"));
    });
    expect(sheet).toHaveStyle({ paddingBottom: "300px" });
  });

  it("opens from a shortcut once", async () => {
    openPage("?new=1");
    expect(
      await screen.findByRole("dialog", { name: "Save a problem" }),
    ).toBeVisible();
    await nativeBack();
    await closed();
    expect(here()).toBe(PAGE);
  });

  it("starts with the customer, words and photos it is given", async () => {
    uploads();
    const propose = vi.fn(async (_args: unknown) => found({}));
    registerTestMutation(problemAi.propose, propose);
    const start: ProblemStart = {
      customer: { customerId: "siam" as Id<"customers">, name: "Siam Steel" },
      words: "We miss 200",
      photos: [screenshot()],
    };
    function Opener() {
      const editor = useRecordEditor();
      return (
        <>
          <button onClick={() => editor.edit(null)}>Open</button>
          <NewProblemSheet control={editor.control} start={start} />
        </>
      );
    }
    window.history.pushState({}, "", PAGE);
    show(<Opener />);
    await userEvent.click(press("Open"));
    const sheet = await screen.findByRole("dialog");
    expect(words(sheet)).toHaveValue("We miss 200");
    expect(sheet).toHaveTextContent("Siam Steel");
    await waitFor(() => expect(propose).toHaveBeenCalledTimes(2));
    expect(propose.mock.calls.map(([args]) => args)).toEqual(
      expect.arrayContaining([
        { customerId: "siam", text: "We miss 200" },
        {
          customerId: "siam",
          photo: {
            url: "https://files.test/photo-1",
            contentType: "image/png",
          },
        },
      ]),
    );
  });
});

describe("an open problem", () => {
  async function openProblem() {
    const view = openPage();
    await view.user.click(press(/Siam Steel/));
    const sheet = await screen.findByRole("dialog", {
      name: "Missing · 200 pieces",
    });
    return { ...view, sheet };
  }

  it("is done with one of the shortcuts", async () => {
    const finish = vi.fn(async (_args: unknown) => {
      live(() => answer(problems.get, { ...open, status: "DONE", version: 4 }));
      return saved;
    });
    registerTestMutation(problems.finish, finish);
    const { user, sheet } = await openProblem();
    expect(sheet).toHaveTextContent("200 pieces are missing");
    expect(sheet).toHaveTextContent("Product in another warehouse");
    expect(press("Done", sheet)).toBeDisabled();
    await user.click(press("Sent again", sheet));
    await user.click(press("Done", sheet));
    await closed();
    expect(finish).toHaveBeenCalledExactlyOnceWith({
      requestId: expect.any(String),
      problemId: "problem-1",
      expectedVersion: 3,
      what: "SENT_AGAIN",
    });
    expect(here()).toBe(PAGE);
  });

  const finished = {
    ...open,
    status: "DONE",
    version: 4,
    done: { what: "TOOK_BACK", at: Date.UTC(2026, 11, 31, 3), by: "Mali" },
  };

  it("keeps own words when Back is pressed, and when somebody else was faster", async () => {
    const finish = vi.fn(async (_args: unknown) => refused("PROBLEM_DONE"));
    registerTestMutation(problems.finish, finish);
    const { user, sheet } = await openProblem();
    await user.type(
      within(sheet).getByRole("textbox", { name: "In your own words" }),
      "New lids come on Monday",
    );
    await nativeBack();
    await user.click(
      await screen.findByRole("button", { name: "Keep editing" }),
    );
    // Somebody else finished it: what was typed is still there.
    live(() => answer(problems.get, finished));
    const typed = () =>
      within(sheet).getByRole("textbox", { name: "In your own words" });
    expect(typed()).toHaveValue("New lids come on Monday");
    await user.click(press("Done", sheet));
    expect(finish).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        what: "OTHER",
        words: "New lids come on Monday",
      }),
    );
    expect(
      await within(sheet).findByText("Somebody already wrote what was done."),
    ).toBeVisible();
    expect(typed()).toHaveValue("New lids come on Monday");
    // Nobody has to look after it any more.
    expect(within(sheet).queryByLabelText("Who looks after it")).toBeNull();
    await user.click(press("Discard my edits and load the latest", sheet));
    expect(press("Open again", sheet)).toBeVisible();
    expect(sheet).toHaveTextContent(/Took it back.*by Mali/);
    await nativeBack();
    await closed();
    expect(here()).toBe(PAGE);
  });

  it("needs no newer version when somebody else changed it meanwhile", async () => {
    const finish = vi
      .fn(async (_args: unknown) => saved)
      .mockResolvedValueOnce(refused("VERSION_CONFLICT") as never);
    registerTestMutation(problems.finish, finish);
    const { user, sheet } = await openProblem();
    await user.click(press("Sent again", sheet));
    await user.click(press("Done", sheet));
    expect(
      await within(sheet).findByText(/Someone else changed this/),
    ).toBeVisible();
    // Everything of an open one is shown live, so nothing has to be loaded.
    expect(
      within(sheet).queryByRole("button", { name: /load the latest/ }),
    ).toBeNull();
    live(() => answer(problems.get, { ...open, version: 4 }));
    await user.click(press("Done", sheet));
    await closed();
    expect(finish).toHaveBeenLastCalledWith(
      expect.objectContaining({ expectedVersion: 4, what: "SENT_AGAIN" }),
    );
  });

  it("is passed on by choosing a name", async () => {
    const passOn = vi.fn(async (_args: unknown) => saved);
    registerTestMutation(problems.passOn, passOn);
    const { sheet } = await openProblem();
    expect(
      within(sheet).getByLabelText("Who looks after it"),
    ).toHaveTextContent("Nid (you)");
    chooseOption("Who looks after it", "Mali");
    await waitFor(() =>
      expect(passOn).toHaveBeenCalledExactlyOnceWith({
        requestId: expect.any(String),
        problemId: "problem-1",
        expectedVersion: 3,
        userId: "user-b",
      }),
    );
  });

  it("asks for somebody else when the person can't look after it any more", async () => {
    answer(problems.list, {
      problems: [
        row("problem-1", { responsible: { ...me, isMe: false, left: true } }),
      ],
    });
    answer(problems.get, {
      ...open,
      responsible: { ...me, isMe: false, left: true },
    });
    const { user } = openPage();
    const listed = press(/Siam Steel/);
    expect(listed).toHaveTextContent("Nobody");
    await user.click(listed);
    const sheet = await screen.findByRole("dialog");
    expect(sheet).toHaveTextContent(/can’t any more\. Choose somebody else/);
    expect(
      within(sheet).getByLabelText("Who looks after it"),
    ).toHaveTextContent("Choose a person");
  });

  it("is corrected in a step that Back leaves", async () => {
    const save = vi.fn(async (_args: unknown) => saved);
    registerTestMutation(problems.save, save);
    const { user, sheet } = await openProblem();
    await user.click(press("Edit", sheet));
    expect(words(sheet)).toHaveValue("200 pieces are missing");
    expect(press("Save", sheet)).toBeDisabled();
    await nativeBack();
    await waitFor(() => expect(press("Edit", sheet)).toBeVisible());

    await user.click(press("Edit", sheet));
    await user.type(words(sheet), " again");
    await user.click(press("Save", sheet));
    await waitFor(() => expect(press("Edit", sheet)).toBeVisible());
    expect(save).toHaveBeenCalledExactlyOnceWith({
      requestId: expect.any(String),
      problemId: "problem-1",
      customerId: "siam",
      expectedVersion: 3,
      receivedOn: "2026-12-30",
      kind: "MISSING",
      words: "200 pieces are missing again",
      quantity: 200,
      jobs: ["FO-9"],
      productIds: ["lid"],
      files: [],
    });
    await nativeBack();
    await closed();
    expect(here()).toBe(PAGE);
  });

  it.each([
    ["Cancel", (sheet: HTMLElement) => userEvent.click(press("Cancel", sheet))],
    // Under the panel, as on a wide screen.
    ["the page's Back", async () => void fireEvent.click(pageBack())],
    ["the browser's Back", () => nativeBack()],
    ["Close", (sheet: HTMLElement) => userEvent.click(press("Close", sheet))],
  ] as const)(
    "asks before %s drops a correction that was not saved",
    async (way, leave) => {
      uploads();
      const { user, sheet } = await openProblem();
      await user.click(press("Edit", sheet));
      // Words, and then only a photo.
      const changes = [
        async () => {
          await user.type(words(sheet), " again");
          return () =>
            expect(words(sheet)).toHaveValue("200 pieces are missing again");
        },
        async () => {
          await user.clear(words(sheet));
          await user.type(words(sheet), "200 pieces are missing");
          pastePicture();
          await within(sheet).findByRole("img", { name: "Photo 1" });
          return () =>
            expect(
              within(sheet).getByRole("img", { name: "Photo 1" }),
            ).toBeVisible();
        },
      ];
      for (const change of changes) {
        const isKept = await change();
        await leave(sheet);
        await user.click(
          await screen.findByRole("button", { name: "Keep editing" }),
        );
        isKept();
      }
      await leave(sheet);
      await user.click(
        await screen.findByRole("button", { name: /^(Discard|Leave)/ }),
      );
      if (way === "Close") {
        await closed();
        await waitFor(() => expect(here()).toBe(PAGE));
        return;
      }
      // One step back: the problem as it was.
      await waitFor(() => expect(press("Edit", sheet)).toBeVisible());
      expect(sheet).toHaveTextContent("200 pieces are missing");
      await nativeBack();
      await closed();
      expect(here()).toBe(PAGE);
    },
  );

  it("keeps a correction when somebody finishes the problem meanwhile", async () => {
    const save = vi.fn(async (_args: unknown) => refused("PROBLEM_DONE"));
    registerTestMutation(problems.save, save);
    const { user, sheet } = await openProblem();
    await user.click(press("Edit", sheet));
    await user.type(words(sheet), " again");
    live(() => answer(problems.get, finished));
    expect(words(sheet)).toHaveValue("200 pieces are missing again");
    await user.click(press("Save", sheet));
    expect(
      await within(sheet).findByText("Somebody already wrote what was done."),
    ).toBeVisible();
    expect(words(sheet)).toHaveValue("200 pieces are missing again");
    expect(save).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ expectedVersion: 3 }),
    );
    await user.click(press("Discard my edits and load the latest", sheet));
    await waitFor(() => expect(press("Open again", sheet)).toBeVisible());
    expect(sheet).toHaveTextContent(/Took it back.*by Mali/);
    await nativeBack();
    await closed();
    expect(here()).toBe(PAGE);
  });

  it("says what was done, and can be opened again", async () => {
    const done = {
      what: "TOOK_BACK",
      words: "All 200",
      at: Date.UTC(2026, 11, 31, 3),
      by: "Mali",
    };
    answer(problems.get, { ...open, status: "DONE", done });
    const reopen = vi.fn(async (_args: unknown) => {
      live(() => answer(problems.get, { ...open, done, version: 5 }));
      return saved;
    });
    registerTestMutation(problems.reopen, reopen);
    const { user, sheet } = await openProblem();
    expect(sheet).toHaveTextContent(
      /Took it back.*All 200 · Dec 31, 2026 · by Mali/,
    );
    expect(within(sheet).queryByRole("button", { name: "Done" })).toBeNull();
    await user.click(press("Open again", sheet));
    expect(
      await within(sheet).findByText("Done before: Took it back"),
    ).toBeVisible();
    expect(press("Done", sheet)).toBeVisible();
  });

  it("is only read without the right to change customers", async () => {
    server.permissions = [READ];
    openPage("?new=1");
    expect(screen.queryByRole("button", { name: "Save a problem" })).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    // No hidden step that Back would have to leave first.
    expect(here()).toBe(`${PAGE}?new=1`);
    await userEvent.click(press(/Siam Steel/));
    const sheet = await screen.findByRole("dialog");
    expect(sheet).toHaveTextContent("Who looks after it You");
    expect(
      within(sheet)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Close"]);
  });
});

describe("the photos of a chat", () => {
  const SIGNED = {
    ok: true,
    value: [
      {
        messageId: "message-1",
        url: "https://files.test/message-1",
        expiresAt: 1,
      },
    ],
  };
  const fromChat = {
    ...open,
    files: ["photo-1"],
    chatPhotos: [
      { messageId: "message-1", state: "READY" },
      { messageId: "message-2", state: "DELETED" },
      { messageId: "message-3", state: "GONE" },
    ],
  };
  const sign = vi.fn(async (_args: object) => SIGNED);
  beforeEach(() => {
    uploads();
    sign.mockClear();
    registerTestMutation(problems.signChatPhotos, sign);
    answer(problems.get, { ...fromChat, chatId: "chat-1" });
  });
  async function openSheet() {
    const view = openPage();
    await view.user.click(press(/Words of problem-1/));
    return { ...view, sheet: await screen.findByRole("dialog") };
  }
  const photosIn = (sheet: HTMLElement) =>
    within(sheet).getByRole("list", { name: "Photos" });

  it("are among the others, and say what became of them in the chat", async () => {
    const { sheet } = await openSheet();
    await waitFor(() =>
      expect(
        within(photosIn(sheet))
          .getAllByRole("link")
          .map((link) => link.getAttribute("href")),
      ).toEqual(["https://files.test/message-1", "https://files.test/photo-1"]),
    );
    expect(sign).toHaveBeenCalledWith({ problemId: "problem-1" });
    expect(photosIn(sheet)).toHaveTextContent("Deleted by the sender");
    expect(within(sheet).getByRole("img", { name: "Photo 4" })).toBeVisible();
    expect(
      within(sheet).getByRole("link", { name: "Open the chat" }),
    ).toHaveAttribute(
      "href",
      expect.stringContaining("/master-data/customers/line?chat=chat-1"),
    );
  });

  it("are there without the chat for somebody who may not read chats", async () => {
    answer(problems.get, fromChat);
    const { sheet } = await openSheet();
    expect(
      await within(sheet).findByRole("img", { name: "Photo 1" }),
    ).toBeVisible();
    expect(
      within(sheet).queryByRole("link", { name: "Open the chat" }),
    ).toBeNull();
  });

  it("stay with the problem when it is corrected", async () => {
    const { user, sheet } = await openSheet();
    await user.click(press("Edit", sheet));
    await within(sheet).findByRole("img", { name: "Photo 1" });
    expect(
      within(sheet)
        .getAllByRole("button", { name: /^Remove Photo/ })
        .map((button) => button.getAttribute("aria-label")),
    ).toEqual(["Remove Photo 4"]);
    const save = vi.fn(async (_args: object) => saved);
    registerTestMutation(problems.save, save);
    await user.type(words(sheet), " now");
    await user.click(press("Save", sheet));
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    expect(save.mock.calls[0]![0]).toMatchObject({ files: ["photo-1"] });
    expect(save.mock.calls[0]![0]).not.toHaveProperty("messageIds");
  });
});

describe("the lists and the month", () => {
  it("shows the open ones, mine, and those that are done", async () => {
    answer(problems.list, ({ view }: Record<string, unknown>) =>
      view === "MINE"
        ? { problems: [] }
        : view === "DONE"
          ? {
              problems: [
                row("problem-2", {
                  status: "DONE",
                  done: { what: "MONEY_BACK", at: 1 },
                }),
              ],
            }
          : { problems: [row("problem-1")], cursor: "next" },
    );
    const { user } = openPage();
    expect(press(/Siam Steel/)).toHaveTextContent(
      /Missing · 200 pieces · Dec 30, 2026 · 1 photo.*Words of problem-1/,
    );
    await user.click(press("Show more"));
    expect(server.calls).toContainEqual({
      name: getFunctionName(problems.list),
      args: { view: "OPEN", cursor: "next" },
    });
    await user.click(screen.getByRole("radio", { name: "Mine" }));
    expect(screen.getByText("Nothing waits for you")).toBeVisible();
    expect(here()).toBe(`${PAGE}?mine=1`);
    await user.click(screen.getByRole("tab", { name: "Done" }));
    expect(press(/Siam Steel/)).toHaveTextContent("Gave money back");
    expect(here()).toBe(`${PAGE}?tab=done`);
  });

  it("gives the month in words and numbers, and every bar opens its problems", async () => {
    answer(problems.month, month);
    answer(problems.listOfMonth, { problems: [row("problem-1")], total: 1 });
    const { user } = openPage("?tab=month&month=2026-11");
    expect(
      screen.getByRole("heading", { name: "November 2026" }),
    ).toBeVisible();
    expect(screen.getByLabelText("The month in numbers")).toHaveTextContent(
      /Problems.*3.*Pieces.*250/,
    );
    expect(screen.getByText("1 problem says no number")).toBeVisible();
    const products = screen.getByRole("list", { name: "Products" });
    expect(
      within(products)
        .getAllByRole("button")
        .map((bar) => bar.textContent),
    ).toEqual([
      "Lid1 problem",
      "Products in another warehouse1 problem",
      "No product given1 problem",
    ]);
    expect(screen.getByText("And 2 more products")).toBeVisible();
    await user.click(
      press(/^Missing/, screen.getByRole("list", { name: "What was wrong" })),
    );
    expect(
      await screen.findByRole("region", { name: "Missing" }),
    ).toHaveTextContent("Words of problem-1");
    expect(server.calls).toContainEqual({
      name: getFunctionName(problems.listOfMonth),
      args: {
        month: "2026-11",
        behind: { of: "KIND", kind: "MISSING" },
        take: 50,
      },
    });
    await nativeBack();
    await waitFor(() =>
      expect(screen.getByRole("list", { name: "Customers" })).toBeVisible(),
    );
    await user.click(press("Month before"));
    expect(screen.getByRole("heading", { name: "October 2026" })).toBeVisible();
    expect(here()).toBe(`${PAGE}?tab=month&month=2026-10`);
  });

  it("says “more than” beside every number when it could not count them all", async () => {
    answer(problems.month, {
      ...month,
      problems: 1000,
      truncated: true,
      moreCustomers: 1,
    });
    answer(problems.listOfMonth, {
      problems: [row("problem-1")],
      total: 1,
      ofFirst: 1000,
    });
    const { user } = openPage("?tab=month");
    expect(
      screen.getByText(/^There were more than 1,000 problems\./),
    ).toBeVisible();
    expect(screen.getByLabelText("The month in numbers")).toHaveTextContent(
      /Problems.*1,000\+.*250\+/,
    );
    const bars = screen
      .getAllByRole("listitem")
      .filter((item) => within(item).queryByRole("button"))
      .map((bar) => bar.textContent);
    expect(bars).toEqual([
      "Missing2+ problems · 250+ pieces",
      // More than one, as nobody knows.
      "Something else1+ problems",
      "Siam Steel2+ problems · 200+ pieces",
      "Name not known1+ problems · 50+ pieces",
      "Lid1+ problems",
      "Products in another warehouse1+ problems",
      "No product given1+ problems",
    ]);
    for (const text of [
      "1+ problems say no number",
      "And 1+ more customers",
      "And 2+ more products",
    ])
      expect(screen.getByText(text)).toBeVisible();

    await user.click(press(/^Missing/));
    expect(
      await screen.findByText(
        "Only from the first 1,000 problems of the month.",
      ),
    ).toBeVisible();
  });

  it("says that there may be more products when not all were looked up", () => {
    answer(problems.month, { ...month, productsTruncated: true });
    openPage("?tab=month");
    expect(screen.getByText("And 2+ more products")).toBeVisible();
    const products = screen.getByRole("list", { name: "Products" });
    expect(products).toHaveTextContent(
      "Products in another warehouse1+ problemsNo product given1 problem",
    );
    live(() =>
      answer(problems.month, {
        ...month,
        moreProducts: 0,
        productsTruncated: true,
      }),
    );
    expect(screen.getByText("There may be more products.")).toBeVisible();
  });

  it("does not call the last ones of a part the last ones of the month", async () => {
    answer(problems.month, month);
    const behind = (more: object = {}) =>
      answer(problems.listOfMonth, {
        problems: [row("problem-1"), row("problem-2")],
        total: 600,
        ...more,
      });
    behind();
    const { user } = openPage("?tab=month");
    await user.click(press(/^Missing/));
    for (let more = 0; more < 3; more += 1)
      await user.click(
        await screen.findByRole("button", { name: "Show more" }),
      );
    expect(screen.getByText("Only the last 2 are shown.")).toBeVisible();
    live(() => behind({ ofFirst: 1_000 }));
    expect(screen.queryByText(/the last/)).toBeNull();
    expect(screen.getByText("Only 2 of them are shown.")).toBeVisible();
    expect(
      screen.getByText("Only from the first 1,000 problems of the month."),
    ).toBeVisible();
  });

  it.each(["en", "th"] as const)("is accessible in %s", async (locale) => {
    answer(problems.month, month);
    window.history.pushState({}, "", `${PAGE}?tab=month`);
    const { container, unmount } = show(<ProblemsScreen />, locale);
    expect(await axe(container)).toHaveNoViolations();
    unmount();
    window.history.pushState({}, "", `${PAGE}?new=1`);
    show(<ProblemsScreen />, locale);
    const sheet = await screen.findByRole("dialog");
    expect(await axe(sheet)).toHaveNoViolations();
  });
});

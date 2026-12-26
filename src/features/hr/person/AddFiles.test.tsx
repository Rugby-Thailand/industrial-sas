import {
  pay,
  ready,
  refusedWith,
  renderPay,
  signInWith,
  written,
} from "@tests/fixtures/pay-screen";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { registerTestMutation } from "@tests/fixtures/convex-mutation";

import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { hrRefs } from "@/lib/convex/hrApi";
import { HR_CODES } from "@/lib/navigation";

import { PersonFiles } from "./PersonFiles";
import { PersonWarnings } from "./PersonWarnings";

// Adding files to a document and to a letter, with the bucket mocked. What the
// server refuses is covered in tests/integration/hr-person-files.integration.test.ts.

const upload = vi.hoisted(() => vi.fn());
vi.mock("@/lib/uploadSignedFile", () => ({ uploadSignedFile: upload }));

const DOCUMENT = {
  id: "f1",
  type: "MEDICAL",
  title: "Health check",
  attachments: [{ id: "a1", fileName: "2025.pdf", contentType: "", size: 1 }],
  visibleToEmployee: false,
  version: 3,
};
const begin = vi.fn();
const saved = vi.fn();
const issued = vi.fn();
let made = 0;
beforeEach(() => {
  signInWith(HR_CODES.privateRead, HR_CODES.privateManage, HR_CODES.warnings);
  made = 0;
  upload.mockReset().mockResolvedValue(undefined);
  begin
    .mockReset()
    .mockImplementation(async () =>
      written({ attachmentId: `n${(made += 1)}`, uploadUrl: "https://x.test" }),
    );
  saved.mockReset().mockImplementation(async () => written({}));
  issued.mockReset().mockImplementation(async () => written({}));
  registerTestMutation(hrRefs.beginUpload, begin);
  registerTestMutation(hrRefs.saveEmployeeDocument, saved);
  registerTestMutation(hrRefs.issueWarning, issued);
  const answers: Record<string, unknown> = {
    [getFunctionName(hrRefs.employeeDocuments)]: { items: [DOCUMENT] },
    [getFunctionName(hrRefs.warnings)]: { items: [], nextCursor: null },
  };
  pay.query.mockImplementation((name) => ({
    ...ready(answers[name] as object),
    requestId: "q",
  }));
});

const pdf = (name: string, more: { type?: string; size?: number } = {}) => {
  const file = new File(["x"], name, { type: more.type ?? "application/pdf" });
  if (more.size !== undefined)
    Object.defineProperty(file, "size", { value: more.size });
  return file;
};
async function form(kind: "document" | "new document" | "letter") {
  renderPay(
    <NavigationGuardProvider>
      {kind === "letter" ? (
        <PersonWarnings employeeId="e7" name="Somsak" />
      ) : (
        <PersonFiles employeeId="e7" />
      )}
    </NavigationGuardProvider>,
  );
  fireEvent.click(
    screen.getByRole("button", {
      name:
        kind === "letter"
          ? "Issue a warning"
          : kind === "document"
            ? /Health check/
            : "Add a document",
    }),
  );
  const dialog = await screen.findByRole("dialog");
  const inside = within(dialog);
  return {
    ...inside,
    choose: (...files: File[]) =>
      fireEvent.change(
        dialog.querySelector<HTMLInputElement>('input[type="file"]')!,
        { target: { files } },
      ),
    press: (name: string) =>
      fireEvent.click(inside.getByRole("button", { name })),
    sent: () =>
      waitFor(() =>
        expect(inside.queryByRole("status", { name: "Sending" })).toBeNull(),
      ),
  };
}
const gone = () =>
  waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

it("adds files to a new document, for documents only", async () => {
  const dialog = await form("new document");
  dialog.choose(pdf("front.pdf"), pdf("back.png", { type: "image/png" }));
  expect(dialog.getAllByRole("status", { name: "Sending" })).toHaveLength(2);
  expect(dialog.getByRole("button", { name: "Save" })).toBeDisabled();
  await dialog.sent();
  expect(begin.mock.calls).toEqual([
    [
      {
        fileName: "front.pdf",
        contentType: "application/pdf",
        size: 1,
        purpose: "EMPLOYEE_DOCUMENT",
      },
    ],
    [expect.objectContaining({ fileName: "back.png" })],
  ]);
  dialog.press("Remove front.pdf");
  dialog.press("Save");
  await gone();
  expect(saved.mock.calls[0]![0]).toMatchObject({
    expectedVersion: 0,
    attachmentIds: ["n2"],
  });
});

it("keeps the files a document has, and adds to them", async () => {
  const dialog = await form("document");
  dialog.choose(pdf("2026.pdf"));
  await dialog.sent();
  expect(dialog.getByRole("button", { name: "Open 2025.pdf" })).toBeEnabled();
  expect(dialog.queryByRole("button", { name: "Remove 2025.pdf" })).toBeNull();
  dialog.press("Save");
  await gone();
  expect(saved.mock.calls[0]![0]).toMatchObject({
    documentId: "f1",
    attachmentIds: ["a1", "n1"],
  });
});

it("adds evidence to a new letter", async () => {
  const dialog = await form("letter");
  dialog.choose(pdf("photo.jpg", { type: "image/jpeg" }));
  await dialog.sent();
  expect(begin.mock.calls[0]![0]).toMatchObject({ purpose: "WARNING" });
  for (const [label, value] of [
    [/^Subject/, "Late"],
    [/^What happened/, "Three days"],
  ] as const)
    fireEvent.change(dialog.getByLabelText(label), { target: { value } });
  dialog.press("Issue");
  await gone();
  expect(issued.mock.calls[0]![0]).toMatchObject({ attachmentIds: ["n1"] });
});

describe.each(["document", "letter"] as const)("a file for a %s", (kind) => {
  it.each([
    [
      "of the wrong type",
      pdf("notes.txt", { type: "text/plain" }),
      "Only JPG, PNG and PDF files can be attached",
    ],
    [
      "that is too large",
      pdf("scan.pdf", { size: 10 * 1024 * 1024 + 1 }),
      "A file can be at most 10 MB",
    ],
  ])("%s is not sent", async (_what, file, words) => {
    const dialog = await form(kind);
    dialog.choose(file);
    expect(dialog.getByRole("alert")).toHaveTextContent(words);
    expect(begin).not.toHaveBeenCalled();
    // It is not on the form, so it holds nothing up.
    expect(
      dialog.getByRole("button", {
        name: kind === "letter" ? "Issue" : "Save",
      }),
    ).toBeEnabled();
  });

  it("says when file storage is not set up", async () => {
    begin.mockResolvedValue(refusedWith("ATTACHMENT_STORAGE_UNAVAILABLE"));
    const dialog = await form(kind);
    dialog.choose(pdf("scan.pdf"));
    expect(await dialog.findByRole("alert")).toHaveTextContent(
      "File storage is not set up",
    );
    expect(dialog.queryByText("scan.pdf")).toBeNull();
    expect(upload).not.toHaveBeenCalled();
  });

  it("that did not arrive can be sent again or removed, and is never left out in silence", async () => {
    upload.mockRejectedValue(new Error("offline"));
    const dialog = await form(kind);
    const save = () =>
      dialog.getByRole("button", {
        name: kind === "letter" ? "Issue" : "Save",
      });
    dialog.choose(pdf("one.pdf"), pdf("two.pdf"));
    expect(await dialog.findByRole("alert")).toHaveTextContent(
      "A file did not arrive",
    );
    await dialog.sent();
    expect(save()).toBeDisabled();
    upload.mockResolvedValue(undefined);
    dialog.press("Send one.pdf again");
    await dialog.sent();
    expect(save()).toBeDisabled();
    dialog.press("Remove two.pdf");
    expect(dialog.queryByRole("alert")).toBeNull();
    expect(dialog.getByText("one.pdf")).toBeVisible();
    expect(save()).toBeEnabled();
  });

  it("can be stopped on its way", async () => {
    let signal: AbortSignal | undefined;
    upload.mockImplementation((_target, _file, given: AbortSignal) => {
      signal = given;
      return new Promise(() => {});
    });
    const dialog = await form(kind);
    dialog.choose(pdf("slow.pdf"));
    await waitFor(() => expect(signal).toBeDefined());
    dialog.press("Remove slow.pdf");
    expect(signal!.aborted).toBe(true);
    expect(dialog.queryByText("slow.pdf")).toBeNull();
    // The next one does not wait for it.
    upload.mockResolvedValue(undefined);
    dialog.choose(pdf("next.pdf"));
    await dialog.sent();
    expect(dialog.getByText("next.pdf")).toBeVisible();
  });
});

it("counts the files a document has towards the limit", async () => {
  const dialog = await form("document");
  dialog.choose(...Array.from({ length: 10 }, (_, at) => pdf(`${at}.pdf`)));
  expect(dialog.getByRole("alert")).toHaveTextContent(
    "At most 10 files can be attached",
  );
  expect(begin).not.toHaveBeenCalled();
});

it("asks before an added file is thrown away", async () => {
  const dialog = await form("document");
  dialog.choose(pdf("2026.pdf"));
  await dialog.sent();
  dialog.press("Cancel");
  expect(
    await screen.findByRole("dialog", { name: "Discard changes?" }),
  ).toBeVisible();
  expect(saved).not.toHaveBeenCalled();
});

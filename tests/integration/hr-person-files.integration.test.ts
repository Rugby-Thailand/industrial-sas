/**
 * Files on somebody's documents and warnings: who may add one, whose upload
 * counts, and who may open a medical one afterwards.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import * as attachments from "../../convex/hr/attachments";
import * as employeeDocuments from "../../convex/hr/employeeDocuments";
import * as warnings from "../../convex/hr/warnings";
import {
  HR_USER,
  hrRequestId,
  hrWorld,
  ready,
  saved,
} from "../fixtures/hr-backend";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.UTC(2026, 11, 26, 3));
  vi.stubEnv("R2_BUCKET", "files-test");
  vi.stubEnv("R2_ENDPOINT", "https://account.r2.test");
  vi.stubEnv("R2_ACCESS_KEY_ID", "test-access-key");
  vi.stubEnv("R2_SECRET_ACCESS_KEY", "test-secret-key");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

type Purpose = "REQUEST" | "EMPLOYEE_DOCUMENT" | "WARNING";

async function fixture() {
  const hr = await hrWorld({
    "hr/attachments": attachments,
    "hr/employeeDocuments": employeeDocuments,
    "hr/warnings": warnings,
  });
  const officer = await hr.member("officer", "HR_OFFICER");
  const payroll = await hr.member("payroll", "PAYROLL_OFFICER");
  const lead = await hr.member("lead", "HR_SUPERVISOR");
  const person = await hr.member("person");
  const employeeId = await hr.employee("YK-1004", {
    userId: person.userId,
    supervisorUserId: lead.userId,
  });
  const begin = (subject: string, purpose: Purpose) =>
    hr.call(subject, attachments.beginUpload, {
      fileName: "paper.pdf",
      contentType: "application/pdf",
      size: 10,
      purpose,
    });
  const upload = async (subject: string, purpose: Purpose) =>
    saved(await begin(subject, purpose)).attachmentId as Id<"hrAttachments">;
  const document = (
    subject: string,
    attachmentIds: Id<"hrAttachments">[],
    fields: object = {},
  ) =>
    hr.call(subject, employeeDocuments.save, {
      requestId: hrRequestId(),
      employeeId,
      expectedVersion: 0,
      type: "MEDICAL",
      title: "Medical",
      attachmentIds,
      visibleToEmployee: false,
      ...fields,
    });
  const letter = (subject: string, attachmentIds: Id<"hrAttachments">[]) =>
    hr.call(subject, warnings.issue, {
      requestId: hrRequestId(),
      employeeId,
      level: "VERBAL",
      incidentDate: "2026-12-24",
      subject: "Late",
      details: "Late on Thursday.",
      attachmentIds,
    });
  return {
    ...hr,
    officer,
    payroll,
    lead,
    person,
    employeeId,
    begin,
    upload,
    document,
    letter,
  };
}
const REFUSED = {
  written: false,
  error: { code: "ATTACHMENT_INVALID", field: "attachmentIds" },
};

it("takes a file only from somebody who may write the record it is for", async () => {
  const f = await fixture();
  const may = async (purpose: Purpose) => {
    const members = {
      HR_USER,
      officer: f.officer.subject,
      payroll: f.payroll.subject,
      lead: f.lead.subject,
      person: f.person.subject,
    };
    const able: string[] = [];
    for (const [name, subject] of Object.entries(members)) {
      const answer = await f.begin(subject, purpose);
      if (answer.written === true) able.push(name);
      else
        expect(answer).toEqual({
          written: false,
          error: { code: "ATTACHMENT_DENIED", field: "purpose" },
        });
    }
    return able;
  };
  expect(await may("EMPLOYEE_DOCUMENT")).toEqual(["HR_USER", "officer"]);
  expect(await may("WARNING")).toEqual(["HR_USER"]);
  expect(await may("REQUEST")).toHaveLength(5);
  // A refused one leaves nothing behind.
  expect(
    await f.world.t.run((ctx) => ctx.db.query("hrAttachments").collect()),
  ).toHaveLength(2 + 1 + 5);
});

it("refuses an upload of somebody else's, of another purpose, or of another record", async () => {
  const f = await fixture();
  const { subject } = f.officer;
  const others = await f.upload(HR_USER, "EMPLOYEE_DOCUMENT");
  const request = await f.upload(subject, "REQUEST");
  expect(await f.document(subject, [others])).toMatchObject(REFUSED);
  expect(await f.document(subject, [request])).toMatchObject(REFUSED);

  const own = await f.upload(subject, "EMPLOYEE_DOCUMENT");
  saved(await f.document(subject, [own]));
  expect(await f.document(subject, [own])).toMatchObject(REFUSED);

  expect(await f.letter(HR_USER, [others])).toMatchObject(REFUSED);
  const evidence = await f.upload(HR_USER, "WARNING");
  const { documentId } = saved(await f.letter(HR_USER, [evidence]));
  expect(await f.letter(HR_USER, [evidence])).toMatchObject(REFUSED);
  expect(
    ready(
      await f.call(HR_USER, warnings.detail, {
        warningId: documentId as Id<"hrWarningLetters">,
      }),
    ).attachments,
  ).toMatchObject([{ id: evidence, fileName: "paper.pdf" }]);
});

it("adds a file to a saved document beside the ones it had, whoever sent those", async () => {
  const f = await fixture();
  const first = await f.upload(HR_USER, "EMPLOYEE_DOCUMENT");
  const { documentId } = saved(await f.document(HR_USER, [first]));
  const second = await f.upload(f.officer.subject, "EMPLOYEE_DOCUMENT");
  saved(
    await f.document(f.officer.subject, [first, second], {
      documentId,
      expectedVersion: 1,
    }),
  );
  const { items } = ready(
    await f.call(f.officer.subject, employeeDocuments.list, {
      employeeId: f.employeeId,
    }),
  );
  expect(items[0]?.attachments).toMatchObject([{ id: first }, { id: second }]);
});

it("opens a medical file only for who may read private details", async () => {
  const f = await fixture();
  const attachmentId = await f.upload(HR_USER, "EMPLOYEE_DOCUMENT");
  const saveIt = await f.document(HR_USER, [attachmentId]);
  const documentId = saved(saveIt).documentId as Id<"hrEmployeeDocuments">;
  const open = (subject: string) =>
    f.call(subject, employeeDocuments.openFile, {
      requestId: hrRequestId(),
      documentId,
      attachmentId,
    });
  for (const reader of [HR_USER, f.officer.subject, f.payroll.subject])
    expect(saved(await open(reader))).toMatchObject({ fileName: "paper.pdf" });
  for (const other of [f.lead.subject, f.person.subject])
    await expect(open(other)).rejects.toThrow("DENIED");
  // Their own one opens for them once HR shares it, and for nobody else.
  const openOwn = (subject: string) =>
    f.call(subject, employeeDocuments.openOwnFile, {
      documentId,
      attachmentId,
    });
  expect(await openOwn(f.person.subject)).toMatchObject({
    error: { code: "NOT_FOUND" },
  });
  saved(
    await f.document(HR_USER, [attachmentId], {
      documentId,
      expectedVersion: 1,
      visibleToEmployee: true,
    }),
  );
  expect(saved(await openOwn(f.person.subject))).toMatchObject({
    fileName: "paper.pdf",
  });
  expect(await openOwn(f.lead.subject)).toMatchObject({
    error: { code: "NOT_FOUND" },
  });
});

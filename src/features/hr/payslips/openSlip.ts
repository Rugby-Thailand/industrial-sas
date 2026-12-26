import type { RefValue } from "@/lib/convex/clientRef";
import { hrRefs } from "@/lib/convex/hrApi";
import { payrollRefs } from "@/lib/convex/payrollApi";

import type { PayLine } from "../payroll/payRun";
import { PayslipAccessError, requirePayslipOutcome } from "../payslipClient";
import type { FreshClient, Shown } from "../useFreshAccess";
import type { Slip } from "./slip";

/** The amounts of one payslip. A file holds two sums, a pay run every line. */
export type OpenedSlip = { readonly id: string; readonly net: number } & (
  | { readonly lines: readonly PayLine[] }
  | { readonly gross: number; readonly deductions: number }
);
/** The company that issued a file, as its profile names it. */
export interface PayslipEmployer {
  readonly name: string;
  readonly taxId: string;
  /** Address line, sub-district, district, province and postcode, in order. */
  readonly address: string;
  readonly addressEn?: string | undefined;
}

/**
 * What a file needs before its amounts are asked for. Time can pass a date on
 * which the policy changes without a write that would tell this page.
 */
async function policyOf({ http }: FreshClient, rowId: string) {
  const metadata = requirePayslipOutcome(
    await http.query(hrRefs.payslipMetadata, { rowId }),
  );
  if (!metadata.ok) throw new PayslipAccessError(metadata.code);
  if (!metadata.capabilityAvailable)
    throw new PayslipAccessError("PAYSLIP_CAPABILITY_UNAVAILABLE");
  return metadata;
}
/** The policy changed in between: the reader only has to ask again. */
const samePolicy = (asked: string, answered: unknown) => {
  if (answered !== asked) throw new PayslipAccessError("EXPIRED");
};

async function openImported(
  client: FreshClient,
  rowId: string,
): Promise<Shown<OpenedSlip>> {
  const policy = await policyOf(client, rowId);
  const { gross, deductions, net, expiresAt, policyVersionId } =
    await client.ask(
      hrRefs.payslipDetail,
      { rowId },
      { minutes: policy.verificationMinutes },
    );
  if (
    typeof gross !== "number" ||
    typeof deductions !== "number" ||
    typeof net !== "number" ||
    typeof expiresAt !== "number"
  )
    throw new PayslipAccessError("FAILED");
  samePolicy(policy.policyVersionId, policyVersionId);
  return {
    value: { id: rowId, gross, deductions, net },
    until: Math.min(expiresAt, policy.policyChangesAt ?? Infinity),
  };
}

async function openCalculated(
  { ask }: FreshClient,
  rowId: string,
): Promise<Shown<OpenedSlip>> {
  const { lines, net, expiresAt } = await ask(payrollRefs.openSlip, { rowId });
  return { value: { id: rowId, lines, net }, until: expiresAt };
}

/** Asks for one payslip of the reader's own; the look is recorded. */
export const openSlip =
  ({ id, source }: Pick<Slip, "id" | "source">) =>
  (client: FreshClient): Promise<Shown<OpenedSlip>> =>
    source === "IMPORT" ? openImported(client, id) : openCalculated(client, id);

function employerOf(
  value: Extract<
    RefValue<typeof hrRefs.payslipDocument>,
    { written: true }
  >["employer"],
): PayslipEmployer | null {
  const employer = value as Record<string, unknown> | null | undefined;
  const parts = [
    "address",
    "subDistrict",
    "district",
    "province",
    "postcode",
  ].map((key) => employer?.[key]);
  return typeof employer?.name === "string" &&
    typeof employer.taxId === "string" &&
    parts.every((part) => typeof part === "string")
    ? {
        name: employer.name,
        taxId: employer.taxId,
        address: (parts as string[])
          .map((part) => part.trim())
          .filter(Boolean)
          .join(" "),
        ...(typeof employer.addressEn === "string" &&
        employer.addressEn.trim() !== ""
          ? { addressEn: employer.addressEn.trim() }
          : {}),
      }
    : null;
}

/** The original PDF of an imported payslip, through a ticket that runs out. */
export const readPayslipFile =
  (rowId: string, requestId: string) => async (client: FreshClient) => {
    const policy = await policyOf(client, rowId);
    const minutes = policy.verificationMinutes;
    const ticket = await client.ask(
      hrRefs.payslipTicket,
      { rowId },
      { requestId, minutes },
    );
    const document = await client.ask(
      hrRefs.payslipDocument,
      { ticketId: ticket.documentId },
      { requestId: `${requestId}_document`, minutes },
    );
    const { base64, sha256, expiresAt, fileName } = document;
    if (
      typeof base64 !== "string" ||
      typeof sha256 !== "string" ||
      typeof expiresAt !== "number" ||
      typeof fileName !== "string"
    )
      throw new PayslipAccessError("FAILED");
    samePolicy(policy.policyVersionId, document.policyVersionId);
    return {
      file: { base64, sha256, expiresAt, fileName },
      employer: employerOf(document.employer),
    };
  };

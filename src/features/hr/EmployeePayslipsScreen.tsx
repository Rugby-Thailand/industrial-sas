"use client";

import { useAuth } from "@clerk/nextjs";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";

import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { CursorPagination } from "@/components/system/CursorPagination";
import { EmptyState } from "@/components/ui/EmptyState";
import { RowList } from "@/components/ui/ListRow";
import { PageHeader } from "@/components/ui/PageHeader";
import { hrRefs } from "@/lib/convex/hrApi";
import { payrollRefs } from "@/lib/convex/payrollApi";
import { useQuery } from "@/lib/convex/react";
import { HR_CODES } from "@/lib/navigation";

import { useHrCursorStack } from "./HrPagedList";
import { HrGate, HrInlineError, HrQueryState, useHrBack } from "./HrShared";
import { downloadPrivatePayslip } from "./payslipClient";
import {
  openSlip,
  readPayslipFile,
  type OpenedSlip,
  type PayslipEmployer,
} from "./payslips/openSlip";
import {
  importedSlip,
  newestFirst,
  payrollSlip,
  sharedMonths,
  type ImportedList,
  type Slip,
} from "./payslips/slip";
import { SlipRow } from "./payslips/SlipRow";
import { useFreshAccess } from "./useFreshAccess";

/**
 * A member's own payslips, one row a month: those calculated here and those
 * that came as files. A notice links to one of them with `rowId`.
 */
export function HrPayslipsScreen({ rowId }: { readonly rowId?: string }) {
  const t = useTranslations("Hr.payslips");
  const back = useHrBack();
  return (
    <>
      <PageHeader title={t("title")} compact {...back} />
      <HrGate code={HR_CODES.self}>
        <OwnSlips linkedTo={rowId} />
      </HrGate>
    </>
  );
}

/**
 * The payslips calculated here come first, page by page, and after the last
 * of them the files, which are from before.
 */
function OwnSlips({ linkedTo }: { readonly linkedTo: string | undefined }) {
  const t = useTranslations("Hr.payslips");
  const { today = "", identityKey } = useHrAccess();
  const { sessionId } = useAuth();
  const [ownCursors, , ownPages] = useHrCursorStack("payslips:own");
  const [fileCursors, , filePages] = useHrCursorStack("payslips");
  const ownCursor = ownCursors.at(-1);
  const fileCursor = fileCursors.at(-1);
  // A later page of files: the ones calculated here are all behind it.
  const onlyFiles = fileCursor !== undefined;
  const own = useQuery(
    payrollRefs.ownSlips,
    onlyFiles ? "skip" : ownCursor ? { cursor: ownCursor } : {},
  );
  const files = useQuery(
    hrRefs.payslips,
    fileCursor ? { cursor: fileCursor } : {},
  );
  const calculated = own?.ok && own.value.ok ? own.value : null;
  const imported = files?.ok && files.value.ok ? files.value : null;
  const nextOwn = calculated?.nextCursor ?? null;
  const listed = [
    ...(calculated?.items.map(payrollSlip) ?? []),
    ...(nextOwn === null
      ? (imported?.items ?? [])
          // Nobody can open what a newer one replaced.
          .filter((row) => !row.superseded)
          .map((row) => importedSlip(row, today))
      : []),
  ];
  const loading = (!onlyFiles && own === undefined) || files === undefined;
  const elsewhere =
    linkedTo !== undefined &&
    !loading &&
    !listed.some((slip) => slip.id === linkedTo);
  const exact = useQuery(
    hrRefs.payslipMetadata,
    elsewhere ? { rowId: linkedTo } : "skip",
  );
  const found = exact?.ok && exact.value.ok ? exact.value.item : null;
  const extra = found && !found.superseded ? [importedSlip(found, today)] : [];
  const linkedId = found?.superseded
    ? listed.find(
        (slip) => slip.source === "IMPORT" && slip.from === found.from,
      )?.id
    : linkedTo;
  const nextFile =
    nextOwn === null && imported && !imported.isDone
      ? imported.continueCursor
      : null;
  const more = nextOwn !== null || nextFile !== null;
  const slips = newestFirst([...extra, ...listed]);
  const refused =
    own?.ok && !own.value.ok
      ? own.value.code
      : exact?.ok && !exact.value.ok
        ? exact.value.code
        : null;
  const list = () => (
    <div className="space-y-4">
      {refused === null ? null : <HrInlineError code={refused} />}
      {slips.length > 0 ? (
        <SlipList
          // Another page, account or session starts with everything closed.
          key={[identityKey, sessionId, ownCursor, fileCursor].join(":")}
          slips={slips}
          policy={imported}
          linkedId={linkedId}
        />
      ) : refused === null && !more ? (
        <EmptyState title={t("empty")} />
      ) : null}
      <CursorPagination
        page={ownPages.page + filePages.page - 1}
        canPrevious={filePages.canPrevious || ownPages.canPrevious}
        canNext={more}
        onPrevious={
          filePages.canPrevious ? filePages.previous : ownPages.previous
        }
        onNext={() => {
          if (nextOwn !== null) ownPages.next(nextOwn);
          else if (nextFile !== null) filePages.next(nextFile);
        }}
        label={t("title")}
        separated={false}
        testIdPrefix="hr-payslips"
      />
    </div>
  );
  return onlyFiles ? (
    <HrQueryState outcome={files}>{list}</HrQueryState>
  ) : (
    <HrQueryState outcome={own}>
      {() => <HrQueryState outcome={files}>{list}</HrQueryState>}
    </HrQueryState>
  );
}

function SlipList({
  slips,
  policy,
  linkedId,
}: {
  readonly slips: readonly Slip[];
  /** How files open; null while the company has no payslip policy. */
  readonly policy: ImportedList | null;
  readonly linkedId: string | undefined;
}) {
  const t = useTranslations("Hr.payslips");
  // One look at a time: opening another month closes this one.
  const access = useFreshAccess<OpenedSlip>(
    `payslips:${policy?.policyVersionId ?? ""}`,
  );
  const [chosen, setChosen] = useState<string | null>();
  const openId = chosen === undefined ? linkedId : chosen;
  /** The same download keeps its request until the server answers it. */
  const downloads = useRef(new Map<string, string>());
  const [issued, setIssued] = useState<{
    readonly id: string;
    readonly employer: PayslipEmployer;
  } | null>(null);
  const show = (slip: Slip) =>
    void access.open(openSlip(slip), { replace: true });
  const toggle = (slip: Slip) => {
    const closing = slip.id === openId;
    setChosen(closing ? null : slip.id);
    // After one month opened, the next one opens with the same sign-in.
    if (!closing && (access.shown !== null || access.hiddenAgain)) show(slip);
    else access.hide();
  };
  const download = async ({ id }: Slip) => {
    const requestId = downloads.current.get(id) ?? crypto.randomUUID();
    downloads.current.set(id, requestId);
    const outcome = await access.run(
      readPayslipFile(id, requestId),
      async ({ file, employer }, isCurrent) => {
        await downloadPrivatePayslip(file, isCurrent);
        downloads.current.delete(id);
        if (isCurrent() && employer !== null) setIssued({ id, employer });
        return null;
      },
      { keep: true },
    );
    // Only a refused download ends that download's retry identity.
    if (outcome === "REFUSED") downloads.current.delete(id);
  };
  const shared = sharedMonths(slips);
  return (
    <RowList flush aria-label={t("title")}>
      {slips.map((slip) => (
        <SlipRow
          key={slip.id}
          slip={slip}
          shared={shared.has(slip.month)}
          open={slip.id === openId}
          access={access}
          available={
            slip.source === "PAYROLL" || policy?.capabilityAvailable === true
          }
          employer={issued?.id === slip.id ? issued.employer : undefined}
          onToggle={() => toggle(slip)}
          onShow={() => show(slip)}
          onDownload={() => void download(slip)}
        />
      ))}
    </RowList>
  );
}

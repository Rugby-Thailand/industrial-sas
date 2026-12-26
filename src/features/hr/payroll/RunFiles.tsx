"use client";

import { CircleAlert, Download } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";

import { useHrCan } from "@/components/providers/HrAccessProvider";
import { Disclosure } from "@/components/ui/Disclosure";
import { IconButton } from "@/components/ui/IconButton";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { Spinner } from "@/components/ui/spinner";
import { downloadCsv } from "@/lib/csv";
import { HR_CODES } from "@/lib/navigation";
import { PAYROLL_CODES } from "@/lib/navigationHr";

import { useHrError } from "../HrShared";
import { shortName } from "../parts/shortName";
import { useFreshAccess } from "../useFreshAccess";
import { AnotherBankFile, ChangedAccounts, MadeBankFiles } from "./BankFiles";
import { wholeFiles, yearOf, type PayRun } from "./payRun";
import { readFile, YEAR_FILES, type PayFile, type WholeFile } from "./runFile";
import type { RunWork } from "./useRunWork";

const REASONS: ReadonlySet<string> = new Set([
  "CASH",
  "PAYMENT_DETAILS_MISSING",
  "NATIONAL_ID_MISSING",
  "NOTHING_TO_PAY",
  "ACCOUNT_CHANGED",
]);

/**
 * The files of an approved run, each for whoever may have it. Every one asks
 * for a recent sign-in, and nothing of it stays on the page.
 */
export function RunFiles({
  run,
  work,
  paymentsOn,
  hasFund,
}: {
  readonly run: PayRun;
  readonly work: RunWork;
  readonly paymentsOn: boolean;
  /** The company pays into a provident fund. */
  readonly hasFund: boolean;
}) {
  const t = useTranslations("Hr.payRun.files");
  const locale = useLocale();
  const canPay = useHrCan(PAYROLL_CODES.pay);
  const canManage = useHrCan(PAYROLL_CODES.manage);
  const seesPrivate = useHrCan(HR_CODES.privateRead);
  const forState = canManage && seesPrivate;
  const month: PayFile[] = [
    ...(canPay && paymentsOn && run.status === "CONFIRMED"
      ? (["BANK"] as const)
      : []),
    "REGISTER",
    ...(forState ? (["SSO", "PND1"] as const) : []),
    ...(hasFund ? (["PVD"] as const) : []),
  ];
  const files = useRunFile(run);
  return (
    <section aria-label={t("title")} className="space-y-1">
      <h2 className="text-sm leading-6 font-semibold text-text">
        {t("title")}
      </h2>
      {paymentsOn && run.status === "CONFIRMED" ? (
        <ChangedAccounts run={run} work={work} />
      ) : null}
      <Files list={month} {...files} />
      <MadeBankFiles files={run.bankFiles} />
      {forState ? (
        <Disclosure
          plain
          label={t("year", { year: yearOf(run.payDate, locale) })}
          testId="hr-pay-year-files"
        >
          <Files list={YEAR_FILES} {...files} />
        </Disclosure>
      ) : null}
      <p className="text-xs leading-5 text-muted">{t("plain")}</p>
    </section>
  );
}

function useRunFile(run: PayRun) {
  const access = useFreshAccess<never>(`pay-files:${run._id}`);
  const [asked, setAsked] = useState<PayFile | null>(null);
  const [last, setLast] = useState<
    (WholeFile & { readonly file: PayFile }) | null
  >(null);
  /** Another bank file is asked for, beside the one there is. */
  const [another, setAnother] = useState(false);
  const [made] = wholeFiles(run);
  const download = (file: PayFile, afterFileId?: string) => {
    setAnother(false);
    setAsked(file);
    setLast(null);
    void access.run(readFile(file, run, afterFileId), (whole) => {
      if (whole.people > 0) downloadCsv(whole.fileName, whole.csv);
      setLast({ ...whole, file });
      return null;
    });
  };
  return {
    access,
    asked,
    last,
    onDownload: (file: PayFile) => {
      if (file === "BANK" && made !== undefined) {
        setAsked(null);
        setAnother(true);
      } else download(file);
    },
    another:
      another && made !== undefined ? (
        <AnotherBankFile
          file={made}
          onYes={() => download("BANK", made.id)}
          onNo={() => setAnother(false)}
        />
      ) : null,
  };
}

function Files({
  list,
  access,
  asked,
  last,
  onDownload,
  another,
}: { readonly list: readonly PayFile[] } & ReturnType<typeof useRunFile>) {
  const t = useTranslations("Hr.payRun.files");
  const message = useHrError();
  return (
    <RowList flush>
      {list.map((file) => {
        const mine = asked === file;
        const done = last?.file === file ? last : null;
        const name = t(`name.${file}`);
        return (
          <ListRow
            key={file}
            title={<span className="font-normal">{name}</span>}
            testId={`hr-pay-file-${file}`}
            actions={
              <IconButton
                label={t("download", { name })}
                disabled={access.pending || !access.ready}
                onClick={() => onDownload(file)}
              >
                {mine && access.pending ? (
                  <Spinner aria-hidden="true" />
                ) : (
                  <Download aria-hidden="true" />
                )}
              </IconButton>
            }
            footer={
              file === "BANK" && another !== null ? (
                another
              ) : mine && access.error !== undefined ? (
                <p role="alert" className="pb-2 text-sm leading-6 text-text">
                  {access.error === "FAILED"
                    ? t("failed")
                    : message(access.error)}
                </p>
              ) : done !== null ? (
                <FileDone done={done} />
              ) : null
            }
          />
        );
      })}
    </RowList>
  );
}

/** That it was saved, and who has to be paid or put right another way. */
function FileDone({ done }: { readonly done: WholeFile }) {
  const t = useTranslations("Hr.payRun.files");
  return (
    <div className="space-y-1 pb-2 text-sm leading-6 text-text">
      <p role="status" className="text-muted">
        {done.people > 0 ? t("saved", { count: done.people }) : t("empty")}
      </p>
      {done.leftOut.length === 0 ? null : (
        <ul>
          {[...new Set(done.leftOut.map((one) => one.why))].map((why) => {
            const people = done.leftOut.filter((one) => one.why === why);
            return (
              <li key={why} className="flex items-start gap-2">
                <CircleAlert
                  aria-hidden="true"
                  className="mt-1 size-4 shrink-0 text-warning"
                />
                <span className="min-w-0">
                  {t("gap", {
                    why: t(`why.${REASONS.has(why) ? why : "OTHER"}`),
                    count: people.length,
                  })}
                  <span className="flex flex-wrap gap-x-3 text-muted">
                    {people.map((one, index) => (
                      <span key={`${index}:${one.name}`}>
                        {shortName(one.name)}
                      </span>
                    ))}
                  </span>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

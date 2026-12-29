"use client";

import { CircleCheck, ClockAlert, FileText, Plus } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useRef, useState } from "react";

import { useHrAccess, useHrCan } from "@/components/providers/HrAccessProvider";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { hrRefs } from "@/lib/convex/hrApi";
import { useQuery } from "@/lib/convex/react";
import { HR_CODES } from "@/lib/navigation";

import { addDays, formatBusinessDate } from "../format";
import { HrInlineError, HrQueryState } from "../HrShared";
import { FileDetails, FileForm, type PersonFile } from "./FileForm";
import { answer } from "./personData";
import { PersonDialog } from "./PersonDialog";
import { useSteady } from "./useSteady";

/** Renewing a permit takes weeks, so an end this close already shows. */
const SOON_DAYS = 60;

/** Contracts, cards and permits, and which of them run out. */
export function PersonFiles({ employeeId }: { readonly employeeId: string }) {
  const outcome = useSteady(
    useQuery(hrRefs.employeeDocuments, { employeeId: employeeId as never }),
    employeeId,
  );
  const files = answer<{ items: readonly PersonFile[] }>(outcome)?.items;
  return (
    <HrQueryState outcome={outcome}>
      {() =>
        files === undefined ? (
          <HrInlineError code="NOT_FOUND" />
        ) : (
          <FileList employeeId={employeeId} files={files} />
        )
      }
    </HrQueryState>
  );
}

function FileList({
  employeeId,
  files,
}: {
  readonly employeeId: string;
  readonly files: readonly PersonFile[];
}) {
  const t = useTranslations("Hr.person.files");
  const canManage = useHrCan(HR_CODES.privateManage);
  // The row as it was opened; `null` inside is a new document.
  const [target, setTarget] = useState<{
    readonly file: PersonFile | null;
  } | null>(null);
  const last = useRef(target);
  const open = (file: PersonFile | null) => {
    last.current = { file };
    setTarget({ file });
  };
  const add = canManage ? (
    <Button type="button" variant="ghost" onClick={() => open(null)}>
      <Plus aria-hidden="true" />
      {t("add")}
    </Button>
  ) : null;
  return (
    <div data-testid="hr-person-files">
      {files.length === 0 ? (
        <EmptyState
          compact
          icon={<FileText />}
          title={t("empty")}
          action={add}
        />
      ) : (
        <>
          <RowList flush aria-label={t("title")}>
            {files.map((file) => (
              <ListRow
                key={file.id}
                leading={
                  <FileText
                    aria-hidden="true"
                    className="size-[18px] shrink-0 text-muted"
                  />
                }
                title={file.title}
                facts={t(`kinds.${file.type}`)}
                status={<FileStatus file={file} />}
                onOpen={() => open(file)}
              />
            ))}
          </RowList>
          {add === null ? null : <div className="pt-2">{add}</div>}
        </>
      )}
      <PersonDialog
        open={target !== null}
        title={target?.file?.title ?? t("add")}
        onOpenChange={(next) => setTarget(next ? last.current : null)}
      >
        {(form) =>
          target === null ? null : canManage ? (
            <FileForm employeeId={employeeId} opened={target.file} {...form} />
          ) : target.file === null ? null : (
            <FileDetails file={target.file} />
          )
        }
      </PersonDialog>
    </div>
  );
}

/** In place, or when it runs out. */
function FileStatus({ file }: { readonly file: PersonFile }) {
  const t = useTranslations("Hr.person.files");
  const locale = useLocale();
  const { today } = useHrAccess();
  const { expiresDate } = file;
  // An entry without its file is a note to fetch it, not a document in place.
  if (file.attachments.length === 0)
    return <StatusBadge tone="muted" label={t("noFile")} />;
  if (
    expiresDate === undefined ||
    today === undefined ||
    expiresDate > addDays(today, SOON_DAYS)
  )
    return (
      <StatusBadge
        tone="success"
        icon={<CircleCheck className="size-3.5" />}
        label={t("ready")}
      />
    );
  const date = formatBusinessDate(expiresDate, locale, { short: true });
  return expiresDate < today ? (
    <StatusBadge tone="danger" label={t("expired", { date })} />
  ) : (
    <StatusBadge
      tone="warning"
      icon={<ClockAlert className="size-3.5" />}
      label={t("expires", { date })}
    />
  );
}

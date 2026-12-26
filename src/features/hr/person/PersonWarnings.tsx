"use client";

import { FileWarning, Plus } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { StatusBadge, type BadgeTone } from "@/components/ui/StatusBadge";
import { hrRefs } from "@/lib/convex/hrApi";
import { useQuery } from "@/lib/convex/react";

import { formatBusinessDate } from "../format";
import { HrQueryState } from "../HrShared";
import { PersonDialog } from "./PersonDialog";
import { WarningForm } from "./WarningForm";
import { WarningLetter, type LetterStatus } from "./WarningLetter";
import { useSteady } from "./useSteady";

interface Letter {
  readonly id: string;
  readonly number: string;
  readonly level: string;
  readonly subject: string;
  readonly issuedDate: string;
  readonly status: LetterStatus;
}

const TONES: Readonly<Record<LetterStatus, BadgeTone>> = {
  ISSUED: "pending",
  ACKNOWLEDGED: "success",
  CANCELLED: "muted",
};

/** The person's warning letters, newest first, and issuing one. */
export function PersonWarnings({
  employeeId,
  name,
}: {
  readonly employeeId: string;
  readonly name: string;
}) {
  const t = useTranslations("Hr.person.warnings");
  const locale = useLocale();
  const outcome = useSteady(
    useQuery(hrRefs.warnings, { employeeId: employeeId as never }),
    employeeId,
  );
  // One letter by ID, or `null` inside for a new one.
  const [target, setTarget] = useState<{ readonly id: string | null } | null>(
    null,
  );
  const last = useRef(target);
  const open = (id: string | null) => {
    last.current = { id };
    setTarget({ id });
  };
  const add = (
    <Button type="button" variant="ghost" onClick={() => open(null)}>
      <Plus aria-hidden="true" />
      {t("issue")}
    </Button>
  );
  const page = outcome?.ok
    ? (outcome.value as {
        readonly items: readonly Letter[];
        readonly nextCursor: string | null;
      })
    : undefined;
  return (
    <div data-testid="hr-person-warnings">
      <HrQueryState outcome={outcome}>
        {() =>
          page === undefined || page.items.length === 0 ? (
            <EmptyState
              compact
              icon={<FileWarning />}
              title={t("empty")}
              action={add}
            />
          ) : (
            <>
              <RowList flush aria-label={t("title")}>
                {page.items.map((letter) => (
                  <ListRow
                    key={letter.id}
                    leading={
                      <FileWarning
                        aria-hidden="true"
                        className="size-[18px] shrink-0 text-muted"
                      />
                    }
                    title={letter.subject}
                    facts={[
                      t(`level.${letter.level}`),
                      formatBusinessDate(letter.issuedDate, locale, {
                        short: true,
                      }),
                    ].join(" · ")}
                    status={
                      <StatusBadge
                        tone={TONES[letter.status]}
                        label={t(`status.${letter.status}`)}
                      />
                    }
                    onOpen={() => open(letter.id)}
                  />
                ))}
              </RowList>
              {page.nextCursor === null ? null : (
                <p className="py-2 text-xs leading-5 text-muted">
                  {t("latestOnly", { count: page.items.length })}
                </p>
              )}
              <div className="pt-2">{add}</div>
            </>
          )
        }
      </HrQueryState>
      <PersonDialog
        open={target !== null}
        title={t(target?.id === null ? "issue" : "letter")}
        description={name}
        onOpenChange={(next) => setTarget(next ? last.current : null)}
      >
        {(form) =>
          target === null ? null : target.id === null ? (
            <WarningForm employeeId={employeeId} {...form} />
          ) : (
            <WarningLetter warningId={target.id} {...form} />
          )
        }
      </PersonDialog>
    </div>
  );
}

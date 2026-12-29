"use client";

import { Pencil, Undo2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useRef, useState, type FormEvent } from "react";

import { useHrAccess, useHrCan } from "@/components/providers/HrAccessProvider";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { Notice } from "@/components/ui/Notice";
import { TextLink } from "@/components/ui/TextLink";
import { useCan } from "@/hooks/useCan";
import { hrRefs } from "@/lib/convex/hrApi";
import { useMutation } from "@/lib/convex/react";
import { HR_CODES, ROUTES } from "@/lib/navigation";

import { formatBusinessDate } from "../format";
import { useHrError } from "../HrShared";
import { HandOverTeam } from "./HandOverTeam";
import { LeavingEffectList, type EffectKey } from "./LeavingEffectList";
import { useLeavingEffects } from "./leavingData";
import {
  FormActions,
  PersonDialog,
  useDialogForm,
  type DialogForm,
} from "./PersonDialog";
import type { PersonRecord } from "./personData";

/** What still matters once somebody is gone. */
const LEFT_OVER: readonly EffectKey[] = [
  "stays",
  "team",
  "answers",
  "requests",
];

type Leaving = NonNullable<PersonRecord["leaving"]>;

/**
 * Somebody is leaving, or has left: when, what that brings about, and what
 * somebody still has to do. Nothing for everybody else.
 */
export function LeavingNotice({
  person,
  onLastDay,
  onAccess,
}: {
  readonly person: PersonRecord;
  readonly onLastDay: () => void;
  /** Open the part with their access, for whoever may see it. */
  readonly onAccess?: () => void;
}) {
  const t = useTranslations("Hr.leaving");
  const [open, setOpen] = useState(false);
  // The one they opened: it is gone from the page before its answer is here.
  const [asked, setAsked] = useState<Leaving>();
  const giveAgain = useRef(false);
  return (
    <>
      <LeavingState
        person={person}
        onLastDay={onLastDay}
        onUndo={(leaving) => {
          giveAgain.current = false;
          setAsked(leaving);
          setOpen(true);
        }}
      />
      {asked === undefined ? null : (
        <PersonDialog
          open={open}
          title={t("undoAsk", { name: person.displayName })}
          description={t(
            !asked.accessEnded
              ? "undoHint"
              : asked.accessReturns
                ? "undoReturns"
                : "undoEnded",
          )}
          onOpenChange={(next) => {
            setOpen(next);
            if (!next && giveAgain.current) onAccess?.();
          }}
        >
          {({ onSaved, ...form }) => (
            <UndoForm
              leaving={asked}
              {...form}
              onSaved={() => {
                giveAgain.current =
                  asked.accessEnded === true && !asked.accessReturns;
                onSaved();
              }}
            />
          )}
        </PersonDialog>
      )}
    </>
  );
}

function LeavingState({
  person,
  onLastDay,
  onUndo,
}: {
  readonly person: PersonRecord;
  readonly onLastDay: () => void;
  readonly onUndo: (leaving: Leaving) => void;
}) {
  const t = useTranslations("Hr.leaving");
  const types = useTranslations("Hr.employeeProfile.separation");
  const message = useHrError();
  const locale = useLocale();
  const { today } = useHrAccess();
  const canManage = useHrCan(HR_CODES.peopleManage);
  const canMove = useHrCan(HR_CODES.requests);
  const canOpenAccess = useCan("accessAdministration", "read");
  const { leaving, separation, employmentEndDate } = person;
  const lastDay = leaving?.lastDay ?? separation?.lastWorkingDate ?? null;
  const effects = useLeavingEffects(person.id, canManage ? lastDay : null);
  const date = (value: string) => formatBusinessDate(value, locale);

  if (lastDay === null) {
    // An end date on the job stops the clock only; the app stays open.
    const over =
      person.status === "ACTIVE" &&
      employmentEndDate !== undefined &&
      today != null &&
      employmentEndDate < today;
    return over && person.linkedActive && person.linkedSelfAccess === true ? (
      <Notice
        tone="warning"
        title={t("ended", { date: date(employmentEndDate) })}
        body={t("endedOpen")}
        action={
          canManage ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={onLastDay}
            >
              {t("enter")}
            </Button>
          ) : undefined
        }
      />
    ) : null;
  }
  const list =
    effects === undefined ? null : (
      <LeavingEffectList
        effects={effects}
        {...(separation === undefined ? {} : { only: LEFT_OVER })}
        actions={{
          team: <HandOverTeam person={person} team={effects.team} />,
          ...(canOpenAccess
            ? { stays: <TextLink href={ROUTES.access}>{t("open")}</TextLink> }
            : {}),
          ...(canMove
            ? {
                answers: (
                  <TextLink href={ROUTES.hrApprovals}>{t("open")}</TextLink>
                ),
              }
            : {}),
        }}
      />
    );
  if (separation !== undefined)
    return effects !== undefined &&
      ((effects.access?.stays ?? 0) > 0 ||
        effects.team.people.length > 0 ||
        effects.answers.count > 0 ||
        effects.requests.count > 0) ? (
      <Notice tone="warning" title={t("leftOver")}>
        {list}
      </Notice>
    ) : null;
  if (leaving === undefined) return null;
  return (
    <Notice
      tone={leaving.failed || leaving.blocked ? "danger" : "warning"}
      testId="hr-planned-leaving"
      title={t(leaving.failed ? "failed" : "planned", {
        date: date(leaving.lastDay),
      })}
      body={
        leaving.problem === undefined
          ? types(leaving.type)
          : message(leaving.problem)
      }
      action={
        canManage ? (
          <div className="flex gap-1">
            <IconButton label={t("change")} onClick={onLastDay}>
              <Pencil aria-hidden="true" />
            </IconButton>
            <IconButton label={t("undo")} onClick={() => onUndo(leaving)}>
              <Undo2 aria-hidden="true" />
            </IconButton>
          </div>
        ) : undefined
      }
    >
      {list}
    </Notice>
  );
}

function UndoForm({
  leaving,
  onPending,
  onSaved,
}: DialogForm & {
  readonly leaving: Leaving;
}) {
  const t = useTranslations("Hr.leaving");
  const cancel = useMutation(hrRefs.cancelPlannedChange);
  // The one they opened, whatever arrives meanwhile.
  const [subject] = useState(leaving);
  const { write, guard } = useDialogForm(
    `leaving-cancel:${subject.id}`,
    {},
    onPending,
    subject.version,
  );
  const settle = ({ kind }: { readonly kind: string }) => {
    if (kind === "SAVED") guard.settle(onSaved, { foregroundOnly: true });
  };
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void write
      .submit((requestId) =>
        cancel({
          requestId,
          scheduleId: subject.id as never,
          expectedVersion: subject.version,
        }),
      )
      .then(settle);
  };
  return (
    <form onSubmit={onSubmit} className="grid gap-5">
      <FormActions
        locked={write.locked}
        pending={write.pending}
        state={write.state}
        onRetry={() => void write.retry().then(settle)}
        submitLabel={t("undoYes")}
        cancelLabel={t("back")}
      />
    </form>
  );
}

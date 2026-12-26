"use client";

import { ArrowRight } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useId, useLayoutEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  type DialogCompletionHandle,
} from "@/components/ui/dialog";
import { FormField } from "@/components/ui/FormField";
import { Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/Notice";
import { Skeleton } from "@/components/ui/skeleton";
import { useMutation, useQuery } from "@/lib/convex/react";
import { hrRefs } from "@/lib/convex/hrApi";

import { useDialogCompletion } from "../HrOrgShared";
import { HrInlineError, WriteFeedback } from "../HrShared";
import { useHrWrite, type HrWriteState } from "../useHrWrite";
import { dayText, hoursText } from "./dates";
import { ShiftChoice } from "./ShiftChoice";
import { MarkIcon } from "./ShiftIcon";
import type { DayPlanView, RosterCell, RosterPerson, ShiftRow } from "./types";
import { useMarkText } from "./useMarkText";
import { markOf, shortName, type Mark, type Target } from "./weekModel";

export interface WorkedDay {
  readonly person: RosterPerson;
  readonly cell: RosterCell;
}

/**
 * A worked day keeps the shift it was worked with, so the roster cannot
 * change it. Here HR names the right shift, sees whose result changes, and
 * has the day calculated again.
 */
export function CorrectDay({
  siteId,
  day,
  shifts,
  onClose,
  onDone,
}: {
  readonly siteId: string;
  readonly day: WorkedDay | null;
  readonly shifts: readonly ShiftRow[];
  readonly onClose: () => void;
  readonly onDone: (changed: number) => void;
}) {
  const t = useTranslations("Hr.shifts");
  const w = useTranslations("Hr.shifts.week");
  const locale = useLocale();
  const dialog = useRef<DialogCompletionHandle>(null);
  const [pending, setPending] = useState(false);
  const changed = useRef(0);
  const completed = useDialogCompletion(pending, dialog, () =>
    onDone(changed.current),
  );
  return (
    <Dialog
      open={day !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      backPending={pending}
      completionRef={dialog}
    >
      <DialogContent closeLabel={w("dismiss")} size="sm">
        <DialogHeader>
          <DialogTitle className="leading-snug">
            {day === null
              ? t("correct.apply")
              : `${shortName(day.person.displayName)} · ${dayText(day.cell.date, locale)}`}
          </DialogTitle>
        </DialogHeader>
        {day === null ? null : (
          <CorrectForm
            key={`${day.person.id}:${day.cell.date}`}
            siteId={siteId}
            day={day}
            shifts={shifts}
            onPending={setPending}
            onSaved={(count) => {
              changed.current = count;
              completed();
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

type Preview =
  | undefined
  | { readonly ok: false; readonly requestId: string }
  | {
      readonly ok: true;
      readonly value:
        | { readonly ok: false; readonly code: string }
        | {
            readonly ok: true;
            readonly recorded: number;
            readonly changed: number;
            readonly items: readonly {
              readonly before: DayPlanView;
              readonly after: DayPlanView;
            }[];
            readonly skippedItems: readonly { readonly code: string }[];
          };
    };

const planMark = (plan: DayPlanView, shifts: readonly ShiftRow[]): Mark =>
  markOf(
    {
      date: "",
      revision: 0,
      assignment: null,
      plan,
      recorded: true,
      lock: null,
    },
    shifts,
  );

function CorrectForm({
  siteId,
  day,
  shifts,
  onPending,
  onSaved,
}: {
  readonly siteId: string;
  readonly day: WorkedDay;
  readonly shifts: readonly ShiftRow[];
  readonly onPending: (pending: boolean) => void;
  readonly onSaved: (changed: number) => void;
}) {
  const t = useTranslations("Hr.shifts.correct");
  const form = useTranslations("Hr.form");
  const id = useId();
  const { text } = useMarkText();
  const { person, cell } = day;
  const [choice, setChoice] = useState("");
  const [reason, setReason] = useState(() => t("reasonDefault"));
  const apply = useMutation(hrRefs.applyRecalculation);
  const write = useHrWrite<{ readonly changed?: number }>(
    `recalculate:${siteId}:${person.id}:${cell.date}`,
  );
  useLayoutEffect(() => {
    onPending(write.pending);
    return () => onPending(false);
  }, [onPending, write.pending]);

  const shift = shifts.find((row) => row.id === choice);
  const action: Target | null =
    choice === "OFF"
      ? { kind: "OFF" }
      : shift === undefined
        ? null
        : {
            kind: "SHIFT",
            shiftId: shift.id,
            expectedShiftVersion: shift.version,
          };
  const target = {
    warehouseId: siteId,
    employeeIds: [person.id],
    from: cell.date,
    to: cell.date,
  };
  // Before a choice this only asks whether the day may be corrected at all.
  const outcome = useQuery(hrRefs.previewRecalculation, {
    ...target,
    action: (action ?? { kind: "PLAN" }) as never,
  } as never) as Preview;
  const preview =
    outcome?.ok === true && outcome.value.ok ? outcome.value : undefined;
  const refused =
    outcome?.ok === true && !outcome.value.ok ? outcome.value.code : null;
  const skipped = preview?.skippedItems[0]?.code;
  const item = preview?.items[0];
  const ready = action !== null && preview !== undefined && preview.changed > 0;
  const reasonShort = reason.trim().length < 3;

  const finish = (state: HrWriteState<{ readonly changed?: number }>) => {
    if (state.kind === "SAVED") onSaved(state.value.changed ?? 1);
  };
  const send = async () => {
    if (!ready || reasonShort) return;
    finish(
      await write.submit((requestId) =>
        apply({
          requestId,
          ...target,
          action: action as never,
          reason: reason.trim(),
          confirmRetroactive: true,
          expectedChanged: preview.changed,
        } as never),
      ),
    );
  };
  const locked = action === null && skipped !== undefined;
  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
      className="grid gap-4"
    >
      {locked ? (
        <Notice
          title={t("locked")}
          body={t(`why.${t.has(`why.${skipped}`) ? skipped : "OTHER"}`)}
        />
      ) : (
        <ShiftChoice
          label={t("question")}
          value={choice}
          shifts={shifts}
          disabled={write.locked || (outcome === undefined && action === null)}
          onChange={(next) => {
            write.reset();
            setChoice(next);
          }}
        />
      )}
      {refused === null ? null : <HrInlineError code={refused} />}
      {action === null || locked ? null : outcome === undefined ? (
        <div role="status" className="grid gap-2 text-sm text-muted">
          {t("loading")}
          <Skeleton className="h-10 w-full" />
        </div>
      ) : skipped !== undefined ? (
        <p role="status" className="text-sm leading-6 text-text">
          {t(`why.${t.has(`why.${skipped}`) ? skipped : "OTHER"}`)}
        </p>
      ) : item === undefined ? (
        refused === null ? (
          <p role="status" className="text-sm leading-6 text-text">
            {t("same")}
          </p>
        ) : null
      ) : (
        <>
          <div
            role="status"
            className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 text-sm leading-6"
          >
            {[item.before, item.after].map((plan, index) => {
              const mark = planMark(plan, shifts);
              return (
                <div
                  key={index === 0 ? "before" : "after"}
                  className={index === 0 ? "" : "col-start-3"}
                >
                  <p className="text-xs text-muted">
                    {t(index === 0 ? "before" : "after")}
                  </p>
                  <p className="flex items-start gap-1.5 text-text">
                    <MarkIcon mark={mark} className="mt-1" />
                    <span className={index === 0 ? "" : "font-semibold"}>
                      {mark.kind === "SHIFT" ? mark.shift.name : text(mark)}
                      {mark.kind === "SHIFT" ? (
                        <span className="block text-xs font-normal whitespace-nowrap text-muted tabular-nums">
                          {hoursText(mark.shift)}
                        </span>
                      ) : null}
                    </span>
                  </p>
                </div>
              );
            })}
            <ArrowRight
              aria-hidden="true"
              className="col-start-2 row-start-1 size-4 text-muted"
            />
          </div>
          <FormField
            id={`${id}-reason`}
            label={t("reason")}
            required
            error={
              write.state.kind === "REFUSED" &&
              write.state.code === "REASON_REQUIRED"
                ? form("reasonRequired")
                : undefined
            }
          >
            {(field) => (
              <Input
                {...field}
                value={reason}
                maxLength={500}
                disabled={write.locked}
                autoComplete="off"
                onChange={(event) => setReason(event.target.value)}
              />
            )}
          </FormField>
          <p className="text-sm leading-6 font-medium text-text">
            {t("confirm", {
              name: shortName(person.displayName),
              shift: shift?.name ?? t("asOff"),
            })}
          </p>
        </>
      )}
      <WriteFeedback
        state={write.state}
        onRetry={() => void write.retry().then(finish)}
      />
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline" disabled={write.pending}>
            {form("cancel")}
          </Button>
        </DialogClose>
        {locked ? null : (
          <Button
            type="submit"
            disabled={!ready || reasonShort || write.locked}
            pending={write.pending}
          >
            {t("apply")}
          </Button>
        )}
      </DialogFooter>
    </form>
  );
}

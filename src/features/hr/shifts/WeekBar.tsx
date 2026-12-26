"use client";

import {
  CalendarCheck,
  CircleAlert,
  CircleCheck,
  Lock,
  Minus,
  MoreHorizontal,
  Undo2,
  X,
} from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { ActionMenu } from "@/components/ui/ActionMenu";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { StickyActionBar } from "@/components/ui/StickyActionBar";
import { TextLink } from "@/components/ui/TextLink";
import { cn } from "@/lib/utils";

import { hoursText } from "./dates";
import { SHIFT_LIST_ROUTE } from "./routes";
import { KIND_ICON, ShiftIcon } from "./ShiftIcon";
import type { ShiftRow } from "./types";
import { byStart, shiftKind, type Target } from "./weekModel";

export interface BarMessage {
  readonly tone: "DONE" | "CLOSED" | "PROBLEM";
  readonly title: string;
  readonly body?: string;
  /** One line per day, such as the days an Undo left alone. */
  readonly details?: readonly string[];
}

const TONE = {
  DONE: { Icon: CircleCheck, ink: "text-success" },
  CLOSED: { Icon: Lock, ink: "text-muted" },
  PROBLEM: { Icon: CircleAlert, ink: "text-danger" },
} as const;
/** More than these go behind one button, so the choices stay on one line. */
const SHOWN = 4;
const CHOICE =
  "h-auto min-w-0 flex-col gap-0.5 px-1 py-1.5 text-xs leading-snug whitespace-normal sm:flex-row sm:gap-1.5 sm:px-3 sm:text-sm";

/** Columns on a phone by the number of shift choices; Off and Usual follow. */
const COLUMNS: Readonly<Record<number, string>> = {
  0: "grid-cols-2",
  2: "grid-cols-4",
};

/**
 * What a tap led to, at the bottom where the thumb is: the shifts for the
 * chosen days, why a day is closed, or what was saved with its Undo.
 */
export function WeekBar({
  count,
  shifts,
  pending,
  locked,
  message,
  feedback,
  onSet,
  onClear,
  onUndo,
  onDismiss,
}: {
  /** Chosen days. */
  readonly count: number;
  readonly shifts: readonly ShiftRow[];
  readonly pending: boolean;
  readonly locked: boolean;
  readonly message: BarMessage | null;
  /** A write with no clear answer, with its safe retry. */
  readonly feedback: ReactNode;
  readonly onSet: (target: Target) => void;
  readonly onClear: () => void;
  readonly onUndo: (() => void) | null;
  readonly onDismiss: () => void;
}) {
  const t = useTranslations("Hr.shifts.week");
  if (count === 0 && message === null && feedback === null) return null;
  const active = byStart(shifts.filter((shift) => shift.status === "ACTIVE"));
  const shown = active.length > SHOWN ? active.slice(0, SHOWN - 1) : active;
  const target = (shift: ShiftRow): Target => ({
    kind: "SHIFT",
    shiftId: shift.id,
    expectedShiftVersion: shift.version,
  });
  return (
    <StickyActionBar className="-bottom-3 mt-3 grid gap-2 py-2 sm:-bottom-4 [@media(max-height:30rem)]:bottom-0">
      {message === null ? null : (
        <Message
          message={message}
          onUndo={onUndo}
          disabled={locked}
          onDismiss={onDismiss}
        />
      )}
      {feedback}
      {count === 0 ? null : (
        <div
          role="group"
          aria-label={t("changes")}
          className="flex flex-col gap-x-4 gap-y-1 sm:flex-row sm:items-center"
        >
          <div className="flex items-center justify-between gap-1 sm:justify-start">
            <p
              role="status"
              className="text-sm font-semibold text-text tabular-nums"
            >
              {t("selected", { count })}
            </p>
            <IconButton label={t("clear")} disabled={locked} onClick={onClear}>
              <X aria-hidden="true" />
            </IconButton>
          </div>
          <div
            className={cn(
              "grid min-w-0 flex-1 gap-x-1.5 gap-y-2.5 sm:flex sm:flex-wrap",
              // On a phone: one even row, or two of three.
              COLUMNS[shown.length + (active.length > shown.length ? 1 : 0)] ??
                "grid-cols-3",
            )}
          >
            {shown.map((shift) => (
              <Button
                key={shift.id}
                type="button"
                variant="outline"
                disabled={locked}
                onClick={() => onSet(target(shift))}
                className={CHOICE}
              >
                <ShiftIcon startTime={shift.startTime} color={shift.color} />
                <span className="min-w-0 wrap-break-word">{shift.name}</span>
              </Button>
            ))}
            {active.length > shown.length ? (
              <ActionMenu
                actions={active.slice(shown.length).map((shift) => ({
                  id: shift.id,
                  icon: KIND_ICON[shiftKind(shift.startTime)],
                  label: `${shift.name} ${hoursText(shift)}`,
                  onSelect: () => onSet(target(shift)),
                }))}
              >
                <Button
                  type="button"
                  variant="outline"
                  disabled={locked}
                  className={CHOICE}
                >
                  <MoreHorizontal aria-hidden="true" />
                  {t("more")}
                </Button>
              </ActionMenu>
            ) : null}
            <Button
              type="button"
              variant="outline"
              disabled={locked}
              onClick={() => onSet({ kind: "OFF" })}
              className={CHOICE}
            >
              <Minus aria-hidden="true" />
              {t("off")}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={locked}
              onClick={() => onSet({ kind: "CLEAR" })}
              className={CHOICE}
            >
              <CalendarCheck aria-hidden="true" />
              {t("usual")}
            </Button>
          </div>
          {pending ? <Saving /> : null}
          {active.length === 0 ? (
            <p className="text-xs text-muted">
              {t("noShifts")}{" "}
              <TextLink href={SHIFT_LIST_ROUTE}>{t("addShift")}</TextLink>
            </p>
          ) : null}
        </div>
      )}
    </StickyActionBar>
  );
}

function Saving() {
  const t = useTranslations("Hr.write");
  return (
    <p role="status" className="text-xs text-muted">
      {t("saving")}
    </p>
  );
}

function Message({
  message,
  onUndo,
  disabled,
  onDismiss,
}: {
  readonly message: BarMessage;
  readonly onUndo: (() => void) | null;
  readonly disabled: boolean;
  readonly onDismiss: () => void;
}) {
  const t = useTranslations("Hr.shifts.week");
  const { Icon, ink } = TONE[message.tone];
  return (
    <div className="flex min-w-0 items-start gap-2">
      <Icon aria-hidden="true" className={cn("mt-3 size-4 shrink-0", ink)} />
      <div
        role={message.tone === "PROBLEM" ? "alert" : "status"}
        className="min-w-0 flex-1 py-2 text-sm leading-6"
      >
        <p className="font-semibold text-text">{message.title}</p>
        {message.body === undefined ? null : (
          <p className="text-text">{message.body}</p>
        )}
        {message.details === undefined ||
        message.details.length === 0 ? null : (
          <ul className="max-h-28 overflow-y-auto text-xs leading-5 text-muted">
            {message.details.map((line, index) => (
              <li key={`${index} ${line}`}>{line}</li>
            ))}
          </ul>
        )}
      </div>
      {onUndo === null ? null : (
        <Button
          type="button"
          variant="ghost"
          disabled={disabled}
          onClick={onUndo}
        >
          <Undo2 aria-hidden="true" />
          {t("undo")}
        </Button>
      )}
      <IconButton label={t("dismiss")} disabled={disabled} onClick={onDismiss}>
        <X aria-hidden="true" />
      </IconButton>
    </div>
  );
}

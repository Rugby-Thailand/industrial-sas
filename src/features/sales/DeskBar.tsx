"use client";

import { useTranslations } from "next-intl";
import {
  Children,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react";

import { Button } from "@/components/ui/button";
import { ErrorNotice, Notice } from "@/components/ui/Notice";
import { StickyActionBar } from "@/components/ui/StickyActionBar";
import { Textarea } from "@/components/ui/textarea";
import { LOW, LOW_FIELD } from "./parts";
import type { SalesCommand } from "./useSalesCommand";

/** What the bar needs of the desk it is under. */
export interface BarDesk {
  readonly command: Pick<SalesCommand, "busy" | "doing" | "failure">;
  readonly typing: { readonly problem: unknown };
  /** Somebody saved since the typing started. */
  readonly conflict: {
    readonly keep: (() => void) | null;
    readonly show: () => void;
    /** Who that was, when it is known. */
    readonly by?: string | undefined;
  } | null;
}

/**
 * The bottom of every tab: a figure, the next step, and right above them
 * whatever stands in the way of it.
 */
export function DeskBar({
  desk,
  figure,
  note,
  above,
  children,
}: {
  readonly desk: BarDesk;
  readonly figure?: ReactNode;
  /** Why the usual next step is another one now. */
  readonly note?: string | null | undefined;
  /** A field that the next step needs, so it is never out of sight. */
  readonly above?: ReactNode;
  readonly children?: ReactNode;
}) {
  const t = useTranslations("Sales.desk");
  const { command, conflict } = desk;
  const steps = Children.toArray(children);
  if (!figure && steps.length === 0 && !conflict && !command.failure)
    return null;
  return (
    <StickyActionBar className="grid gap-2">
      {conflict ? (
        <Notice
          tone="warning"
          role="alert"
          title={
            command.failure?.code === "VERSION_CONFLICT"
              ? command.failure.message
              : conflict.by
                ? t("behindBy", { name: conflict.by })
                : t("behind")
          }
          body={t("kept")}
          testId="sales-conflict"
          action={
            <span className="flex flex-wrap gap-2 py-1">
              {conflict.keep ? (
                <Button
                  type="button"
                  size="sm"
                  className={LOW}
                  onClick={conflict.keep}
                >
                  {t("useMine")}
                </Button>
              ) : null}
              <Button
                type="button"
                size="sm"
                variant="outline"
                className={LOW}
                onClick={conflict.show}
              >
                {t("showTheirs")}
              </Button>
            </span>
          }
        />
      ) : (
        <ErrorNotice message={command.failure?.message ?? null} />
      )}
      {above}
      {note ? <p className="text-xs text-muted">{note}</p> : null}
      <div className="flex min-h-9 flex-wrap items-center justify-between gap-x-3 gap-y-2">
        {figure ?? <span />}
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
          {steps}
        </div>
      </div>
    </StickyActionBar>
  );
}

/** One step of the bar, off while something is typed wrong or is saving. */
export function StepButton({
  desk,
  name,
  main = false,
  off = false,
  children,
  onClick,
  ref,
}: {
  readonly ref?: Ref<HTMLButtonElement> | undefined;
  readonly desk: BarDesk;
  readonly name: string;
  readonly main?: boolean;
  /** Something on the page stands in its way. */
  readonly off?: boolean;
  readonly children: ReactNode;
  readonly onClick: () => void;
}) {
  const t = useTranslations("Sales");
  return (
    <Button
      ref={ref}
      type="button"
      variant={main ? "default" : "outline"}
      className={LOW}
      disabled={
        off ||
        desk.command.busy ||
        desk.typing.problem !== null ||
        desk.conflict !== null
      }
      pending={desk.command.doing(name)}
      pendingLabel={t("saving")}
      onClick={onClick}
    >
      {children}
    </Button>
  );
}

/** A question to somebody else, with what they need to answer it. */
export function AskBox({
  id,
  label,
  value,
  onChange,
  send,
  onSend,
  pending,
  disabled,
  onCancel,
  cancel,
  optional = false,
}: {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly send: ReactNode;
  readonly onSend: () => void;
  readonly pending: boolean;
  readonly disabled: boolean;
  readonly onCancel: () => void;
  readonly cancel: string;
  /** It may also go without words. */
  readonly optional?: boolean;
}) {
  const t = useTranslations("Sales");
  // With its buttons above the bar at the bottom, not only the line typed in.
  const box = useRef<HTMLDivElement>(null);
  const [opens] = useState(value === "");
  useEffect(() => {
    if (opens) box.current?.scrollIntoView?.({ block: "nearest" });
  }, [opens]);
  return (
    <div ref={box} className="grid gap-2">
      <Textarea
        id={id}
        aria-label={label}
        placeholder={label}
        rows={1}
        // Not when they only come back to it: a phone would open the keyboard.
        autoFocus={value === ""}
        maxLength={2_000}
        className={LOW_FIELD}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          className={LOW}
          pending={pending}
          pendingLabel={t("saving")}
          disabled={disabled || (!optional && value.trim() === "")}
          onClick={onSend}
        >
          {send}
        </Button>
        <Button
          type="button"
          variant="ghost"
          className={LOW}
          disabled={pending}
          onClick={onCancel}
        >
          {cancel}
        </Button>
      </div>
    </div>
  );
}

"use client";

import { useTranslations } from "next-intl";
import { useEffect, useId, useState } from "react";

import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Notice } from "@/components/ui/Notice";
import { SELECTED } from "@/components/ui/optionClasses";
import { useAction } from "@/lib/convex/react";
import { cn } from "@/lib/utils";
import { Lead, LOW } from "./parts";
import {
  salesActions,
  type LineMessage,
  type LineSending,
  type SendWay,
} from "./salesApi";
import { WAY_ICON } from "./SendButton";
import type { Desk } from "./useQuotationDesk";
import { isThere, openGroups, type Sending } from "./useSending";

type GroupId = LineMessage["groupId"];
interface Room {
  readonly room: "ENOUGH" | "NOT_ENOUGH" | "NOT_KNOWN";
  readonly left?: number;
  readonly needs?: number;
}

/** What goes to the customer's LINE group, to look at before it does. */
export function LineSheet({
  desk,
  sending,
}: {
  readonly desk: Desk;
  readonly sending: Sending;
}) {
  const { line, lineOpen } = sending;
  return line && lineOpen ? (
    <OpenLineSheet desk={desk} sending={sending} line={line} />
  ) : null;
}

function OpenLineSheet({
  desk,
  sending,
  line,
}: {
  readonly desk: Desk;
  readonly sending: Sending;
  readonly line: LineSending;
}) {
  const t = useTranslations("Sales.line");
  const app = useTranslations("Sales");
  const why = useTranslations("Sales.lineWhy");
  const { quotation, command } = desk;
  const { groups, problem, text, hasLink } = line;
  const free = openGroups(line);
  const [picked, setPicked] = useState<GroupId>();
  const group =
    free.length === 1
      ? free[0]
      : free.find(({ groupId }) => groupId === picked);
  const room = useRoom(quotation.quotationId, group?.groupId);
  const full = room?.room === "NOT_ENOUGH" ? room : null;
  const cannot = problem !== undefined || full !== null;
  const ways: readonly Exclude<SendWay, "LINE">[] = ["PRINT", "EMAIL"];
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => {
        if (!open) sending.closeLine();
      }}
      size="md"
      completionRef={sending.sheet}
      testId="sales-line-sheet"
      title={group ? t("title", { group: group.name }) : t("titleWithoutGroup")}
      cancelLabel={t("cancel")}
      confirmLabel={t("send")}
      pendingLabel={app("saving")}
      confirmIcon={<WAY_ICON.LINE aria-hidden="true" />}
      pending={command.busy}
      confirmDisabled={cannot || group === undefined}
      error={command.failure?.message}
      onConfirm={() => {
        if (group) sending.sendLine(group.groupId);
      }}
    >
      <div className="grid gap-3">
        {problem ? (
          <Notice
            tone="warning"
            title={app("send.noLine", { why: why(problem) })}
          />
        ) : null}
        {full ? (
          <Notice
            tone="warning"
            title={t("notEnough")}
            body={t("notEnoughBody", {
              needs: full.needs ?? 0,
              left: full.left ?? 0,
            })}
          />
        ) : null}
        {!problem && groups.length > 1 ? (
          <Groups line={line} value={group?.groupId} onChange={setPicked} />
        ) : null}
        {text && !problem ? (
          <div className="grid gap-1">
            <Lead>{t("words")}</Lead>
            <div
              lang="th"
              className="rounded-lg bg-raised px-3 py-2.5 text-sm leading-6 wrap-anywhere whitespace-pre-line"
            >
              {text}
            </div>
            <p className="text-xs text-muted">
              {t(hasLink ? "withLink" : "withoutLink")}
            </p>
          </div>
        ) : null}
        {cannot ? (
          <div className="flex flex-wrap gap-2">
            {ways.map((way) => {
              const Icon = WAY_ICON[way];
              return (
                <Button
                  key={way}
                  type="button"
                  variant="outline"
                  className={LOW}
                  disabled={command.busy}
                  onClick={() => {
                    sending.closeLine();
                    sending.choose(way);
                  }}
                >
                  <Icon aria-hidden="true" />
                  {app(`send.${way}`)}
                </Button>
              );
            })}
          </div>
        ) : null}
      </div>
    </ConfirmDialog>
  );
}

/** Asked only when there is a choice. One that cannot be used says why. */
function Groups({
  line: { groups, messages },
  value,
  onChange,
}: {
  readonly line: LineSending;
  readonly value: GroupId | undefined;
  readonly onChange: (groupId: GroupId) => void;
}) {
  const t = useTranslations("Sales.line");
  const why = useTranslations("Sales.lineWhy");
  const name = useId();
  return (
    <fieldset className="grid gap-1.5">
      <legend className="mb-1.5 text-xs font-medium text-muted">
        {t("which")}
      </legend>
      {groups.map(({ groupId, name: group, problem }) => {
        const there = messages.some(
          (one) => one.groupId === groupId && isThere(one),
        );
        const off = problem ? why(problem) : there ? t("hasIt") : null;
        return (
          <label
            key={groupId}
            className={cn(
              "flex min-h-10 cursor-pointer items-center gap-2.5 rounded-md border border-border px-3 py-1.5 text-sm has-focus-visible:outline-2 has-focus-visible:outline-ring has-disabled:cursor-not-allowed has-disabled:text-muted",
              value === groupId && SELECTED,
            )}
          >
            <input
              type="radio"
              name={name}
              checked={value === groupId}
              disabled={off !== null}
              onChange={() => onChange(groupId)}
            />
            <span className="min-w-0 wrap-anywhere">
              {group}
              {off ? <span className="block text-xs">{off}</span> : null}
            </span>
          </label>
        );
      })}
    </fieldset>
  );
}

/** Whether LINE's month has room for this group. It only asks. */
function useRoom(
  quotationId: Desk["quotation"]["quotationId"],
  groupId: GroupId | undefined,
): Room | undefined {
  const check = useAction(salesActions.checkLineLimit);
  const [answer, setAnswer] = useState<{
    readonly groupId: GroupId;
    readonly room: Room;
  }>();
  useEffect(() => {
    if (groupId === undefined) return;
    let open = true;
    check({ quotationId, groupId })
      .then((found) => {
        if (open && found.ok) setAnswer({ groupId, room: found.value });
      })
      // Not known: sending answers for itself.
      .catch(() => {});
    return () => {
      open = false;
    };
  }, [check, quotationId, groupId]);
  return answer?.groupId === groupId ? answer?.room : undefined;
}

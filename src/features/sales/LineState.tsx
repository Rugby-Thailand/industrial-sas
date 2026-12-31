"use client";

import { Check, Clock, TriangleAlert, Undo2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";

import { StepButton } from "./DeskBar";
import type { LineMessage, LineSending } from "./salesApi";
import type { Desk } from "./useQuotationDesk";
import type { Sending } from "./useSending";

/**
 * Where the message is, for each group. The server says what can still be
 * done, so Undo is right after opening the page again too.
 */
export function LineState({
  desk,
  sending,
  line,
}: {
  readonly desk: Desk;
  readonly sending: Sending;
  readonly line: LineSending;
}) {
  const t = useTranslations("Sales.line");
  // One that was taken back says so by not being there.
  const messages = line.messages.filter(({ state }) => state !== "TAKEN_BACK");
  if (messages.length === 0) return null;
  return (
    <ul
      aria-label={t("messages")}
      data-testid="sales-line-state"
      className="divide-y divide-border rounded-lg border border-border"
    >
      {messages.map((message) => (
        <Message
          key={message.messageId}
          desk={desk}
          sending={sending}
          message={message}
        />
      ))}
    </ul>
  );
}

function Message({
  desk,
  sending,
  message,
}: {
  readonly desk: Desk;
  readonly sending: Sending;
  readonly message: LineMessage;
}) {
  const t = useTranslations("Sales.line");
  const why = useTranslations("Sales.lineWhy");
  const { quotation, may, format } = desk;
  const { state, reason, groupId, groupName, canTakeBack, messageId } = message;
  const [now] = useState(Date.now);
  const group = { group: groupName };
  const unsure = reason === "LINE_NOT_SURE";
  // After that LINE no longer knows the message, and it could arrive twice.
  const tooLate = unsure && (message.sendAgainUntil ?? 0) < now;
  const again =
    state === "FAILED" &&
    reason !== "LINE_NOT_NEEDED" &&
    !tooLate &&
    may("send");
  const at = message.finishedAt ?? message.queuedAt;

  let icon: ReactNode;
  let title: string;
  let body: string | null = null;
  if (state === "SENT") {
    icon = <Check aria-hidden="true" className="text-success" />;
    title = t("sent", { ...group, when: format.when(at) });
  } else if (state === "WAITING") {
    icon = <Clock aria-hidden="true" className="text-pending" />;
    title = t(canTakeBack ? "leaving" : "onItsWay", group);
  } else {
    icon = <TriangleAlert aria-hidden="true" className="text-warning" />;
    title = t(unsure ? "notSure" : "notSent", group);
    body = unsure
      ? t(tooLate ? "notSureLate" : "notSureBody")
      : why(reason ?? "OTHER");
  }
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2 text-sm">
      <div
        role="status"
        className="flex min-w-0 flex-[1_1_12rem] gap-2 [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0"
      >
        {icon}
        <div className="min-w-0 wrap-anywhere">
          <p className="font-medium">{title}</p>
          {body ? <p className="text-muted">{body}</p> : null}
        </div>
      </div>
      {canTakeBack ? (
        <StepButton
          desk={desk}
          name="undo"
          onClick={() =>
            void desk.run(
              "undo",
              messageId,
              quotation.revision,
              (ids) => desk.writes.takeSendingBack({ ...ids, messageId }),
              desk.follow,
            )
          }
        >
          <Undo2 aria-hidden="true" />
          {t("undo")}
        </StepButton>
      ) : again ? (
        <StepButton
          desk={desk}
          name={`line:${groupId}`}
          main={!unsure}
          onClick={() => sending.sendLine(groupId)}
        >
          {t(unsure ? "notThere" : "sendAgain")}
        </StepButton>
      ) : null}
    </li>
  );
}

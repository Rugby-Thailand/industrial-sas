"use client";

import { CircleAlert, CircleCheck, PackageCheck, Truck } from "lucide-react";
import { useTranslations } from "next-intl";

import { Link } from "@/i18n/navigation";
import { palletRoadPath } from "@/lib/storageMapPaths";
import { cn } from "@/lib/utils";
import { useAnsweredAt, useMinute, useTimes } from "../chatWords";
import type { Chat, ChatMessage } from "../lineApi";

type Delivery = NonNullable<ChatMessage["delivery"]>;

/** What happened to a delivery: a quiet line between the messages. */
export function Note({
  delivery: { page, number, pallets },
  about,
  time,
}: {
  readonly delivery: Delivery;
  readonly about: NonNullable<Delivery["about"]>;
  readonly time: string;
}) {
  const t = useTranslations("CustomerLine.thread");
  const Icon = about === "LEFT" ? Truck : PackageCheck;
  const body = (
    <>
      <Icon aria-hidden="true" className="size-3.5 shrink-0" />
      <span className="wrap-anywhere">
        {t.rich(about, {
          // What there is to tap on.
          strong: (words) => (
            <span className={page && "text-link"}>{words}</span>
          ),
          number,
          pallets,
          time,
        })}
      </span>
    </>
  );
  const line =
    "flex min-h-8 max-w-[85%] items-center gap-1.5 text-xs text-muted tabular-nums";
  return page ? (
    <Link
      href={palletRoadPath({
        sendingId: page.dispatchId,
        warehouseId: page.warehouseId,
      })}
      className={cn(
        line,
        "relative rounded-sm px-1 underline-offset-4 focus-ring after:absolute after:-inset-1 after:content-[''] hover:underline",
      )}
    >
      {body}
    </Link>
  ) : (
    <p className={line}>{body}</p>
  );
}

/**
 * What was answered to the question, by the customer or by one of us. What the
 * customer pressed stays, and only says so once it does not count any more.
 */
export function Arrived({
  delivery: { said, answered },
  at,
  kind,
}: {
  readonly delivery: Delivery;
  /** When it was asked. */
  readonly at: number;
  readonly kind: Chat["kind"];
}) {
  const t = useTranslations("CustomerLine");
  const answeredAt = useAnsweredAt();
  // Ours came after the customer's, when there are both.
  const answer = said ?? answered;
  if (!answer) return null;
  const all = said?.all ?? true;
  const counts = said !== undefined || answered?.counts === true;
  const Icon = all ? CircleCheck : CircleAlert;
  return (
    <p
      className={cn(
        "flex max-w-[85%] items-center gap-1 px-1 text-xs tabular-nums",
        !counts ? "text-muted" : all ? "text-success" : "text-warning",
      )}
    >
      {counts ? (
        <Icon aria-hidden="true" className="size-3.5 shrink-0" />
      ) : null}
      <span className="wrap-anywhere">
        {t(
          said
            ? all
              ? "thread.saidAll"
              : "thread.saidNotAll"
            : "thread.pressedAll",
          {
            name: answer.by ?? t(said ? "colleague" : `someone.${kind}`),
            time: answeredAt(answer.at, at),
          },
        )}
      </span>
    </p>
  );
}

/** One that leaves at a time says so, until that is there. */
export function OnItsWay({ leavesAt }: { readonly leavesAt: number }) {
  const t = useTranslations("CustomerLine.state");
  const { full } = useTimes();
  return leavesAt > useMinute()
    ? t("leaves", { time: full(leavesAt) })
    : t("WAITING");
}

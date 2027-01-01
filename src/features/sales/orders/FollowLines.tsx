"use client";

import { useMutation } from "convex/react";
import { Truck } from "lucide-react";
import { useTranslations } from "next-intl";
import { Fragment, useState } from "react";

import { useGrantedPermissions } from "@/components/shell/search/useGrantedPermissions";
import { Button } from "@/components/ui/button";
import { ErrorNotice } from "@/components/ui/Notice";
import { Tag } from "@/components/ui/Tag";
import { TextLink } from "@/components/ui/TextLink";
import type { StatusTone } from "@/components/ui/statusTones";
import { canOpenTarget } from "@/lib/navigation";
import { palletJobPath } from "@/lib/storageMapPaths";
import { cn } from "@/lib/utils";
import { amountOf, piecesOf } from "../../../../convex/model/sales/orders";
import { Chip, LOW } from "../parts";
import { KeepDialog } from "./KeepDialog";
import {
  orderWrites,
  type FollowDelivery,
  type FollowLine,
  type OrderFollow,
} from "./orderApi";
import { piecesText } from "./orderModel";
import { itemName, useOrderCommand } from "./useOrderCommand";
import type { OrderDesk } from "./useOrderDesk";

/** Each item with how far each delivery is, and what still waits. */
export function FollowLines({
  desk,
  follow,
  onSend,
}: {
  readonly desk: OrderDesk;
  readonly follow: OrderFollow;
  readonly onSend: (line: number) => void;
}) {
  const t = useTranslations("SalesOrders.follow");
  const several = follow.lines.filter(({ waits }) => waits).length > 1;
  return (
    <>
      {follow.lines.map((line) => (
        <Line
          key={line.no}
          desk={desk}
          line={line}
          // With one item that waits, the button is the bar's.
          {...(several ? { onSend: () => onSend(line.no) } : {})}
        />
      ))}
      {follow.more ? (
        <p className="text-xs text-muted">{t("moreArrived")}</p>
      ) : null}
    </>
  );
}

function useMayOpenJobs() {
  return canOpenTarget({ key: "planner.palletJobs" }, useGrantedPermissions());
}

function OtherProducts({ jobs }: { readonly jobs: FollowDelivery["jobs"] }) {
  const t = useTranslations("SalesOrders.follow");
  return jobs.map((job) =>
    job.otherProduct && !job.cancelled ? (
      <p key={job.jobId} className="text-xs wrap-anywhere text-warning">
        {t("otherProduct", {
          number: job.number,
          name: job.otherProduct.name,
        })}
      </p>
    ) : null,
  );
}

/** The jobs of an item, as links for who may open the Jobs page. */
function Jobs({
  desk,
  line,
}: {
  readonly desk: OrderDesk;
  readonly line: number;
}) {
  const t = useTranslations("SalesOrders.follow");
  const mayOpen = useMayOpenJobs();
  const jobs = desk.order.jobs.filter((one) => one.line === line);
  if (jobs.length === 0) return null;
  return (
    <p className="text-xs text-muted">
      {t("jobs", { count: jobs.length })}{" "}
      {jobs.map(({ jobId, warehouseId, number }, index) => (
        <Fragment key={jobId}>
          {index > 0 ? ", " : null}
          {mayOpen ? (
            <TextLink href={palletJobPath(jobId, warehouseId)}>
              {number}
            </TextLink>
          ) : (
            <span className="tabular-nums">{number}</span>
          )}
        </Fragment>
      ))}
    </p>
  );
}

function Line({
  desk,
  line,
  onSend,
}: {
  readonly desk: OrderDesk;
  readonly line: FollowLine;
  readonly onSend?: () => void;
}) {
  const t = useTranslations("SalesOrders.follow");
  const { no, unit, quantity, tracked, deliveries, waits, otherJobs } = line;
  const { left, returned } = line;
  const name = itemName(line.text);
  const command = useOrderCommand(`${desk.order.orderId}:${no}`, [], name);
  const total = piecesOf(amountOf(quantity));
  const nothing = !tracked && deliveries.length === 0 && !waits;
  return (
    <section
      aria-label={name}
      data-testid="follow-line"
      className="overflow-hidden rounded-lg border border-border"
    >
      <div className="grid gap-0.5 px-3 py-2.5">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="min-w-0 text-sm font-semibold wrap-anywhere">
            {name}
          </h2>
          <p className="shrink-0 text-sm font-semibold tabular-nums">
            {tracked
              ? t("sent", {
                  sent: piecesText(left),
                  total: piecesText(total),
                  unit,
                })
              : `${piecesText(total)} ${unit}`}
          </p>
        </div>
        {returned ? (
          <p className="text-xs text-warning">
            {t("cameBack", { amount: piecesText(returned) })}
          </p>
        ) : null}
        <Jobs desk={desk} line={no} />
        <OtherProducts jobs={[...(waits?.jobs ?? []), ...otherJobs]} />
        {nothing ? (
          <p className="text-xs text-muted">{t("nothingToMake")}</p>
        ) : null}
      </div>
      {deliveries.length > 0 ? (
        <ul>
          {deliveries.map((delivery) => (
            <Delivery
              key={`${delivery.kind}-${delivery.no}`}
              desk={desk}
              line={line}
              delivery={delivery}
              command={command}
            />
          ))}
        </ul>
      ) : null}
      {waits && desk.order.status !== "CLOSED" ? (
        <Waits
          desk={desk}
          line={line}
          command={command}
          {...(onSend ? { onSend } : {})}
        />
      ) : null}
      {otherJobs.length > 0 ? (
        <p className="border-t border-border bg-warning-surface px-3 py-2 text-xs">
          {t("otherJobs", {
            count: otherJobs.length,
            numbers: otherJobs.map(({ number }) => number).join(", "),
          })}
        </p>
      ) : null}
      {command.failure ? (
        <div className="border-t border-border p-2">
          <ErrorNotice message={command.failure.message} />
        </div>
      ) : null}
    </section>
  );
}

type Command = ReturnType<typeof useOrderCommand>;

const TONE: Readonly<Record<FollowDelivery["state"], StatusTone>> = {
  NO_DAY: "neutral",
  ASKED: "warning",
  WAITING: "neutral",
  PACKED: "accent",
  HERE: "accent",
  LEFT: "success",
  ARRIVED: "success",
};

function Delivery({
  desk,
  line: { tracked, unit },
  delivery,
  command,
}: {
  readonly desk: OrderDesk;
  readonly line: FollowLine;
  readonly delivery: FollowDelivery;
  readonly command: Command;
}) {
  const t = useTranslations("SalesOrders.follow");
  const app = useTranslations("SalesOrders");
  const { order, format, may, who, rights } = desk;
  const takeBack = useMutation(orderWrites.takeBack);
  const {
    kind,
    no,
    state,
    pieces,
    on,
    wantedOn,
    place,
    here,
    left,
    returned = 0,
    short,
    jobs,
    shipments,
    mayTakeBack,
  } = delivery;
  // All of it came back: that is where it is now, not with them.
  const allBack = returned >= pieces;
  const cameBack = t("cameBack", { amount: piecesText(returned) });
  const word = () => {
    if (allBack) return cameBack;
    switch (state) {
      case "ASKED":
        return rights.has("PLAN")
          ? t("state.toAnswer")
          : t("state.asked", { name: who("PLAN").name });
      case "PACKED":
        return here === 0 && left > 0
          ? t("state.partLeft", { amount: piecesText(left) })
          : t("state.packed", { amount: piecesText(here) });
      case "HERE":
        return left > 0
          ? t("state.partLeft", { amount: piecesText(left) })
          : t("state.here");
      default:
        return t(`state.${state}`);
    }
  };
  // A job that got another day on the Jobs page.
  const moved = jobs.filter(
    (job) => !job.cancelled && job.deliveryOn !== null && job.deliveryOn !== on,
  );
  const done = state === "LEFT" || state === "ARRIVED";
  // When closing left nothing, the order keeps its deliveries. They are not late.
  const closed = order.status === "CLOSED" && !done;
  const gone = done ? 1 : Math.min(1, (here + left) / pieces);
  return (
    <li className="grid gap-1 border-t border-border px-3 py-2.5">
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <div className="min-w-0 text-sm">
          <p className="font-semibold tabular-nums">
            {format.weekday(on)}, {piecesText(pieces)} {unit}
          </p>
          {place ? (
            <p className="text-xs wrap-anywhere text-muted">{place}</p>
          ) : null}
        </div>
        {tracked ? (
          <Tag tone={allBack ? "warning" : closed ? "neutral" : TONE[state]}>
            {closed && !allBack ? t("state.closed") : word()}
          </Tag>
        ) : null}
      </div>
      {tracked && !closed ? (
        <div
          aria-hidden="true"
          className="h-1.5 overflow-hidden rounded-full bg-data-track"
        >
          <div
            className={cn(
              "h-full",
              allBack ? "bg-badge-warning" : done ? "bg-success" : "bg-data-1",
            )}
            style={{ width: `${Math.round(gone * 100)}%` }}
          />
        </div>
      ) : null}
      {returned > 0 && !(allBack && tracked) ? (
        <p className="text-xs text-warning">{cameBack}</p>
      ) : null}
      {wantedOn ? (
        <p className="text-xs text-muted">
          {t("askedFor", { day: format.weekday(wantedOn) })}
        </p>
      ) : null}
      {moved.map((job) => (
        <p key={job.jobId} className="text-xs text-warning">
          {t("jobDay", {
            number: job.number,
            day: format.weekday(job.deliveryOn!),
          })}
        </p>
      ))}
      <OtherProducts jobs={jobs} />
      {shipments.length > 0 ? (
        <p className="text-xs text-muted">
          {t("fromStock", {
            numbers: shipments.map((one) => one.number).join(", "),
          })}
        </p>
      ) : null}
      {short > 0 && !closed ? (
        <p className="text-xs text-danger">
          {t("short", { amount: piecesText(short) })}
        </p>
      ) : null}
      {kind === "SEND" && mayTakeBack && may("sendSome") ? (
        <div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className={cn(LOW, "-ml-2")}
            disabled={command.busy}
            pending={command.doing(`takeBack:${no}`)}
            pendingLabel={app("saving")}
            onClick={() =>
              void command.run(
                `takeBack:${no}`,
                order.revision,
                (requestId) =>
                  takeBack({
                    requestId,
                    orderId: order.orderId,
                    expectedRevision: order.revision,
                    send: no,
                  }),
                desk.land,
              )
            }
          >
            {t("takeBack")}
          </Button>
        </div>
      ) : null}
    </li>
  );
}

/** What has no day yet, how far it is, and the reminder for boxes kept long. */
function Waits({
  desk,
  line,
  command,
  onSend,
}: {
  readonly desk: OrderDesk;
  readonly line: FollowLine;
  readonly command: Command;
  readonly onSend?: () => void;
}) {
  const t = useTranslations("SalesOrders.follow");
  const app = useTranslations("SalesOrders");
  const { order, format, may } = desk;
  const keep = useMutation(orderWrites.keep);
  const [keeps, setKeeps] = useState(false);
  const { pieces, here, toMake, ready } = line.waits!;
  const notMade = Math.max(0, pieces - here - toMake);
  const day = (instant: number) => format.weekday(format.dayOf(instant));
  const sends = may("sendSome");
  return (
    <div
      className={cn(
        "grid gap-1.5 border-t border-border px-3 py-2.5 text-sm",
        ready?.due && "border-l-[3px] border-l-badge-warning",
      )}
    >
      <p className="font-semibold tabular-nums">
        {t("waits", { amount: piecesText(pieces), unit: line.unit })}
      </p>
      {ready?.due ? (
        <p className="text-warning">
          {t("readyLong", { amount: piecesText(here), day: day(ready.since) })}
        </p>
      ) : (
        <ul className="text-xs text-muted">
          {here > 0 ? (
            <li>{t("keptHere", { amount: piecesText(here) })}</li>
          ) : null}
          {toMake > 0 ? (
            <li>{t("toMake", { amount: piecesText(toMake) })}</li>
          ) : null}
          {notMade > 0 && line.tracked ? (
            <li>
              {t(line.whenNeeded ? "madeWhenNeeded" : "nobodyMakes", {
                amount: piecesText(notMade),
              })}
            </li>
          ) : null}
          {ready ? (
            <li>
              {ready.until
                ? t("keptUntil", { day: format.weekday(ready.until) })
                : t("remindsOn", { day: day(ready.remindAt) })}
            </li>
          ) : null}
        </ul>
      )}
      {sends && (ready || onSend) ? (
        <div className="flex flex-wrap gap-2">
          {onSend ? (
            <Chip onClick={onSend} disabled={command.busy}>
              <Truck aria-hidden="true" />
              {t("sendSome")}
            </Chip>
          ) : null}
          {ready ? (
            <>
              <Chip
                disabled={command.busy}
                pending={command.doing("keep")}
                pendingLabel={app("saving")}
                onClick={() =>
                  void command.run(
                    "keep",
                    order.revision,
                    (requestId) =>
                      keep({
                        requestId,
                        orderId: order.orderId,
                        expectedRevision: order.revision,
                        line: line.no,
                      }),
                    desk.land,
                  )
                }
              >
                {t("askedThem")}
              </Chip>
              <Chip disabled={command.busy} onClick={() => setKeeps(true)}>
                {t("keepUntil")}
              </Chip>
            </>
          ) : null}
        </div>
      ) : null}
      {keeps ? (
        <KeepDialog
          desk={desk}
          line={line.no}
          item={itemName(line.text)}
          onClose={() => setKeeps(false)}
        />
      ) : null}
    </div>
  );
}

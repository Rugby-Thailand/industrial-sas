"use client";

import { useMutation } from "convex/react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";

import { Input } from "@/components/ui/input";
import { addDays } from "../../../../convex/model/hr/calendar";
import { LOW_FIELD, Named } from "../parts";
import { FollowDialog } from "./FollowDialog";
import { orderWrites } from "./orderApi";
import { useOrderCommand } from "./useOrderCommand";
import type { OrderDesk } from "./useOrderDesk";

/** The customer said how long to keep the boxes: quiet until that day. */
export function KeepDialog({
  desk,
  line,
  item,
  onClose,
}: {
  readonly desk: OrderDesk;
  readonly line: number;
  readonly item: string;
  readonly onClose: () => void;
}) {
  const t = useTranslations("SalesOrders.keep");
  const id = useId();
  const { order, format } = desk;
  const command = useOrderCommand(`${order.orderId}:keep:${line}`, [], item);
  const keep = useMutation(orderWrites.keep);
  const [until, setUntil] = useState("");
  const tomorrow = format.today ? addDays(format.today, 1) : undefined;
  return (
    <FollowDialog
      title={t("title", { item })}
      dirty={until !== ""}
      discard={() => setUntil("")}
      command={command}
      send={t("save")}
      ready={until !== ""}
      onClose={onClose}
      onSend={(done) =>
        void command.run(
          "keep",
          [order.revision, until],
          (requestId) =>
            keep({
              requestId,
              orderId: order.orderId,
              expectedRevision: order.revision,
              line,
              until,
            }),
          done,
        )
      }
    >
      <Named id={id} label={t("until")}>
        <Input
          id={id}
          type="date"
          min={tomorrow}
          className={LOW_FIELD}
          value={until}
          onChange={(event) => setUntil(event.target.value)}
        />
      </Named>
    </FollowDialog>
  );
}

"use client";

import { useMutation } from "convex/react";
import { useTranslations } from "next-intl";

import { useQuery_experimental } from "@/lib/convex/react";
import { WHOLE_BPS } from "../../../convex/model/sales/money";
import { bpsText, readBps } from "./numbers";
import { NumberSetting } from "./NumberSetting";
import { salesRefs, salesWrites } from "./salesApi";

/** Under how much profit a price needs a yes: only the approver sets it. */
export function LimitSetting() {
  const t = useTranslations("Sales.limit");
  const answer = useQuery_experimental({ query: salesRefs.limit, args: {} });
  const save = useMutation(salesWrites.saveLimit);
  if (answer.status !== "success" || !answer.data.ok) return null;
  const { lowPriceBps, version } = answer.data.value;
  return (
    <NumberSetting
      scope="sales-limit"
      words={{
        now: t("now", { percent: bpsText(lowPriceBps) }),
        change: t("change"),
        title: t("title"),
        body: t("body"),
        field: t("field"),
        invalid: t("invalid"),
        notSaved: t("notSaved"),
        cancel: t("cancel"),
        save: t("save"),
        saving: t("saving"),
      }}
      value={bpsText(lowPriceBps)}
      version={version}
      parse={(text) => {
        const read = readBps(text);
        return read !== null && read < WHOLE_BPS ? read : null;
      }}
      save={(read, expectedVersion, requestId) =>
        save({ requestId, lowPriceBps: read, expectedVersion })
      }
    />
  );
}

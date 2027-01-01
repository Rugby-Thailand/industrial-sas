"use client";

import { useMutation } from "convex/react";
import { useTranslations } from "next-intl";

import { useQuery_experimental } from "@/lib/convex/react";
import { WHOLE_BPS } from "../../../convex/model/sales/money";
import { bpsText, readBps } from "./numbers";
import { NumberSetting } from "./NumberSetting";
import { queryValue } from "./queryAnswer";
import { firstName, useRoundedNow } from "./salesAccess";
import { salesRefs, salesWrites } from "./salesApi";

/** Under how much profit a price needs a yes: only the approver sets it. */
export function LimitSetting() {
  const t = useTranslations("Sales.limit");
  const reminder = useTranslations("Sales.reminder");
  const at = useRoundedNow();
  const answer = useQuery_experimental({
    query: salesRefs.limit,
    args: { at },
  });
  const save = useMutation(salesWrites.saveLimit);
  const setting = queryValue(answer);
  if (!setting) return null;
  const { lowPriceBps, mineBps, lowered, version } = setting;
  // Somebody else's yes to a lower limit is saving it, as it is or changed.
  const waitsForMe = lowered !== undefined && !lowered.mine;
  const note = waitsForMe
    ? t("theirs", {
        name: firstName(lowered.by),
        percent: bpsText(lowered.fromBps),
      })
    : mineBps === lowPriceBps
      ? undefined
      : t("yours", { percent: bpsText(mineBps) });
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
      note={note}
      conflict={reminder("conflict")}
      maySaveSame={waitsForMe}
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

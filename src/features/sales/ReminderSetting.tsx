"use client";

import { useMutation } from "convex/react";
import { useTranslations } from "next-intl";

import { useQuery_experimental } from "@/lib/convex/react";
import { DELIVERY_LIMITS } from "../../../convex/model/sales/deliveries";
import { NumberSetting } from "./NumberSetting";
import { orderRefs, orderWrites } from "./orders/orderApi";
import { queryValue } from "./queryAnswer";

/** A whole number of days the server takes. */
const readDays = (text: string) => {
  const days = /^\d+$/u.test(text.trim()) ? Number(text) : 0;
  return days >= 1 && days <= DELIVERY_LIMITS.remindDays ? days : null;
};

/**
 * After how many days boxes kept for a customer come back to Customer contact,
 * who alone sets it. It stands beside the other setting of the sales work.
 */
export function ReminderSetting() {
  const t = useTranslations("Sales.reminder");
  const answer = useQuery_experimental({
    query: orderRefs.reminder,
    args: {},
  });
  const save = useMutation(orderWrites.saveReminder);
  const setting = queryValue(answer);
  if (!setting) return null;
  const { remindDays, version } = setting;
  return (
    <NumberSetting
      scope="sales-reminder"
      testId="sales-reminder"
      words={{
        now: t("now", { days: remindDays }),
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
      conflict={t("conflict")}
      value={String(remindDays)}
      version={version}
      parse={readDays}
      save={(days, expectedVersion, requestId) =>
        save({ requestId, remindDays: days, expectedVersion })
      }
    />
  );
}

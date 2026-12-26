"use client";

import { LogOut } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { useCan } from "@/hooks/useCan";
import { useHrQuery } from "@/hooks/useHrQuery";
import { hrRefs } from "@/lib/convex/hrApi";
import { ROUTES } from "@/lib/navigation";

import { RowIcon } from "../parts/RowIcon";
import { shortDate } from "../parts/shortDate";
import { shortName } from "../parts/shortName";
import type { WaitingSource } from "./useWaiting";

/**
 * People who left while a role of theirs is still open, on one row that opens
 * the Access page. It is asked live, so the row goes once access is closed.
 */
export function useLeavers(): WaitingSource {
  const t = useTranslations("Hr.waiting");
  const locale = useLocale();
  const asks = useCan("accessAdministration", "read");
  const answer = useHrQuery(hrRefs.leaversWithRoles, asks ? {} : "skip", false);
  const leavers = asks && answer?.ok ? answer.value.leavers : [];
  const [latest] = leavers;
  return {
    loading: asks && answer === undefined,
    failed: asks && answer?.ok === false,
    items:
      latest === undefined
        ? []
        : [
            {
              key: "leavers",
              leading: <RowIcon icon={LogOut} />,
              title: t("leavers"),
              facts:
                leavers.length === 1
                  ? t("lastDay", {
                      name: shortName(latest.displayName),
                      date: shortDate(latest.lastWorkingDate, locale),
                    })
                  : t("people", { count: leavers.length }),
              href: ROUTES.access,
            },
          ],
  };
}

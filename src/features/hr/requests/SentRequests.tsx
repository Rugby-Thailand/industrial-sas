"use client";

import { useTranslations } from "next-intl";

import { OutcomeGate } from "@/components/system/DataGate";
import { Button } from "@/components/ui/button";
import { RowList } from "@/components/ui/ListRow";
import { useHrQuery } from "@/hooks/useHrQuery";
import { useKeptResult } from "@/hooks/useKeptResult";
import { updateBrowserQuery } from "@/lib/browser/history";
import { hrRefs } from "@/lib/convex/hrApi";
import { useQueryParams, useUrlBackedState } from "@/lib/deepLink";

import { HrInlineError } from "../HrShared";
import { SentRow } from "./SentRow";

const PAGE = 20;
/** The most the server gives in one answer. */
export const MOST = 99;

/** Everything the person asked for, the last one first. */
export function SentRequests() {
  const t = useTranslations("Hr.requestForm");
  // `?show=` keeps a longer list after a request was opened and closed.
  const wanted = Number(useQueryParams().get("show"));
  const fromUrl =
    Number.isInteger(wanted) && wanted > PAGE ? Math.min(MOST, wanted) : PAGE;
  const [limit, setLimit] = useUrlBackedState(String(fromUrl), fromUrl);
  const outcome = useHrQuery(hrRefs.myRequests, { limit }, false);
  const kept = useKeptResult(outcome, "sent", String(limit));
  return (
    <OutcomeGate outcome={kept.data}>
      {({ value }) =>
        !value.ok ? (
          <HrInlineError code={value.code} />
        ) : value.items.length === 0 ? (
          <p className="py-6 text-sm leading-6 text-muted">
            {t("nothingSent")}
          </p>
        ) : (
          <div className="max-w-3xl space-y-2">
            <RowList flush className="[--row-height:2.75rem]">
              {value.items.map((item) => (
                <SentRow
                  key={item.id}
                  item={item}
                  employeeId={value.employeeId}
                  today={value.today}
                />
              ))}
            </RowList>
            {!value.complete && limit < MOST ? (
              <Button
                type="button"
                variant="ghost"
                className="-ml-2 text-link"
                pending={kept.stale}
                onClick={() => {
                  const next = Math.min(MOST, limit + 2 * PAGE);
                  setLimit(next);
                  updateBrowserQuery(
                    (query) => query.set("show", String(next)),
                    {
                      mode: "replace",
                    },
                  );
                }}
              >
                {t("showMore")}
              </Button>
            ) : null}
          </div>
        )
      }
    </OutcomeGate>
  );
}

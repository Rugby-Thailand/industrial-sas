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
import { cn } from "@/lib/utils";

import { HrInlineError } from "../HrShared";
import type { MyRequest } from "./look";
import { SentRow } from "./SentRow";

const PAGE = 20;
/** The most the server gives in one answer; older ones follow in another. */
const MOST = 99;

/** Everything the person asked for, the last one first. */
export function SentRequests() {
  // `?show=` keeps a longer list after a request was opened and closed.
  const wanted = Number(useQueryParams().get("show"));
  const fromUrl = Number.isSafeInteger(wanted) && wanted > PAGE ? wanted : PAGE;
  const [show, setShow] = useUrlBackedState(String(fromUrl), fromUrl);
  return (
    <div className="max-w-3xl">
      <Sent
        show={show}
        onMore={() => {
          const next = show + 2 * PAGE;
          setShow(next);
          updateBrowserQuery((query) => query.set("show", String(next)), {
            mode: "replace",
          });
        }}
      />
    </div>
  );
}

/** One answer of the server, and below it whatever was sent before that. */
function Sent({
  show,
  after,
  onMore,
}: {
  /** How many are asked for from here on. */
  readonly show: number;
  /** The answer above this one. */
  readonly after?: readonly MyRequest[];
  readonly onMore: () => void;
}) {
  const t = useTranslations("Hr.requestForm");
  // The last one above is asked for again, so that nothing falls between.
  const again = after === undefined ? 0 : 1;
  const limit = Math.min(MOST, show + again);
  const rest = show + again - limit;
  const before = after?.at(-1)?.submittedAt;
  const outcome = useHrQuery(
    hrRefs.myRequests,
    { limit, ...(before === undefined ? {} : { before }) },
    false,
  );
  const kept = useKeptResult(outcome, "sent", `${limit}:${before}`);
  return (
    <OutcomeGate outcome={kept.data}>
      {({ value }) => {
        if (!value.ok) return <HrInlineError code={value.code} />;
        const items = value.items.filter(
          (item) => !after?.some(({ id }) => id === item.id),
        );
        return items.length === 0 ? (
          after === undefined ? (
            <p className="py-6 text-sm leading-6 text-muted">
              {t("nothingSent")}
            </p>
          ) : null
        ) : (
          <>
            <RowList
              flush
              className={cn(
                "[--row-height:2.75rem]",
                after !== undefined && "border-t border-border",
              )}
            >
              {items.map((item) => (
                <SentRow
                  key={item.id}
                  item={item}
                  employeeId={value.employeeId}
                  today={value.today}
                />
              ))}
            </RowList>
            {value.complete ? null : rest > 0 ? (
              <Sent show={rest} after={value.items} onMore={onMore} />
            ) : (
              <Button
                type="button"
                variant="ghost"
                className="mt-2 -ml-2 text-link"
                pending={kept.stale}
                onClick={onMore}
              >
                {t("showMore")}
              </Button>
            )}
          </>
        );
      }}
    </OutcomeGate>
  );
}

"use client";

import { Pencil } from "lucide-react";
import { useTranslations } from "next-intl";

import { OutcomeGate } from "@/components/system/DataGate";
import { Button } from "@/components/ui/button";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { useHrQuery } from "@/hooks/useHrQuery";
import { useKeptResult } from "@/hooks/useKeptResult";
import { Link } from "@/i18n/navigation";
import { updateBrowserQuery } from "@/lib/browser/history";
import { hrRefs } from "@/lib/convex/hrApi";
import { useQueryParams, useUrlBackedState } from "@/lib/deepLink";

import { HrInlineError } from "../HrShared";
import { RowIcon } from "../parts/RowIcon";
import {
  correctHref,
  KIND_ICON,
  requestHref,
  takesCorrection,
  type MyRequest,
} from "./look";
import { RequestStatus } from "./RequestStatus";
import { useRequestWords } from "./useRequestWords";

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
                <SentRow key={item.id} item={item} />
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

function SentRow({ item }: { readonly item: MyRequest }) {
  const t = useTranslations("Hr.requestForm");
  const words = useRequestWords();
  const href = requestHref(item);
  return (
    <ListRow
      leading={<RowIcon icon={KIND_ICON[item.kind]} />}
      title={words.title(item)}
      facts={item.reason || undefined}
      status={<RequestStatus item={item} />}
      {...(href === null ? {} : { href })}
      footer={
        item.note !== undefined || takesCorrection(item) ? (
          <div className="flex flex-wrap items-center gap-x-4 pb-1 pl-11 text-sm leading-6">
            {item.note === undefined ? null : (
              <p className="min-w-0 flex-1 basis-48 wrap-anywhere text-text">
                “{item.note}”
              </p>
            )}
            {takesCorrection(item) ? (
              <Button asChild variant="ghost" className="-ml-3 text-link">
                <Link href={correctHref(item)}>
                  <Pencil aria-hidden="true" />
                  {t("correct")}
                </Link>
              </Button>
            ) : null}
          </div>
        ) : undefined
      }
    />
  );
}

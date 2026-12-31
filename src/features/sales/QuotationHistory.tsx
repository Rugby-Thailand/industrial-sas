"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Timeline } from "@/components/ui/Timeline";
import { useQuery_experimental } from "@/lib/convex/react";
import type { Id } from "../../../convex/_generated/dataModel";
import { Lead, LOW } from "./parts";
import { salesRefs, type HistoryEvent } from "./salesApi";
import { useSalesFormat } from "./useSalesFormat";

/** Everything that happened to a quotation, the newest first. */
export function QuotationHistory({
  quotationId,
}: {
  readonly quotationId: Id<"salesQuotations">;
}) {
  const t = useTranslations("Sales.history");
  const [cursors, setCursors] = useState<readonly (string | undefined)[]>([
    undefined,
  ]);
  return (
    <section className="grid gap-2">
      <Lead>{t("title")}</Lead>
      {cursors.map((cursor, index) => (
        <HistoryPart
          key={cursor ?? ""}
          quotationId={quotationId}
          cursor={cursor}
          onMore={
            index === cursors.length - 1
              ? (next) => setCursors((now) => [...now, next])
              : null
          }
        />
      ))}
    </section>
  );
}

function HistoryPart({
  quotationId,
  cursor,
  onMore,
}: {
  readonly quotationId: Id<"salesQuotations">;
  readonly cursor: string | undefined;
  readonly onMore: ((cursor: string) => void) | null;
}) {
  const t = useTranslations("Sales.history");
  const errors = useTranslations("Sales.errors");
  const { when } = useSalesFormat();
  const answer = useQuery_experimental({
    query: salesRefs.history,
    args: { quotationId, ...(cursor === undefined ? {} : { cursor }) },
  });
  if (answer.status === "pending")
    return (
      <div role="status" className="grid gap-2">
        <Skeleton className="h-5 rounded-sm" />
        <Skeleton className="h-5 rounded-sm" />
      </div>
    );
  if (answer.status === "error" || !answer.data.ok)
    return <p className="text-sm text-muted">{t("notRead")}</p>;
  const { events, cursor: next } = answer.data.value;
  return (
    <>
      <Timeline
        label={t("title")}
        items={events.map((event) => ({
          id: `${event.at}:${event.kind}:${event.versionNo}`,
          title: title(event),
          time: when(event.at),
          at: event.at,
          detail: detail(event),
        }))}
      />
      {next && onMore ? (
        <Button
          type="button"
          variant="ghost"
          className={LOW}
          onClick={() => onMore(next)}
        >
          {t("more")}
        </Button>
      ) : null}
    </>
  );

  function title({ kind, by, byLink, versionNo, way }: HistoryEvent) {
    const key =
      kind === "SENT"
        ? `SENT_${way ?? "PRINT"}`
        : byLink && kind.startsWith("ANSWERED_")
          ? `${kind}_LINK`
          : kind;
    // A newer server may know a kind that this page does not.
    return t.has(key as never)
      ? t(key as "CREATED", { by, versionNo })
      : t("OTHER", { by });
  }
  /** Why LINE did not deliver comes as a code. */
  function detail({ kind, text }: HistoryEvent) {
    if (kind !== "LINE_NOT_SENT") return text;
    return errors(
      text && errors.has(text as never) ? (text as "LINE_OTHER") : "LINE_OTHER",
    );
  }
}

/** The words that came with the last hand-over, such as an answer. */
export function useLastWords(
  quotationId: Id<"salesQuotations">,
  kind: HistoryEvent["kind"],
  wanted: boolean,
): { readonly by: string; readonly text: string } | null {
  const answer = useQuery_experimental({
    query: salesRefs.history,
    args: wanted ? { quotationId } : "skip",
  });
  if (answer.status !== "success" || !answer.data.ok) return null;
  const last = answer.data.value.events.find(
    (event) => !event.kind.startsWith("FILE_"),
  );
  return last?.kind === kind && last.text
    ? { by: last.by, text: last.text }
    : null;
}

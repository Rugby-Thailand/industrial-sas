"use client";

import { Plus } from "lucide-react";
import { NextIntlClientProvider, useLocale, useTranslations } from "next-intl";
import {
  Fragment,
  useEffect,
  useEffectEvent,
  useState,
  type ReactNode,
} from "react";
import { api } from "../../../convex/_generated/api";
import { isMonth } from "../../../convex/model/customers/problems";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { RowList } from "@/components/ui/ListRow";
import { PageHeader } from "@/components/ui/PageHeader";
import { Segmented } from "@/components/ui/Segmented";
import { TabList, tabPanelProps } from "@/components/ui/Tabs";
import { useBusinessDate } from "@/hooks/useBusinessClock";
import { useCan } from "@/hooks/useCan";
import { updateBrowserQuery } from "@/lib/browser/history";
import { useQuery } from "@/lib/convex/react";
import { useQueryParams, useUrlBackedState } from "@/lib/deepLink";
import { ROUTES } from "@/lib/navigation";
import { CustomerGate, CustomerWriteSession } from "./customerAccess";
import { useRecordEditor } from "./CustomerRecordSheet";
import { NewProblemSheet } from "./ProblemForm";
import { ProblemMonth } from "./ProblemMonth";
import { ProblemRow } from "./ProblemRows";
import { ProblemSheet } from "./ProblemSheet";

const TABS = ["open", "done", "month"] as const;
type Tab = (typeof TABS)[number];
const isTab = (value: string | null): value is Tab =>
  TABS.some((tab) => tab === value);

/** What customers said went wrong: open, done, and a month at a time. */
export function ProblemsScreen() {
  const t = useTranslations("CustomerProblems");
  const locale = useLocale();
  const { organization } = useWorkspace();
  const timezone = organization?.timezone;
  return (
    <CustomerGate
      loadingLabel={t("title")}
      frame={
        <PageHeader title={t("title")} backFallbackHref={ROUTES.customers} />
      }
    >
      <CustomerWriteSession>
        <NextIntlClientProvider
          locale={locale}
          {...(timezone === undefined ? {} : { timeZone: timezone })}
        >
          <Problems timezone={timezone} />
        </NextIntlClientProvider>
      </CustomerWriteSession>
    </CustomerGate>
  );
}

function Problems({ timezone }: { readonly timezone: string | undefined }) {
  const t = useTranslations("CustomerProblems");
  const canEdit = useCan("customers", "update");
  const today = useBusinessDate(timezone);
  const params = useQueryParams();
  const asked = params.get("tab");
  const askedMonth = params.get("month") ?? "";
  // Which part is open is in the address, so a link and Back find it again.
  const [view, setView] = useUrlBackedState<{
    readonly tab: Tab;
    readonly mine: boolean;
    /** Empty: this month. */
    readonly month: string;
  }>([asked, params.get("mine"), askedMonth].join("|"), {
    tab: isTab(asked) ? asked : "open",
    mine: params.get("mine") === "1",
    month: isMonth(askedMonth) ? askedMonth : "",
  });
  const show = (change: Partial<typeof view>) => {
    const next = { ...view, ...change };
    setView(next);
    updateBrowserQuery(
      (query) => {
        const values = {
          tab: next.tab === "open" ? "" : next.tab,
          mine: next.tab === "open" && next.mine ? "1" : "",
          month: next.tab === "month" ? next.month : "",
        };
        for (const [key, value] of Object.entries(values))
          if (value) query.set(key, value);
          else query.delete(key);
      },
      { mode: "replace" },
    );
  };
  const opened = useRecordEditor();
  const added = useRecordEditor();

  // The shortcut on Home and in search opens the form at once. It leaves the
  // address first, so Back and a reload do not open it again.
  const wanted = canEdit && params.get("new") === "1";
  const openNew = useEffectEvent(() => {
    updateBrowserQuery((query) => query.delete("new"), { mode: "replace" });
    added.edit(null);
  });
  useEffect(() => {
    if (wanted) openNew();
  }, [wanted]);

  return (
    <>
      <PageHeader
        compact
        title={t("title")}
        backFallbackHref={ROUTES.customers}
      >
        {canEdit ? (
          <Button type="button" onClick={() => added.edit(null)}>
            <Plus aria-hidden="true" />
            {t("save")}
          </Button>
        ) : null}
      </PageHeader>
      <div className="space-y-3">
        <TabList
          id="problems"
          label={t("title")}
          onePanel
          value={view.tab}
          onValueChange={(tab) => show({ tab })}
          tabs={TABS.map((tab) => ({ value: tab, label: t(`tabs.${tab}`) }))}
        />
        <div
          {...tabPanelProps("problems", view.tab, { shared: true })}
          className="space-y-3"
        >
          {view.tab === "month" ? (
            today ? (
              <ProblemMonth
                today={today}
                month={view.month || today.slice(0, 7)}
                onMonth={(month) =>
                  show({ month: month === today.slice(0, 7) ? "" : month })
                }
                onOpen={opened.edit}
              />
            ) : (
              <LedgerPanelStatus state={{ kind: "LOADING" }} />
            )
          ) : (
            <>
              {view.tab === "open" ? (
                <Segmented
                  label={t("whose")}
                  value={view.mine ? "mine" : "all"}
                  onValueChange={(whose) => show({ mine: whose === "mine" })}
                  options={[
                    { value: "all", label: t("all") },
                    { value: "mine", label: t("mine") },
                  ]}
                />
              ) : null}
              <ProblemList
                key={`${view.tab}:${view.mine}`}
                view={
                  view.tab === "done" ? "DONE" : view.mine ? "MINE" : "OPEN"
                }
                onOpen={opened.edit}
              />
            </>
          )}
        </div>
      </div>
      <ProblemSheet control={opened.control} problemId={opened.key} />
      {canEdit ? <NewProblemSheet control={added.control} /> : null}
    </>
  );
}

type View = "OPEN" | "MINE" | "DONE";

/** A list in pages; each further page is its own live read. */
function ProblemList({
  view,
  onOpen,
}: {
  readonly view: View;
  readonly onOpen: (problemId: string) => void;
}) {
  const [cursors, setCursors] = useState<readonly (string | undefined)[]>([
    undefined,
  ]);
  return cursors.map((cursor, index) => (
    <Fragment key={cursor ?? ""}>
      <ProblemPage
        view={view}
        cursor={cursor}
        onOpen={onOpen}
        // Only the last page can ask for the next one.
        onMore={
          index === cursors.length - 1
            ? (next) => setCursors((now) => [...now, next])
            : undefined
        }
      />
    </Fragment>
  ));
}

function ProblemPage({
  view,
  cursor,
  onOpen,
  onMore,
}: {
  readonly view: View;
  readonly cursor: string | undefined;
  readonly onOpen: (problemId: string) => void;
  readonly onMore: ((cursor: string) => void) | undefined;
}): ReactNode {
  const t = useTranslations("CustomerProblems");
  const outcome = useQuery(api.customers.problems.list, {
    view,
    ...(cursor === undefined ? {} : { cursor }),
  });
  if (outcome === undefined)
    return <LedgerPanelStatus state={{ kind: "LOADING" }} />;
  if (!outcome.ok)
    return (
      <LedgerPanelStatus
        state={{ kind: "DENIED", requestId: outcome.denial.requestId }}
      />
    );
  const { problems, cursor: next } = outcome.value;
  if (!problems.length && cursor === undefined)
    return <EmptyState title={t(`empty.${view}`)} />;
  return (
    <>
      {problems.length ? (
        <RowList>
          {problems.map((problem) => (
            <ProblemRow
              key={problem.problemId}
              problem={problem}
              onOpen={() => onOpen(problem.problemId)}
            />
          ))}
        </RowList>
      ) : null}
      {next !== undefined && onMore ? (
        <Button type="button" variant="outline" onClick={() => onMore(next)}>
          {t("more")}
        </Button>
      ) : null}
    </>
  );
}

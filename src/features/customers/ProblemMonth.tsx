"use client";

import { ArrowLeft, ChevronLeft, ChevronRight } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";
import type { FunctionArgs } from "convex/server";
import { api } from "../../../convex/_generated/api";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { IconButton } from "@/components/ui/IconButton";
import { RowList } from "@/components/ui/ListRow";
import { Notice } from "@/components/ui/Notice";
import { SectionCard } from "@/components/ui/SectionCard";
import { StatStrip } from "@/components/ui/StatStrip";
import { useBusinessDateText } from "@/hooks/useBusinessClock";
import { useWorkflowStep } from "@/hooks/useWorkflowStep";
import type { RefValue } from "@/lib/convex/clientRef";
import { useQuery } from "@/lib/convex/react";
import { PROBLEM_ICONS } from "./ProblemParts";
import { ProblemRow } from "./ProblemRows";

type Behind = FunctionArgs<typeof api.customers.problems.listOfMonth>["behind"];

/** A number as it may be told, and the count its word goes with. */
type Counted = { readonly count: number; readonly shown: string };

const STEP = 50;
/** The server gives no more behind one bar. */
const MOST = 200;

const addMonth = (month: string, step: number) => {
  const [year, number] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(year, number - 1 + step, 1))
    .toISOString()
    .slice(0, 7);
};

/** One month of problems in numbers, each with the problems behind it. */
export function ProblemMonth({
  month,
  today,
  onMonth,
  onOpen,
}: {
  readonly month: string;
  readonly today: string;
  readonly onMonth: (month: string) => void;
  readonly onOpen: (problemId: string) => void;
}) {
  const t = useTranslations("CustomerProblems.month");
  const monthText = useBusinessDateText({ month: "long", year: "numeric" });
  const [behind, setBehind] = useState<{
    readonly title: string;
    readonly what: Behind;
  }>();
  // The list behind a bar takes the whole view, so Back returns to the month.
  const list = useWorkflowStep(
    "behind",
    "customer-problems:behind",
    behind !== undefined,
  );
  const name = monthText(`${month}-01`);
  if (list.active && behind)
    return (
      <section aria-label={behind.title} className="space-y-3">
        <div className="flex items-center gap-2">
          <IconButton label={t("back")} onClick={() => list.back()}>
            <ArrowLeft aria-hidden="true" />
          </IconButton>
          <div className="min-w-0">
            <h2 className="text-base leading-6 font-semibold wrap-anywhere">
              {behind.title}
            </h2>
            <p className="text-xs text-muted">{name}</p>
          </div>
        </div>
        <BehindList month={month} what={behind.what} onOpen={onOpen} />
      </section>
    );
  return (
    <>
      <div className="flex items-center gap-1">
        <IconButton
          label={t("earlier")}
          onClick={() => onMonth(addMonth(month, -1))}
        >
          <ChevronLeft aria-hidden="true" />
        </IconButton>
        <h2
          aria-live="polite"
          className="min-w-36 text-center text-base font-semibold"
        >
          {name}
        </h2>
        <IconButton
          label={t("later")}
          disabled={month >= today.slice(0, 7)}
          onClick={() => onMonth(addMonth(month, 1))}
        >
          <ChevronRight aria-hidden="true" />
        </IconButton>
      </div>
      <Numbers
        month={month}
        onBehind={(title, what) => {
          setBehind({ title, what });
          list.enter();
        }}
      />
    </>
  );
}

function Numbers({
  month,
  onBehind,
}: {
  readonly month: string;
  readonly onBehind: (title: string, what: Behind) => void;
}) {
  const t = useTranslations("CustomerProblems.month");
  const all = useTranslations("CustomerProblems");
  const format = useFormatter();
  const outcome = useQuery(api.customers.problems.month, { month });
  if (outcome === undefined)
    return <LedgerPanelStatus state={{ kind: "LOADING" }} />;
  if (!outcome.ok)
    return (
      <LedgerPanelStatus
        state={{ kind: "DENIED", requestId: outcome.denial.requestId }}
      />
    );
  const found = outcome.value;
  if (found.problems === 0) return <EmptyState title={t("none")} />;
  /** With a plus where not everything was counted: "1+" is more than one. */
  const atLeast = (count: number, more = found.truncated): Counted => ({
    count: more ? Math.max(2, count) : count,
    shown: `${format.number(count)}${more ? "+" : ""}`,
  });
  const ofAllProducts = found.truncated || found.productsTruncated;
  const most = (bars: readonly { readonly problems: number }[]) =>
    Math.max(1, ...bars.map(({ problems }) => problems));
  const kinds = found.kinds;
  const noProduct = [
    ...(found.hiddenProducts > 0
      ? [
          {
            id: "hidden",
            label: t("hiddenProducts"),
            problems: found.hiddenProducts,
            counted: atLeast(found.hiddenProducts, ofAllProducts),
            what: { of: "HIDDEN_PRODUCTS" } as const,
          },
        ]
      : []),
    ...(found.noProduct > 0
      ? [
          {
            id: "none",
            label: t("noProduct"),
            problems: found.noProduct,
            counted: atLeast(found.noProduct),
            what: { of: "NO_PRODUCT" } as const,
          },
        ]
      : []),
  ];
  const ofProducts = [
    ...found.products.map(({ productId, name, problems }) => ({
      id: productId as string,
      label: name,
      problems,
      counted: atLeast(problems),
      what: { of: "PRODUCT", productId } as const,
    })),
    ...noProduct,
  ];
  return (
    <div className="space-y-4">
      {found.truncated ? (
        <Notice
          tone="warning"
          title={t("truncated", { count: found.problems })}
        />
      ) : null}
      <StatStrip
        label={t("numbers")}
        items={[
          {
            id: "problems",
            label: all("title"),
            value: atLeast(found.problems).shown,
            onOpen: () => onBehind(t("all"), { of: "ALL" }),
          },
          {
            id: "pieces",
            label: t("pieces"),
            value: atLeast(found.pieces).shown,
          },
        ]}
      />
      {found.withoutPieces > 0 ? (
        <p className="-mt-2 text-xs text-muted">
          {t("withoutPieces", atLeast(found.withoutPieces))}
        </p>
      ) : null}
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Bars title={t("byKind")}>
          {kinds.map(({ kind, problems, pieces }) => {
            const Icon = PROBLEM_ICONS[kind];
            const label = all(`kinds.${kind}`);
            return (
              <Bar
                key={kind}
                icon={
                  <Icon
                    aria-hidden="true"
                    className="size-4 shrink-0 text-muted"
                  />
                }
                label={label}
                problems={atLeast(problems)}
                pieces={pieces > 0 ? atLeast(pieces) : undefined}
                share={problems / most(kinds)}
                onOpen={() => onBehind(label, { of: "KIND", kind })}
              />
            );
          })}
        </Bars>
        <Bars
          title={t("byCustomer")}
          more={
            found.moreCustomers > 0
              ? t("moreCustomers", atLeast(found.moreCustomers))
              : undefined
          }
        >
          {found.customers.map(({ customerId, name, problems, pieces }) => {
            const label = name ?? all("noName");
            return (
              <Bar
                key={customerId}
                label={label}
                problems={atLeast(problems)}
                pieces={pieces > 0 ? atLeast(pieces) : undefined}
                share={problems / most(found.customers)}
                onOpen={() => onBehind(label, { of: "CUSTOMER", customerId })}
              />
            );
          })}
        </Bars>
        <Bars
          title={t("byProduct")}
          more={
            found.moreProducts > 0
              ? t("moreProducts", atLeast(found.moreProducts, ofAllProducts))
              : found.productsTruncated
                ? t("maybeMoreProducts")
                : undefined
          }
        >
          {ofProducts.map(({ id, label, problems, counted, what }) => (
            <Bar
              key={id}
              label={label}
              problems={counted}
              share={problems / most(ofProducts)}
              onOpen={() => onBehind(label, what)}
            />
          ))}
        </Bars>
      </div>
    </div>
  );
}

function Bars({
  title,
  more,
  children,
}: {
  readonly title: string;
  readonly more?: string | undefined;
  readonly children: ReactNode;
}) {
  return (
    <SectionCard title={title}>
      <ul aria-label={title} className="-mx-2">
        {children}
      </ul>
      {more ? <p className="text-xs text-muted">{more}</p> : null}
    </SectionCard>
  );
}

/** A name, a bar as long as its share of the longest, and the numbers. */
function Bar({
  icon,
  label,
  problems,
  pieces,
  share,
  onOpen,
}: {
  readonly icon?: ReactNode;
  readonly label: string;
  readonly problems: Counted;
  readonly pieces?: Counted | undefined;
  readonly share: number;
  readonly onOpen: () => void;
}) {
  const t = useTranslations("CustomerProblems.month");
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className="grid min-h-11 w-full cursor-pointer grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-2 gap-y-1 rounded-md px-2 py-1.5 text-left focus-ring hover:bg-raised"
      >
        <span className="flex min-w-0 items-center gap-1.5 text-sm">
          {icon}
          <span className="line-clamp-2 min-w-0 wrap-anywhere">{label}</span>
        </span>
        <span className="text-right text-sm tabular-nums">
          <span className="font-semibold">{t("problems", problems)}</span>
          {pieces ? (
            <span className="text-muted"> · {t("ofPieces", pieces)}</span>
          ) : null}
        </span>
        <ChevronRight aria-hidden="true" className="size-4 text-muted" />
        <span aria-hidden="true" className="col-span-3 h-2">
          <span
            className="block h-2 min-w-1 rounded-r-[4px] bg-data-1"
            style={{ width: `${share * 100}%` }}
          />
        </span>
      </button>
    </li>
  );
}

function BehindList({
  month,
  what,
  onOpen,
}: {
  readonly month: string;
  readonly what: Behind;
  readonly onOpen: (problemId: string) => void;
}) {
  const t = useTranslations("CustomerProblems");
  const [take, setTake] = useState(STEP);
  const outcome = useQuery(api.customers.problems.listOfMonth, {
    month,
    behind: what,
    take,
  });
  // The rows that are there stay while more are read.
  const [last, setLast] = useState<
    RefValue<typeof api.customers.problems.listOfMonth> | undefined
  >();
  const value = outcome?.ok ? outcome.value : undefined;
  if (value !== undefined && value !== last) setLast(value);
  const found = value ?? last;
  if (outcome && !outcome.ok)
    return (
      <LedgerPanelStatus
        state={{ kind: "DENIED", requestId: outcome.denial.requestId }}
      />
    );
  if (!found) return <LedgerPanelStatus state={{ kind: "LOADING" }} />;
  const { problems, total, ofFirst } = found;
  return (
    <>
      {ofFirst === undefined ? null : (
        <p className="text-xs text-muted">
          {t("month.ofFirst", { count: ofFirst })}
        </p>
      )}
      <RowList>
        {problems.map((problem) => (
          <ProblemRow
            key={problem.problemId}
            problem={problem}
            onOpen={() => onOpen(problem.problemId)}
          />
        ))}
      </RowList>
      {total > problems.length ? (
        take < MOST ? (
          <Button
            type="button"
            variant="outline"
            disabled={outcome === undefined}
            onClick={() => setTake((now) => Math.min(MOST, now + STEP))}
          >
            {t("more")}
          </Button>
        ) : (
          <p className="text-xs text-muted">
            {t(ofFirst === undefined ? "month.lastOnly" : "month.cutOff", {
              count: problems.length,
            })}
          </p>
        )
      ) : null}
    </>
  );
}

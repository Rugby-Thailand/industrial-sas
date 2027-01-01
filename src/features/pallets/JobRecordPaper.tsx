"use client";

import { useFormatter, useTranslations } from "next-intl";
import type { ComponentProps, ReactNode } from "react";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { PrintSheet } from "@/components/system/PrintSheet";
import { useThaiLetters } from "@/components/system/useThaiLetters";
import { DescriptionList } from "@/components/ui/DescriptionList";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useStockTexts } from "@/features/storageKit";
import type { JobRecordPage } from "@/lib/convex/stockApi";
import { cn } from "@/lib/utils";
import { roundPieces } from "../../../convex/model/stock/shipping";
import type { JobRecordOf } from "./JobRecord";

type Pallet = JobRecordPage["items"][number];
type Change = Pallet["changes"][number];

const DAY = { day: "numeric", month: "short", year: "numeric" } as const;
const CLOCK = { hour: "2-digit", minute: "2-digit", hourCycle: "h23" } as const;

const WEIGHTS = [400, 600];

/**
 * One A4 record of a job for Quality, in place of the sheets of paper FM-PD-02.
 * What was corrected or taken back stands under its pallet, so a number that
 * changed is seen.
 */
export function JobRecordPaper({
  record: { job, items, at },
  onDone,
}: {
  readonly record: JobRecordOf;
  readonly onDone: () => void;
}) {
  const t = useTranslations("PalletsOffice.record");
  const tJobs = useTranslations("PalletsFloor.jobs");
  const format = useFormatter();
  const ready = useThaiLetters(WEIGHTS);
  const { organization } = useWorkspace();
  const zone = organization?.timezone;
  const inZone = zone ? { timeZone: zone } : {};
  const moment = (at: number) =>
    format.dateTime(at, { ...DAY, ...CLOCK, ...inZone });
  const dayOf = (at: number) => format.dateTime(at, { ...DAY, ...inZone });
  // A day has no time zone; a moment is told in the one of the factory.
  const day = (iso: string) =>
    format.dateTime(new Date(`${iso}T00:00:00Z`), { ...DAY, timeZone: "UTC" });
  const number = (pieces: number) => format.number(pieces);
  const sum = (of: (pallet: Pallet) => number) =>
    number(roundPieces(items.reduce((all, pallet) => all + of(pallet), 0)));
  const said = items.filter(({ arrived }) => arrived !== null);
  /** What left and nobody said yet that it arrived. */
  const open = (pieces: number) =>
    pieces ? (
      <span className="block">{t("open", { pieces: number(pieces) })}</span>
    ) : null;
  /** Days and pieces on the left, whose and what on the right. */
  const facts: readonly (readonly [string, string | null])[] = [
    [
      t("leaves"),
      job.deliveryOn === null ? tJobs("noDay") : day(job.deliveryOn),
    ],
    [t("made"), job.madeOn && day(job.madeOn)],
    [
      t("ordered"),
      [
        `${number(job.ordered)} ${job.product.unit}`.trim(),
        ...(job.orderedFirst === null
          ? []
          : [t("orderedFirst", { pieces: job.orderedFirst })]),
      ].join(" · "),
    ],
    [t("customer"), job.customer.name],
    [t("product"), job.product.name],
    [
      t("code"),
      [...new Set([job.product.sku, job.barcode])].filter(Boolean).join(" · "),
    ],
  ];
  return (
    <PrintSheet
      page="A4"
      margin="12mm"
      ready={ready}
      onDone={onDone}
      className="text-[9pt]"
    >
      <div className="flex items-start justify-between gap-6">
        <div className="min-w-0">
          <p>{organization?.name}</p>
          <h1 className="text-[15pt] leading-tight font-semibold">
            {t("title")}
          </h1>
        </div>
        <div className="shrink-0 text-right">
          <p>{t("job")}</p>
          <p className="text-[15pt] leading-tight font-semibold">
            {job.number}
          </p>
        </div>
      </div>
      <div className="mt-3 mb-4 grid grid-cols-2 gap-x-8">
        {[facts.slice(0, 3), facts.slice(3)].map((half, side) => (
          <DescriptionList
            key={side}
            layout="dense"
            items={half.flatMap(([label, value]) =>
              value ? [{ label, value }] : [],
            )}
          />
        ))}
      </div>
      <Table scroll={false} className="border-current text-[8.5pt]">
        <TableHeader className="bg-transparent">
          {/* On every page, so a loose one can be put back to its job. */}
          <Line>
            <Head colSpan={8} className="font-normal">
              {[job.number, job.customer.name].join(" · ")}
            </Head>
          </Line>
          <Line>
            <Head className="w-[6%]">{t("no")}</Head>
            <Head className="w-[16%]">{t("pallet")}</Head>
            <Head className="w-[20%]">{t("packed")}</Head>
            <Head className="w-[17%]">{t("checked")}</Head>
            <Head className="w-[9%]" numeric>
              {t("in")}
            </Head>
            <Head className="w-[14%]" numeric>
              {t("out")}
            </Head>
            <Head className="w-[9%]" numeric>
              {t("arrived")}
            </Head>
            <Head className="w-[9%]" numeric>
              {t("balance")}
            </Head>
          </Line>
        </TableHeader>
        <TableBody>
          {items.map((pallet) => {
            // Undone, written off or lost: nothing of it counts for the job.
            const off = pallet.came === 0;
            const under = pallet.changes.length > 0 || pallet.more;
            return [
              <Line key={pallet.id} joined={under}>
                <Cell>{pallet.no}</Cell>
                <Cell className={cn("font-semibold", off && "line-through")}>
                  {pallet.code}
                  {pallet.others.map((other) => (
                    <span key={other} className="block font-normal">
                      + {other}
                    </span>
                  ))}
                </Cell>
                <Cell>
                  <Signed by={pallet.packed} day={dayOf} />
                </Cell>
                <Cell>
                  <Signed by={pallet.checked} day={dayOf} />
                </Cell>
                <Cell numeric>{number(pallet.came)}</Cell>
                <Cell numeric>
                  {number(pallet.went)}
                  {pallet.wentAt === null ? null : (
                    <span className="block">{dayOf(pallet.wentAt)}</span>
                  )}
                </Cell>
                <Cell numeric>
                  {pallet.arrived === null ? (
                    "—"
                  ) : (
                    <>
                      {number(pallet.arrived)}
                      {open(pallet.open)}
                    </>
                  )}
                </Cell>
                <Cell numeric className="font-semibold">
                  {number(pallet.pieces)}
                </Cell>
              </Line>,
              under ? (
                <Line key={`${pallet.id}:changes`}>
                  <Cell />
                  <Cell colSpan={7}>
                    <ul>
                      {pallet.changes.map((change) => (
                        <li key={change.id}>
                          <ChangeText change={change} moment={moment} />
                        </li>
                      ))}
                      {pallet.more ? <li>{t("moreChanges")}</li> : null}
                    </ul>
                  </Cell>
                </Line>
              ) : null,
            ];
          })}
        </TableBody>
        {/* A foot would be printed on every page, as if it were its sum. */}
        <TableFooter className="table-row-group border-current bg-transparent">
          <Line>
            <Cell colSpan={4}>
              {t("total", { count: items.filter(({ came }) => came).length })}
            </Cell>
            <Cell numeric>{sum(({ came }) => came)}</Cell>
            <Cell numeric>{sum(({ went }) => went)}</Cell>
            <Cell numeric>
              {said.length ? (
                <>
                  {sum(({ arrived }) => arrived ?? 0)}
                  {open(
                    roundPieces(
                      items.reduce((all, pallet) => all + pallet.open, 0),
                    ),
                  )}
                </>
              ) : (
                "—"
              )}
            </Cell>
            <Cell numeric>{sum(({ pieces }) => pieces)}</Cell>
          </Line>
        </TableFooter>
      </Table>
      <p className="mt-3">{t("printed", { when: moment(at) })}</p>
    </PrintSheet>
  );
}

function ChangeText({
  change: { at, by, text, reason, undone },
  moment,
}: {
  readonly change: Change;
  readonly moment: (at: number) => string;
}) {
  const t = useTranslations("PalletsOffice.record");
  const { eventText, reasonText } = useStockTexts();
  return [
    moment(at),
    eventText(text),
    ...(reason ? [reasonText(reason)] : []),
    by,
    ...(undone
      ? [t("undone", { name: undone.by || "?", when: moment(undone.at) })]
      : []),
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Who did it, and on which day. Empty when nobody did. */
function Signed({
  by,
  day,
}: {
  readonly by: Pallet["packed"] | Pallet["checked"];
  readonly day: (at: number) => string;
}) {
  return by ? (
    <>
      {by.by === null ? "—" : by.by || "?"}
      <span className="block">{day(by.at)}</span>
    </>
  ) : (
    "—"
  );
}

const Line = ({
  children,
  joined,
}: {
  readonly children: ReactNode;
  /** The next line belongs to it. */
  readonly joined?: boolean;
}) => (
  <TableRow
    className={cn("border-current", joined && "break-after-avoid border-b-0")}
  >
    {children}
  </TableRow>
);
const Head = ({
  className = "",
  ...props
}: ComponentProps<typeof TableHead>) => (
  <TableHead wrap className={cn("h-auto px-1 py-1", className)} {...props} />
);
const Cell = ({
  className = "",
  ...props
}: ComponentProps<typeof TableCell>) => (
  <TableCell wrap className={cn("h-auto px-1 py-1", className)} {...props} />
);

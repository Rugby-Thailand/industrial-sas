"use client";

import { useTranslations } from "next-intl";
import type { ComponentProps, ReactNode } from "react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { expectedIn } from "../../../../convex/model/stock/counting";
import { useDesk } from "../desk/DeskContext";
import { PrintSheet } from "@/components/system/PrintSheet";
import { useWords } from "../parts/useWords";

/** A list of spots to count with a pen, in walking order. */
export function CountSheet({
  codes,
  blind,
  name,
  onDone,
}: {
  readonly codes: readonly string[];
  /** Leaves out the number in the system. */
  readonly blind: boolean;
  /** What is counted, when it is known. */
  readonly name?: string;
  readonly onDone: () => void;
}) {
  const t = useTranslations("StockCounting.sheet");
  const words = useWords();
  const { board, building } = useDesk();
  const listed = (code: string) => {
    const state = board.stock.byCode.get(code);
    return state ? words.number(expectedIn(state).length) : "";
  };
  return (
    <PrintSheet onDone={onDone}>
      <h1 className="text-xl leading-7 font-semibold">{t("title")}</h1>
      <p className="mb-3">
        {words.line(building.name, name, words.spots(codes.length))}
      </p>
      <div className="mb-4 grid grid-cols-2 gap-10">
        <Blank label={t("date")} />
        <Blank label={t("countedBy")} />
      </div>
      <Table scroll={false} className="border-current">
        <TableHeader className="bg-transparent">
          <Line>
            <Head className="w-[22%]">{t("spot")}</Head>
            {blind ? null : (
              <Head className="w-[18%]" numeric>
                {t("listed")}
              </Head>
            )}
            <Head className="w-[18%]">{t("pallets")}</Head>
            <Head>{t("notes")}</Head>
          </Line>
        </TableHeader>
        <TableBody>
          {codes.map((code) => (
            <Line key={code}>
              <Cell className="font-semibold">{code}</Cell>
              {blind ? null : <Cell numeric>{listed(code)}</Cell>}
              <Cell />
              <Cell />
            </Line>
          ))}
        </TableBody>
      </Table>
      {blind ? <p className="mt-2">{t("blind")}</p> : null}
    </PrintSheet>
  );
}

const Blank = ({ label }: { readonly label: string }) => (
  <p className="border-b border-current pt-4 pb-1">{label}</p>
);
const Line = ({ children }: { readonly children: ReactNode }) => (
  <TableRow className="border-current">{children}</TableRow>
);
const Head = ({
  className = "",
  ...props
}: ComponentProps<typeof TableHead>) => (
  <TableHead className={`h-auto px-1.5 py-1 ${className}`} {...props} />
);
const Cell = ({
  className = "",
  ...props
}: ComponentProps<typeof TableCell>) => (
  // High enough to write in.
  <TableCell wrap className={`h-9 px-1.5 py-1 ${className}`} {...props} />
);

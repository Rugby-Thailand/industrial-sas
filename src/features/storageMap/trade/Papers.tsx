"use client";

import { ClipboardList, FileText, QrCode } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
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
import type { DeliveryNote, ShipmentPage } from "@/lib/convex/stockApi";
import { useDesk } from "../desk/DeskContext";
import { ActionTiles, type ActionTile } from "../parts/ActionTiles";
import { PrintSheet } from "@/components/system/PrintSheet";
import { useWords } from "../parts/useWords";
import type { Walk } from "./useWalk";

/** The papers of a planned shipment, and what else can be done with it. */
export function ShipmentTiles({
  shipment,
  walk,
  more,
}: {
  readonly shipment: ShipmentPage;
  readonly walk: Walk<ShipmentPage["pallets"][number]>;
  readonly more: ActionTile | false;
}) {
  const t = useTranslations("StockTrade.papers");
  const { building, open, setPicked } = useDesk();
  const [paper, setPaper] = useState<"pick" | "note" | null>(null);
  const { pallets } = shipment;
  const some = pallets.length > 0;
  return (
    <>
      <ActionTiles
        actions={[
          some && {
            icon: ClipboardList,
            label: t("pickList"),
            onPress: () => setPaper("pick"),
          },
          some && {
            icon: FileText,
            label: t("deliveryNote"),
            onPress: () => setPaper("note"),
          },
          some && {
            icon: QrCode,
            label: t("labels"),
            onPress: () => {
              setPicked(new Set(pallets.map((pallet) => pallet.id)));
              open({ at: "labels", tab: "pallets" });
            },
          },
          more,
        ]}
      />
      {paper === "pick" ? (
        <PickListPaper
          shipment={shipment}
          walk={walk}
          onDone={() => setPaper(null)}
        />
      ) : paper === "note" ? (
        <NotePaper
          note={{
            to: shipment.to?.name,
            day: shipment.leavesOn,
            from: building.name,
            number: shipment.number,
            reference: shipment.reference,
            pallets,
          }}
          onDone={() => setPaper(null)}
        />
      ) : null}
    </>
  );
}

/** The delivery note of something that left, and what can follow. */
export function SentTiles({
  dispatch,
  more,
}: {
  readonly dispatch: DeliveryNote;
  readonly more: readonly (ActionTile | false)[];
}) {
  const t = useTranslations("StockTrade.papers");
  const [open, setOpen] = useState(false);
  const { site } = dispatch;
  return (
    <>
      <ActionTiles
        actions={[
          {
            icon: FileText,
            label: t("deliveryNote"),
            onPress: () => setOpen(true),
          },
          ...more,
        ]}
      />
      {open ? (
        <NotePaper
          note={{
            to: dispatch.to?.name,
            address: site
              ? [
                  site.name,
                  site.line,
                  [site.subdistrict, site.district].filter(Boolean).join(" "),
                  [site.province, site.postcode].filter(Boolean).join(" "),
                ].filter((line) => line !== undefined && line !== "")
              : [],
            day: dispatch.sentAt,
            from: dispatch.building.name,
            number: dispatch.number,
            reference: dispatch.reference,
            pallets: dispatch.pallets,
          }}
          onDone={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

/** Paper always says the whole date: it is read on another day. */
function usePaperDay() {
  const format = useFormatter();
  return (day: string | number) =>
    format.dateTime(
      new Date(typeof day === "string" ? `${day}T00:00:00Z` : day),
      {
        day: "numeric",
        month: "long",
        year: "numeric",
        // A day has no time zone; a moment is told in the one of the site.
        ...(typeof day === "string" ? { timeZone: "UTC" } : {}),
      },
    );
}

function PickListPaper({
  shipment,
  walk,
  onDone,
}: {
  readonly shipment: ShipmentPage;
  readonly walk: Walk<ShipmentPage["pallets"][number]>;
  readonly onDone: () => void;
}) {
  const t = useTranslations("StockTrade.papers");
  const words = useWords();
  const paperDay = usePaperDay();
  const { building } = useDesk();
  const amount = (pallet: ShipmentPage["pallets"][number]) =>
    pallet.part
      ? t("part", {
          pieces: words.number(pallet.pieces),
          all: words.number(pallet.onPallet),
        })
      : words.number(pallet.pieces);
  return (
    <PrintSheet onDone={onDone}>
      <PaperHead
        title={t("pickList")}
        facts={[
          [t("to"), shipment.to?.name ?? "—"],
          [t("leaves"), paperDay(shipment.leavesOn)],
          [t("number"), shipment.number],
          [t("reference"), shipment.reference],
          [t("from"), building.name],
        ]}
      />
      <Table scroll={false} className="border-current">
        <TableHeader className="bg-transparent">
          <Line>
            <Head className="w-[17%]">{t("spot")}</Head>
            <Head className="w-[15%]">{t("pallet")}</Head>
            <Head>{t("product")}</Head>
            <Head className="w-[15%]">{t("lot")}</Head>
            <Head className="w-[13%]" numeric>
              {t("pieces")}
            </Head>
            <Head className="w-[7%]">
              <span aria-hidden="true">✓</span>
              <span className="sr-only">{t("done")}</span>
            </Head>
          </Line>
        </TableHeader>
        <TableBody>
          {walk.stops.flatMap((stop) =>
            stop.items.map((pallet, i) => (
              <Line key={pallet.id}>
                <Cell className="font-semibold">
                  {i === 0 ? stop.code || "—" : ""}
                </Cell>
                <Cell>{pallet.code}</Cell>
                <Cell>{pallet.product.name}</Cell>
                <Cell>{pallet.lot}</Cell>
                <Cell numeric>{amount(pallet)}</Cell>
                <Cell>
                  <span className="block size-4 border border-current" />
                </Cell>
              </Line>
            )),
          )}
        </TableBody>
      </Table>
      <p className="mt-2">
        {words.line(
          words.pallets(shipment.pallets.length),
          words.pieces(shipment.pieces),
        )}
      </p>
    </PrintSheet>
  );
}

interface Note {
  readonly to: string | undefined;
  readonly address?: readonly (string | undefined)[];
  /** An ISO day, or the moment it left. */
  readonly day: string | number;
  readonly from: string;
  readonly number: string;
  readonly reference: string | null;
  readonly pallets: readonly {
    readonly id: string;
    readonly code: string;
    readonly lot: string;
    readonly pieces: number;
    readonly product: { readonly name: string; readonly unit: string };
  }[];
}

function NotePaper({
  note,
  onDone,
}: {
  readonly note: Note;
  readonly onDone: () => void;
}) {
  const t = useTranslations("StockTrade.papers");
  const words = useWords();
  const paperDay = usePaperDay();
  const { organization } = useWorkspace();
  const total = note.pallets.reduce((sum, { pieces }) => sum + pieces, 0);
  return (
    <PrintSheet onDone={onDone}>
      {organization ? (
        <p className="font-semibold">{organization.name}</p>
      ) : null}
      <PaperHead
        title={t("deliveryNote")}
        facts={[
          [t("to"), [note.to ?? "—", ...(note.address ?? [])].join("\n")],
          [t("date"), paperDay(note.day)],
          [t("number"), note.number],
          [t("reference"), note.reference],
          [t("from"), note.from],
        ]}
      />
      <Table scroll={false} className="border-current">
        <TableHeader className="bg-transparent">
          <Line>
            <Head className="w-[18%]">{t("pallet")}</Head>
            <Head>{t("product")}</Head>
            <Head className="w-[20%]">{t("lot")}</Head>
            <Head className="w-[18%]" numeric>
              {t("pieces")}
            </Head>
          </Line>
        </TableHeader>
        <TableBody>
          {note.pallets.map((pallet) => (
            <Line key={pallet.id}>
              <Cell>{pallet.code}</Cell>
              <Cell>{pallet.product.name}</Cell>
              <Cell>{pallet.lot}</Cell>
              <Cell numeric>
                {words.line(
                  `${words.number(pallet.pieces)} ${pallet.product.unit}`.trim(),
                )}
              </Cell>
            </Line>
          ))}
        </TableBody>
        <TableFooter className="border-current bg-transparent">
          <Line>
            <Cell colSpan={3}>{words.pallets(note.pallets.length)}</Cell>
            <Cell numeric>{words.number(Math.round(total * 1000) / 1000)}</Cell>
          </Line>
        </TableFooter>
      </Table>
      <div className="mt-14 grid break-inside-avoid grid-cols-2 gap-10">
        {(["handedOver", "receivedBy"] as const).map((who) => (
          <div key={who} className="border-t border-current pt-1">
            <p>{t(who)}</p>
            <p className="mt-6">{t("nameAndDate")}</p>
          </div>
        ))}
      </div>
    </PrintSheet>
  );
}

function PaperHead({
  title,
  facts,
}: {
  readonly title: string;
  readonly facts: readonly (readonly [string, string | null])[];
}) {
  return (
    <>
      <h1 className="text-xl leading-7 font-semibold">{title}</h1>
      <DescriptionList
        layout="dense"
        className="mt-2 mb-4"
        items={facts.flatMap(([label, value]) =>
          value
            ? [
                {
                  label,
                  value: <span className="whitespace-pre-line">{value}</span>,
                },
              ]
            : [],
        )}
      />
    </>
  );
}

const Line = ({ children }: { readonly children: ReactNode }) => (
  <TableRow className="border-current">{children}</TableRow>
);
const Head = ({
  className = "",
  ...props
}: React.ComponentProps<typeof TableHead>) => (
  <TableHead className={`h-auto px-1.5 py-1 ${className}`} {...props} />
);
const Cell = ({
  className = "",
  ...props
}: React.ComponentProps<typeof TableCell>) => (
  <TableCell wrap className={`h-auto px-1.5 py-1 ${className}`} {...props} />
);

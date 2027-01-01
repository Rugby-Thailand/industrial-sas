"use client";

import { useTranslations } from "next-intl";
import { memo, useEffect, useId, useMemo, useState } from "react";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { FormField } from "@/components/ui/FormField";
import { QrCode } from "@/components/ui/QrCode";
import { Segmented } from "@/components/ui/Segmented";
import { SelectControl } from "@/components/ui/SelectControl";
import type {
  BoardPallet,
  BoardPlace,
} from "../../../../convex/model/stock/board";
import { makeStorageZoneQrValue } from "../../../../convex/model/storageLayout/storageZone";
import { useDesk, useMapLayer } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import { inParts } from "../parts/inParts";
import { PrintSheet } from "@/components/system/PrintSheet";
import { useWords } from "../parts/useWords";
import { MainButton } from "../parts/TaskParts";
import { FloorStrip } from "./FloorStrip";

const KINDS = ["spots", "strips", "pallets"] as const;
type Kind = (typeof KINDS)[number];
/** Labels on the screen. All of them are printed. */
const SHOWN = 8;
const PICKED = "picked";
const ALL = "all";
const WAITING = "waiting";
const AREA = "area:";

// Labels are always black on white: a scanner reads them, on the screen too.
// Without a style file of their own: one that comes later holds up the page.
const LABELS =
  "grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-2 print:block print:text-[0px]";
/** In print, three to a row of A4. */
const LABEL =
  "flex min-w-0 items-center gap-2 rounded-md bg-white p-2 text-black print:inline-flex print:min-h-[30mm] print:w-[33.33%] print:break-inside-avoid print:gap-[3mm] print:rounded-none print:border-[0.2mm] print:border-dashed print:border-current print:p-[3mm] print:align-top [&_svg]:size-14 print:[&_svg]:size-[24mm]";

/** Labels to print: for spots, for the floor in front of them, for pallets. */
export function LabelsPage({ tab }: { readonly tab?: string | undefined }) {
  const kind = KINDS.find((one) => one === tab) ?? "spots";
  return kind === "pallets" ? <PalletLabels /> : <SpotLabels kind={kind} />;
}

/** What both have: the kind, what to print, the labels and the button. */
function Labels<Item extends { readonly id: string }>({
  kind,
  what,
  value,
  options,
  onValueChange,
  items,
  loading = false,
  className,
  children,
}: {
  readonly kind: Kind;
  readonly what: string;
  readonly value: string;
  readonly options: readonly {
    readonly value: string;
    readonly label: string;
  }[];
  readonly onValueChange: (value: string) => void;
  readonly items: readonly Item[];
  /** There may be more, so nobody prints half of them or is told of none. */
  readonly loading?: boolean;
  readonly className: string | undefined;
  readonly children: (item: Item) => React.ReactNode;
}) {
  const t = useTranslations("StockCounting.labels");
  const id = useId();
  const { open } = useDesk();
  const [printing, setPrinting] = useState(false);
  return (
    <PanelPage
      title={t("title")}
      parent={{ at: "stock" }}
      foot={
        items.length && !loading ? (
          <MainButton busy={printing} onClick={() => setPrinting(true)}>
            {t("print", { count: items.length })}
          </MainButton>
        ) : null
      }
    >
      <Segmented
        label={t("kind")}
        value={kind}
        fill
        options={KINDS.map((one) => ({ value: one, label: t(`kinds.${one}`) }))}
        onValueChange={(next) =>
          open({ at: "labels", tab: next }, { replace: true })
        }
      />
      <FormField id={id} label={what}>
        {(control) => (
          <SelectControl
            id={control.id}
            size="compact"
            value={value}
            options={options}
            onValueChange={onValueChange}
            placeholder={what}
            emptyLabel={t("none")}
          />
        )}
      </FormField>
      {loading ? (
        <LedgerPanelStatus state={{ kind: "LOADING" }} />
      ) : items.length ? (
        <div className={className}>{items.slice(0, SHOWN).map(children)}</div>
      ) : (
        <p className="text-sm text-muted">{t(`empty.${kind}`)}</p>
      )}
      {items.length > SHOWN && !loading ? (
        <p className="text-xs text-muted">
          {t("shown", { shown: SHOWN, total: items.length })}
        </p>
      ) : null}
      {printing ? (
        <PrintedLabels
          items={items}
          className={className}
          onDone={() => setPrinting(false)}
        >
          {children}
        </PrintedLabels>
      ) : null}
    </PanelPage>
  );
}

/** Labels drawn at once. A large building has thousands of them. */
const DRAWN = 200;

/** All of them on paper, drawn a part at a time so the page stays alive. */
function PrintedLabels<Item>({
  items: now,
  className,
  onDone,
  children,
}: {
  readonly items: readonly Item[];
  readonly className: string | undefined;
  readonly onDone: () => void;
  readonly children: (item: Item) => React.ReactNode;
}) {
  // What was asked for, whatever moves meanwhile.
  const [items] = useState(now);
  const [parts] = useState(() => inParts(items, DRAWN));
  const [drawn, setDrawn] = useState(1);
  const ready = drawn >= parts.length;
  useEffect(() => {
    if (ready) return;
    const timer = setTimeout(() => setDrawn(drawn + 1));
    return () => clearTimeout(timer);
  }, [ready, drawn]);
  return (
    <PrintSheet ready={ready} onDone={onDone}>
      <div className={className}>
        {parts.slice(0, drawn).map((part, i) => (
          <PartOfLabels key={i} items={part} draw={children} />
        ))}
      </div>
    </PrintSheet>
  );
}
const PartOfLabels = memo(function PartOfLabels({
  items,
  draw,
}: {
  readonly items: readonly unknown[];
  readonly draw: (item: never) => React.ReactNode;
}) {
  return items.map((item) => draw(item as never));
});

function SpotLabels({ kind }: { readonly kind: "spots" | "strips" }) {
  const t = useTranslations("StockCounting.labels");
  const { board, building, chosen, setChosen } = useDesk();
  const { places, byCode } = board.stock;
  const areas = useMemo(() => {
    const counts = new Map<string, number>();
    for (const { place } of places)
      counts.set(place.group, (counts.get(place.group) ?? 0) + 1);
    return counts;
  }, [places]);
  const [own, setOwn] = useState<string | null>(null);
  const value =
    own === PICKED && !chosen.size
      ? ALL
      : (own ??
        (chosen.size ? PICKED : `${AREA}${areas.keys().next().value ?? ""}`));
  const items = useMemo(
    () =>
      places
        .map(({ place }) => place)
        .filter((place) =>
          value === ALL
            ? true
            : value === PICKED
              ? chosen.has(place.id)
              : `${AREA}${place.group}` === value,
        ),
    [places, value, chosen],
  );
  const legend = t("legend");
  useMapLayer(
    useMemo(() => {
      const codes = items.map(({ code }) => code);
      const change = (some: readonly string[], add: boolean) => {
        const next = new Set(chosen);
        for (const code of some) {
          const id = byCode.get(code)?.place.id;
          if (id !== undefined && (!next.delete(id) || add)) next.add(id);
        }
        setChosen(next);
        setOwn(PICKED);
        return true;
      };
      return {
        filter: { places: new Set(codes) },
        selected: value === PICKED ? codes : [],
        legend,
        onPick: (code: string | null, pick: { codes: readonly string[] }) =>
          code === null ||
          change(pick.codes.length ? pick.codes : [code], false),
        onSelectArea: (some: readonly string[]) => change(some, true),
      };
    }, [items, value, chosen, setChosen, byCode, legend]),
  );
  return (
    <Labels<BoardPlace>
      kind={kind}
      what={t("which.spots")}
      value={value}
      options={[
        ...(chosen.size
          ? [{ value: PICKED, label: t("picked", { count: chosen.size }) }]
          : []),
        ...[...areas].map(([area, count]) => ({
          value: `${AREA}${area}`,
          label: t("area", { area, count }),
        })),
        { value: ALL, label: t("everySpot", { count: places.length }) },
      ]}
      onValueChange={setOwn}
      items={items}
      className={kind === "strips" ? "grid gap-2 print:block" : LABELS}
    >
      {(place) =>
        kind === "strips" ? (
          <FloorStrip
            key={place.id}
            code={place.code}
            label={t("strip", { spot: place.code })}
          />
        ) : (
          <Label
            key={place.id}
            value={makeStorageZoneQrValue(place.id)}
            name={t("labelOf", { code: place.code })}
            code={place.code}
            facts={[building.name]}
          />
        )
      }
    </Labels>
  );
}

function PalletLabels() {
  const t = useTranslations("StockCounting.labels");
  const words = useWords();
  const { board, picked } = useDesk();
  const { pallets } = board.stock;
  const { waiting } = board.unplaced;
  const [own, setOwn] = useState<string | null>(null);
  const value =
    own === PICKED && !picked.size
      ? WAITING
      : (own ?? (picked.size ? PICKED : waiting.length ? WAITING : ALL));
  const items = useMemo<readonly BoardPallet[]>(() => {
    if (value === WAITING) return waiting;
    const all = [...pallets.values()].map(({ pallet }) => pallet);
    if (value === ALL) return [...all, ...waiting];
    return [...all, ...waiting].filter(({ id }) => picked.has(id));
  }, [value, waiting, pallets, picked]);
  return (
    <Labels<BoardPallet>
      kind="pallets"
      what={t("which.pallets")}
      value={value}
      options={[
        ...(picked.size
          ? [
              {
                value: PICKED,
                label: t("pickedPallets", { count: picked.size }),
              },
            ]
          : []),
        { value: WAITING, label: t("waiting", { count: waiting.length }) },
        {
          value: ALL,
          label: t("everyPallet", { count: pallets.size + waiting.length }),
        },
      ]}
      onValueChange={setOwn}
      items={items}
      loading={
        board.stock.loading ||
        board.unplacedLoading === true ||
        board.productsLoading
      }
      className={LABELS}
    >
      {(pallet) => (
        <Label
          key={pallet.id}
          value={`ISAS:PALLET:1:${pallet.id}`}
          name={t("labelOf", { code: pallet.code })}
          code={pallet.code}
          facts={[
            words.product(pallet.productId),
            pallet.lot && t("lot", { lot: pallet.lot }),
          ]}
        />
      )}
    </Labels>
  );
}

function Label({
  value,
  name,
  code,
  facts,
}: {
  readonly value: string;
  readonly name: string;
  readonly code: string;
  readonly facts: readonly string[];
}) {
  return (
    <div className={LABEL}>
      <QrCode value={value} label={name} size={96} padding={0} level="M" />
      <div className="min-w-0">
        <p className="text-sm leading-[1.2] font-bold [overflow-wrap:anywhere] print:text-[13pt]">
          {code}
        </p>
        {facts.filter(Boolean).map((fact) => (
          <p
            key={fact}
            className="text-[0.6875rem] leading-[1.3] [overflow-wrap:anywhere] print:text-[8pt]"
          >
            {fact}
          </p>
        ))}
      </div>
    </div>
  );
}

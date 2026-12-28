"use client";

import { Minus, Plus } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useState } from "react";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { QueryGate } from "@/components/system/QueryGate";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { IconButton } from "@/components/ui/IconButton";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { ErrorNotice, Notice } from "@/components/ui/Notice";
import { PageContainer } from "@/components/ui/PageContainer";
import { PageHeader } from "@/components/ui/PageHeader";
import { Segmented } from "@/components/ui/Segmented";
import { SelectControl } from "@/components/ui/SelectControl";
import { useStockCommand } from "@/features/storageKit";
import { useCan } from "@/hooks/useCan";
import { useQuery } from "@/lib/convex/react";
import { areaRefs, type AreasPage } from "@/lib/convex/stockApi";
import { ROUTES } from "@/lib/navigation";
import { cn } from "@/lib/utils";
import { api } from "../../../../convex/_generated/api";
import {
  POLE_HEIGHTS,
  poleOk,
  type PoleHeight,
  type PoleLimits,
} from "../../../../convex/model/stock/areas";
import { CustomerSign } from "../CustomerSign";
import { phoneBuilding } from "../phoneBuilding";
import { POLE_COLOURS } from "../PoleHeight";
import { SettingRow } from "./SettingRow";

type Row = AreasPage["rows"][number];
const ANY = "any";
const STEP_MM = 50;

/** Which rows are for one customer or one height, and the painted pole. */
export function PlaceSettingsScreen() {
  const t = useTranslations("PalletsOffice.places");
  return (
    <PageContainer size="compact">
      <PageHeader
        compact
        title={t("title")}
        backFallbackHref={ROUTES.palletSettings}
      />
      <QueryGate scope="WAREHOUSE" loadingLabel={t("loading")}>
        {(warehouseId) => (
          <Places key={warehouseId} warehouseId={warehouseId} />
        )}
      </QueryGate>
    </PageContainer>
  );
}

function Places({ warehouseId }: { readonly warehouseId: string }) {
  const t = useTranslations("PalletsOffice.places");
  const mayChange = useCan("stock", "changePlaces");
  const mayRead = useCan("customers", "read");
  const [buildingId, setBuildingId] = useState(
    () => phoneBuilding(warehouseId) ?? undefined,
  );
  const [open, setOpen] = useState<string>();
  const outcome = useQuery(areaRefs.get, {
    warehouseId,
    ...(buildingId === undefined ? {} : { buildingId }),
  });
  // The rows stay while those of another building are on the way.
  const [last, setLast] = useState<AreasPage>();
  const live = outcome?.ok ? outcome.value : undefined;
  if (live && live !== last) setLast(live);
  const page = live ?? last;
  if (!page || (outcome && !outcome.ok))
    return (
      <LedgerPanelStatus
        state={
          outcome && !outcome.ok
            ? { kind: "DENIED", requestId: outcome.requestId }
            : { kind: "LOADING" }
        }
        label={t("loading")}
      />
    );
  const { rows, buildings, building, height } = page;
  const row = rows.find(({ name }) => name === open);
  return (
    <div className="space-y-4">
      {mayChange ? null : <Notice title={t("readOnly")} />}
      <Heights warehouseId={warehouseId} page={page} disabled={!mayChange} />
      <section className="space-y-2">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold">{t("rows")}</h2>
          {buildings.length > 1 ? (
            <div className="w-40">
              <SelectControl
                size="compact"
                label={t("building")}
                value={(live ? building : buildingId) ?? ""}
                options={buildings.map(({ id, code }) => ({
                  value: id,
                  label: code,
                }))}
                placeholder={t("building")}
                emptyLabel={t("building")}
                onValueChange={setBuildingId}
              />
            </div>
          ) : null}
        </div>
        <p className="text-xs text-muted">{t("why")}</p>
        {rows.length ? (
          <RowList flush aria-busy={live === undefined}>
            {rows.map((one) => (
              <ListRow
                key={one.name}
                title={one.name}
                facts={t("spots", { count: one.spots })}
                value={<Whose row={one} heights={height !== "off"} />}
                disabled={
                  // With neither a customer nor a height there is no choice.
                  !mayChange ||
                  live === undefined ||
                  (!mayRead && height === "off")
                }
                onOpen={() => setOpen(one.name)}
              />
            ))}
          </RowList>
        ) : (
          <p className="text-sm">{t("none")}</p>
        )}
      </section>
      <Dialog
        open={row !== undefined}
        onOpenChange={(next) => {
          if (!next) setOpen(undefined);
        }}
      >
        <DialogContent closeLabel={t("close")} size="sm">
          {row && building ? (
            <RowForm
              warehouseId={warehouseId}
              buildingId={building}
              row={row}
              heights={height !== "off"}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** Whose a row is, as its sticker and its colour. */
function Whose({
  row: { customer, height },
  heights,
}: {
  readonly row: Row;
  readonly heights: boolean;
}) {
  const tFloor = useTranslations("PalletsFloor.store");
  return (
    <span className="flex min-w-0 items-center gap-2">
      {customer ? (
        <>
          <CustomerSign customer={customer} size={20} />
          <span className="truncate">{customer.name}</span>
        </>
      ) : null}
      {heights && height ? (
        <span className="flex items-center gap-1">
          <Colour height={height} />
          {tFloor(`poleHeights.${height}`)}
        </span>
      ) : null}
    </span>
  );
}

const Colour = ({
  height,
  className = "size-3 rounded-full",
}: {
  readonly height: PoleHeight;
  readonly className?: string;
}) => (
  <span
    aria-hidden="true"
    className={cn("shrink-0", POLE_COLOURS[height], className)}
  />
);

function RowForm({
  warehouseId,
  buildingId,
  row,
  heights,
}: {
  readonly warehouseId: string;
  readonly buildingId: string;
  readonly row: Row;
  readonly heights: boolean;
}) {
  const t = useTranslations("PalletsOffice.places");
  const tFloor = useTranslations("PalletsFloor.store");
  const mayRead = useCan("customers", "read");
  const board = useQuery(api.customers.signs.companies, mayRead ? {} : "skip");
  const save = useStockCommand(areaRefs.save);
  /** Shown at once; the server's answer puts it right. */
  const [wanted, setWanted] = useState<{
    readonly customerId?: string | null;
    readonly height?: PoleHeight | null;
  }>();
  const customers = board?.ok
    ? [
        ...board.value.companies.flatMap(({ customers }) => customers),
        ...board.value.others,
      ]
    : [];
  // One that is no customer any more is still named here.
  const all =
    row.customer &&
    !customers.some(({ customerId }) => customerId === row.customer?.id)
      ? [{ customerId: row.customer.id, name: row.customer.name }, ...customers]
      : customers;
  const choose = (set: NonNullable<typeof wanted>) => {
    setWanted(set);
    const done = () => setWanted(undefined);
    save.run(
      { warehouseId, row: { buildingId, name: row.name, ...set } },
      () => save.complete(done),
      done,
    );
  };
  const customerId =
    wanted?.customerId === undefined
      ? (row.customer?.id ?? null)
      : wanted.customerId;
  const height = wanted?.height === undefined ? row.height : wanted.height;
  return (
    <>
      <DialogHeader>
        <DialogTitle>{row.name}</DialogTitle>
      </DialogHeader>
      <div className="grid gap-4">
        {mayRead ? (
          <label className="grid gap-1 text-sm font-semibold">
            {t("customer")}
            <SelectControl
              label={t("customer")}
              value={customerId ?? ANY}
              options={[
                { value: ANY, label: t("anybody") },
                ...all.map(({ customerId, name }) => ({
                  value: customerId as string,
                  label: name,
                })),
              ]}
              placeholder={t("anybody")}
              emptyLabel={t("anybody")}
              disabled={save.busy || !board}
              onValueChange={(next) =>
                choose({ customerId: next === ANY ? null : next })
              }
            />
          </label>
        ) : null}
        {heights ? (
          <div className="grid gap-1">
            <span aria-hidden="true" className="text-sm font-semibold">
              {t("height")}
            </span>
            <Segmented
              fill
              label={t("height")}
              value={height ?? ANY}
              options={[
                { value: ANY as string, label: t("anyHeight") },
                ...POLE_HEIGHTS.map((one) => ({
                  value: one as string,
                  label: (
                    <span className="flex items-center gap-1">
                      <Colour height={one} />
                      {tFloor(`poleHeights.${one}`)}
                    </span>
                  ),
                })),
              ]}
              disabled={save.busy}
              onValueChange={(next) =>
                choose({
                  height: POLE_HEIGHTS.find((one) => one === next) ?? null,
                })
              }
            />
          </div>
        ) : null}
        <ErrorNotice message={save.failure?.message ?? null} />
      </div>
    </>
  );
}

/** Where each colour of the pole ends, as somebody painted it. */
function Heights({
  warehouseId,
  page: { pole, height },
  disabled,
}: {
  readonly warehouseId: string;
  readonly page: AreasPage;
  readonly disabled: boolean;
}) {
  const t = useTranslations("PalletsOffice.places");
  const tFloor = useTranslations("PalletsFloor.store");
  const format = useFormatter();
  const save = useStockCommand(areaRefs.save);
  if (height === "off") return <Notice title={t("heightsOff")} />;
  const moved = (one: PoleHeight, by: number): PoleLimits => ({
    ...pole,
    [one]: pole[one] + by,
  });
  const step = (one: PoleHeight, by: number, label: string) => (
    <IconButton
      label={label}
      disabled={disabled || save.busy || !poleOk(moved(one, by))}
      onClick={() =>
        // Only this line, so that nobody moves another one back.
        save.run({ warehouseId, pole: { [one]: pole[one] + by } }, () => {})
      }
    >
      {by > 0 ? <Plus aria-hidden="true" /> : <Minus aria-hidden="true" />}
    </IconButton>
  );
  return (
    <section className="space-y-1">
      <h2 className="text-sm font-semibold">{t("heights")}</h2>
      <ul className="divide-y divide-border">
        {[...POLE_HEIGHTS].reverse().map((one) => {
          const name = tFloor(`poleHeights.${one}`);
          return (
            <SettingRow
              key={one}
              mark={<Colour height={one} className="h-10 w-3 rounded-sm" />}
              title={name}
            >
              {step(one, -STEP_MM, t("lower", { height: name }))}
              <output className="w-16 text-center text-sm font-semibold tabular-nums">
                {t("to", { metres: format.number(pole[one] / 1000) })}
              </output>
              {step(one, STEP_MM, t("higher", { height: name }))}
            </SettingRow>
          );
        })}
      </ul>
      <ErrorNotice message={save.failure?.message ?? null} />
    </section>
  );
}

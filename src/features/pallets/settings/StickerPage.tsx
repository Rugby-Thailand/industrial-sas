"use client";

import {
  Barcode,
  CalendarClock,
  Check,
  MonitorCheck,
  Pencil,
  Plus,
  Printer,
  Trash2,
  Users,
  X,
  type LucideIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { QueryGate } from "@/components/system/QueryGate";
import AnimatedToggle from "@/components/ui/animated-toggle";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Disclosure } from "@/components/ui/Disclosure";
import { IconButton } from "@/components/ui/IconButton";
import { Input } from "@/components/ui/input";
import { ErrorNotice, Notice } from "@/components/ui/Notice";
import { PageContainer } from "@/components/ui/PageContainer";
import { PageHeader } from "@/components/ui/PageHeader";
import { Segmented } from "@/components/ui/Segmented";
import { useStockCommand } from "@/features/storageKit";
import { useCan } from "@/hooks/useCan";
import { Link } from "@/i18n/navigation";
import { useQuery } from "@/lib/convex/react";
import {
  printRefs,
  type PrintSettings,
  type StickerPallet,
} from "@/lib/convex/stockApi";
import { ROUTES } from "@/lib/navigation";
import {
  MAX_BAY_NAME,
  STICKER_COLOURS,
  type Bay,
  type ChosenSticker,
  type StickerStyle,
} from "../../../../convex/model/stock/prints";
import type { Id } from "../../../../convex/_generated/dataModel";
import { CustomerSign } from "../CustomerSign";
import { MM, RING, Sticker } from "../Sticker";
import { SettingRow } from "./SettingRow";
import { useQueuedChoices } from "./useQueuedChoices";

/** What stands on the sticker, and the bays whose stations print it. */
export function StickerSettingsScreen() {
  const t = useTranslations("PalletsOffice.sticker");
  return (
    <PageContainer size="compact">
      <PageHeader
        compact
        title={t("title")}
        backFallbackHref={ROUTES.palletSettings}
      />
      <QueryGate scope="WAREHOUSE" loadingLabel={t("loading")}>
        {(warehouseId) => (
          <Loaded key={warehouseId} warehouseId={warehouseId} />
        )}
      </QueryGate>
    </PageContainer>
  );
}

function Loaded({ warehouseId }: { readonly warehouseId: string }) {
  const t = useTranslations("PalletsOffice.sticker");
  const outcome = useQuery(printRefs.settings, { warehouseId });
  if (!outcome?.ok)
    return (
      <LedgerPanelStatus
        state={
          outcome
            ? { kind: "DENIED", requestId: outcome.requestId }
            : { kind: "LOADING" }
        }
        label={t("loading")}
      />
    );
  return <Settings warehouseId={warehouseId} settings={outcome.value} />;
}

function Settings({
  warehouseId,
  settings,
}: {
  readonly warehouseId: string;
  readonly settings: PrintSettings;
}) {
  const t = useTranslations("PalletsOffice.sticker");
  const mayChange = useCan("stock", "changePlaces");
  const save = useStockCommand(printRefs.saveSettings);
  /** The switches have their own, so a bay can be named while one saves. */
  const switches = useStockCommand(printRefs.saveSettings);
  const choices = useQueuedChoices<ChosenSticker>((sticker, _, done, refused) =>
    switches.run({ warehouseId, set: { sticker } }, done, refused),
  );
  /** Shown at once; the server's answer puts it right. */
  const style: StickerStyle = { ...settings.sticker, ...choices.unsaved };
  const disabled = !mayChange;
  const choose = (sticker: ChosenSticker) =>
    choices.choose(sticker, { chosen: settings.sticker });
  const toggle = (key: "customer" | "barcode" | "madeOn", Icon: LucideIcon) => (
    <SettingRow
      mark={<Icon aria-hidden="true" className="size-5 shrink-0 text-muted" />}
      title={t(key)}
    >
      <AnimatedToggle
        label={t(key)}
        checked={style[key]}
        disabled={disabled}
        onChange={(on) => choose({ [key]: on })}
      />
    </SettingRow>
  );
  return (
    <div className="space-y-3">
      {mayChange ? null : <Notice title={t("readOnly")} />}
      <Preview style={style} />
      <div className="grid justify-items-center gap-1">
        <span className="text-xs text-muted">{t("colour")}</span>
        <Segmented
          label={t("colour")}
          value={style.colour}
          disabled={disabled}
          options={STICKER_COLOURS.map((value) => ({
            value,
            label: t(`colours.${value}`),
          }))}
          onValueChange={(colour) => choose({ colour })}
        />
      </div>
      <ul className="divide-y divide-border">
        {toggle("customer", Users)}
        {toggle("barcode", Barcode)}
        {toggle("madeOn", CalendarClock)}
        <SettingRow
          mark={
            <Printer
              aria-hidden="true"
              className="size-5 shrink-0 text-muted"
            />
          }
          title={t("copies")}
        >
          <Segmented
            label={t("copies")}
            value={`${style.copies}`}
            disabled={disabled}
            options={[
              { value: "1", label: "1" },
              { value: "2", label: "2" },
            ]}
            onValueChange={(copies) =>
              choose({ copies: copies === "2" ? 2 : 1 })
            }
          />
        </SettingRow>
      </ul>
      <Bays
        warehouseId={warehouseId}
        bays={settings.bays}
        mayChange={mayChange}
        save={save}
      />
      <ErrorNotice
        message={switches.failure?.message ?? save.failure?.message ?? null}
      />
      <Disclosure plain icon={Printer} label={t("silent.title")}>
        <ol className="list-decimal space-y-1 pl-5 text-sm">
          {(["paper", "default", "close", "start", "try"] as const).map(
            (step) => (
              <li key={step}>{t(`silent.${step}`)}</li>
            ),
          )}
        </ol>
        <p className="mt-2 text-xs text-muted">{t("silent.without")}</p>
      </Disclosure>
    </div>
  );
}

/** A made-up pallet, so each switch is seen on the sticker at once. */
const SAMPLE: StickerPallet = {
  id: "sample" as Id<"finishedGoodsPallets">,
  rev: 0,
  code: "P-000418",
  pieces: 400,
  packedAt: Date.UTC(2026, 11, 26, 3),
  product: {
    productId: "sample",
    sku: "BOX-450",
    name: "CARTON BOX RSC 450x350x300",
    unit: "",
  },
  barcode: "BOX-RSC450-01",
  job: {
    id: "sample" as Id<"stockPackJobs">,
    number: "FO69120145",
    deliveryOn: "2026-12-28",
    customer: {
      id: "sample" as Id<"customers">,
      name: "ตัวอย่าง อิเล็กทรอนิกส์",
      colour: 7,
      company: { code: "TG", name: "Top Gold", colour: 3 },
    },
    ordered: 1200,
    here: 400,
    left: 0,
    no: 3,
    madeOn: null,
    sheet: false,
  },
  shares: [],
  open: false,
  here: true,
  next: null,
  undone: false,
};

function Preview({ style }: { readonly style: StickerStyle }) {
  const t = useTranslations("PalletsOffice.sticker");
  const { organization } = useWorkspace();
  return (
    <div
      role="img"
      aria-label={t("preview", { copies: style.copies })}
      className="flex justify-center gap-2"
    >
      {Array.from({ length: style.copies }, (_, copy) => (
        <div key={copy} aria-hidden="true" className="[zoom:0.42]">
          <div className="border-2 border-border">
            <Sticker
              pallet={SAMPLE}
              style={style}
              timeZone={organization?.timezone}
              dot={
                <CustomerSign
                  customer={SAMPLE.job!.customer!}
                  size={MM * RING}
                />
              }
            />
          </div>
        </div>
      ))}
    </div>
  );
}

type Save = ReturnType<typeof useStockCommand<typeof printRefs.saveSettings>>;

/** The bays by name, each with the way to its print station. */
function Bays({
  warehouseId,
  bays,
  mayChange,
  save,
}: {
  readonly warehouseId: string;
  readonly bays: readonly Bay[];
  readonly mayChange: boolean;
  readonly save: Save;
}) {
  const t = useTranslations("PalletsOffice.sticker");
  const [name, setName] = useState("");
  const [editing, setEditing] = useState<Bay | null>(null);
  const [removing, setRemoving] = useState<Bay | null>(null);
  const draft = useNavigationDraft({
    dirty: name.trim() !== "" || editing !== null,
    pending: false,
    discard: () => {
      setName("");
      setEditing(null);
    },
  });
  const set = (change: Parameters<Save["run"]>[0]["set"], after: () => void) =>
    save.run({ warehouseId, set: change }, () => {
      draft.settle();
      after();
    });
  return (
    <section className="space-y-1">
      <h2 className="text-sm font-semibold">{t("bays")}</h2>
      <ul className="divide-y divide-border">
        {bays.map((bay) =>
          editing?.id === bay.id ? (
            <li key={bay.id}>
              <form
                className="flex min-h-11 items-center gap-1 py-1"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (editing.name.trim() === bay.name) setEditing(null);
                  else set({ renameBay: editing }, () => setEditing(null));
                }}
              >
                <Input
                  className="flex-1"
                  aria-label={t("nameOf", { bay: bay.name })}
                  maxLength={MAX_BAY_NAME}
                  value={editing.name}
                  onChange={(event) => {
                    save.clear();
                    setEditing({ id: bay.id, name: event.target.value });
                  }}
                />
                <IconButton
                  type="submit"
                  label={t("save")}
                  disabled={save.busy}
                >
                  <Check aria-hidden="true" />
                </IconButton>
                <IconButton label={t("back")} onClick={() => setEditing(null)}>
                  <X aria-hidden="true" />
                </IconButton>
              </form>
            </li>
          ) : (
            <li key={bay.id} className="flex min-h-11 items-center gap-1 py-1">
              <span className="min-w-0 flex-1 truncate text-sm font-semibold">
                {bay.name}
              </span>
              <IconButton asChild label={t("station", { bay: bay.name })}>
                <Link href={`${ROUTES.palletPrintStation}?bay=${bay.id}`}>
                  <MonitorCheck aria-hidden="true" />
                </Link>
              </IconButton>
              {mayChange ? (
                <>
                  <IconButton
                    label={t("rename", { bay: bay.name })}
                    disabled={save.busy}
                    onClick={() => setEditing(bay)}
                  >
                    <Pencil aria-hidden="true" />
                  </IconButton>
                  <IconButton
                    label={t("remove", { bay: bay.name })}
                    disabled={save.busy}
                    onClick={() => {
                      save.clear();
                      setRemoving(bay);
                    }}
                  >
                    <Trash2 aria-hidden="true" />
                  </IconButton>
                </>
              ) : null}
            </li>
          ),
        )}
      </ul>
      {bays.length ? null : <p className="text-xs text-muted">{t("noBays")}</p>}
      {mayChange ? (
        <form
          className="flex items-center gap-1"
          onSubmit={(event) => {
            event.preventDefault();
            if (name.trim()) set({ addBay: name }, () => setName(""));
          }}
        >
          <Input
            className="flex-1"
            aria-label={t("newBay")}
            placeholder={t("newBay")}
            maxLength={MAX_BAY_NAME}
            value={name}
            onChange={(event) => {
              save.clear();
              setName(event.target.value);
            }}
          />
          <IconButton
            type="submit"
            label={t("add")}
            disabled={save.busy || !name.trim()}
          >
            <Plus aria-hidden="true" />
          </IconButton>
        </form>
      ) : null}
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => (open ? null : setRemoving(null))}
        title={t("removeTitle", { bay: removing?.name ?? "" })}
        description={t("removeWhy")}
        cancelLabel={t("back")}
        confirmLabel={t("removeConfirm")}
        pendingLabel={t("removeConfirm")}
        tone="destructive"
        pending={save.busy}
        onConfirm={() => {
          if (removing)
            set({ removeBay: removing.id }, () => setRemoving(null));
        }}
      />
    </section>
  );
}

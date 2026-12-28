"use client";

import { Check, CircleCheck, Truck, Undo2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { QueryGate } from "@/components/system/QueryGate";
import { Button } from "@/components/ui/button";
import { ErrorNotice, Notice } from "@/components/ui/Notice";
import { PageContainer } from "@/components/ui/PageContainer";
import { PageHeader } from "@/components/ui/PageHeader";
import { StickyActionBar } from "@/components/ui/StickyActionBar";
import { useStockCommand, valueOf } from "@/features/storageKit";
import { useBusinessDate } from "@/hooks/useBusinessClock";
import { useCan } from "@/hooks/useCan";
import { useQuery } from "@/lib/convex/react";
import { dayCheckRefs, type EveningQuestion } from "@/lib/convex/stockApi";
import { useQueryParams } from "@/lib/deepLink";
import { ROUTES } from "@/lib/navigation";
import { cn } from "@/lib/utils";
import { CustomerMark, CustomerSign } from "./CustomerSign";
import { DriverNotes } from "./door/DriverNotes";
import { useDriverCodes } from "./door/useDriverCodes";
import { useAskingTime } from "./useAskingTime";
import { useDayWords } from "./useDayWords";
import { useMoment } from "./useMoment";

/** "Did these leave today?": tick who left, and say so. */
export function EveningScreen() {
  const t = useTranslations("PalletsFloor.evening");
  return (
    <PageContainer size="compact">
      <QueryGate scope="WAREHOUSE" loadingLabel={t("loading")}>
        {(warehouseId) => (
          <Evening key={warehouseId} warehouseId={warehouseId} />
        )}
      </QueryGate>
    </PageContainer>
  );
}

function Head({ meta }: { readonly meta?: ReactNode }) {
  const t = useTranslations("PalletsFloor.evening");
  return (
    <PageHeader
      compact
      title={t("title")}
      meta={meta}
      backFallbackHref={ROUTES.palletJobs}
    />
  );
}

const hourOf = (hour: number) => `${String(hour).padStart(2, "0")}:00`;

/** The building of the address, or else the first one that asks. */
function Evening({ warehouseId }: { readonly warehouseId: string }) {
  const t = useTranslations("PalletsFloor.evening");
  const at = useAskingTime();
  const named = useQueryParams().get("building");
  const rows = valueOf(
    useQuery(
      dayCheckRefs.rows,
      named !== null || at === undefined ? "skip" : { warehouseId, at },
    ),
  );
  const buildingId = named ?? rows?.days[0]?.buildingId;
  /** What is ticked outlives the hour that asks the server again. */
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set<string>());
  if (buildingId === undefined)
    return (
      <>
        <Head />
        {rows ? (
          <Notice
            title={
              rows.hour === null
                ? t("off")
                : rows.asked
                  ? t("none")
                  : t("early", { time: hourOf(rows.hour) })
            }
          />
        ) : (
          <LedgerPanelStatus state={{ kind: "LOADING" }} label={t("loading")} />
        )}
      </>
    );
  return (
    <Question
      key={buildingId}
      warehouseId={warehouseId}
      buildingId={buildingId}
      at={at}
      ticked={ticked}
      onTick={(key) => {
        const next = new Set(ticked);
        if (!next.delete(key)) next.add(key);
        setTicked(next);
      }}
      onSaid={() => setTicked(new Set<string>())}
    />
  );
}

function Question({
  warehouseId,
  buildingId,
  at,
  ticked,
  onTick,
  onSaid,
}: {
  readonly warehouseId: string;
  readonly buildingId: string;
  readonly at: string | undefined;
  readonly ticked: ReadonlySet<string>;
  readonly onTick: (key: string) => void;
  /** The answer is taken: what was ticked is done with. */
  readonly onSaid: () => void;
}) {
  const t = useTranslations("PalletsFloor.evening");
  const { organization } = useWorkspace();
  const today = useBusinessDate(organization?.timezone);
  const { short } = useDayWords();
  const mayLoad = useCan("stock", "handleGoods");
  const say = useStockCommand(dayCheckRefs.answer);
  const reopen = useStockCommand(dayCheckRefs.reopen);
  const codes = useDriverCodes(warehouseId, buildingId);
  const answer = useQuery(
    dayCheckRefs.question,
    at === undefined ? "skip" : { warehouseId, buildingId, at },
  );
  if (!answer?.ok || today === undefined)
    return (
      <>
        <Head />
        <LedgerPanelStatus
          state={
            answer && !answer.ok
              ? { kind: "DENIED", requestId: answer.requestId }
              : { kind: "LOADING" }
          }
          label={t("loading")}
        />
      </>
    );
  const page = answer.value;
  if (!page)
    return (
      <>
        <Head />
        <Notice title={t("gone")} />
      </>
    );
  const head = (
    <>
      <Head meta={`${short(page.day)}, ${page.time} · ${page.building.name}`} />
      <DriverNotes warehouseId={warehouseId} codes={codes} />
    </>
  );
  const failure = say.failure?.message ?? reopen.failure?.message ?? null;
  if (page.status !== "ask")
    return (
      <>
        {head}
        <ErrorNotice message={failure} />
        {page.status === "answered" && page.answered ? (
          <Answered
            answered={page.answered}
            today={today}
            mayUndo={mayLoad}
            undoOff={!page.mayUndo && page.answered.pallets > 0}
            busy={reopen.busy}
            onUndo={() =>
              reopen.run({ warehouseId, buildingId, day: page.day }, () =>
                say.clear(),
              )
            }
          />
        ) : (
          <Notice
            title={
              page.status === "off"
                ? t("off")
                : t("early", { time: hourOf(page.hour) })
            }
          />
        )}
      </>
    );

  const trucks = page.trucks.filter(
    ({ id, blocked }) => !blocked && ticked.has(id),
  );
  const customers = page.customers.filter(({ customer }) =>
    ticked.has(customer.id),
  );
  const palletIds = customers.flatMap((row) => row.palletIds);
  const count =
    palletIds.length + trucks.reduce((sum, { pallets }) => sum + pallets, 0);
  const some = page.customers.length + page.trucks.length > 0;
  return (
    <>
      {head}
      {some ? (
        <ul className="divide-y divide-border">
          {page.trucks.map((truck) => (
            <TruckChoice
              key={truck.id}
              truck={truck}
              today={today}
              ticked={!truck.blocked && ticked.has(truck.id)}
              disabled={!mayLoad || say.busy}
              onTick={() => onTick(truck.id)}
            />
          ))}
          {page.customers.map(({ customer, palletIds: free, blocked }) => (
            <Choice
              key={customer.id}
              mark={
                <CustomerMark customer={customer}>
                  <Ticked on={ticked.has(customer.id) && free.length > 0} />
                </CustomerMark>
              }
              title={customer.name}
              facts={free.length ? t("pallets", { count: free.length }) : null}
              warnings={blocked.map(({ code, count: many }) =>
                t(`blocked.${code}` as "blocked.PALLET_ON_HOLD", {
                  count: many,
                }),
              )}
              ticked={ticked.has(customer.id) && free.length > 0}
              disabled={!mayLoad || say.busy || !free.length}
              onTick={() => onTick(customer.id)}
            />
          ))}
        </ul>
      ) : (
        <Notice title={t("none")} />
      )}
      {some ? <p className="text-sm text-muted">{t("why")}</p> : null}
      {page.mustScan && some ? (
        <Notice tone="warning" title={t("notScanned")} />
      ) : null}
      {page.more ? <p className="text-sm text-muted">{t("more")}</p> : null}
      {mayLoad && some ? (
        <StickyActionBar placement="responsive">
          <ErrorNotice message={failure} />
          <Button
            className="h-14 w-full text-lg"
            variant={count ? "default" : "outline"}
            pending={say.busy}
            onClick={() =>
              say.run(
                {
                  warehouseId,
                  buildingId,
                  day: page.day,
                  truckIds: trucks.map(({ id }) => id),
                  palletIds,
                },
                () => {
                  reopen.clear();
                  onSaid();
                },
              )
            }
          >
            {count ? <Check aria-hidden="true" /> : null}
            {count ? t("left", { count }) : t("nothing")}
          </Button>
        </StickyActionBar>
      ) : null}
    </>
  );
}

/** The tick on a sticker or a truck; the button says it too. */
function Ticked({ on }: { readonly on: boolean }) {
  return on ? (
    <span className="absolute inset-0 grid place-items-center rounded-full bg-primary text-primary-foreground">
      <Check aria-hidden="true" className="size-5" />
    </span>
  ) : null;
}

function Choice({
  mark,
  title,
  facts,
  warnings,
  ticked,
  disabled,
  trailing,
  onTick,
}: {
  readonly mark: ReactNode;
  readonly title: string;
  readonly facts: string | null;
  readonly warnings: readonly string[];
  readonly ticked: boolean;
  readonly disabled: boolean;
  readonly trailing?: ReactNode;
  readonly onTick: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        aria-pressed={ticked}
        disabled={disabled}
        onClick={onTick}
        className="flex min-h-16 w-full cursor-pointer items-center gap-3 py-2 text-left focus-ring disabled:cursor-not-allowed"
      >
        {mark}
        <span className="min-w-0 flex-1">
          <span
            className={cn(
              "block truncate text-base font-semibold",
              disabled && "text-muted",
            )}
          >
            {title}
          </span>
          {facts ? (
            <span className="block text-sm text-muted">{facts}</span>
          ) : null}
          {warnings.map((warning) => (
            <span key={warning} className="block text-sm text-warning">
              {warning}
            </span>
          ))}
        </span>
        {trailing}
      </button>
    </li>
  );
}

function TruckChoice({
  truck: { pallets, since, by, customers, blocked },
  today,
  ...choice
}: {
  readonly truck: EveningQuestion["trucks"][number];
  readonly today: string;
  readonly ticked: boolean;
  readonly disabled: boolean;
  readonly onTick: () => void;
}) {
  const t = useTranslations("PalletsFloor.evening");
  const moment = useMoment(today);
  return (
    <Choice
      {...choice}
      disabled={choice.disabled || blocked !== null}
      mark={
        <span className="relative grid size-8 shrink-0 place-items-center rounded-full">
          <Truck aria-hidden="true" className="size-6 text-link" />
          <Ticked on={choice.ticked} />
        </span>
      }
      title={t("truck", { count: pallets })}
      facts={[t("since", { time: moment(since) }), by.name].join(" · ")}
      warnings={
        blocked ? [t(`stays.${blocked}` as "stays.PALLET_ON_HOLD")] : []
      }
      trailing={
        <span className="flex gap-0.5">
          {customers.map((customer) => (
            <span key={customer.id} title={customer.name}>
              <CustomerSign customer={customer} size={20} />
            </span>
          ))}
        </span>
      }
    />
  );
}

function Answered({
  answered,
  today,
  mayUndo,
  undoOff,
  busy,
  onUndo,
}: {
  readonly answered: NonNullable<EveningQuestion["answered"]>;
  readonly today: string;
  readonly mayUndo: boolean;
  /** Trucks left and Settings keeps them gone. */
  readonly undoOff: boolean;
  readonly busy: boolean;
  readonly onUndo: () => void;
}) {
  const t = useTranslations("PalletsFloor.evening");
  const moment = useMoment(today);
  return (
    <div role="status" className="grid justify-items-center gap-2 py-8">
      <CircleCheck aria-hidden="true" className="size-14 text-success" />
      <p className="text-2xl font-bold">
        {answered.pallets
          ? t("left", { count: answered.pallets })
          : t("nothing")}
      </p>
      <p className="text-sm text-muted">
        {t("saidBy", { name: answered.by.name, time: moment(answered.at) })}
      </p>
      {undoOff ? (
        <p className="text-sm text-muted">{t("noUndo")}</p>
      ) : mayUndo ? (
        <Button variant="ghost" pending={busy} onClick={onUndo}>
          <Undo2 aria-hidden="true" />
          {t("undo")}
        </Button>
      ) : null}
    </div>
  );
}

"use client";

import { Check, Truck } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { QueryGate } from "@/components/system/QueryGate";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorNotice, Notice } from "@/components/ui/Notice";
import { PageContainer } from "@/components/ui/PageContainer";
import { ScanIcon } from "@/components/ui/ScanIcon";
import { StickyActionBar } from "@/components/ui/StickyActionBar";
import { CodeCameraDialog } from "@/features/finishedGoods";
import { ScanField, useScannerKeys, valueOf } from "@/features/storageKit";
import { useBusinessDate } from "@/hooks/useBusinessClock";
import { useCan } from "@/hooks/useCan";
import { useWorkflowStep } from "@/hooks/useWorkflowStep";
import { Link, useRouter } from "@/i18n/navigation";
import { useQuery } from "@/lib/convex/react";
import {
  fetchRefs,
  stockBoardRefs,
  type FetchReady,
} from "@/lib/convex/stockApi";
import { ROUTES } from "@/lib/navigation";
import { palletLoadPath } from "@/lib/storageMapPaths";
import { CustomerSign } from "./CustomerSign";
import { loadMemory } from "./loadMemory";
import { PackHeader } from "./PackHeader";
import { PackQuestion } from "./PackQuestion";
import { useDayWords } from "./useDayWords";
import { useDeviceChoice } from "./useDeviceChoice";
import { useFetching, type Asked } from "./useFetching";
import { useInAddress } from "./useInAddress";
import { WaitingPicture, type DrawnPallet } from "./WaitingPicture";
import { WhereYouPack } from "./WhereYouPack";

type Cannot = FetchReady["cannot"][number];

/** One line per reason, however many pallets have it. */
function byReason(cannot: readonly Cannot[]) {
  const lines = new Map<Cannot["why"], Cannot[]>();
  for (const one of cannot)
    lines.set(one.why, [...(lines.get(one.why) ?? []), one]);
  return [...lines];
}

/** The storekeeper's phone: fetch the goods of the next truck to the door. */
export function FetchScreen() {
  const t = useTranslations("PalletsFloor.fetch");
  const { readiness, selectedWarehouseId } = useWorkspace();
  const ready =
    readiness.kind === "READY_TO_QUERY" && selectedWarehouseId !== undefined;
  return (
    <PageContainer size="compact" actionInset="responsive">
      {ready ? null : <PackHeader title={t("title")} />}
      <QueryGate scope="WAREHOUSE" loadingLabel={t("loading")}>
        {(warehouseId) => <Fetch key={warehouseId} warehouseId={warehouseId} />}
      </QueryGate>
    </PageContainer>
  );
}

function Fetch({ warehouseId }: { readonly warehouseId: string }) {
  const t = useTranslations("PalletsFloor.fetch");
  const router = useRouter();
  const { organization } = useWorkspace();
  const today = useBusinessDate(organization?.timezone);
  const [truckId, setTruckId] = useInAddress("truck");
  const [wanted] = useInAddress("building");
  const [choice, remember] = useDeviceChoice(loadMemory, warehouseId);
  const buildings = valueOf(
    useQuery(stockBoardRefs.buildings, { warehouseId }),
  );
  const buildingId = wanted ?? choice.buildingId;
  const answer = useQuery(
    fetchRefs.screen,
    today === undefined
      ? "skip"
      : {
          warehouseId,
          today,
          ...(truckId ? { truckId } : {}),
          ...(buildingId ? { buildingId } : {}),
        },
  );
  const off = answer?.ok === true && answer.value.kind === "off";
  // The rule is off: there is no such page.
  useEffect(() => {
    if (off) router.replace(ROUTES.palletFloor);
  }, [off, router]);
  if (answer && !answer.ok)
    return (
      <>
        <PackHeader title={t("title")} />
        <LedgerPanelStatus
          state={{ kind: "DENIED", requestId: answer.requestId }}
        />
      </>
    );
  if (!answer || answer.value.kind === "off" || !buildings)
    return (
      <>
        <PackHeader title={t("title")} />
        <LedgerPanelStatus state={{ kind: "LOADING" }} label={t("loading")} />
      </>
    );
  const page = answer.value;
  const where =
    buildings.length > 1 ? (
      <WhereYouPack
        use="load"
        buildings={buildings}
        building={buildings.find(
          ({ id }) =>
            id === (page.kind === "ready" ? page.buildingId : buildingId),
        )}
        onChoose={(next) => {
          remember({ buildingId: next });
          if (truckId !== null) setTruckId(null);
        }}
      />
    ) : null;
  if (page.kind !== "ready")
    return (
      <>
        <PackHeader title={t("title")} />
        {where}
        <EmptyState title={t(page.kind)} />
        {page.kind === "gone" ? (
          <Button variant="outline" onClick={() => setTruckId(null)}>
            {t("nextTruck")}
          </Button>
        ) : null}
      </>
    );
  return (
    <FetchList
      key={`${page.truck?.id ?? page.day}|${page.buildingId}`}
      warehouseId={warehouseId}
      page={page}
      today={today}
      where={where}
    />
  );
}

type Next = FetchReady["list"][number];
type Question =
  | ({ readonly kind: "anyway" } & Asked)
  | { readonly kind: "notThere"; readonly next: Next };

function FetchList({
  warehouseId,
  page,
  today,
  where,
}: {
  readonly warehouseId: string;
  readonly page: FetchReady;
  readonly today: string | undefined;
  readonly where: React.ReactNode;
}) {
  const t = useTranslations("PalletsFloor.fetch");
  const { short } = useDayWords();
  const mayFetch = useCan("stock", "handleGoods");
  /** One that somebody wants before its turn. */
  const [picked, setPicked] = useState<string>();
  const [asked, setAsked] = useState<Question>();
  const step = useWorkflowStep("asked", "fetch-asked", !!asked, () =>
    setAsked(undefined),
  );
  const ask = (question: Question) => {
    setAsked(question);
    step.enter();
  };
  const close = (then?: () => void) =>
    step.complete(() => {
      setAsked(undefined);
      then?.();
    });
  const fetching = useFetching({
    warehouseId,
    page,
    today,
    onDone: () => setPicked(undefined),
    onAsk: (refused) => ask({ kind: "anyway", ...refused }),
  });
  const scans = page.scan !== "off";
  const [looking, setLooking] = useState(false);
  useScannerKeys((code) => {
    if (mayFetch && scans && !asked) fetching.scan(code);
  });
  const next = page.list.find(({ id }) => id === picked) ?? page.list[0];
  const load = page.truck
    ? palletLoadPath(page.truck.id)
    : ROUTES.palletLoading;
  const none = page.places === 0 && page.list.length > 0;
  /** The next one would be refused: words, and no scan is asked for. */
  const held = picked ? null : page.truckWaits;
  const drawn = (
    id: string,
    customer: FetchReady["waiting"][number]["customer"],
    stop: number | null,
    ours = true,
  ): DrawnPallet => ({
    id,
    colour: customer?.colour ?? null,
    stop,
    ours,
  });
  const title = !page.truck
    ? t("forDay", { day: short(page.day) })
    : page.truck.no === null
      ? t("forPlanned")
      : t("forTruck", { number: page.truck.no });
  const inArea = page.fetched - page.onTruck.length;
  return (
    <>
      <PackHeader
        title={title}
        meta={t("done", { done: page.fetched, total: page.total })}
      />
      {where}
      {none ? (
        <Notice title={t("noArea")} />
      ) : page.places || page.onTruck.length ? (
        <WaitingPicture
          truck={t("truck")}
          places={page.places}
          waiting={page.waiting.map((one) =>
            drawn(one.id, one.customer, one.stop, one.ours),
          )}
          next={
            next && !next.straight
              ? drawn(next.id, next.customer, next.stop)
              : null
          }
          onTruck={page.onTruck.map((one) =>
            drawn(one.id, one.customer, one.stop),
          )}
          label={[
            t("picture", {
              taken: page.waiting.length,
              places: page.places,
            }),
            ...(page.onTruck.length
              ? [t("pictureOnTruck", { count: page.onTruck.length })]
              : []),
          ].join(", ")}
        />
      ) : null}
      <Signs waiting={page.waiting} />
      {held ? (
        <Notice
          title={t("truckWaits", { count: held.pallets })}
          body={
            held.atDoor
              ? t("truckWaitsDoor", { count: held.atDoor })
              : t("truckWaitsNotHere")
          }
        />
      ) : next ? (
        <NextPallet
          next={next}
          busy={fetching.busy}
          onPick={setPicked}
          onNotThere={
            mayFetch ? () => ask({ kind: "notThere", next }) : undefined
          }
        />
      ) : page.total ? (
        <p className="flex items-center gap-2 text-base font-semibold text-success">
          <Check aria-hidden="true" className="size-5 shrink-0" />
          {t("allFetched", { wait: inArea, on: page.onTruck.length })}
        </p>
      ) : (
        <EmptyState title={t("nothing")} />
      )}
      {page.cannot.length ? (
        <ul className="grid gap-1 text-sm text-muted">
          {byReason(page.cannot).map(([why, pallets]) => (
            <li key={why}>
              {t(`cannot.${why}`, {
                pallets: pallets
                  .map(({ code, place }) =>
                    place ? `${code} (${place})` : code,
                  )
                  .join(", "),
              })}
            </li>
          ))}
        </ul>
      ) : null}
      {page.coming ? (
        <p className="text-sm text-muted">
          {t("coming", { count: page.coming })}
        </p>
      ) : null}
      {mayFetch && scans && next && !held ? (
        <div className="max-w-72 pb-3">
          <ScanField
            label={t("number")}
            disabled={!!asked}
            onCode={fetching.scan}
          />
        </div>
      ) : null}
      {page.rule === "skip" && next && !none ? (
        <Link
          href={load}
          className="inline-flex min-h-11 items-center justify-self-start text-sm text-link underline focus-ring"
        >
          {t("skip")}
        </Link>
      ) : null}
      <CodeCameraDialog
        label={t("camera")}
        hint={t("cameraHint")}
        open={looking}
        onOpenChange={setLooking}
        onCode={fetching.scan}
      />
      <StickyActionBar placement="responsive">
        {asked && step.active ? (
          asked.kind === "notThere" ? (
            <PackQuestion
              title={
                asked.next.place
                  ? t("askNotThere", { place: asked.next.place })
                  : t("askNotAtBay", { pallet: asked.next.code })
              }
              text={
                asked.next.instead
                  ? t("askInstead", {
                      pallet: asked.next.instead.code,
                      place: asked.next.instead.place ?? t("atBay"),
                    })
                  : t("askText", { pallet: asked.next.code })
              }
              busy={fetching.busy}
              onBack={() => close()}
              answers={[
                {
                  label: t("report"),
                  onChoose: () =>
                    close(() =>
                      fetching.notThere(asked.next.id, asked.next.code),
                    ),
                },
              ]}
            />
          ) : (
            <PackQuestion
              title={asked.message}
              text={t("askAnyway")}
              busy={fetching.busy}
              onBack={() => close()}
              answers={[
                {
                  label: t("anyway"),
                  onChoose: () =>
                    close(() =>
                      fetching.take({
                        palletId: asked.palletId,
                        scanned: asked.scanned,
                        anyway: [...(asked.anyway ?? []), asked.why],
                      }),
                    ),
                },
                { label: t("stays"), onChoose: () => close() },
              ]}
            />
          )
        ) : (
          <div className="grid gap-2">
            {fetching.said?.bad ? (
              <ErrorNotice message={fetching.said.text} />
            ) : null}
            <p role="status" className="text-sm text-success empty:hidden">
              {fetching.said && !fetching.said.bad ? fetching.said.text : null}
            </p>
            {!mayFetch ? (
              <p className="text-center text-sm text-muted">{t("mayNot")}</p>
            ) : next && !none && !held ? (
              <>
                <Button
                  className="h-14 text-lg"
                  pending={fetching.busy}
                  onClick={() =>
                    scans
                      ? setLooking(true)
                      : fetching.take({ palletId: next.id })
                  }
                >
                  {scans ? <ScanIcon aria-hidden="true" /> : null}
                  {t(scans ? "scan" : "tap", { pallet: next.code })}
                </Button>
                {page.scan === "skip" ? (
                  <Button
                    variant="ghost"
                    disabled={fetching.busy}
                    onClick={() => fetching.take({ palletId: next.id })}
                  >
                    {t("noScan", { pallet: next.code })}
                  </Button>
                ) : null}
              </>
            ) : (
              <Button asChild className="h-14 text-lg">
                <Link href={load}>
                  <Truck aria-hidden="true" className="size-5" />
                  {t(none ? "fromRows" : "startLoading")}
                </Link>
              </Button>
            )}
          </div>
        )}
      </StickyActionBar>
    </>
  );
}

/** Whose pallets stand there, and for which stop. */
function Signs({ waiting }: { readonly waiting: FetchReady["waiting"] }) {
  const t = useTranslations("PalletsFloor.fetch");
  const groups = new Map<string, FetchReady["waiting"]>();
  for (const one of waiting) {
    const key = one.ours
      ? `${one.stop ?? ""}|${one.customer?.id ?? ""}`
      : "not";
    groups.set(key, [...(groups.get(key) ?? []), one]);
  }
  if (!groups.size) return null;
  return (
    <ul className="flex flex-wrap justify-center gap-x-4 gap-y-1 text-sm text-muted">
      {[...groups].map(([key, group]) => {
        const [first] = group;
        return (
          <li key={key} className="flex items-center gap-1">
            {first!.ours && first!.customer ? (
              <CustomerSign customer={first!.customer} size={20} />
            ) : null}
            {first!.ours
              ? [
                  ...(first!.stop === null
                    ? []
                    : [t("stop", { stop: first!.stop })]),
                  first!.customer?.name ?? "",
                  group.length,
                ]
                  .filter((part) => part !== "")
                  .join(" · ")
              : t("notOurs", { count: group.length })}
          </li>
        );
      })}
    </ul>
  );
}

/** Where the next one stands, and what has to move first. */
function NextPallet({
  next,
  busy,
  onPick,
  onNotThere,
}: {
  readonly next: Next;
  readonly busy: boolean;
  readonly onPick: (palletId: string) => void;
  readonly onNotThere: (() => void) | undefined;
}) {
  const t = useTranslations("PalletsFloor.fetch");
  const { code, place, stop, customer, straight, behind, under } = next;
  const first = behind.find(({ ofTruck }) => ofTruck);
  return (
    <section className="grid gap-2 border-t border-border pt-3">
      <div className="flex items-center gap-3">
        {stop === null ? null : (
          <span
            className="grid size-8 shrink-0 place-items-center rounded-full font-semibold"
            style={
              customer?.colour == null
                ? { border: "2px solid var(--token-muted)" }
                : {
                    background: `var(--token-sign-${customer.colour})`,
                    color: `var(--token-sign-${customer.colour}-contrast)`,
                  }
            }
          >
            <span className="sr-only">{t("stop", { stop })}</span>
            <span aria-hidden="true">{stop}</span>
          </span>
        )}
        {customer ? <CustomerSign customer={customer} size={32} /> : null}
        <div className="min-w-0 flex-1">
          <p className="text-2xl leading-7 font-semibold text-text">
            {place ?? t("atBay")}
          </p>
          <p className="text-sm text-muted">
            {t(straight ? "toTruck" : "toArea", { pallet: code })}
            {customer ? (
              <span className="sr-only">, {customer.name}</span>
            ) : null}
          </p>
        </div>
      </div>
      {behind.length ? (
        <div className="grid gap-1">
          <p className="text-base font-semibold text-warning">
            {under
              ? t("under", { pallet: code, count: under })
              : t("behind", { pallet: code, count: behind.length })}
          </p>
          <ul className="text-sm text-muted">
            {behind.map((one) => (
              <li key={one.id}>
                {t("inPlace", { pallet: one.code, place: one.place })}
              </li>
            ))}
          </ul>
          {first ? (
            <Button
              variant="outline"
              className="justify-self-start"
              disabled={busy}
              onClick={() => onPick(first.id)}
            >
              {t("fetchFirst", { pallet: first.code })}
            </Button>
          ) : null}
        </div>
      ) : null}
      {onNotThere ? (
        <Button
          variant="ghost"
          className="justify-self-start"
          disabled={busy}
          onClick={onNotThere}
        >
          {t("notThere")}
        </Button>
      ) : null}
    </section>
  );
}

"use client";

import {
  Check,
  CircleCheck,
  ClockAlert,
  ExternalLink,
  MessageCircleQuestion,
  PackageCheck,
  Phone,
  TriangleAlert,
  Truck,
  Undo2,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { ErrorNotice, Notice } from "@/components/ui/Notice";
import { StickyActionBar } from "@/components/ui/StickyActionBar";
import { useStockCommand } from "@/features/storageKit";
import type { BusinessClock } from "@/hooks/useBusinessClock";
import { useCan } from "@/hooks/useCan";
import { useWorkflowStep } from "@/hooks/useWorkflowStep";
import { useRouter } from "@/i18n/navigation";
import { useQuery } from "@/lib/convex/react";
import { arrivalRefs, roadRefs, type SendingPage } from "@/lib/convex/stockApi";
import { ROUTES } from "@/lib/navigation";
import { navigateBack } from "@/lib/navigationGuard";
import { isPast, roadPart } from "../../../convex/model/stock/road";
import { ARRIVAL_SCOPE, ArrivedPieces, type NotAll } from "./ArrivedPieces";
import { CustomerMark } from "./CustomerSign";
import { DeliveryForm } from "./DeliveryForm";
import { PackHeader } from "./PackHeader";
import { SentPallets } from "./SentPallets";
import { useExpected } from "./useExpected";
import { useMoment } from "./useMoment";

interface ViewProps {
  readonly warehouseId: string;
  readonly sendingId: string;
  readonly clock: BusinessClock;
}

/** What one customer gets of a truck: where it is, and what arrived of it. */
export function SendingView(props: ViewProps) {
  const t = useTranslations("PalletsFloor.road");
  const { warehouseId, sendingId } = props;
  const answer = useQuery(arrivalRefs.sending, {
    warehouseId,
    dispatchId: sendingId,
  });
  if (answer?.ok && answer.value)
    return <Sending {...props} sending={answer.value} />;
  return (
    <>
      <PackHeader title={t("title")} parent={ROUTES.palletArrival} />
      {answer?.ok ? (
        <Notice title={t("gone")} />
      ) : (
        <LedgerPanelStatus
          state={
            answer
              ? { kind: "DENIED", requestId: answer.requestId }
              : { kind: "LOADING" }
          }
          label={t("loading")}
        />
      )}
    </>
  );
}

const NOTHING: ReadonlyMap<string, NotAll> = new Map();

function Sending({
  warehouseId,
  clock,
  sending,
}: ViewProps & { readonly sending: SendingPage }) {
  const t = useTranslations("PalletsFloor.road");
  const tArrive = useTranslations("PalletsFloor.arrive");
  const router = useRouter();
  const moment = useMoment(clock.today);
  const maySay = useCan("stock", "handleGoods");
  const confirm = useStockCommand(arrivalRefs.confirm);
  const unsay = useStockCommand(arrivalRefs.takeBack);
  const delivered = useStockCommand(roadRefs.delivered);
  const notDelivered = useStockCommand(roadRefs.notDelivered);
  const commands = [confirm, unsay, delivered, notDelivered];
  /** Pallets that did not arrive as they left, until that is sent. */
  const [notes, setNotes] = useState(NOTHING);
  const [asked, setAsked] = useState<string>();
  const [changing, setChanging] = useState(false);

  const { id, customer, said, can, pallets, deliveredAt } = sending;
  const name = customer?.name ?? sending.name ?? t("noCustomer");
  // Somebody else may have confirmed it meanwhile.
  const noted = can ? pallets.flatMap((one) => notes.get(one.id) ?? []) : [];
  const pallet = can ? pallets.find((one) => one.id === asked) : undefined;
  const step = useWorkflowStep(
    "pallet",
    ARRIVAL_SCOPE,
    pallet !== undefined,
    () => setAsked(undefined),
  );
  const form = useWorkflowStep("delivery", ARRIVAL_SCOPE, changing && can, () =>
    setChanging(false),
  );
  const draft = useNavigationDraft({
    dirty: noted.length > 0,
    pending: false,
    discard: () => setNotes(NOTHING),
    workflowScope: ARRIVAL_SCOPE,
  });
  const busy = commands.some((command) => command.busy);

  if (pallet && step.active)
    return (
      <ArrivedPieces
        key={pallet.id}
        pallet={pallet}
        customer={name}
        note={notes.get(pallet.id)}
        onSave={(note) =>
          step.complete(() => {
            confirm.clear();
            setNotes((before) => {
              const next = new Map(before);
              if (note) next.set(pallet.id, note);
              else next.delete(pallet.id);
              return next;
            });
          })
        }
      />
    );
  if (changing && can && form.active)
    return (
      <DeliveryForm
        warehouseId={warehouseId}
        sending={sending}
        name={name}
        onSaved={() => form.complete(() => setChanging(false))}
      />
    );

  /** One at a time, and only the last one says what went wrong. */
  const run = (command: (typeof commands)[number], start: () => void) => {
    for (const other of commands) if (other !== command) other.clear();
    start();
  };
  const at = { warehouseId, dispatchId: id };
  const sayArrived = () =>
    run(confirm, () =>
      confirm.run(
        {
          ...at,
          notAll: noted.map(({ jobs, back, ...note }) => ({
            ...note,
            ...(jobs ? { jobs: [...jobs] } : {}),
            ...(back === undefined ? {} : { back }),
          })),
        },
        () => {
          draft.settle();
          setNotes(NOTHING);
        },
      ),
    );
  return (
    <>
      <PackHeader
        title={name}
        leading={<CustomerMark customer={customer} />}
        meta={[
          sending.number,
          t("left", { time: moment(sending.leftAt) }),
        ].join(" · ")}
        parent={ROUTES.palletArrival}
      />
      <div className="grid gap-4">
        <RowList flush>
          <DeliveryRow
            sending={sending}
            clock={clock}
            mayChange={maySay && can}
            onChange={
              maySay && can && !busy
                ? () => {
                    setChanging(true);
                    form.enter();
                  }
                : undefined
            }
          />
          {deliveredAt === null ? null : (
            <ListRow
              leading={
                <PackageCheck
                  aria-hidden="true"
                  className="size-5 shrink-0 text-success"
                />
              }
              title={t("deliveredAt", { time: moment(deliveredAt) })}
              facts={sending.deliveredBy?.name}
              actions={
                maySay && can ? (
                  <IconButton
                    label={t("undoDelivered")}
                    disabled={busy}
                    onClick={() =>
                      run(notDelivered, () => notDelivered.run(at, () => {}))
                    }
                  >
                    <Undo2 aria-hidden="true" />
                  </IconButton>
                ) : null
              }
            />
          )}
          <AskedRow sending={sending} clock={clock} />
          {said ? (
            <SaidRow
              said={said}
              moment={moment}
              busy={busy}
              onUndo={
                maySay
                  ? () => run(unsay, () => unsay.run(at, () => {}))
                  : undefined
              }
            />
          ) : null}
        </RowList>
        {can || said ? null : <Notice title={t("off")} />}
        <SentPallets
          sending={sending}
          notes={notes}
          onPallet={
            maySay && can && !busy
              ? (palletId) => {
                  setAsked(palletId);
                  step.enter();
                }
              : undefined
          }
        />
      </div>
      <StickyActionBar placement="responsive">
        <ErrorNotice
          message={
            commands.find(({ failure }) => failure)?.failure?.message ?? null
          }
        />
        {!can ? (
          <Button
            className="h-14 w-full text-lg"
            disabled={busy}
            onClick={() => navigateBack(router, ROUTES.palletArrival)}
          >
            {tArrive("done")}
          </Button>
        ) : !maySay ? (
          <p className="text-center text-sm text-muted">{t("mayNot")}</p>
        ) : (
          <div className="grid gap-2">
            {/* The customer can say that all is there before anybody looked. */}
            <Button
              className={deliveredAt === null && !noted.length ? "" : BIG}
              variant={
                deliveredAt === null && !noted.length ? "outline" : "default"
              }
              pending={confirm.busy}
              disabled={busy}
              onClick={sayArrived}
            >
              <Check aria-hidden="true" />
              {tArrive(noted.length ? "rest" : "all")}
            </Button>
            {deliveredAt === null && !noted.length ? (
              <Button
                className={BIG}
                pending={delivered.busy}
                disabled={busy}
                onClick={() =>
                  run(delivered, () => delivered.run(at, () => {}))
                }
              >
                <PackageCheck aria-hidden="true" />
                {t("delivered")}
              </Button>
            ) : null}
          </div>
        )}
      </StickyActionBar>
    </>
  );
}

const BIG = "h-14 text-lg [&_svg]:size-5";

/** Who drives it, its number there, and when it should arrive. */
function DeliveryRow({
  sending,
  clock,
  mayChange,
  onChange,
}: {
  readonly sending: SendingPage;
  readonly clock: BusinessClock;
  /** Only then is there something to ask. */
  readonly mayChange: boolean;
  /** Missing while something else is saved. */
  readonly onChange: (() => void) | undefined;
}) {
  const t = useTranslations("PalletsFloor.road");
  const { organization } = useWorkspace();
  const expected = useExpected(clock);
  const { carrier, trackingNumber, expectedAt, page, needsNumber, said } =
    sending;
  const late =
    !said &&
    roadPart(sending, clock, organization?.timezone ?? "UTC") === "late";
  const Icon = late ? ClockAlert : Truck;
  return (
    <ListRow
      {...(onChange ? { onOpen: onChange } : {})}
      leading={
        <Icon
          aria-hidden="true"
          className={`size-5 shrink-0 ${late ? "text-danger" : "text-link"}`}
        />
      }
      title={carrier?.name ?? t(mayChange ? "noCarrier" : "form.nobody")}
      facts={
        trackingNumber !== null
          ? t("number", { number: trackingNumber })
          : needsNumber && mayChange
            ? t("noNumber")
            : null
      }
      status={
        expectedAt === null ? null : (
          <span
            className={
              late
                ? "text-sm font-medium text-danger tabular-nums"
                : "text-sm text-muted tabular-nums"
            }
          >
            {late
              ? t("lateSince", { time: expected(expectedAt) })
              : expected(expectedAt)}
          </span>
        )
      }
      footer={
        page === null || said ? null : (
          <Button asChild variant="outline" size="sm">
            <a href={page} target="_blank" rel="noopener noreferrer">
              <ExternalLink aria-hidden="true" />
              {t("see")}
            </a>
          </Button>
        )
      }
    />
  );
}

/** Whether the customer is asked in LINE, or somebody has to call them. */
function AskedRow({
  sending: { asked, deliveredAt },
  clock,
}: {
  readonly sending: SendingPage;
  readonly clock: BusinessClock;
}) {
  const t = useTranslations("PalletsFloor.road.asked");
  const { organization } = useWorkspace();
  const expected = useExpected(clock);
  if (!asked) return null;
  const { state, at } = asked;
  const call = state === "NOT_ASKED" || state === "NOT_SURE";
  const Icon = call ? Phone : MessageCircleQuestion;
  // Without a time, or when it went by before there was a chat.
  const open =
    at === null ||
    (state === "ASKS" &&
      deliveredAt === null &&
      isPast(at, clock, organization?.timezone ?? "UTC"));
  return (
    <ListRow
      leading={
        <Icon aria-hidden="true" className="size-5 shrink-0 text-muted" />
      }
      title={t(state)}
      facts={call ? t("call") : open ? t("then") : expected(at)}
    />
  );
}

/** What the customer got, who said it, and the way back. */
function SaidRow({
  said,
  moment,
  busy,
  onUndo,
}: {
  readonly said: NonNullable<SendingPage["said"]>;
  readonly moment: (at: number) => string;
  readonly busy: boolean;
  readonly onUndo: (() => void) | undefined;
}) {
  const t = useTranslations("PalletsFloor.arrive");
  const short = [
    ...(said.missing ? [t("missing", { pieces: said.missing })] : []),
    ...(said.back ? [t("back", { count: said.back })] : []),
  ];
  const Icon = short.length ? TriangleAlert : CircleCheck;
  return (
    <ListRow
      leading={
        <Icon
          aria-hidden="true"
          className={`size-5 shrink-0 ${short.length ? "text-danger" : "text-success"}`}
        />
      }
      title={
        short.length ? t("arrived", { pieces: said.pieces }) : t("complete")
      }
      facts={[moment(said.at), said.by.name].filter(Boolean).join(" · ")}
      actions={
        onUndo ? (
          <IconButton label={t("undo")} disabled={busy} onClick={onUndo}>
            <Undo2 aria-hidden="true" />
          </IconButton>
        ) : null
      }
    >
      {short.length ? (
        <span className="block text-xs leading-4 font-medium text-danger">
          {short.join(", ")}
        </span>
      ) : null}
    </ListRow>
  );
}

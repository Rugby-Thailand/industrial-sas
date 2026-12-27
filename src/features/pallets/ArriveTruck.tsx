"use client";

import { Check, CircleCheck, Undo2 } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useId, useState } from "react";
import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { Sign } from "@/components/signs/Sign";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { ErrorNotice, Notice } from "@/components/ui/Notice";
import { StickyActionBar } from "@/components/ui/StickyActionBar";
import { useStockCommand } from "@/features/storageKit";
import { useCan } from "@/hooks/useCan";
import { useWorkflowStep } from "@/hooks/useWorkflowStep";
import { useRouter } from "@/i18n/navigation";
import { useQuery } from "@/lib/convex/react";
import {
  arrivalRefs,
  type ArrivalPage,
  type ArrivalPallet,
  type ArrivalSending,
} from "@/lib/convex/stockApi";
import { ROUTES } from "@/lib/navigation";
import { navigateBack } from "@/lib/navigationGuard";
import { cn } from "@/lib/utils";
import { roundPieces } from "../../../convex/model/stock/shipping";
import { ARRIVAL_SCOPE, ArrivedPieces, type NotAll } from "./ArrivedPieces";
import { CustomerMark } from "./CustomerSign";
import { PackHeader } from "./PackHeader";
import { PalletMini } from "./PalletMini";
import { useMoment } from "./useMoment";

interface TruckProps {
  readonly warehouseId: string;
  readonly truckId: string;
  readonly today: string;
}

/** One truck at its customers: one tap for each of them when all is right. */
export function ArriveTruck(props: TruckProps) {
  const t = useTranslations("PalletsFloor.arrive");
  const { warehouseId, truckId } = props;
  const answer = useQuery(arrivalRefs.truck, {
    warehouseId,
    shipmentId: truckId,
  });
  if (!answer?.ok)
    return (
      <>
        <PackHeader title={t("title")} />
        <LedgerPanelStatus
          state={
            answer
              ? { kind: "DENIED", requestId: answer.requestId }
              : { kind: "LOADING" }
          }
          label={t("loading")}
        />
      </>
    );
  if (!answer.value?.sendings.length)
    return (
      <>
        <PackHeader title={t("title")} />
        <Notice title={t("gone")} />
      </>
    );
  return <Stops {...props} page={answer.value} />;
}

const NOTHING: ReadonlyMap<string, NotAll> = new Map();

function Stops({
  warehouseId,
  today,
  page: { number, leftAt, sendings },
}: TruckProps & { readonly page: ArrivalPage }) {
  const t = useTranslations("PalletsFloor.arrive");
  const router = useRouter();
  const moment = useMoment(today);
  const maySay = useCan("stock", "handleGoods");
  const confirm = useStockCommand(arrivalRefs.confirm);
  const undo = useStockCommand(arrivalRefs.takeBack);
  /** The customer somebody tapped. Else the first who was not confirmed. */
  const [tapped, setTapped] = useState<string>();
  /** Pallets that did not arrive as they left, until that is sent. */
  const [notes, setNotes] = useState(NOTHING);
  const [asked, setAsked] = useState<string>();

  const waits = sendings.filter(({ can }) => can);
  const now = waits.find(({ id }) => id === tapped) ?? waits[0];
  // Somebody else may have confirmed a customer meanwhile.
  const noted = waits.flatMap(({ pallets }) =>
    pallets.flatMap(({ id }) => notes.get(id) ?? []),
  );
  const mine = noted.filter(({ palletId }) =>
    now?.pallets.some(({ id }) => id === palletId),
  );
  const pallet = now?.pallets.find(({ id }) => id === asked);
  const step = useWorkflowStep(
    "pallet",
    ARRIVAL_SCOPE,
    pallet !== undefined,
    () => setAsked(undefined),
  );
  const draft = useNavigationDraft({
    dirty: noted.length > 0,
    pending: false,
    discard: () => setNotes(NOTHING),
    workflowScope: ARRIVAL_SCOPE,
  });
  const busy = confirm.busy || undo.busy;
  const nameOf = ({ customer, name }: ArrivalSending) =>
    customer?.name ?? name ?? t("noCustomer");

  if (now && pallet && step.active)
    return (
      <ArrivedPieces
        key={pallet.id}
        pallet={pallet}
        customer={nameOf(now)}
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

  const save = (sending: ArrivalSending) =>
    confirm.run(
      {
        warehouseId,
        dispatchId: sending.id,
        notAll: mine.map(({ jobs, back, ...note }) => ({
          ...note,
          ...(jobs ? { jobs: [...jobs] } : {}),
          ...(back === undefined ? {} : { back }),
        })),
      },
      () => {
        undo.clear();
        setTapped(undefined);
        const rest = new Map(notes);
        for (const { palletId } of mine) rest.delete(palletId);
        if (!rest.size) draft.settle();
        setNotes(rest);
      },
    );
  return (
    <>
      <PackHeader
        title={t("truck", { number })}
        meta={leftAt === null ? undefined : t("left", { time: moment(leftAt) })}
      />
      {now ? (
        <Stop
          sending={now}
          name={nameOf(now)}
          notes={notes}
          onPallet={
            maySay && !busy
              ? (id) => {
                  setAsked(id);
                  step.enter();
                }
              : undefined
          }
        />
      ) : null}
      <RowList flush>
        {sendings
          .filter((sending) => sending !== now)
          .map((sending) => (
            <StopRow
              key={sending.id}
              sending={sending}
              name={nameOf(sending)}
              today={today}
              onOpen={
                sending.can && !busy ? () => setTapped(sending.id) : undefined
              }
              onUndo={
                maySay && sending.said
                  ? () => {
                      confirm.clear();
                      undo.run({ warehouseId, dispatchId: sending.id }, () =>
                        setTapped(sending.id),
                      );
                    }
                  : undefined
              }
              busy={busy}
            />
          ))}
      </RowList>
      {sendings.some(({ can, said }) => can || said) ? null : (
        <Notice title={t("off")} />
      )}
      <StickyActionBar placement="responsive">
        <ErrorNotice
          message={confirm.failure?.message ?? undo.failure?.message ?? null}
        />
        {!now ? (
          <Button
            className="h-14 w-full text-lg"
            disabled={busy}
            onClick={() => navigateBack(router, ROUTES.palletArrival)}
          >
            {t("done")}
          </Button>
        ) : maySay ? (
          <Button
            className="h-14 w-full text-lg"
            pending={confirm.busy}
            disabled={undo.busy}
            onClick={() => save(now)}
          >
            <Check aria-hidden="true" className="size-5" />
            {t(mine.length ? "rest" : "all")}
          </Button>
        ) : (
          <p className="text-center text-sm text-muted">{t("mayNot")}</p>
        )}
      </StickyActionBar>
    </>
  );
}

/** The customer the truck is at, with everything that left for it. */
function Stop({
  sending: { customer, pallets },
  name,
  notes,
  onPallet,
}: {
  readonly sending: ArrivalSending;
  readonly name: string;
  readonly notes: ReadonlyMap<string, NotAll>;
  readonly onPallet: ((palletId: string) => void) | undefined;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="space-y-2">
      <h2 id={id} className="flex items-center gap-2.5">
        <CustomerMark customer={customer} />
        <span className="min-w-0 flex-1 text-xl leading-6 font-semibold wrap-anywhere">
          {name}
        </span>
        {customer?.company ? (
          <Sign
            kind="goods"
            company={customer.company}
            size={32}
            decorative
            className="shrink-0"
          />
        ) : null}
      </h2>
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(5.75rem,1fr))] gap-1">
        {pallets.map((pallet) => (
          <li key={pallet.id}>
            <OnePallet
              pallet={pallet}
              colour={customer?.company ? customer.colour : null}
              note={notes.get(pallet.id)}
              onTap={onPallet && (() => onPallet(pallet.id))}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}

function OnePallet({
  pallet: { code, pieces, product },
  colour,
  note,
  onTap,
}: {
  readonly pallet: ArrivalPallet;
  readonly colour: number | null;
  readonly note: NotAll | undefined;
  readonly onTap: (() => void) | undefined;
}) {
  const t = useTranslations("PalletsFloor.arrive");
  const format = useFormatter();
  const arrived = note?.arrived ?? pieces;
  const gone = roundPieces(pieces - arrived);
  const word = !note
    ? null
    : t(note.back === undefined ? "missing" : "goBack", { pieces: gone });
  const body = (
    <>
      <PalletMini
        size="big"
        part={arrived / pieces}
        pale={arrived === 0}
        paint={colour === null ? undefined : `var(--token-sign-${colour})`}
      />
      <span
        className={cn(
          "text-lg leading-6 font-semibold tabular-nums",
          note && "text-danger",
        )}
      >
        {format.number(arrived)}
      </span>
      <span className="text-xs leading-4 text-muted tabular-nums">{code}</span>
      {word ? (
        <span className="text-xs leading-4 font-medium text-danger">
          {word}
        </span>
      ) : null}
    </>
  );
  const box = "grid w-full justify-items-center rounded-md px-1 py-1.5";
  return onTap ? (
    <button
      type="button"
      title={product.name}
      aria-label={[
        code,
        product.name,
        `${format.number(arrived)} ${product.unit}`,
        word,
      ]
        .filter(Boolean)
        .join(", ")}
      onClick={onTap}
      className={cn(box, "cursor-pointer focus-ring hover:bg-raised")}
    >
      {body}
    </button>
  ) : (
    <div title={product.name} className={box}>
      {body}
    </div>
  );
}

/** Another customer of the truck: what it got, or how much is for it. */
function StopRow({
  sending: { customer, pallets, said },
  name,
  today,
  busy,
  onOpen,
  onUndo,
}: {
  readonly sending: ArrivalSending;
  readonly name: string;
  readonly today: string;
  readonly busy: boolean;
  readonly onOpen: (() => void) | undefined;
  readonly onUndo: (() => void) | undefined;
}) {
  const t = useTranslations("PalletsFloor.arrive");
  const moment = useMoment(today);
  return (
    <ListRow
      {...(onOpen ? { onOpen } : {})}
      className="min-h-14"
      leading={<CustomerMark customer={customer} />}
      title={name}
      facts={
        said
          ? [
              t("arrived", { pieces: said.pieces }),
              moment(said.at),
              said.by.name,
            ]
              .filter(Boolean)
              .join(" · ")
          : t("pallets", { count: pallets.length })
      }
      status={
        said ? (
          said.missing || said.back ? (
            <span className="text-sm font-medium text-danger">
              {[
                ...(said.missing
                  ? [t("missing", { pieces: said.missing })]
                  : []),
                ...(said.back ? [t("back", { count: said.back })] : []),
              ].join(", ")}
            </span>
          ) : (
            <CircleCheck
              role="img"
              aria-label={t("complete")}
              className="size-5 shrink-0 text-success"
            />
          )
        ) : null
      }
      actions={
        onUndo ? (
          <IconButton
            label={t("undo", { customer: name })}
            disabled={busy}
            onClick={onUndo}
          >
            <Undo2 aria-hidden="true" />
          </IconButton>
        ) : null
      }
    />
  );
}

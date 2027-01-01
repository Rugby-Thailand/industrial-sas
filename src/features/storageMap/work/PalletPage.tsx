"use client";

import {
  Lock,
  PackageMinus,
  Pencil,
  Scissors,
  Tag,
  TriangleAlert,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";
import { DataGate } from "@/components/system/DataGate";
import { Button } from "@/components/ui/button";
import {
  DescriptionList,
  type DescriptionItem,
} from "@/components/ui/DescriptionList";
import { EmptyState } from "@/components/ui/EmptyState";
import { Notice } from "@/components/ui/Notice";
import { TextLink as PageLink } from "@/components/ui/TextLink";
import { useQuery } from "@/lib/convex/react";
import { Link } from "@/i18n/navigation";
import {
  palletJobPath,
  palletLoadPath,
  palletMachinePath,
} from "@/lib/storageMapPaths";
import {
  historyRefs,
  palletRefs,
  type PalletPage as PalletAnswer,
} from "@/lib/convex/stockApi";
import { NextMark, PrintStickerButton, useSignName } from "@/features/pallets";
import { usePaged, useStockTexts } from "@/features/storageKit";
import { conditionKey, needsCare } from "../../../../convex/model/stock/board";
import { isExpired } from "../../../../convex/model/stock/leave";
import { nextSignOf } from "../../../../convex/model/stock/nextSigns";
import { CANCELLED_BLOCK } from "../../../../convex/model/stock/reasons";
import { useDesk } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import { ActionTiles } from "../parts/ActionTiles";
import { HistoryFold } from "../parts/History";
import { Person } from "../parts/Person";
import { usePalletWords } from "../parts/usePalletWords";
import { useWords } from "../parts/useWords";
import { PalletLabel } from "./PalletLabel";
import { ProblemNotes } from "./ProblemNotes";
import { RemoveMissing } from "../parts/RemoveMissing";
import { SpotLink, TextLink } from "../parts/SpotLink";
import { useGo } from "../parts/useGo";
import { useRights } from "../parts/useRights";
import { useSteps } from "./useSteps";

const LATEST = 20;

export function PalletPage({ id }: { readonly id: string }) {
  const t = useTranslations("StockWork.pallet");
  const { warehouseId, board } = useDesk();
  const answer = useQuery(palletRefs.pallet, { warehouseId, palletId: id });
  if (answer?.ok && answer.value) return <Pallet page={answer.value} />;
  return (
    <PanelPage title={board.stock.pallets.get(id)?.pallet.code ?? t("title")}>
      <DataGate outcome={answer}>
        {() => <EmptyState title={t("gone")} body={t("goneHint")} />}
      </DataGate>
    </PanelPage>
  );
}

function Pallet({ page }: { readonly page: PalletAnswer }) {
  const t = useTranslations("StockWork.pallet");
  const { warehouseId, building, buildings, board, open, today } = useDesk();
  const signName = useSignName();
  const { reasonText } = useStockTexts();
  const { age } = usePalletWords();
  const words = useWords();
  const rights = useRights();
  const steps = useSteps();
  const go = useGo();
  const history = usePaged(
    historyRefs.about,
    { warehouseId, subject: page.pallet.id },
    LATEST,
  );
  const [removing, setRemoving] = useState(false);
  const { pallet, state, move, shipment, lot, place, onTop, ended } = page;
  const [top] = onTop;
  const { id, code } = pallet;
  const expired = isExpired(pallet, today);
  const sign = nextSignOf(board.rules.nextSigns, page.pallet) ?? "READY";
  const elsewhere =
    page.buildingId !== undefined && page.buildingId !== building.id
      ? buildings.find((one) => one.id === page.buildingId)
      : undefined;
  // Another building has its own map: go there to work on it.
  const works =
    elsewhere === undefined && state !== "gone" && state !== "travelling";

  const status = move
    ? t(move.state === "moving" ? "status.moving" : "status.planned", {
        spot: move.to?.code ?? "",
      })
    : state === "waiting" && pallet.h === null
      ? t("status.unmeasured")
      : t(`status.${state}`);
  const needs = conditionKey(page.product?.condition);
  const facts: (DescriptionItem | false)[] = [
    // That it simply stands there is said by its spot.
    (move !== undefined || state !== "stored") && {
      label: t("facts.status"),
      value: status,
      fullWidth: true,
    },
    place !== undefined && {
      label: t("facts.spot"),
      value: elsewhere ? (
        t("inBuilding", { spot: place.code, building: elsewhere.name })
      ) : (
        <SpotLink id={place.id} code={place.code} />
      ),
    },
    page.lastPlace !== undefined && {
      label: t("facts.lastSpot"),
      value: <SpotLink id={page.lastPlace.id} code={page.lastPlace.code} />,
    },
    {
      label: t("facts.pieces"),
      value: words.pieces(pallet.pieces, pallet.productId),
    },
    state !== "gone" &&
      board.rules.nextSigns.length > 0 && {
        label: t("facts.next"),
        value: (
          <span className="inline-flex items-center gap-1.5">
            <NextMark next={sign} size={20} />
            {signName(sign)}
            {rights.goods && works ? (
              <PageLink href={palletMachinePath(id)}>
                {t("changeNext")}
              </PageLink>
            ) : null}
          </span>
        ),
      },
    page.job !== undefined && {
      label: t("facts.job"),
      fullWidth: page.job.shares.length > 0,
      value: page.job.shares.length ? (
        // Jobs that share it, each with its own pieces.
        <ul className="grid gap-2 dense:gap-1">
          {page.job.shares.map((share) => (
            <li key={share.id}>
              <JobLink job={share} />{" "}
              <span className="whitespace-nowrap text-muted">
                {words.pieces(share.pieces, pallet.productId)}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <JobLink job={page.job} />
      ),
    },
    page.job !== undefined &&
      page.job.keptFor !== null && {
        label: t("facts.keptFor"),
        value: words.line(page.job.keptFor, t("noDay")),
      },
    page.madeFor !== undefined && {
      label: t("facts.madeFor"),
      value: (
        <ul className="grid gap-2 dense:gap-1">
          {page.madeFor.map((job) => (
            <li key={job.id}>
              <JobLink job={job} />
            </li>
          ))}
        </ul>
      ),
    },
    page.sent !== undefined &&
      page.sent.arrival !== null &&
      // Nobody took it, and it is here again.
      !(page.sent.arrival.pieces === 0 && page.sent.cameBackAt) && {
        label: t("facts.arrived"),
        value: words.line(
          words.pieces(page.sent.arrival.pieces, pallet.productId),
          words.moment(page.sent.arrival.at),
          page.sent.to,
          page.sent.arrival.missing > 0 &&
            t("missing", {
              amount: words.pieces(page.sent.arrival.missing, pallet.productId),
            }),
        ),
      },
    page.sent?.cameBackAt !== undefined && {
      label: t("facts.cameBack"),
      value: words.line(words.moment(page.sent.cameBackAt), page.sent.to),
    },
    lot !== undefined && {
      label: t("facts.lot"),
      value:
        "id" in lot ? (
          <TextLink onClick={() => open({ at: "lot", id: lot.id })}>
            {lot.code}
          </TextLink>
        ) : (
          lot.code
        ),
    },
    pallet.expires !== undefined && {
      label: t("facts.bestBefore"),
      value: words.day(pallet.expires),
    },
    {
      label: t("facts.size"),
      value:
        pallet.w !== null && pallet.d !== null && pallet.h !== null
          ? words.size(pallet.w, pallet.d, pallet.h)
          : t("notMeasured"),
    },
    needsCare(needs) && {
      label: t("facts.needs"),
      value: words.condition(needs),
    },
    state === "stored" && {
      label: t("facts.age"),
      value: age(pallet) ? words.days(age(pallet)) : t("sinceToday"),
    },
    page.value !== undefined && {
      label: t("facts.value"),
      value: words.money(page.value),
    },
    page.added.by.name !== "" && {
      label: t("facts.added"),
      value: (
        <span className="inline-flex items-center gap-1.5">
          {words.moment(page.added.at)}
          <Person name={page.added.by.name} />
        </span>
      ),
    },
  ];
  return (
    <PanelPage
      title={code}
      facts={
        <TextLink onClick={() => open({ at: "product", id: pallet.productId })}>
          {page.product?.name ?? words.product(pallet.productId)}
        </TextLink>
      }
      parent={
        place && !elsewhere ? { at: "spot", id: place.id } : { at: "stock" }
      }
      foot={
        works ? (
          <Foot
            page={page}
            expired={expired}
            rights={rights}
            steps={steps}
            onRemove={() => setRemoving(true)}
          />
        ) : elsewhere ? (
          <Button
            type="button"
            onClick={() =>
              open({ at: "pallet", id }, { buildingId: elsewhere.id })
            }
          >
            {t("goTo", { building: elsewhere.name })}
          </Button>
        ) : null
      }
    >
      {ended ? (
        <Notice
          title={t("left", { when: words.moment(ended.at) })}
          {...(ended.reason ? { body: reasonText(ended.reason) } : {})}
        />
      ) : null}
      {page.transfer ? (
        <Notice
          tone="pending"
          title={t("travelling", {
            building:
              buildings.find((one) => one.id === page.transfer?.toBuildingId)
                ?.name ?? "",
          })}
        />
      ) : null}
      {top && !move && works ? (
        <Notice
          tone="pending"
          title={t("onTop", { pallet: top.code })}
          action={
            rights.move ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  go.withPallets(
                    { at: "move" },
                    onTop.map((one) => one.id),
                  )
                }
              >
                {t("moveTop", { count: onTop.length })}
              </Button>
            ) : (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => go.pallet(top.id)}
              >
                {t("openIt")}
              </Button>
            )
          }
        />
      ) : null}
      {expired && works ? (
        <Notice
          tone="danger"
          title={t("expired", { day: words.day(pallet.expires ?? "") })}
          action={
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => open({ at: "expired" })}
            >
              {t("checkLots")}
            </Button>
          }
        />
      ) : null}
      <ProblemNotes problems={page.problems} rights={rights} />
      {move?.note ? (
        <Notice tone="warning" title={t("moveProblem", { text: move.note })} />
      ) : null}
      {pallet.hold === undefined ? null : (
        <Notice
          tone={pallet.hold === CANCELLED_BLOCK ? "danger" : "warning"}
          title={t("onHold", { reason: reasonText(pallet.hold) })}
          // Whoever packs or loads sees who can help.
          {...(pallet.hold === CANCELLED_BLOCK && !rights.approve
            ? { body: t("whoReleases") }
            : {})}
          action={
            rights.approve && works ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={steps.busy}
                onClick={() => steps.endHold(steps.of([id]))}
              >
                {t("endHold")}
              </Button>
            ) : null
          }
        />
      )}
      {shipment ? (
        <Notice
          tone="accent"
          title={
            shipment.loading
              ? t("onTruck")
              : shipment.to
                ? t("goingOutTo", {
                    customer: shipment.to,
                    day: words.day(shipment.leavesOn),
                  })
                : t("goingOut", {
                    number: shipment.number,
                    day: words.day(shipment.leavesOn),
                  })
          }
          action={
            shipment.loading ? (
              <Button asChild variant="outline" size="sm">
                <Link href={palletLoadPath(shipment.id)}>{t("openTruck")}</Link>
              </Button>
            ) : null
          }
          {...(shipment.pieces === undefined
            ? {}
            : {
                body: t("onlyPieces", {
                  amount: words.pieces(shipment.pieces, pallet.productId),
                }),
              })}
        />
      ) : null}
      <DescriptionList
        layout="columns"
        items={facts.filter((fact) => fact !== false)}
      />
      {works ? <Links page={page} rights={rights} /> : null}
      {page.packed && state !== "gone" ? (
        <PrintStickerButton warehouseId={warehouseId} palletId={id} />
      ) : null}
      {state === "gone" ? null : (
        <PalletLabel
          pallet={pallet}
          product={page.product?.name ?? words.product(pallet.productId)}
        />
      )}
      <HistoryFold
        title={t("history")}
        paged={history}
        empty={t("noHistory")}
      />
      <RemoveMissing
        pallet={removing ? pallet : null}
        onClose={() => setRemoving(false)}
      />
    </PanelPage>
  );
}

/** "FO69120145, pallet 3", to the page of that job. */
function JobLink({
  job: { id, number, no },
}: {
  readonly job: {
    readonly id: string;
    readonly number: string;
    readonly no: number;
  };
}) {
  const t = useTranslations("StockWork.pallet");
  return (
    <PageLink
      href={palletJobPath(id)}
      // As low as the other facts, with the same room for a finger.
      className="relative min-h-0 font-semibold after:absolute after:inset-x-0 after:-inset-y-2 after:content-[''] dense:min-h-0"
    >
      <span>
        {t.rich("jobPallet", {
          job: number,
          no,
          whole: (part) => <span className="whitespace-nowrap">{part}</span>,
        })}
      </span>
    </PageLink>
  );
}

/** The less common things to do with a pallet. */
function Links({
  page,
  rights,
}: {
  readonly page: PalletAnswer;
  readonly rights: ReturnType<typeof useRights>;
}) {
  const t = useTranslations("StockWork.pallet.links");
  const { open } = useDesk();
  const go = useGo();
  const { pallet, state, move, shipment, onTop } = page;
  const { id, lot } = pallet;
  const here = state !== "missing";
  const free = here && !move;
  const lotText = lot ? "changeLot" : "setLot";
  return (
    <ActionTiles
      actions={[
        rights.approve &&
          here && {
            icon: Pencil,
            label: t("short.correct"),
            said: t("correct"),
            onPress: () => open({ at: "correct", id }),
          },
        rights.move &&
          free &&
          !shipment && {
            icon: Scissors,
            label: t("short.pieces"),
            said: t("pieces"),
            onPress: () => open({ at: "pieces", id }),
          },
        rights.approve &&
          here && {
            icon: Tag,
            label: t("short.lot"),
            said: t(lotText),
            onPress: () => go.withPallets({ at: "setLot" }, [id]),
          },
        rights.approve &&
          (state === "stored" || state === "waiting") &&
          pallet.hold === undefined && {
            icon: Lock,
            label: t("short.hold"),
            said: t("hold"),
            onPress: () => go.withPallets({ at: "hold" }, [id]),
          },
        rights.approve &&
          free &&
          onTop.length === 0 && {
            icon: PackageMinus,
            label: t("short.takeOut"),
            said: t("takeOut"),
            onPress: () => go.withPallets({ at: "takeOut" }, [id]),
          },
        here &&
          Object.values(rights).some(Boolean) && {
            icon: TriangleAlert,
            label: t("short.report"),
            said: t("report"),
            onPress: () => open({ at: "problem", id, tab: "pallet" }),
          },
      ]}
    />
  );
}

/** The next step of a pallet, by where it is now. */
function Foot({
  page,
  expired,
  rights,
  steps,
  onRemove,
}: {
  readonly page: PalletAnswer;
  readonly expired: boolean;
  readonly rights: ReturnType<typeof useRights>;
  readonly steps: ReturnType<typeof useSteps>;
  readonly onRemove: () => void;
}): ReactNode {
  const t = useTranslations("StockWork.pallet.foot");
  const { open } = useDesk();
  const go = useGo();
  const { pallet, state, move, shipment, onTop } = page;
  const { id } = pallet;
  const second = (label: string, onClick: () => void, off = false) => (
    <Button
      type="button"
      variant="outline"
      disabled={off || steps.busy}
      onClick={onClick}
    >
      {label}
    </Button>
  );
  const main = (label: string, onClick: () => void, off = false) => (
    <Button type="button" disabled={off || steps.busy} onClick={onClick}>
      {label}
    </Button>
  );
  if (move) {
    if (!rights.move) return null;
    const pallets = [
      {
        id,
        product: page.product?.name ?? "",
        from: move.from?.code,
        to: move.to?.code,
        toId: move.to?.id,
      },
    ];
    return move.state === "moving" ? (
      <>
        {second(t("putBack"), () => steps.putBack(pallets))}
        {main(t("placed"), () => steps.arrive(pallets))}
      </>
    ) : (
      <>
        {second(t("cancelMove"), () => steps.cancel(pallets))}
        {main(t("pickedUp"), () => steps.pickUp(pallets))}
      </>
    );
  }
  switch (state) {
    case "stored": {
      const stays =
        pallet.hold !== undefined ? "hold" : expired ? "expired" : null;
      return (
        <>
          {rights.plan && !shipment && stays ? (
            <p className="min-w-full text-xs text-muted">
              {t(`stays.${stays}`)}
            </p>
          ) : null}
          {shipment
            ? shipment.loading
              ? null
              : second(t("openShipment"), () =>
                  open({ at: "shipment", id: shipment.id }),
                )
            : rights.plan
              ? second(
                  t("ship"),
                  () => go.withPallets({ at: "ship" }, [id]),
                  stays !== null || onTop.length > 0,
                )
              : null}
          {rights.move
            ? main(
                t("move"),
                () => go.withPallets({ at: "move" }, [id]),
                onTop.length > 0,
              )
            : null}
        </>
      );
    }
    case "reserved":
      return rights.move ? (
        <>
          {second(t("release"), () => steps.release(steps.of([id])))}
          {main(t("placed"), () => steps.confirm(steps.of([id])))}
        </>
      ) : null;
    case "missing":
      return (
        <>
          {rights.approve ? second(t("remove"), onRemove) : null}
          {rights.move
            ? main(t("found"), () => open({ at: "found", id }))
            : null}
        </>
      );
    case "waiting":
      if (!rights.move) return null;
      return pallet.h === null
        ? main(t("addSize"), () => go.withPallets({ at: "size" }, [id]))
        : main(t("chooseSpot"), () => go.withPallets({ at: "put" }, [id]));
    default:
      return null;
  }
}

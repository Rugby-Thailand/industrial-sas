"use client";

import { useMutation } from "convex/react";
import { PackageCheck } from "lucide-react";
import {
  createContext,
  useContext,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  type DialogCompletionHandle,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Notice } from "@/components/ui/Notice";
import { useCan } from "@/hooks/useCan";
import { Link } from "@/i18n/navigation";
import { fgRefs, type PalletDetail } from "@/lib/convex/finishedGoodsApi";
import { requireWritten } from "@/lib/convex/mutationOutcome";
import { FG_PATH } from "@/lib/navigation";
import {
  ErrorNotice,
  Heading,
  Loading,
  Missing,
  productPath,
  useOperation,
  usePalletTrail,
  useUnitText,
} from "./shared";

/** The pallet as reviewed: the write is fenced by its `updatedAt`. */
type Shipment = { readonly warehouseId: string; readonly detail: PalletDetail };

const REFUSALS = [
  "NOT_FOUND",
  "STALE_REVISION",
  "RELEASE_RESERVATION_FIRST",
  "MOVE_ALREADY_ACTIVE",
  "PALLET_SUPPORTING_STACK",
] as const;
type Refusal = (typeof REFUSALS)[number];
const isRefusal = (code: string): code is Refusal =>
  (REFUSALS as readonly string[]).includes(code);

const ShipmentContext = createContext<{
  readonly review: (shipment: Shipment) => void;
  readonly busy: boolean;
  /** The write was sent: a pallet that left the detail query has shipped. */
  readonly sent: boolean;
} | null>(null);

const formatOf = (detail: PalletDetail) =>
  detail.pallet.storageFormat ?? detail.product?.storageFormat;

/**
 * Ship out for the pallet screens. It sits above the detail query, because a
 * shipped pallet is retired and leaves that query as soon as the write
 * commits: the confirmation, its pending state and the success screen must
 * outlive the detail view. The shared Back-aware dialog keeps the
 * confirmation while the write is pending and consumes its history entry on
 * success, which then replaces the page with the receipt.
 */
export function PalletShipment({
  crossWarehouseId,
  children,
}: {
  readonly crossWarehouseId?: string | undefined;
  readonly children: ReactNode;
}) {
  const ship = useMutation(fgRefs.shipPallet);
  const completion = useRef<DialogCompletionHandle>(null);
  const [review, setReview] = useState<Shipment | null>(null);
  const [sent, setSent] = useState(false);
  const [shipped, setShipped] = useState<Shipment | null>(null);
  const shown = review ?? shipped;
  const { t } = useUnitText(shown ? formatOf(shown.detail) : undefined);
  // Ephemeral: the pallet's `updatedAt` fences the write, so a stored ID
  // could only replay a receipt for a pallet that has already shipped.
  const op = useOperation();

  async function submit() {
    if (!review || op.busy) return;
    const args = {
      warehouseId: review.warehouseId,
      palletId: review.detail.pallet._id,
      expectedUpdatedAt: review.detail.pallet.updatedAt,
    };
    const requestId = op.request(JSON.stringify(["ship", args]), "ephemeral");
    setSent(true);
    const result = await op.run(
      async () => requireWritten(await ship({ ...args, requestId })),
      () =>
        op.complete(() =>
          completion.current?.complete(() => {
            setShipped(review);
            setReview(null);
            op.clearRequests();
          }),
        ),
    );
    if (result === null) setSent(false);
  }

  const error = isRefusal(op.errorCode)
    ? t(`palletShip.errors.${op.errorCode}`)
    : op.error;
  const pallet = review?.detail.pallet;
  const unit = review?.detail.product?.unit ?? "";
  const location = review?.detail.placement
    ? (review.detail.destination?.locationName ??
      review.detail.placement.positionCode)
    : undefined;
  return (
    <ShipmentContext.Provider
      value={{
        review: (shipment) => {
          op.setError("");
          setReview(shipment);
        },
        busy: op.busy,
        sent: sent || shipped !== null,
      }}
    >
      {shipped ? (
        <ShippedPallet shipment={shipped} crossWarehouseId={crossWarehouseId} />
      ) : (
        children
      )}
      <Dialog
        open={review !== null}
        completionRef={completion}
        backPending={op.busy}
        onOpenChange={(open) => {
          if (!open && !op.busy) setReview(null);
        }}
      >
        {pallet && (
          <DialogContent
            size="sm"
            closeLabel={t("palletShip.cancel")}
            showCloseButton={false}
          >
            <DialogHeader className="pr-0">
              <DialogTitle>
                {t("palletShip.title", { code: pallet.code })}
              </DialogTitle>
              <DialogDescription>
                {t("palletShip.description", {
                  quantity: pallet.quantity,
                  unit,
                })}
              </DialogDescription>
            </DialogHeader>
            {location && (
              <p className="text-sm">{t("palletShip.frees", { location })}</p>
            )}
            <ErrorNotice message={error} />
            <DialogFooter>
              <Button
                variant="outline"
                disabled={op.busy}
                onClick={() => setReview(null)}
              >
                {t("palletShip.cancel")}
              </Button>
              <Button disabled={op.busy} onClick={() => void submit()}>
                <PackageCheck aria-hidden="true" />
                {op.busy ? t("palletShip.shipping") : t("palletShip.confirm")}
              </Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
    </ShipmentContext.Provider>
  );
}

/**
 * Offered where the server would accept it: not reserved, not moving and
 * supporting no stack. Its permission is the one `shipPallet` checks.
 */
export function ShipPallet({
  warehouseId,
  detail,
}: {
  readonly warehouseId: string;
  readonly detail: PalletDetail;
}) {
  const shipment = useContext(ShipmentContext);
  const canManage = useCan("finishedGoodsLayoutOperations", "update");
  const { t } = useUnitText(formatOf(detail));
  if (
    !shipment ||
    !canManage ||
    detail.pallet.status === "RESERVED" ||
    detail.activeMove ||
    detail.stackChildren?.length
  )
    return null;
  return (
    <Button
      variant="outline"
      disabled={shipment.busy}
      onClick={() => shipment.review({ warehouseId, detail })}
    >
      <PackageCheck className="size-4" aria-hidden="true" />
      {t("palletShip.action")}
    </Button>
  );
}

/** A pallet whose shipment was sent waits for its receipt instead of reporting itself missing. */
export function MissingPallet() {
  return useContext(ShipmentContext)?.sent ? <Loading /> : <Missing />;
}

function ShippedPallet({
  shipment: { detail },
  crossWarehouseId,
}: {
  readonly shipment: Shipment;
  readonly crossWarehouseId: string | undefined;
}) {
  const crumbs = usePalletTrail(detail, false, crossWarehouseId);
  const { t } = useUnitText(formatOf(detail));
  return (
    <>
      <Heading breadcrumbs={crumbs} title={t("palletShip.shippedTitle")} />
      <Notice
        tone="success"
        title={t("palletShip.shippedNotice", {
          code: detail.pallet.code,
          quantity: detail.pallet.quantity,
          unit: detail.product?.unit ?? "",
        })}
        body={t("palletShip.shippedBody")}
      />
      <Button asChild className="mt-4">
        <Link
          href={
            detail.product
              ? productPath(detail.product._id, crossWarehouseId)
              : FG_PATH
          }
        >
          {t("palletShip.productAndBatches")}
        </Link>
      </Button>
    </>
  );
}

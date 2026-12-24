"use client";

import { useAuth } from "@clerk/nextjs";
import { ImageOff } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useState } from "react";
import { RequirementLines } from "@/components/customers/RequirementLines";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Notice } from "@/components/ui/Notice";
import { SectionCard } from "@/components/ui/SectionCard";
import { Skeleton } from "@/components/ui/skeleton";
import { useSignedLinks } from "@/hooks/useSignedLinks";
import { fgRefs, type Product } from "@/lib/convex/finishedGoodsApi";
import { useMutation, useQuery } from "@/lib/convex/react";
import { NAVIGATION_PERMISSION } from "../../../convex/model/authorization/navigationPermissions";
import { packQuantityDiffers } from "../../../convex/model/customers/partNumbers";
import { requirementLinesFor } from "../../../convex/model/customers/requirements";
import type { Draft } from "./packingDraft";

/** How many boxes the warning names before it counts the rest. */
const NAMED_BOXES = 3;

/**
 * What the product's customer asks for while packing: their part number,
 * quantity per box, packing rules and photos. Nothing without any of those.
 */
export function PackingCustomer({
  warehouseId,
  product,
}: {
  readonly warehouseId: string;
  readonly product: Product;
}) {
  const t = useTranslations("CustomerWork");
  const { userId } = useAuth();
  const { organization, navigationPermissions } = useWorkspace();
  const canReadCustomers = navigationPermissions.includes(
    NAVIGATION_PERMISSION.customers,
  );
  const skip = canReadCustomers && !product.customerId;
  const args = { warehouseId, productId: product._id };
  const outcome = useQuery(fgRefs.productRequirements, skip ? "skip" : args);
  const sign = useMutation(fgRefs.signProductPhotos);
  const work = outcome?.ok ? outcome.value : null;
  const photos = work?.photos ?? [];
  const { links, invalidate } = useSignedLinks(
    photos.map(({ documentId }) => documentId),
    () => sign(args),
    organization?.id && userId
      ? `packing-photos:${organization.id}:${userId}:${warehouseId}:${product._id}`
      : undefined,
  );
  if (!work) return null;
  const { customerPartNo, customerPartName, standardPackQty, unit } = product;
  const lines = work.customer.requirements
    ? requirementLinesFor(work.customer.requirements, "PACKING")
    : [];
  const part = [customerPartNo, customerPartName].filter(Boolean).join(" · ");
  if (!lines.length && !photos.length && !part && !standardPackQty) return null;
  return (
    <SectionCard title={t("title")} meta={work.customer.name}>
      {part || standardPackQty ? (
        <p className="text-sm leading-5 wrap-anywhere">
          {part ? (
            <>
              <span className="text-muted">{t("packing.partNo")}: </span>
              {part}
            </>
          ) : null}
          {standardPackQty ? (
            <span className="block font-medium">
              {t("packing.perBox", { quantity: standardPackQty, unit })}
            </span>
          ) : null}
        </p>
      ) : null}
      <RequirementLines lines={lines} />
      {photos.length ? (
        <ul aria-label={t("packing.photos")} className="flex flex-wrap gap-2">
          {photos.map(({ documentId, title }) => (
            <li key={documentId}>
              <ReferencePhoto
                title={title}
                url={links.get(documentId)}
                onBroken={() => invalidate(documentId)}
              />
            </li>
          ))}
        </ul>
      ) : null}
    </SectionCard>
  );
}

function ReferencePhoto({
  title,
  url,
  onBroken,
}: {
  readonly title: string;
  readonly url: string | undefined;
  readonly onBroken: () => void;
}) {
  const t = useTranslations("CustomerWork");
  const app = useTranslations("App");
  // The link that did not open; a new one is tried again.
  const [failed, setFailed] = useState<string>();
  const broken = url !== undefined && failed === url;
  const fail = () => {
    setFailed(url);
    onBroken();
  };
  return (
    <Dialog>
      <DialogTrigger asChild>
        <button
          type="button"
          disabled={!url || broken}
          aria-busy={!url}
          aria-label={t("packing.openPhoto", { title })}
          className="block size-20 overflow-hidden rounded-md border border-border bg-raised focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          {!url ? (
            <Skeleton className="size-full" />
          ) : broken ? (
            <ImageOff aria-hidden="true" className="m-auto size-6 text-muted" />
          ) : (
            // oxlint-disable-next-line nextjs/no-img-element -- a signed private file
            <img
              src={url}
              alt=""
              loading="lazy"
              decoding="async"
              className="size-full object-cover"
              onError={fail}
            />
          )}
        </button>
      </DialogTrigger>
      <DialogContent
        size="wide"
        closeLabel={app("close")}
        aria-describedby={undefined}
      >
        <DialogTitle className="wrap-anywhere">{title}</DialogTitle>
        {/* oxlint-disable-next-line nextjs/no-img-element -- a signed private file */}
        <img
          src={url}
          alt={title}
          className="max-h-[calc(100dvh-10rem)] w-full rounded-md object-contain"
          onError={fail}
        />
      </DialogContent>
    </Dialog>
  );
}

/**
 * Boxes that hold another quantity than the customer asks for, by position.
 * One part-filled box beside full ones is what is left over, not a mistake.
 */
export function boxesOffStandard(
  standardPackQty: number | undefined,
  draft: Pick<Draft, "storageFormat" | "rows">,
): readonly { readonly index: number; readonly quantity: number }[] {
  if (draft.storageFormat !== "BOX" || standardPackQty === undefined) return [];
  const boxes = draft.rows.map((row, index) => ({
    index,
    quantity: Number(row.quantity) || 0,
  }));
  const off = boxes.filter(({ quantity }) =>
    packQuantityDiffers(standardPackQty, quantity),
  );
  const [only] = off;
  const leftover =
    off.length === 1 &&
    only !== undefined &&
    only.quantity < standardPackQty &&
    boxes.some(({ quantity }) => quantity === standardPackQty);
  return leftover ? [] : off;
}

/** Says so when boxes differ from the customer's quantity. Saving stays possible. */
export function PackQuantityWarning({
  product: { standardPackQty, unit },
  draft,
  boxName,
  disabled,
  onUse,
}: {
  readonly product: Product;
  readonly draft: Draft;
  readonly boxName: (index: number) => string;
  readonly disabled: boolean;
  /** Splits the batch by the customer's quantity. */
  readonly onUse: (capacity: string) => void;
}) {
  const t = useTranslations("CustomerWork");
  const format = useFormatter();
  const off = boxesOffStandard(standardPackQty, draft);
  if (!standardPackQty || off.length === 0) return null;
  const named = off
    .slice(0, NAMED_BOXES)
    .map(
      ({ index, quantity }) => `${boxName(index)} (${format.number(quantity)})`,
    );
  const more = off.length - named.length;
  return (
    <Notice
      tone="warning"
      layout="panel"
      title={t("packing.differs")}
      body={t("packing.differsDetail", {
        quantity: standardPackQty,
        unit,
        boxes: format.list(
          more ? [...named, t("packing.more", { count: more })] : named,
          { type: "conjunction" },
        ),
      })}
    >
      <Button
        type="button"
        variant="outline"
        disabled={disabled}
        onClick={() => onUse(String(standardPackQty))}
      >
        {t("packing.use", { quantity: standardPackQty, unit })}
      </Button>
    </Notice>
  );
}

"use client";

import { useMutation } from "convex/react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { ErrorNotice } from "@/components/ui/Notice";
import { Link, useRouter } from "@/i18n/navigation";
import { orderPath } from "@/lib/navigation";
import type { OrderRights } from "../../../../convex/model/sales/orders";
import { LOW } from "../parts";
import type { QuotationDetail } from "../salesApi";
import { orderWrites } from "./orderApi";
import { useOrderCommand } from "./useOrderCommand";

/** An accepted quotation can become an order, and an ordered one has it. */
export const hasOrderStep = (
  { status, orderId }: QuotationDetail,
  rights: OrderRights | null,
) =>
  orderId
    ? Boolean(rights?.size)
    : status === "ACCEPTED" && Boolean(rights?.has("CONTACT"));

/** From an accepted quotation to its order: one tap, nothing typed again. */
export function MakeOrder({
  quotation,
}: {
  readonly quotation: QuotationDetail;
}) {
  const t = useTranslations("SalesOrders");
  const router = useRouter();
  const { quotationId, revision, orderId, lines } = quotation;
  const command = useOrderCommand(`from:${quotationId}`, lines, "", {
    NOT_FOUND: t("fromQuotation.gone"),
  });
  const make = useMutation(orderWrites.fromQuotation);
  if (orderId)
    return (
      <Button asChild variant="outline" size="sm" className={LOW}>
        <Link href={orderPath(orderId)}>{t("fromQuotation.open")}</Link>
      </Button>
    );
  return (
    <span className="grid gap-1">
      <Button
        type="button"
        className={LOW}
        disabled={command.busy}
        pending={command.doing("make")}
        pendingLabel={t("saving")}
        onClick={() =>
          void command.run(
            "make",
            revision,
            (requestId) =>
              make({ requestId, quotationId, expectedRevision: revision }),
            (saved) =>
              command.complete(() => router.push(orderPath(saved.orderId))),
          )
        }
      >
        {t("fromQuotation.make")}
      </Button>
      <ErrorNotice message={command.failure?.message ?? null} />
    </span>
  );
}

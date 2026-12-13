import { runAsMember } from "../../lib/tenantRunner";
import { purchaseReads } from "../../procurement";
import { addDays, isoWeekday } from "../../model/hr/calendar";
import { actionButtons, unwrap, status, type Input, type Card } from "./shared";

export async function purchases(input: Input): Promise<Card[]> {
  const { ctx, member, tool, argument, t, today } = input;
  if (tool === "waiting.arriving") {
    const data = unwrap(
      await runAsMember(
        ctx,
        purchaseReads.listReceiving,
        { limit: 10 },
        member,
      ),
    );
    const cards: Card[] = [];
    const end = addDays(today, 7 - isoWeekday(today));
    for (const row of data.items) {
      // Receiving alone does not expose commercial terms. Never infer a date from updatedAt.
      const detail = await runAsMember(
        ctx,
        purchaseReads.get,
        { orderId: row.orderId },
        member,
      );
      const date = detail.ok
        ? detail.value?.revisions.find((r) => r.revision === row.issuedRevision)
            ?.terms.deliveryDate
        : undefined;
      if (date && (date < today || date > end)) continue;
      cards.push({
        title: row.number,
        lines: [
          row.supplierName,
          status(input, row.receivingStatus),
          date ?? t("Delivery date unavailable", "ไม่ทราบวันส่ง"),
        ],
        path: "/purchasing/orders/" + row.orderId,
      });
    }
    return cards;
  }
  const page =
    tool === "waiting.approvals"
      ? unwrap(await runAsMember(ctx, purchaseReads.listAssigned, {}, member))
      : unwrap(await runAsMember(ctx, purchaseReads.listMine, {}, member));
  const rows = page.items.filter(
    (r) => !argument || r.number.toLowerCase() === argument.toLowerCase(),
  );
  const cards: Card[] = [];
  for (const row of rows.slice(0, 10)) {
    const item =
      argument && tool === "waiting.myRequest"
        ? unwrap(
            await runAsMember(
              ctx,
              purchaseReads.getMine,
              { purchaseRequestId: row.purchaseRequestId },
              member,
            ),
          )?.request
        : row;
    if (item)
      cards.push({
        title: item.number,
        lines: [item.title, status(input, item.status)],
        path: "/purchasing/requests/" + row.purchaseRequestId,
        ...(tool === "waiting.approvals" && item.status === "SUBMITTED"
          ? actionButtons(input, row.purchaseRequestId, [
              "pr.approve",
              "pr.return",
              "pr.reject",
            ])
          : {}),
      });
  }
  return cards;
}

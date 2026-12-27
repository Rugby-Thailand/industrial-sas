import { addDays, isoWeekday, isIsoDate } from "../../model/hr/calendar";
import { runAsMember } from "../../lib/tenantRunner";
import { workspaceReads } from "../../workspace";
import { catalogueReads } from "../../finishedGoods";
import { dashboardReads } from "../../dashboard";
import { unwrap, type Input, type Card } from "./shared";

export async function inventory({
  ctx,
  member,
  tool,
  argument,
  t,
  today,
}: Input): Promise<Card[]> {
  const workspace = unwrap(
    await runAsMember(ctx, workspaceReads.readCurrent, {}, member),
  );
  const cards: Card[] = [];
  const count = ({
    count,
    capped,
  }: {
    count: number | null;
    capped: boolean;
  }) => (count === null ? "—" : String(count) + (capped ? "+" : ""));
  for (const { id: warehouseId, name } of workspace.warehouses.slice(0, 10)) {
    const args = { warehouseId, today };
    const path = "/finished-goods/dashboard?warehouseId=" + warehouseId;
    const add = (...lines: string[]) =>
      cards.push({ title: name, lines, path });
    switch (tool) {
      case "stock.find": {
        const product = unwrap(
          await runAsMember(
            ctx,
            catalogueReads.findSku,
            { warehouseId, sku: argument },
            member,
          ),
        );
        if (!product) break;
        const summary = unwrap(
          await runAsMember(
            ctx,
            catalogueReads.productSummary,
            { warehouseId, productId: product._id },
            member,
          ),
        );
        cards.push({
          title: name,
          lines: [
            product.sku,
            t("Quantity", "จำนวน") + " " + (summary?.quantity ?? "—"),
          ],
          path:
            "/finished-goods/products/" +
            product._id +
            "?warehouseId=" +
            warehouseId,
        });
        break;
      }
      case "today.attention": {
        const data = unwrap(
          await runAsMember(ctx, dashboardReads.summary, args, member),
        );
        if (!data.ok) throw new Error();
        add(
          t("Late", "ล่าช้า") + " " + count(data.late),
          t("Due soon", "ใกล้ถึงกำหนด") + " " + count(data.dueSoon),
          t("Old stock", "สต็อกค้าง") + " " + count(data.oldStock),
          t("Full zones", "โซนเต็ม") +
            " " +
            (data.fullZones.occupancyReady ? count(data.fullZones) : "—"),
        );
        break;
      }
      case "today.deliveries": {
        const selected = isIsoDate(argument) ? argument : null;
        const late = unwrap(
          await runAsMember(
            ctx,
            dashboardReads.late,
            { ...args, pageSize: 10, cursor: null },
            member,
          ),
        );
        if (!late.ok) throw new Error();
        const jobs = selected ? [] : late.items;
        // A dashboard "soon" window defaults to three days. Cover the rest
        // of this ISO week with disjoint windows and trim the last one.
        const end = selected ?? addDays(today, 7 - isoWeekday(today));
        const days = [];
        let capped = false;
        for (let start = selected ?? today; start <= end;) {
          const soon = unwrap(
            await runAsMember(
              ctx,
              dashboardReads.soon,
              { warehouseId, today: start },
              member,
            ),
          );
          if (!soon.ok) throw new Error();
          capped ||= soon.capped;
          days.push(...soon.days.filter((day) => day.deliveryOn <= end));
          start = addDays(start, soon.soonDays + 1);
        }
        const due = capped ? "—" : days.reduce((sum, day) => sum + day.jobs, 0);
        if (selected) add(selected + " · " + due);
        else {
          let lateCount = String(jobs.length);
          if (!late.isDone) {
            const alerts = unwrap(
              await runAsMember(ctx, dashboardReads.summary, args, member),
            );
            lateCount = alerts.ok ? count(alerts.late) : lateCount + "+";
          }
          add(
            t("Late", "ล่าช้า") + " " + lateCount,
            t("Due this week", "ครบกำหนดสัปดาห์นี้") + " " + due,
          );
        }
        for (const row of jobs)
          add(
            row.factoryOrder + " · " + row.deliveryOn,
            row.customerName ?? "",
            ...(row.kind === "PALLETS"
              ? [
                  t(
                    `Pallets still due ${row.pallets.due} of ${row.pallets.all}`,
                    `เหลือส่ง ${row.pallets.due} จาก ${row.pallets.all} พาเลท`,
                  ),
                ]
              : []),
          );
        for (const day of days)
          add(
            day.deliveryOn + " · " + day.jobs,
            ...day.customers.map((c) => c.name),
          );
        break;
      }
      case "stock.aging": {
        const data = unwrap(
          await runAsMember(ctx, dashboardReads.aging, args, member),
        );
        if (!data.ok) throw new Error();
        const total = data.buckets.reduce(
          (sum, b) => sum + (b.minDays > 90 ? b.jobs : 0),
          0,
        );
        add(t("Jobs", "งาน") + " " + total);
        for (const row of data.oldest)
          if (row.daysInStock > 90)
            add(row.factoryOrder, row.daysInStock + t(" days", " วัน"));
        break;
      }
      case "stock.space": {
        const data = unwrap(
          await runAsMember(
            ctx,
            dashboardReads.zones,
            { ...args, period: { mode: "custom", from: today, to: today } },
            member,
          ),
        );
        if (!data.ok) throw new Error();
        for (const zone of data.zones) {
          if (
            argument &&
            ![zone.code, zone.label].some(
              (v) => v.toLowerCase() === argument.toLowerCase(),
            )
          )
            continue;
          add(
            zone.code + " · " + zone.label,
            t("Free", "ว่าง") +
              " " +
              (zone.pct === null ? "—" : Math.max(0, 100 - zone.pct) + "%"),
          );
        }
      }
    }
    if (cards.length >= 10) break;
  }
  return cards;
}

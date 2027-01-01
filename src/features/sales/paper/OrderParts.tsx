import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { quantityText, satangText } from "./amounts";
import styles from "./QuotationPaper.module.css";
import type { PaperOrder } from "./paperData";
import { englishDay, thaiDay, Two } from "./words";

/** What we confirm and they wrote otherwise: they should not have to look. */
export function OrderDiffers({ order }: { readonly order: PaperOrder }) {
  const { prices, days } = order.differs;
  if (prices.length + days.length === 0) return null;
  return (
    <div className={styles.differs} data-testid="paper-differs">
      <b>โปรดตรวจสอบ ต่างจากใบสั่งซื้อของท่าน</b>
      <b lang="en">Please check, this differs from your order</b>
      <ul>
        {prices.map(({ item, theirSatang, ourSatang }) => (
          <li key={`${item}:${theirSatang}`}>
            <Two
              th={`ราคา ${item}: ${satangText(ourSatang)} บาท (ท่านระบุ ${satangText(theirSatang)} บาท)`}
              en={`price ${satangText(ourSatang)} baht, you wrote ${satangText(theirSatang)} baht`}
            />
          </li>
        ))}
        {days.map(({ item, quantity, unit, theirs, ours }, index) => (
          <li key={index}>
            <Two
              th={`กำหนดส่ง ${item} ${quantityText(quantity)} ${unit}: ${thaiDay(ours)} (ท่านระบุ ${thaiDay(theirs)})`}
              en={`delivery ${englishDay(ours)}, you wrote ${englishDay(theirs)}`}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * When what comes. Nobody promises a day that the customer did not say. An item
 * is named once with its days under it: its name on every day costs pages.
 */
export function OrderDays({ order }: { readonly order: PaperOrder }) {
  const { deliveries } = order;
  if (deliveries.length === 0) return null;
  const places = deliveries.some(({ place }) => place);
  const items = new Map<number, PaperOrder["deliveries"][number][]>();
  for (const one of deliveries) {
    const days = items.get(one.no);
    if (days) days.push(one);
    else items.set(one.no, [one]);
  }
  return (
    <section className={styles.days}>
      <Table
        scroll={false}
        className={cn(styles.lines, styles.dayLines)}
        aria-label="กำหนดส่ง / Deliveries"
      >
        <colgroup>
          <col className={styles.dayNo} />
          <col className={styles.dayPieces} />
          <col className={places ? styles.dayOn : undefined} />
          {places ? <col /> : null}
        </colgroup>
        {/* In the table's head, so that it never stands alone at the foot of
            a page, and every page of days says what it lists. */}
        <TableHeader>
          <TableRow>
            <TableHead colSpan={places ? 4 : 3}>
              <Two th="กำหนดส่ง" en="Deliveries" />
            </TableHead>
          </TableRow>
        </TableHeader>
        {[...items].map(([no, days]) => (
          // The name and its days stay on one page, when they fit on one.
          <TableBody key={no} className={styles.group}>
            <TableRow className={styles.named}>
              <TableCell>{no}</TableCell>
              <TableCell colSpan={places ? 3 : 2}>
                <b>{days[0]!.item}</b>
              </TableCell>
            </TableRow>
            {days.map(({ quantity, unit, on, place }, index) => (
              <TableRow key={index}>
                <TableCell />
                <TableCell>
                  {quantityText(quantity)} {unit}
                </TableCell>
                <TableCell>
                  {on === null ? (
                    <Two
                      th="ส่งเมื่อท่านแจ้ง"
                      en="Delivery when you ask for it"
                    />
                  ) : (
                    thaiDay(on)
                  )}
                </TableCell>
                {places ? <TableCell>{place}</TableCell> : null}
              </TableRow>
            ))}
          </TableBody>
        ))}
      </Table>
    </section>
  );
}

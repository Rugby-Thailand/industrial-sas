import { Fragment, type ReactNode } from "react";

import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { bpsText, quantityText, satangText } from "./amounts";
import styles from "./QuotationPaper.module.css";
import { OrderDays, OrderDiffers } from "./OrderParts";
import type { PaperData } from "./paperData";
import { thaiBaht } from "./thaiBaht";
import { englishDay, Fact, thaiDay, Two } from "./words";

function termsOf({ terms, note }: PaperData): readonly [string, string][] {
  const { deliveryOn, depositBps, toleranceBps, earlyBps, earlyDays } = terms;
  const deposit = Boolean(depositBps);
  return [
    ...(deliveryOn
      ? ([
          [
            `ส่งของวันที่ ${thaiDay(deliveryOn)} หลังยืนยันสั่งซื้อ${deposit ? ", รับมัดจำ" : ""} และอนุมัติแบบพิมพ์`,
            `Delivery ${englishDay(deliveryOn)}, after order${deposit ? ", deposit" : ""} and artwork approval`,
          ],
        ] as [string, string][])
      : []),
    ...(toleranceBps
      ? ([
          [
            `จำนวนส่งจริงอาจต่างได้ไม่เกิน ${bpsText(toleranceBps)}% และคิดเงินตามจำนวนส่งจริง`,
            `Quantity may differ by up to ${bpsText(toleranceBps)}%, billed as delivered`,
          ],
        ] as [string, string][])
      : []),
    ...(earlyBps
      ? ([
          earlyDays
            ? [
                `ชำระภายใน ${earlyDays} วัน ลด ${bpsText(earlyBps)}%`,
                `${bpsText(earlyBps)}% off if paid within ${earlyDays} ${earlyDays === 1 ? "day" : "days"}`,
              ]
            : [
                `ชำระทันที ลด ${bpsText(earlyBps)}%`,
                `${bpsText(earlyBps)}% off if paid at once`,
              ],
        ] as [string, string][])
      : []),
    ...(note?.trim() ? ([[note.trim(), ""]] as [string, string][]) : []),
  ];
}

function Sum({
  label,
  satang,
  minus = false,
  strong = false,
}: {
  readonly label: ReactNode;
  readonly satang: number;
  readonly minus?: boolean;
  readonly strong?: boolean;
}) {
  return (
    <div className={strong ? styles.total : undefined}>
      <span>{label}</span>
      <b>
        {minus ? "−" : ""}
        {satangText(satang)}
      </b>
    </div>
  );
}

/**
 * One quotation, or the confirmation of an order, as the customer gets it: A4,
 * Thai first with English. It
 * knows only `paper`, sums included, and looks the same on the screen and out
 * of the printer. `PaperView` fits it to a screen and `PaperPrint` prints it.
 */
export function QuotationPaper({
  paper,
  logo,
  title = paper.order
    ? { th: "ใบยืนยันการสั่งซื้อ", en: "ORDER CONFIRMATION" }
    : { th: "ใบเสนอราคา", en: "QUOTATION" },
  draft = false,
  corner,
  printed = false,
}: {
  readonly paper: PaperData;
  /** A picture as a data address. */
  readonly logo?: string | null | undefined;
  /** What the paper is, when it is neither of the two. */
  readonly title?: { readonly th: string; readonly en: string };
  /** Not finished: written across it, so nobody sends it by mistake. */
  readonly draft?: boolean;
  /** At the bottom right, beside the signatures: the QR code of the link. */
  readonly corner?: ReactNode;
  /** On a printer's page, which has its own margin. */
  readonly printed?: boolean;
}) {
  const { lines, terms, names, accepted, money, order } = paper;
  const { company, customer } = names;
  const discounted = money?.lines.some(({ offSatang }) => offSatang > 0);
  const byQuantity = lines
    .map((line, index) => ({ line, index }))
    .filter(({ line }) => line.quantities.length > 1);
  const beforeDiscount = byQuantity.some(({ line }) => line.discount);
  const conditions = termsOf(paper);
  const branch =
    customer.branchCode === undefined
      ? null
      : customer.branchCode === null
        ? "สำนักงานใหญ่"
        : `สาขา ${customer.branchCode}`;

  return (
    <article
      lang="th"
      data-print-colours=""
      data-testid="quotation-paper"
      className={cn(styles.paper, printed && styles.printed)}
    >
      {draft ? (
        <div aria-hidden="true" className={styles.draft}>
          ฉบับร่าง
        </div>
      ) : null}
      <header className={styles.top}>
        <div className={styles.company}>
          {logo ? (
            // oxlint-disable-next-line nextjs/no-img-element -- a data address
            <img src={logo} alt="" className={styles.logo} />
          ) : null}
          {company ? (
            <div>
              <b>{company.name}</b>
              {company.nameEn ? <div lang="en">{company.nameEn}</div> : null}
              <div>{company.address}</div>
              <div>เลขประจำตัวผู้เสียภาษี {company.taxId}</div>
              {company.phone ? (
                <div>
                  โทร. {company.phone}
                  {company.fax ? ` แฟกซ์ ${company.fax}` : ""}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
        <div className={styles.title}>
          <h2>{title.th}</h2>
          <span lang="en">{title.en}</span>
        </div>
      </header>

      <section className={styles.who}>
        <div>
          <small>
            {order ? (
              <Two th="ลูกค้า" en="Customer" />
            ) : (
              <Two th="เสนอ" en="To" />
            )}
          </small>
          <div className={styles.customer}>
            <b>
              {customer.legalNameTh ?? customer.name}
              {branch ? ` (${branch})` : ""}
            </b>
          </div>
          {customer.legalNameEn ? (
            <div lang="en">{customer.legalNameEn}</div>
          ) : null}
          <div>
            <small>เลขประจำตัวผู้เสียภาษี / Tax no.</small>{" "}
            {customer.taxId ?? <span className={styles.blank} />}
          </div>
          {customer.contact ? (
            <div>
              <small>
                <Two th="ผู้ติดต่อ" en="Contact" />
              </small>{" "}
              {customer.contact}
            </div>
          ) : null}
          <div>
            <small>
              <Two th="ส่งที่" en="Deliver to" />
            </small>{" "}
            {customer.address ? (
              <>
                {customer.addressName ? `${customer.addressName} ` : ""}
                {customer.address}
              </>
            ) : (
              <span className={styles.blank} />
            )}
          </div>
        </div>
        <div className={styles.facts}>
          <Fact label={<Two th="เลขที่" en="No." />}>{paper.number}</Fact>
          <Fact label={<Two th="ฉบับที่" en="Version" />}>
            {paper.versionNo}
          </Fact>
          <Fact label={<Two th="วันที่" en="Date" />}>
            {thaiDay(names.date)}
          </Fact>
          {order ? (
            <>
              {order.poNumber ? (
                <Fact label={<Two th="เลขที่ PO ของท่าน" en="Your PO" />}>
                  {order.poNumber}
                </Fact>
              ) : null}
              {order.quotation ? (
                <Fact label={<Two th="ใบเสนอราคา" en="Quotation" />}>
                  {order.quotation}
                </Fact>
              ) : null}
            </>
          ) : (
            <Fact label={<Two th="ยืนราคาถึง" en="Valid until" />}>
              {thaiDay(terms.validUntil)}
            </Fact>
          )}
          <Fact label={<Two th="ชำระเงิน" en="Payment" />}>
            {terms.paymentDays
              ? `${terms.paymentDays} วัน / ${terms.paymentDays === 1 ? "day" : "days"}`
              : "เงินสด / Cash"}
          </Fact>
          {order?.pays ? (
            <Fact label={<Two th="เรียกเก็บเงิน" en="Billed" />}>
              {order.pays === "EACH" ? (
                <Two th="ทุกครั้งที่ส่ง" en="each delivery" />
              ) : (
                <Two th="ครั้งเดียวเมื่อสั่ง" en="with the order" />
              )}
            </Fact>
          ) : null}
          {(names.sentBy ?? names.preparedBy) ? (
            <Fact label={<Two th="พนักงานขาย" en="Sales" />}>
              {names.sentBy ?? names.preparedBy}
            </Fact>
          ) : null}
        </div>
      </section>

      <Table scroll={false} className={styles.lines}>
        <TableHeader>
          <TableRow>
            {[
              ["ลำดับ", "No."],
              ["รายการ", "Description"],
              ["จำนวน", "Quantity"],
              ["หน่วย", "Unit"],
              ["ราคา/หน่วย", "Unit price"],
              ...(discounted ? [["ส่วนลด", "Discount"]] : []),
              ["จำนวนเงิน", "Amount"],
            ].map(([th, en]) => (
              <TableHead key={en}>
                {th}
                <br />
                <span lang="en">{en}</span>
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {lines.map((line, index) => {
            const quantity = line.quantities[line.chosen]!;
            const [first, ...rest] = line.text.split("\n");
            const amounts = money?.lines[index];
            return (
              <TableRow key={index}>
                <TableCell>{index + 1}</TableCell>
                <TableCell>
                  <div className={styles.name}>
                    <b>{first}</b>
                    {rest.length > 0 ? (
                      <div className={styles.more}>{rest.join("\n")}</div>
                    ) : null}
                  </div>
                </TableCell>
                <TableCell>{quantityText(quantity)}</TableCell>
                <TableCell>
                  <div className={styles.unit}>{line.unit}</div>
                </TableCell>
                <TableCell>
                  {quantity.eachSatang === null
                    ? ""
                    : satangText(quantity.eachSatang)}
                </TableCell>
                {discounted ? (
                  <TableCell>
                    {!amounts?.offSatang
                      ? ""
                      : line.discount?.kind === "PERCENT"
                        ? `${bpsText(line.discount.value)}%`
                        : satangText(amounts.offSatang)}
                  </TableCell>
                ) : null}
                <TableCell>
                  {quantity.eachSatang === null
                    ? ""
                    : satangText(amounts?.netSatang ?? 0)}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>

      {/* Before the totals: with many days these break over pages by themselves. */}
      {order ? <OrderDays order={order} /> : null}

      {/* One page has the totals and the signatures, never one of them. */}
      <div className={styles.closing}>
        <section className={styles.middle}>
          <div>
            {order ? <OrderDiffers order={order} /> : null}
            {byQuantity.length > 0 ? (
              <>
                <small>
                  ราคาตามจำนวน{beforeDiscount ? "ก่อนส่วนลด" : ""} / Price by
                  quantity{beforeDiscount ? ", before discount" : ""}{" "}
                  (บาทต่อหน่วย)
                </small>
                {byQuantity.map(({ line, index }) => (
                  <div key={index} className={styles.steps}>
                    {line.quantities.map((quantity, place) => (
                      <div key={place}>
                        {lines.length > 1 && place === 0
                          ? `ข้อ ${index + 1}: `
                          : ""}
                        {quantityText(quantity)}
                        <b>
                          {quantity.eachSatang === null
                            ? "–"
                            : satangText(quantity.eachSatang)}
                        </b>
                      </div>
                    ))}
                  </div>
                ))}
              </>
            ) : null}
          </div>
          {money ? (
            <div className={styles.sums}>
              {money.offSatang > 0 ? (
                <>
                  <Sum
                    label={<Two th="รวมเงิน" en="Subtotal" />}
                    satang={money.subtotalSatang}
                  />
                  <Sum
                    label={
                      <>
                        <Two th="ส่วนลด" en="Discount" />
                        {paper.discount?.kind === "PERCENT"
                          ? ` ${bpsText(paper.discount.value)}%`
                          : ""}
                      </>
                    }
                    satang={money.offSatang}
                    minus
                  />
                  <Sum
                    label={<Two th="หลังหักส่วนลด" en="After discount" />}
                    satang={money.netSatang}
                  />
                </>
              ) : (
                <Sum
                  label={<Two th="รวมเงินก่อนภาษี" en="Before tax" />}
                  satang={money.netSatang}
                />
              )}
              <Sum
                label={<Two th="ภาษีมูลค่าเพิ่ม 7%" en="VAT" />}
                satang={money.vatSatang}
              />
              <Sum
                label={<Two th="รวมทั้งสิ้น" en="Total" />}
                satang={money.totalSatang}
                strong
              />
              {terms.depositBps ? (
                <>
                  <Sum
                    label={
                      <>
                        <Two th="มัดจำ" en="Deposit" />{" "}
                        {bpsText(terms.depositBps)}%
                      </>
                    }
                    satang={money.depositSatang}
                  />
                  <Sum
                    label={<Two th="ส่วนที่เหลือ" en="Balance" />}
                    satang={money.totalSatang - money.depositSatang}
                  />
                </>
              ) : null}
            </div>
          ) : null}
        </section>
        {money ? (
          <div className={styles.words}>({thaiBaht(money.totalSatang)})</div>
        ) : null}

        {conditions.length > 0 ? (
          <section className={styles.terms}>
            <b>
              <Two th="เงื่อนไข" en="Terms" />
            </b>
            <ol>
              {conditions.map(([th, en]) => (
                <li key={th}>{en ? <Two th={th} en={en} /> : th}</li>
              ))}
            </ol>
          </section>
        ) : null}

        <footer className={styles.end}>
          <Signature
            name={order ? names.sentBy : names.preparedBy}
            th={order ? "ผู้ยืนยันคำสั่งซื้อ" : "ผู้เสนอราคา"}
            en={
              (order ? "Confirmed by" : "Prepared by") +
              (names.date ? `, ${thaiDay(names.date)}` : "")
            }
          />
          <Signature th="ผู้อนุมัติ" en="Approved by" />
          <Signature
            stamp={
              accepted
                ? [
                    "ยืนยันแล้ว",
                    [
                      accepted.name,
                      accepted.poNumber && `PO ${accepted.poNumber}`,
                    ]
                      .filter(Boolean)
                      .join(", "),
                  ]
                : undefined
            }
            th="ลูกค้ายืนยันสั่งซื้อ"
            en={
              accepted?.on
                ? `Accepted, ${thaiDay(accepted.on)}`
                : "Accepted by customer"
            }
          />
          {corner ? <div className={styles.corner}>{corner}</div> : null}
        </footer>
      </div>
    </article>
  );
}

function Signature({
  name,
  stamp,
  th,
  en,
}: {
  readonly name?: string | undefined;
  readonly stamp?: readonly string[] | undefined;
  readonly th: string;
  readonly en: string;
}) {
  return (
    <div className={styles.signature}>
      <div className={cn(styles.line, stamp && styles.stamp)}>
        {stamp
          ? stamp.filter(Boolean).map((text) => (
              <Fragment key={text}>
                <span>{text}</span>
              </Fragment>
            ))
          : name}
      </div>
      {th}
      <br />
      <small lang="en">{en}</small>
    </div>
  );
}

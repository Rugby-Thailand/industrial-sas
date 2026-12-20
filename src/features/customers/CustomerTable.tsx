"use client";

import {
  Bookmark,
  ChevronRight,
  ChevronsDownUp,
  PencilLine,
} from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { Fragment, useState, type MouseEvent, type ReactNode } from "react";
import type { Doc, Id } from "../../../convex/_generated/dataModel";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { TableScroller } from "@/components/ui/TableScroller";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { Link } from "@/i18n/navigation";
import { customerEditPath, customerPath } from "@/lib/navigation";
import { cn } from "@/lib/utils";
import { CustomerTagList, type CustomerTag } from "./CustomerTags";
import type { CustomerField } from "./customerColumns";

const DASH = "—";

export interface CustomerRow {
  readonly customerId: Id<"customers">;
  readonly code: string;
  readonly name: string;
  readonly status: "ACTIVE" | "ARCHIVED";
  readonly province?: string | undefined;
}

export interface CustomerRowDetail {
  readonly customerId: Id<"customers">;
  readonly version: number;
  readonly tagIds: readonly Id<"customerTags">[];
  readonly contact?: Doc<"customers">["contact"];
  readonly deliveryAddress?: Doc<"customers">["deliveryAddress"];
  readonly notes?: string | undefined;
  readonly taxId?: string | undefined;
  readonly establishment?: Doc<"customers">["establishment"];
}

export interface CustomerActivity {
  readonly linkedProductCount: number;
  readonly latestJob?:
    { readonly factoryOrder: string; readonly createdAt: number } | undefined;
}

/** Column widths in px; the customer column narrows on a phone. */
const WIDTH: Record<CustomerField, number> = {
  tags: 280,
  products: 116,
  latestJob: 172,
  province: 140,
  contact: 160,
  phone: 136,
  address: 240,
  taxId: 152,
  notes: 240,
};
/** A phone shows the customer and the first bookmark without scrolling. */
const PHONE_WIDTH: Partial<Record<CustomerField, number>> = {
  tags: 144,
  products: 88,
  latestJob: 152,
  address: 200,
  notes: 200,
};
const NUMERIC: ReadonlySet<CustomerField> = new Set(["products"]);
/** Opened on a phone, these take the full width; the rest sit two abreast. */
const WIDE: ReadonlySet<CustomerField> = new Set([
  "tags",
  "contact",
  "address",
  "taxId",
  "notes",
]);

/** Initials on a tag colour picked from the code, until customers have logos. */
const TINT = [
  "bg-cat-1/15 ring-cat-1/40",
  "bg-cat-2/15 ring-cat-2/40",
  "bg-cat-3/15 ring-cat-3/40",
  "bg-cat-4/20 ring-cat-4/45",
  "bg-cat-5/15 ring-cat-5/40",
  "bg-cat-6/15 ring-cat-6/40",
  "bg-cat-7/15 ring-cat-7/40",
];

/** Legal forms and honorifics that would give every company the same initial. */
const NAME_NOISE =
  /^(?:บริษัท|บจก\.?|บมจ\.?|ห้างหุ้นส่วนจำกัด|ห้างหุ้นส่วนสามัญ|หจก\.?|ร้าน|คุณ)\s*|\s*(?:จำกัด|\(มหาชน\)|co\.?,?|ltd\.?|pcl\.?|inc\.?|limited)\s*$/giu;

export function customerInitials(name: string) {
  let core = name.trim();
  for (let before = ""; before !== core;) {
    before = core;
    core = core.replace(NAME_NOISE, "").trim();
  }
  if (!core) core = name.trim();
  const words = core
    .split(/\s+/u)
    .filter((word) => /^[\p{L}\p{N}]/u.test(word));
  if (words.length >= 2 && /^[A-Za-z0-9]/.test(words[0] ?? ""))
    return `${words[0]?.[0] ?? ""}${words[1]?.[0] ?? ""}`.toUpperCase();
  // Thai and single words: the first consonant or letter.
  const first = core.match(/[\p{L}\p{N}]/u)?.[0] ?? "?";
  // A leading Thai vowel such as เ is not an initial; use the consonant.
  if (/[\u0E00-\u0E7F]/u.test(first)) return core.match(/[ก-ฮ]/u)?.[0] ?? first;
  return first.toUpperCase();
}

export function CustomerAvatar({
  name,
  code,
}: {
  readonly name: string;
  readonly code: string;
}) {
  const hue = [...code].reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % 7;
  return (
    <Avatar className="size-9 rounded-lg" aria-hidden="true">
      <AvatarFallback
        className={cn(
          "rounded-lg text-xs tracking-wide ring-1 ring-inset",
          TINT[hue],
        )}
      >
        {customerInitials(name)}
      </AvatarFallback>
    </Avatar>
  );
}

const filled = (value: string | undefined) =>
  value?.trim() ? value : undefined;

function addressText(detail: CustomerRowDetail | undefined) {
  const a = detail?.deliveryAddress;
  return (
    [a?.line, a?.subdistrict, a?.district, a?.postcode]
      .map((part) => part?.trim())
      .filter(Boolean)
      .join(", ") || undefined
  );
}

function BookmarkButton({
  on,
  label,
  onPress,
  className,
}: {
  readonly on: boolean;
  readonly label: string;
  readonly onPress: () => void;
  readonly className?: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={label}
      title={label}
      onClick={(event) => {
        event.stopPropagation();
        onPress();
      }}
      className={cn(
        "inline-grid size-7 shrink-0 place-items-center rounded-md text-muted focus-ring hover:bg-raised hover:text-text aria-pressed:text-link",
        className,
      )}
    >
      <Bookmark
        aria-hidden="true"
        className={cn("size-3.5", on && "fill-current")}
      />
    </button>
  );
}

/** Clicks on a control inside a row act on that control, not the row. */
const fromControl = (event: MouseEvent) =>
  (event.target as HTMLElement).closest(
    "a,button,input,label,select,textarea,[role=dialog]",
  ) !== null || String(window.getSelection() ?? "") !== "";

export function CustomerTable({
  customers,
  columns,
  available,
  bookmarks,
  onBookmark,
  details,
  activity,
  tags,
  tagOptions,
  canEdit,
  onTagFilter,
}: {
  readonly customers: readonly CustomerRow[];
  /** Bookmarked fields this person may see, in bookmark order. */
  readonly columns: readonly CustomerField[];
  readonly available: readonly CustomerField[];
  readonly bookmarks: readonly CustomerField[];
  readonly onBookmark: (field: CustomerField) => void;
  readonly details: ReadonlyMap<string, CustomerRowDetail>;
  readonly activity: ReadonlyMap<string, CustomerActivity>;
  readonly tags: ReadonlyMap<string, CustomerTag>;
  readonly tagOptions: readonly CustomerTag[];
  readonly canEdit: boolean;
  readonly onTagFilter: (tag: CustomerTag) => void;
}) {
  const t = useTranslations("Customers");
  const format = useFormatter();
  const phone = useMediaQuery("(max-width: 639px)");
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const toggle = (id: string) =>
    setOpen((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const anyOpen = customers.some((c) => open.has(c.customerId));
  /** On a phone the name takes any spare width, from this minimum. */
  const nameWidth = phone ? 188 : 300;
  const canTag = (customer: CustomerRow) =>
    canEdit && customer.status === "ACTIVE";
  const width = (field: CustomerField) =>
    (phone ? PHONE_WIDTH[field] : undefined) ?? WIDTH[field];
  const minWidth = nameWidth + columns.reduce((n, f) => n + width(f), 0);
  const fieldLabel = (field: CustomerField) => t(`fields.${field}`);

  const tagList = (customer: CustomerRow, inRow: boolean) => {
    const detail = details.get(customer.customerId);
    if (!detail) return <span className="text-muted">{DASH}</span>;
    return (
      <CustomerTagList
        customer={customer}
        tagIds={detail.tagIds}
        tags={tags}
        {...(inRow ? { max: phone ? 1 : 2 } : {})}
        edit={
          // A phone row has no room for the picker; tag from the opened row.
          canTag(customer) && !(inRow && phone)
            ? { version: detail.version, options: tagOptions, wide: !inRow }
            : undefined
        }
        onFilter={onTagFilter}
      />
    );
  };

  /** A field's value; undefined when the customer has none. */
  const value = (
    customer: CustomerRow,
    field: CustomerField,
    inRow: boolean,
  ): ReactNode | undefined => {
    const detail = details.get(customer.customerId);
    const summary = activity.get(customer.customerId);
    switch (field) {
      case "tags":
        return !inRow && !detail?.tagIds.length && !canEdit
          ? undefined
          : tagList(customer, inRow);
      case "products":
        return summary === undefined
          ? undefined
          : inRow
            ? format.number(summary.linkedProductCount)
            : summary.linkedProductCount
              ? t("row.linkedProducts", { count: summary.linkedProductCount })
              : undefined;
      case "latestJob":
        return summary?.latestJob ? (
          <span className="flex min-w-0 items-baseline gap-1.5">
            <span className="font-mono text-xs text-text">
              {summary.latestJob.factoryOrder}
            </span>
            <span className="text-xs whitespace-nowrap text-muted tabular-nums">
              {format.dateTime(summary.latestJob.createdAt, {
                dateStyle: "medium",
              })}
            </span>
          </span>
        ) : undefined;
      case "province":
        return filled(customer.province);
      case "contact": {
        const c = detail?.contact;
        if (!filled(c?.name) && !filled(c?.role)) return undefined;
        return inRow
          ? (filled(c?.name) ?? c?.role)
          : [c?.name, c?.role].filter((part) => part?.trim()).join(", ");
      }
      case "phone": {
        const number = filled(detail?.contact?.phone);
        return number ? (
          <a
            href={`tel:${number.replace(/[^\d+]/g, "")}`}
            className="text-link underline-offset-4 focus-ring hover:underline"
          >
            {number}
          </a>
        ) : undefined;
      }
      case "address":
        return addressText(detail);
      case "taxId": {
        if (!detail?.taxId) return undefined;
        const place = detail.establishment;
        return (
          <span>
            <span className="font-mono text-xs">{detail.taxId}</span>
            {!inRow && place ? (
              <span className="ms-2 text-xs text-muted">
                {place.kind === "HEAD_OFFICE"
                  ? t("headOffice")
                  : t("branch", { code: place.code })}
              </span>
            ) : null}
          </span>
        );
      }
      case "notes":
        return filled(detail?.notes);
    }
  };

  return (
    <div className="@container">
      <TableScroller
        label={t("tableLabel")}
        testId="customer-table"
        // Columns scroll under the pinned customer; its edge shows the fade.
        pinnedStart
      >
        <Table
          scroll={false}
          className="table-fixed"
          style={{ minWidth: `${minWidth}px` }}
        >
          <colgroup>
            <col style={phone ? undefined : { width: `${nameWidth}px` }} />
            {columns.map((field) => (
              <col key={field} style={{ width: `${width(field)}px` }} />
            ))}
            {/* On wider screens, takes the spare width so bookmarks stay together. */}
            <col style={phone ? { width: "0px" } : undefined} />
          </colgroup>
          <TableHeader>
            <TableRow>
              <TableHead className="sticky left-0 z-[2] bg-raised before:pointer-events-none before:absolute before:inset-y-0 before:left-full before:w-4 before:bg-linear-to-r before:from-text/10 before:to-transparent before:opacity-0 before:transition-opacity after:absolute after:inset-y-0 after:right-0 after:w-px after:bg-border in-data-[overflow-left=true]:before:opacity-100">
                <span className="flex items-center gap-1">
                  {t("colCustomer")}
                  {anyOpen ? (
                    <button
                      type="button"
                      aria-label={t("row.collapseAll")}
                      title={t("row.collapseAll")}
                      onClick={() => setOpen(new Set())}
                      className="inline-grid size-7 place-items-center rounded-md text-muted focus-ring hover:bg-surface hover:text-text"
                    >
                      <ChevronsDownUp aria-hidden="true" className="size-3.5" />
                    </button>
                  ) : null}
                </span>
              </TableHead>
              {columns.map((field) => (
                <TableHead
                  key={field}
                  className={cn(NUMERIC.has(field) && "text-right")}
                >
                  <span
                    className={cn(
                      "flex items-center gap-0.5",
                      NUMERIC.has(field) && "justify-end",
                    )}
                  >
                    <span className="truncate">{fieldLabel(field)}</span>
                    <BookmarkButton
                      on
                      label={t("columns.remove", { field: fieldLabel(field) })}
                      onPress={() => onBookmark(field)}
                    />
                  </span>
                </TableHead>
              ))}
              <TableHead aria-hidden="true" className="p-0" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {customers.map((customer) => {
              const isOpen = open.has(customer.customerId);
              const detailId = `customer-detail-${customer.customerId}`;
              const rest = available
                .filter(
                  (field) =>
                    !bookmarks.includes(field) ||
                    (field === "tags" && phone && canTag(customer)),
                )
                .map((field) => [field, value(customer, field, false)] as const)
                .filter(([, v]) => v !== undefined);
              return (
                <Fragment key={customer.customerId}>
                  <TableRow
                    data-state={isOpen ? "selected" : undefined}
                    data-testid="customer-row"
                    className={cn(
                      "group cursor-pointer",
                      isOpen && "border-b-transparent",
                    )}
                    onClick={(event) => {
                      if (!fromControl(event)) toggle(customer.customerId);
                    }}
                  >
                    <TableCell className="sticky left-0 z-[1] bg-surface py-1.5 whitespace-normal group-hover:bg-raised group-data-[state=selected]:bg-selected before:pointer-events-none before:absolute before:inset-y-0 before:left-full before:w-4 before:bg-linear-to-r before:from-text/10 before:to-transparent before:opacity-0 before:transition-opacity after:absolute after:inset-y-0 after:right-0 after:w-px after:bg-border in-data-[overflow-left=true]:before:opacity-100">
                      <div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
                        <button
                          type="button"
                          aria-expanded={isOpen}
                          aria-controls={isOpen ? detailId : undefined}
                          aria-label={t(
                            isOpen ? "row.collapse" : "row.expand",
                            {
                              name: customer.name,
                            },
                          )}
                          onClick={() => toggle(customer.customerId)}
                          className="-ms-1 inline-grid size-6 shrink-0 place-items-center rounded-md text-muted focus-ring hover:bg-surface hover:text-text sm:-ms-1.5 sm:size-7"
                        >
                          <ChevronRight
                            aria-hidden="true"
                            className={cn(
                              "size-4 transition-transform motion-reduce:transition-none",
                              isOpen && "rotate-90",
                            )}
                          />
                        </button>
                        <CustomerAvatar
                          name={customer.name}
                          code={customer.code}
                        />
                        <span className="min-w-0 flex-1">
                          <span className="line-clamp-2 leading-5 font-medium break-words text-text">
                            {customer.name}
                          </span>
                          <span className="flex items-center gap-1.5">
                            {customer.status === "ARCHIVED" ? (
                              <StatusBadge
                                compact
                                tone="muted"
                                label={t("statusArchived")}
                              />
                            ) : null}
                            <span className="truncate font-mono text-xs text-muted">
                              {customer.code}
                            </span>
                          </span>
                        </span>
                      </div>
                    </TableCell>
                    {columns.map((field) => {
                      const cell = value(customer, field, true);
                      return (
                        <TableCell
                          key={field}
                          className={cn(
                            "py-1.5 text-sm group-data-[state=selected]:bg-selected",
                            NUMERIC.has(field) && "text-right tabular-nums",
                          )}
                        >
                          {cell === undefined ? (
                            <span className="text-muted">{DASH}</span>
                          ) : typeof cell === "string" ? (
                            <span className="block truncate" title={cell}>
                              {cell}
                            </span>
                          ) : (
                            cell
                          )}
                        </TableCell>
                      );
                    })}
                    <TableCell
                      aria-hidden="true"
                      className="p-0 group-data-[state=selected]:bg-selected"
                    />
                  </TableRow>
                  {isOpen ? (
                    <TableRow
                      data-testid="customer-row-detail"
                      className="bg-selected hover:bg-selected"
                    >
                      <TableCell
                        colSpan={columns.length + 2}
                        className="p-0 whitespace-normal"
                      >
                        <div
                          id={detailId}
                          className="sticky left-0 w-[100cqw] max-w-full px-3 pt-1 pb-3 sm:ps-11"
                        >
                          {rest.length ? (
                            <dl className="grid grid-flow-row-dense grid-cols-2 gap-x-4 gap-y-2 sm:gap-x-8 sm:gap-y-1 xl:grid-cols-3">
                              {rest.map(([field, v]) => (
                                <div
                                  key={field}
                                  className={cn(
                                    "flex min-w-0 flex-col sm:grid sm:grid-cols-[7.5rem_minmax(0,1fr)] sm:items-start sm:gap-2 sm:py-0.5",
                                    WIDE.has(field) && "max-sm:col-span-2",
                                  )}
                                >
                                  <dt className="flex items-center gap-0.5 text-xs text-muted">
                                    <span className="min-w-0 sm:py-1.5">
                                      {fieldLabel(field)}
                                    </span>
                                    <BookmarkButton
                                      on={bookmarks.includes(field)}
                                      label={t(
                                        bookmarks.includes(field)
                                          ? "columns.remove"
                                          : "columns.add",
                                        { field: fieldLabel(field) },
                                      )}
                                      onPress={() => onBookmark(field)}
                                      className="size-6"
                                    />
                                  </dt>
                                  <dd className="min-w-0 text-sm wrap-anywhere sm:py-1">
                                    {v}
                                  </dd>
                                </div>
                              ))}
                            </dl>
                          ) : (
                            <p className="py-1 text-sm text-muted">
                              {t("row.allInRow")}
                            </p>
                          )}
                          <div className="mt-2 flex flex-wrap gap-2">
                            <Button asChild variant="outline" size="sm">
                              <Link href={customerPath(customer.customerId)}>
                                {t("row.openPage")}
                              </Link>
                            </Button>
                            {canTag(customer) ? (
                              <Button asChild variant="ghost" size="sm">
                                <Link
                                  href={customerEditPath(customer.customerId)}
                                >
                                  <PencilLine aria-hidden="true" />
                                  {t("edit")}
                                </Link>
                              </Button>
                            ) : null}
                          </div>
                        </div>
                      </TableCell>
                    </TableRow>
                  ) : null}
                </Fragment>
              );
            })}
          </TableBody>
        </Table>
      </TableScroller>
    </div>
  );
}

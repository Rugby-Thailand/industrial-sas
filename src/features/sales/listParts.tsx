"use client";

import {
  FileText,
  Link2,
  Mail,
  MessageCircle,
  Pencil,
  Phone,
  type LucideIcon,
} from "lucide-react";
import { Fragment, useState, type ReactNode } from "react";

import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { EntityAvatar } from "@/components/ui/EntityAvatar";
import { Skeleton } from "@/components/ui/skeleton";

/** One part of a list, under its name. */
export function Group({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}) {
  return (
    <section aria-label={title} className="min-w-0">
      <h2 className="mb-1 text-sm font-semibold text-muted">{title}</h2>
      {children}
    </section>
  );
}

/** The room of rows that are still read. */
export const Rooms = () => (
  <div role="status" className="grid gap-3 py-2">
    {[0, 1, 2].map((one) => (
      <div key={one} className="flex items-center gap-3">
        <Skeleton className="size-9 rounded-lg" />
        <Skeleton className="h-8 flex-1 rounded-sm" />
      </div>
    ))}
  </div>
);

export function NotRead() {
  return <LedgerPanelStatus state={{ kind: "ERROR", code: "UNKNOWN" }} />;
}

export interface ListPage {
  /** Missing for the first page. */
  readonly cursor: string | undefined;
  readonly first: boolean;
  /** Only the last page can ask for the next one. */
  readonly onMore: ((cursor: string) => void) | null;
}
/** A list in pages: each further page is its own live read. */
export function Pages({
  children,
}: {
  readonly children: (page: ListPage) => ReactNode;
}) {
  const [pages, setPages] = useState<readonly (string | undefined)[]>([
    undefined,
  ]);
  return pages.map((cursor, index) => (
    <Fragment key={cursor ?? ""}>
      {children({
        cursor,
        first: index === 0,
        onMore:
          index === pages.length - 1
            ? (next) => setPages((now) => [...now, next])
            : null,
      })}
    </Fragment>
  ));
}

export const CAME_BY_ICON: Readonly<Record<string, LucideIcon>> = {
  LINE: MessageCircle,
  EMAIL: Mail,
  PHONE: Phone,
  PAPER: FileText,
  LINK: Link2,
};

/** The customer of a row, with how it came in. */
export function CameAvatar({
  customer,
  cameBy,
}: {
  readonly customer: { readonly customerId: string; readonly name: string };
  readonly cameBy?: string | undefined;
}) {
  const Came = CAME_BY_ICON[cameBy ?? ""] ?? Pencil;
  return (
    <span className="relative mr-1">
      <EntityAvatar
        name={customer.name}
        seed={customer.customerId}
        shape="company"
      />
      <span className="absolute -right-1.5 -bottom-1.5 grid size-5 place-items-center rounded-full border border-border bg-surface text-link">
        <Came aria-hidden="true" className="size-3" />
      </span>
    </span>
  );
}

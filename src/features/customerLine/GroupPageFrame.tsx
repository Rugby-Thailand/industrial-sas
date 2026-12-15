"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { PageHeader } from "@/components/ui/PageHeader";
import { CUSTOMER_LINE_PATH } from "./lineApi";

/**
 * Where Back goes on a directly opened group: the customer's LINE inbox when
 * the link came from it (`?customerId=`), otherwise every group.
 */
export function groupBackFallback(customerId?: string): string {
  return customerId
    ? `${CUSTOMER_LINE_PATH}?${new URLSearchParams({ customerId })}`
    : CUSTOMER_LINE_PATH;
}

/** The group page header for loading, denied and not-found states. */
export function GroupPageFrame({
  customerId,
  title,
  children,
}: {
  readonly customerId?: string | undefined;
  readonly title?: string;
  readonly children?: ReactNode;
}) {
  const t = useTranslations("CustomerLine");
  return (
    <>
      <PageHeader
        title={title ?? t("groupDetailTitle")}
        backFallbackHref={groupBackFallback(customerId)}
      />
      {children}
    </>
  );
}

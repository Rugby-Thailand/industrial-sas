"use client";

import { useQuery } from "@/lib/convex/react";
import { MessageSquare } from "lucide-react";
import { useTranslations } from "next-intl";

import { api } from "../../../convex/_generated/api";
import { Button } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { formatBoundedCount } from "@/lib/boundedCount";
import { ROUTES } from "@/lib/navigation";

export function CustomerLineEntry({
  customerId,
}: {
  readonly customerId?: string;
}) {
  const t = useTranslations("CustomerLine");
  const viewer = useQuery(api.customerLine.groups.viewer, {});
  const canRead = viewer?.ok === true && viewer.value.canRead;
  // Only one customer's groups can be counted with bounded reads.
  const open = useQuery(
    api.customerLine.groups.countCustomerOpenQuestions,
    canRead && customerId ? { customerId } : "skip",
  );
  if (!canRead) return null;

  const href = customerId
    ? `${ROUTES.customerLine}?${new URLSearchParams({ customerId })}`
    : ROUTES.customerLine;
  const count = open?.ok && open.value.count > 0 ? open.value : null;
  const total = count ? formatBoundedCount(count) : "";
  return (
    <Button asChild variant="outline">
      <Link href={href} data-testid="customer-line-entry">
        <MessageSquare className="size-4" aria-hidden="true" />
        LINE
        {count ? (
          <>
            <span
              aria-hidden="true"
              className="rounded-full bg-raised px-2 py-0.5 text-xs text-text tabular-nums"
            >
              {total}
            </span>
            <span className="sr-only">{t("needsReplyCount", { total })}</span>
          </>
        ) : null}
      </Link>
    </Button>
  );
}

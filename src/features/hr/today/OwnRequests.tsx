"use client";

import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { useHrQuery } from "@/hooks/useHrQuery";
import { Link } from "@/i18n/navigation";
import { hrRefs } from "@/lib/convex/hrApi";
import { ROUTES } from "@/lib/navigation";

import { RowIcon } from "../parts/RowIcon";
import { isOpen, KIND_ICON, requestHref, SENT_HREF } from "../requests/look";
import { RequestStatus } from "../requests/RequestStatus";
import { useRequestWords } from "../requests/useRequestWords";

const SHOWN = 3;

/** What the person asked for and is still open or still to come. */
export function OwnRequests({ today }: { readonly today: string }) {
  const t = useTranslations("Hr.myRequests");
  const words = useRequestWords();
  const answer = useHrQuery(hrRefs.myRequests, { limit: 20 }, false);
  const value = answer?.ok && answer.value.ok ? answer.value : undefined;
  const items = (value?.items ?? [])
    .filter(
      (item) =>
        isOpen(item) || (item.status === "APPROVED" && item.to >= today),
    )
    .slice(0, SHOWN);
  return (
    <section aria-label={t("title")} className="space-y-1">
      {items.length > 0 ? (
        <RowList flush className="[--row-height:2.75rem]">
          {items.map((item) => (
            <ListRow
              key={item.id}
              leading={<RowIcon icon={KIND_ICON[item.kind]} />}
              title={words.title(item)}
              status={<RequestStatus item={item} />}
              href={requestHref(item) ?? SENT_HREF}
            />
          ))}
        </RowList>
      ) : null}
      <Button asChild variant="ghost" className="-ml-2 text-link">
        <Link href={ROUTES.hrRequests}>
          <Plus aria-hidden="true" />
          {t("new")}
        </Link>
      </Button>
    </section>
  );
}

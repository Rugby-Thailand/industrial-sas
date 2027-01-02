import { useTranslations } from "next-intl";

import { PageHeader } from "@/components/ui/PageHeader";
import { ROUTES } from "@/lib/navigation";

/**
 * Keeps the two LINE addresses open until their screens are made: the chats,
 * and the settings of the company's account.
 */
export function CustomerLinePlaceholder({
  page,
}: {
  readonly page: "chats" | "settings";
}) {
  const t = useTranslations("CustomerLine");
  return (
    <PageHeader
      title={t(`${page}Title`)}
      backFallbackHref={
        page === "chats" ? ROUTES.customers : ROUTES.customerLine
      }
    />
  );
}

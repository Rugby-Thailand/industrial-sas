"use client";

import { Forklift } from "lucide-react";
import { useTranslations } from "next-intl";
import type { MenuAction } from "@/components/ui/ActionMenu";
import { useCan } from "@/hooks/useCan";
import { useRouter } from "@/i18n/navigation";
import { guardedNavigate } from "@/lib/navigationGuard";
import { oldSheetsPath } from "@/lib/storageMapPaths";

/** Opens the page where all sheets of this job become pallets. */
export function useToPallets({
  factoryOrder,
  shippedAt,
}: {
  readonly factoryOrder: string;
  readonly shippedAt?: number | undefined;
}): readonly MenuAction[] {
  const t = useTranslations("JobScan");
  const router = useRouter();
  const mayPack = useCan("stock", "handleGoods");
  return mayPack && shippedAt === undefined && factoryOrder.trim()
    ? [
        {
          id: "toPallets",
          label: t("toPallets"),
          icon: Forklift,
          onSelect: () =>
            guardedNavigate(() => router.push(oldSheetsPath(factoryOrder))),
        },
      ]
    : [];
}

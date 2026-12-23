"use client";

import { useTranslations } from "next-intl";
import { SectionCard } from "@/components/ui/SectionCard";
import { DescriptionList } from "@/components/ui/DescriptionList";
import { Notice } from "@/components/ui/Notice";
import type { CustomerDetailRow } from "./customerTypes";

const DASH = "—";

export function CustomerRegistration({
  customer,
  canManage,
}: {
  readonly customer: CustomerDetailRow;
  readonly canManage: boolean;
}) {
  const t = useTranslations("Customers");
  return (
    <SectionCard title={t("sectionTax")}>
      <DescriptionList
        layout="rows"
        items={[
          {
            id: "legalNameTh",
            label: t("legalNameTh"),
            value: customer.legalNameTh ?? DASH,
          },
          {
            id: "legalNameEn",
            label: t("legalNameEn"),
            value: customer.legalNameEn ?? DASH,
          },
          ...(canManage
            ? [
                {
                  id: "taxId",
                  label: t("taxId"),
                  value: customer.taxId ? (
                    <span className="font-mono">{customer.taxId}</span>
                  ) : (
                    DASH
                  ),
                },
              ]
            : []),
          {
            id: "establishment",
            label: t("establishment"),
            value:
              customer.establishment?.kind === "HEAD_OFFICE"
                ? t("headOffice")
                : customer.establishment?.kind === "BRANCH"
                  ? t("branch", { code: customer.establishment.code })
                  : DASH,
          },
        ]}
      />
      {customer.taxIdChecksumValid === false ? (
        <Notice
          tone="warning"
          title={t("taxIdChecksumWarning")}
          testId="customer-tax-id-warning"
        />
      ) : null}
    </SectionCard>
  );
}

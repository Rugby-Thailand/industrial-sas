"use client";

import { useMutation, useQuery } from "@/lib/convex/react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { Button } from "@/components/ui/button";
import { ErrorNotice, Notice } from "@/components/ui/Notice";
import { Panel } from "@/components/ui/Panel";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { CustomerPicker } from "@/features/customers/CustomerPicker";
import { useAsyncOperation } from "@/hooks/useAsyncOperation";
import { api } from "../../../convex/_generated/api";
import {
  customerLineRefs,
  normalizeLineErrorCode,
  readLineWriteOutcome,
  type LineGroup,
} from "./lineApi";

export function PendingApprovalSection({
  group,
  oaReady,
  initialCustomerId,
}: {
  readonly group: LineGroup;
  readonly oaReady: boolean;
  readonly initialCustomerId: string;
}) {
  const t = useTranslations("CustomerLine");
  const approveGroup = useMutation(customerLineRefs.approveGroup);
  const operation = useAsyncOperation({
    scope: `customer-line-approve:${group._id}`,
    describeError: (code) => t(`errors.${normalizeLineErrorCode(code)}`),
    navigation: "write",
  });
  const [customerId, setCustomerId] = useState(initialCustomerId);
  const [error, setError] = useState<string | null>(null);
  const target = useQuery(
    api.customers.catalogue.getCustomer,
    customerId ? { customerId } : "skip",
  );
  const customer =
    target?.ok && target.value?.status === "ACTIVE" ? target.value : null;

  useNavigationDraft({
    dirty: customerId !== initialCustomerId,
    pending: operation.busy,
    discard: () => {
      setCustomerId(initialCustomerId);
      setError(null);
    },
  });

  async function confirmLink() {
    if (operation.busy || !oaReady || !customer) return;
    setError(null);
    await operation.run(
      () =>
        approveGroup({
          groupId: group._id,
          customerId: customer.customerId,
          expectedVersion: group.version,
          confirmed: true,
        }),
      (outcome) => {
        const result = readLineWriteOutcome(outcome);
        if (!result.ok) setError(t(`errors.${result.code}`));
      },
    );
  }

  const displayedError = error ?? (operation.error || null);

  return (
    <Panel
      as="section"
      className="space-y-4"
      data-testid="line-approve-group-form"
    >
      <SectionHeader
        title={t("approveSectionTitle")}
        helpText={t("approveSectionDescription")}
      />
      {!oaReady ? (
        <Notice tone="warning" title={t("approveRequiresOa")} />
      ) : null}
      <CustomerPicker
        label={t("approveCustomerLabel")}
        value={customerId}
        onChange={(next) => {
          setCustomerId(next);
          setError(null);
        }}
        unlinkedLabel={t("approveCustomerUnlinked")}
        searchPlaceholder={t("approveCustomerSearch")}
        disabled={operation.busy || !oaReady}
        testId="line-approve-customer-picker"
      />
      {customer ? (
        <p
          id="line-confirm-link-help"
          className="text-sm wrap-anywhere text-muted"
        >
          {t("approveConfirmationSummary", {
            group: group.name,
            customer: customer.name,
          })}
        </p>
      ) : customerId && target !== undefined ? (
        <ErrorNotice message={t("customerSelectionUnavailable")} />
      ) : null}
      <ErrorNotice message={displayedError} />
      <Button
        type="button"
        disabled={!oaReady || !customer}
        {...(customer ? { "aria-describedby": "line-confirm-link-help" } : {})}
        pending={operation.busy}
        pendingLabel={t("approving")}
        onClick={() => void confirmLink()}
        data-testid="line-approve-submit"
      >
        {t("approveSubmit")}
      </Button>
    </Panel>
  );
}

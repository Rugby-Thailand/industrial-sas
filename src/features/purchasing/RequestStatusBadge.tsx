"use client";

import { useTranslations } from "next-intl";

import { StatusBadge, type BadgeTone } from "@/components/ui/StatusBadge";
import type { RequestStatus } from "../../../convex/model/procurement/requests";

const TONES: Readonly<Record<RequestStatus, BadgeTone>> = {
  DRAFT: "muted",
  SUBMITTED: "pending",
  RETURNED: "warning",
  APPROVED: "success",
  REJECTED: "danger",
};

export function RequestStatusBadge({
  status,
}: {
  readonly status: RequestStatus;
}) {
  const t = useTranslations("Purchasing");
  return <StatusBadge tone={TONES[status]} label={t(`status.${status}`)} />;
}

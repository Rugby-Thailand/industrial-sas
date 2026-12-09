"use client";

import { useTranslations } from "next-intl";

import {
  useActionChecker,
  useEffectiveGrants,
} from "@/components/providers/EffectiveGrantsContext";
import { Button } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { ROUTES } from "@/lib/navigation";
import { NAVIGATION_PERMISSION } from "../../../../convex/model/authorization/navigationPermissions";

import { useCanManage } from "../shared";

export interface ScanRecordPermissions {
  readonly canCreate: boolean;
  readonly canUpdate: boolean;
  readonly canDelete: boolean;
  readonly canSelectRows: boolean;
}

/**
 * Granular display affordances for Scanned records (E3.2).
 * Uses `EffectiveGrantsProvider` when mounted; otherwise falls back to the
 * legacy `useCanManage()` hook so existing callers and tests stay unchanged.
 */
export function useScanRecordPermissions(): ScanRecordPermissions {
  const effective = useEffectiveGrants();
  const legacyManage = useCanManage();
  const can = useActionChecker({
    permissionMode: "legacy",
    grantedCodes: legacyManage
      ? [
          NAVIGATION_PERMISSION.storageLayouts,
          NAVIGATION_PERMISSION.storageLayoutManage,
        ]
      : [NAVIGATION_PERMISSION.storageLayouts],
  });
  const ready = effective ? effective.ready : true;
  const canCreate = ready && can("scanRecords", "create");
  const canUpdate = ready && can("scanRecords", "update");
  const canDelete = ready && can("scanRecords", "delete");
  return {
    canCreate,
    canUpdate,
    canDelete,
    canSelectRows: canUpdate || canDelete,
  };
}

/** Header action to open the ticket scanner; shown only with Create permission. */
export function ScanJobTicketsAction() {
  const t = useTranslations("JobScan");
  const { canCreate } = useScanRecordPermissions();
  if (!canCreate) return null;
  return (
    <Button asChild size="sm" data-testid="scan-job-tickets-action">
      <Link href={ROUTES.jobScan}>{t("title")}</Link>
    </Button>
  );
}

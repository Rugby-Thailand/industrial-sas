"use client";

import { useTranslations } from "next-intl";

import { useAppEnvironment } from "@/components/providers/EnvironmentProvider";
import { SetupChecklist } from "@/components/system/SetupChecklist";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";

import { DashboardAttendanceStatus } from "./DashboardAttendanceStatus";
import {
  DashboardLiveContent,
  type QuickMenuSnapshot,
} from "./DashboardLiveContent";

export function DashboardScreen({
  initialQuickMenu,
}: {
  /** Quick menus read during SSR, shown until the live subscription settles. */
  readonly initialQuickMenu?: QuickMenuSnapshot | undefined;
} = {}) {
  const t = useTranslations("Home");
  const { backendConfigured, identityConfigured } = useAppEnvironment();

  const configured = backendConfigured && identityConfigured;
  return (
    <>
      <PageHeader title={t("title")} backFallbackHref={null} compact>
        {configured ? <DashboardAttendanceStatus /> : null}
      </PageHeader>
      {configured ? (
        <DashboardLiveContent initialQuickMenu={initialQuickMenu} />
      ) : (
        <>
          <Notice title={t("setupRequired")} />
          <SetupChecklist />
        </>
      )}
    </>
  );
}

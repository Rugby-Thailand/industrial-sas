"use client";

import { useTranslations } from "next-intl";

import { useAppEnvironment } from "@/components/providers/EnvironmentProvider";
import { SetupChecklist } from "@/components/system/SetupChecklist";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";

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

  return backendConfigured && identityConfigured ? (
    <DashboardLiveContent initialQuickMenu={initialQuickMenu} />
  ) : (
    <>
      <PageHeader title={t("title")} backFallbackHref={null} compact />
      <Notice title={t("setupRequired")} />
      <SetupChecklist />
    </>
  );
}

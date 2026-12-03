"use client";

import { useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";

import { QueryErrorBoundary } from "@/components/system/QueryErrorBoundary";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";

import { useSessionRetry } from "./SessionRetryContext";
import { RetainOnRefresh } from "./RetainOnRefresh";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { isHomePath } from "./isHomePath";
import { useWorkspace } from "./WorkspaceProvider";
import { useObservability } from "./ObservabilityProvider";
import { observabilityEvent } from "@/lib/observability/event";
import { LOCALES } from "@/i18n/routing";
import {
  isOrganizationScopedPath,
  isPlannerPath,
  ROUTES,
} from "@/lib/navigation";

function SessionFailure({ retry }: { retry: () => void }) {
  const t = useTranslations("Panel");
  return (
    <Notice
      tone="warning"
      role="status"
      title={t("sessionReconnect")}
      action={
        <Button type="button" onClick={retry}>
          {t("retry")}
        </Button>
      }
    />
  );
}

function QueryFailure({ retry }: { retry?: (() => void) | undefined }) {
  const t = useTranslations("Panel");

  return (
    <main className="mx-auto flex min-h-dvh max-w-xl flex-col justify-center gap-6 p-6">
      <PageHeader showBack={false} title={t("error")} />
      <Notice
        tone="danger"
        role="alert"
        title={t("errorHint")}
        testId="workspace-query-error"
        action={
          <Button
            type="button"
            onClick={retry ?? (() => window.location.reload())}
          >
            {t("retry")}
          </Button>
        }
      />
    </main>
  );
}

export function WorkspaceAccessBoundary({
  children,
}: {
  readonly children: ReactNode;
}) {
  const workspace = useWorkspace();
  const pathname = usePathname() ?? "";
  const observability = useObservability();
  const resetKey = `${workspace.selectedWarehouseId ?? "none"}:${pathname}`;

  const retry = useSessionRetry();
  const warehouseDependent =
    !isHomePath(pathname) && !isOrganizationScopedPath(pathname);
  const readFailed = workspace.failed && warehouseDependent;
  const sessionFailed =
    workspace.readiness?.kind === "SIGN_IN_REQUIRED" && !!retry;
  const [verified, setVerified] = useState(false);
  if (
    !verified &&
    workspace.authenticated &&
    (!isPlannerPath(pathname) || workspace.permissionsReady)
  )
    setVerified(true);
  // Purchasing owns a live draft dialog that must settle writes during refresh.
  const purchasingHub =
    pathname === ROUTES.purchasing ||
    LOCALES.some((locale) => pathname === `/${locale}${ROUTES.purchasing}`);
  const pending =
    !purchasingHub &&
    verified &&
    workspace.loading &&
    (!workspace.authenticated || isPlannerPath(pathname));
  const fallback = readFailed ? (
    <QueryFailure retry={workspace.retryRead} />
  ) : sessionFailed ? (
    <SessionFailure retry={retry} />
  ) : (
    <LedgerPanelStatus state={{ kind: "LOADING" }} />
  );

  if (purchasingHub && sessionFailed) return fallback;

  return (
    <RetainOnRefresh
      waiting={!!(readFailed || sessionFailed || pending)}
      fallback={fallback}
    >
      <QueryErrorBoundary
        resetKey={resetKey}
        onFailure={() =>
          observability.record(
            observabilityEvent({
              code: "workspace.query.failed",
              severity: "error",
              dimensions: {
                route: pathname.replace(/^\/+/, "").replaceAll("/", "."),
                warehouse: workspace.selectedWarehouseId ?? "none",
              },
              occurredAt: Date.now(),
            }),
          )
        }
        fallback={() => <QueryFailure />}
      >
        {children}
      </QueryErrorBoundary>
    </RetainOnRefresh>
  );
}

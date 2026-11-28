"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";

import { QueryErrorBoundary } from "@/components/system/QueryErrorBoundary";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { START_HREF } from "@/components/shell/pageRecovery";
import { Link } from "@/i18n/navigation";

import { isHomePath } from "./isHomePath";
import { useWorkspace } from "./WorkspaceProvider";
import { useObservability } from "./ObservabilityProvider";
import { observabilityEvent } from "@/lib/observability/event";
import { isActivePath, PLANNER_PATHS } from "@/lib/navigation";

function QueryFailure({ showStart }: { readonly showStart: boolean }) {
  const t = useTranslations("Panel");
  const error = useTranslations("Error");

  return (
    <main className="mx-auto flex min-h-dvh max-w-xl flex-col justify-center gap-6 p-6">
      <PageHeader showBack={false} title={t("error")} />
      <Notice
        tone="danger"
        role="alert"
        title={t("errorHint")}
        testId="workspace-query-error"
        action={
          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={() => window.location.reload()}>
              {t("retry")}
            </Button>
            {showStart ? (
              <Button variant="outline" asChild>
                <Link href={START_HREF}>{error("goToStart")}</Link>
              </Button>
            ) : null}
          </div>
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
  const pathname = usePathname();
  const observability = useObservability();
  const resetKey = `${workspace.selectedWarehouseId ?? "none"}:${pathname}`;
  const localeFreePath = pathname.replace(/^\/(?:th|en)(?=\/|$)/u, "");
  const warehousePage = PLANNER_PATHS.some((path) =>
    isActivePath(localeFreePath, path),
  );

  // Pages with their own access checks keep their content and drafts mounted.
  if (workspace.failed && warehousePage) return <QueryFailure showStart />;

  return (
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
      fallback={() => <QueryFailure showStart={!isHomePath(pathname)} />}
    >
      {children}
    </QueryErrorBoundary>
  );
}

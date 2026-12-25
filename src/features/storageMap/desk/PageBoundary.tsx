"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";
import { useObservability } from "@/components/providers/ObservabilityProvider";
import { FailureReference } from "@/components/shell/FailureReference";
import { QueryErrorBoundary } from "@/components/system/QueryErrorBoundary";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/Notice";
import { usePathname } from "@/i18n/navigation";
import {
  applicationRenderErrorEvent,
  renderFailureOccurrence,
} from "@/lib/observability/applicationError";
import { useDesk } from "./DeskContext";
import { PanelPage } from "./PanelPage";

const errorOf = (failure: unknown) =>
  failure instanceof Error ? failure : new Error("Not an error");

/** The page's code did not come. The browser asks for it again on a reload. */
const isCodeMissing = (error: Error) => error.name === "ChunkLoadError";

function FailedPage({
  error,
  onRetry,
}: {
  readonly error: Error;
  readonly onRetry: () => void;
}) {
  const t = useTranslations("Error");
  const map = useTranslations("StockMap");
  const format = useFormatter();
  const address = usePathname();
  const { reference, occurredAt } = renderFailureOccurrence(error);
  return (
    <PanelPage
      title={t("pageTitle")}
      foot={
        <Button
          type="button"
          variant="outline"
          onClick={
            isCodeMissing(error) ? () => window.location.reload() : onRetry
          }
        >
          {t("retry")}
        </Button>
      }
    >
      <Notice
        tone="danger"
        role="alert"
        title={t("pageCause")}
        body={t("pageHint")}
      />
      <FailureReference
        reference={reference}
        page={map("title")}
        address={address}
        time={format.dateTime(occurredAt, {
          dateStyle: "medium",
          timeStyle: "short",
        })}
      />
    </PanelPage>
  );
}

/**
 * A page that fails, such as from a link that was cut off, says so in the
 * panel. The map, the tabs and the way back stay.
 */
export function PageBoundary({ children }: { readonly children: ReactNode }) {
  const { page, building } = useDesk();
  const observability = useObservability();
  const route = usePathname();
  const [attempt, setAttempt] = useState(0);
  return (
    <QueryErrorBoundary
      resetKey={[building.id, page.at, page.id, page.tab, attempt].join("/")}
      onFailure={(failure) => {
        const { reference, occurredAt } = renderFailureOccurrence(
          errorOf(failure),
        );
        observability.record(
          applicationRenderErrorEvent("locale", occurredAt, {
            reference,
            route,
          }),
        );
      }}
      fallback={(failure) => (
        <FailedPage
          error={errorOf(failure)}
          onRetry={() => setAttempt((before) => before + 1)}
        />
      )}
    >
      {children}
    </QueryErrorBoundary>
  );
}

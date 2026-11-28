"use client";

import { CloudOff } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";

import { useConnectionStall } from "@/components/system/connectionStall";
import { Notice } from "@/components/ui/Notice";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import type { BadgeTone } from "@/components/ui/StatusBadge";
import type { LedgerPanelState } from "@/lib/convex/ledgerState";

export type LedgerFailureState = Exclude<
  LedgerPanelState<unknown>,
  { kind: "READY" }
>;

const opaqueRequestId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function CopySupportReference({ requestId }: { readonly requestId: string }) {
  const t = useTranslations("Panel");
  const [feedback, setFeedback] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(requestId);
      setFeedback(t("referenceCopied"));
    } catch {
      setFeedback(t("copyRequestManually"));
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        type="button"
        variant="ghost"
        aria-label={t("copySupportReference")}
        onClick={() => void copy()}
      >
        {t("copyReference")}
      </Button>
      <span role="status" className="text-sm text-muted">
        {feedback}
      </span>
    </div>
  );
}

export function LedgerPanelStatus({
  state,
  action,
  label,
  layout = "panel",
  placeholder,
}: {
  readonly state: LedgerFailureState;

  readonly action?: ReactNode;
  /** Names what is loading, e.g. "กำลังโหลดสินค้าสำเร็จรูป…". */
  readonly label?: string;
  /**
   * Loading only. `inline` is one quiet line for a small figure, picker or
   * continuation; `panel` (default) is the bordered block with placeholder bars.
   */
  readonly layout?: "panel" | "inline";
  /**
   * Loading only: a structural placeholder shaped like the content ahead
   * (e.g. the caller's table rows), drawn in place of the generic bars.
   */
  readonly placeholder?: ReactNode;
}) {
  const t = useTranslations("Panel");
  const app = useTranslations("App");
  const waiting = useConnectionStall() !== null;

  if (state.kind === "LOADING") {
    // While the shell says the server can't be reached, the panel waits
    // without motion and leaves the announcement to that notice. A new
    // element rather than a changed one, so the switch is not read out.
    return (
      <div
        key={waiting ? "waiting" : "loading"}
        {...(waiting ? { "data-waiting": "connection" } : { role: "status" })}
        data-testid="panel-LOADING"
        data-layout={layout}
        className={
          waiting || layout === "inline"
            ? "py-2"
            : placeholder === undefined
              ? "flex flex-col gap-3 rounded-lg border border-border bg-surface p-4"
              : "flex flex-col gap-2"
        }
      >
        <span className="flex items-center gap-2 text-sm font-semibold text-muted">
          {waiting ? (
            <CloudOff aria-hidden="true" className="size-4 shrink-0" />
          ) : (
            <Spinner aria-hidden="true" />
          )}
          {waiting ? app("dataPending") : (label ?? t("loading"))}
        </span>
        {waiting ? null : <span className="sr-only">{t("loadingHint")}</span>}
        {layout === "inline" ? null : (
          <div
            hidden={waiting}
            aria-hidden="true"
            className="flex flex-col gap-2"
          >
            {placeholder ?? (
              <>
                <Skeleton className="h-6 w-1/3" />
                <Skeleton className="h-6 w-full" />
                <Skeleton className="h-6 w-full" />
                <Skeleton className="h-6 w-2/3" />
              </>
            )}
          </div>
        )}
      </div>
    );
  }

  const presentation = ((): {
    tone: BadgeTone;
    role: "status" | "alert";
    title: string;
    body: string;
    code?: string;
  } => {
    switch (state.kind) {
      case "BACKEND_MISSING":
        return {
          tone: "warning",
          role: "status",
          title: t("backendMissing"),
          body: t("backendMissingHint"),
        };
      case "SIGN_IN_REQUIRED":
        return {
          tone: "accent",
          role: "status",
          title: t("signInRequired"),
          body: t("signInRequiredHint"),
        };
      case "WAREHOUSE_MISSING":
        return {
          tone: "neutral",
          role: "status",
          title: t("warehouseMissing"),
          body: t("warehouseMissingHint"),
        };
      case "DENIED":
        return {
          tone: "danger",
          role: "alert",
          title: t("denied"),
          body: t("deniedHint", { requestId: state.requestId }),
        };
      case "LEDGER_ERROR":
        return {
          tone: "danger",
          role: "alert",
          title: t("error"),
          body: t("errorHintWithReference", { requestId: state.requestId }),
          code: state.code,
        };
      case "ERROR":
        return {
          tone: "danger",
          role: "alert",
          title: t("error"),
          body: t("errorHint"),
          code: state.code,
        };
    }
  })();
  const requestId =
    state.kind === "DENIED" || state.kind === "LEDGER_ERROR"
      ? state.requestId
      : undefined;
  const recovery =
    action === undefined && requestId && opaqueRequestId.test(requestId) ? (
      <CopySupportReference key={requestId} requestId={requestId} />
    ) : (
      action
    );

  return (
    <Notice
      layout={
        presentation.code === undefined && recovery === undefined
          ? "row"
          : "panel"
      }
      tone={presentation.tone}
      role={presentation.role}
      title={presentation.title}
      body={presentation.body}

      testId={`panel-${state.kind}`}
    >
      {presentation.code === undefined && recovery === undefined ? undefined : (
        <div className="flex flex-wrap items-center gap-3">
          {presentation.code === undefined ? null : (
            <code className="min-w-0 rounded bg-raised px-2 py-1 font-mono text-xs wrap-anywhere text-text">
              {presentation.code}
            </code>
          )}
          {recovery}
        </div>
      )}
    </Notice>
  );
}

/** Placeholder rows shaped like a list or table: a header line and rows. */
export function TableRowsPlaceholder({
  rows = 5,
  columns = 3,
}: {
  readonly rows?: number;
  readonly columns?: number;
}) {
  const cells = (height: string) =>
    Array.from({ length: columns }, (_, column) => (
      <Skeleton
        key={column}
        className={`${height} ${column === 0 ? "flex-[2]" : "flex-1"}`}
      />
    ));
  return (
    <div className="overflow-hidden rounded-lg border border-border bg-surface">
      <div className="flex gap-4 border-b border-border px-3 py-2.5">
        {cells("h-4")}
      </div>
      {Array.from({ length: rows }, (_, row) => (
        <div
          key={row}
          className="flex min-h-11 items-center gap-4 border-b border-border px-3 last:border-b-0"
        >
          {cells("h-5")}
        </div>
      ))}
    </div>
  );
}

"use client";

import { useQuery } from "convex/react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";

import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { useCan } from "@/hooks/useCan";
import { staffLineRefs } from "@/lib/convex/staffLineApi";
import { ROUTES } from "@/lib/navigation";
import { cn } from "@/lib/utils";

import { AgentsTab } from "./AgentsTab";
import { MessagesTab } from "./MessagesTab";
import { StaffLineConnection } from "./StaffLineConnection";
import { StaffLinePeople } from "./StaffLinePeople";

const TABS = ["connection", "agents", "people", "messages"] as const;
type Tab = (typeof TABS)[number];

/** Staff LINE administration (`/staff-line`): Connection, Agents, Linked people, Messages. */
export function StaffLineScreen() {
  const t = useTranslations("StaffLine");
  const baseId = useId();
  const [tab, setTab] = useState<Tab>("connection");
  const status = useQuery(staffLineRefs.status, {});
  const canManage = useCan("staffLine", "update");

  const header = (
    <PageHeader
      title={t("title")}
      summary={t("summary")}
      backFallbackHref={ROUTES.dashboard}
    />
  );
  if (status === undefined)
    return (
      <div className="space-y-6">
        {header}
        <LedgerPanelStatus state={{ kind: "LOADING" }} label={t("loading")} />
      </div>
    );
  if (!status.ok)
    return (
      <div className="space-y-6">
        {header}
        <LedgerPanelStatus
          state={{ kind: "DENIED", requestId: status.denial.requestId }}
        />
      </div>
    );

  return (
    <div className="space-y-6">
      {header}
      {canManage ? null : (
        <Notice
          tone="neutral"
          title={t("readOnly")}
          testId="staff-line-read-only"
        />
      )}
      <div
        role="tablist"
        aria-label={t("title")}
        className="flex flex-wrap gap-1 border-b border-border pb-2"
      >
        {TABS.map((key) => (
          <button
            key={key}
            id={`${baseId}-tab-${key}`}
            type="button"
            role="tab"
            aria-selected={tab === key}
            aria-controls={`${baseId}-panel-${key}`}
            onClick={() => setTab(key)}
            className={cn(
              "inline-flex min-h-touch items-center rounded-lg px-3.5 py-2 text-sm font-medium focus-ring transition-colors",
              tab === key
                ? "bg-primary text-primary-foreground"
                : "hover:bg-surface-muted text-muted hover:text-text",
            )}
          >
            {t(`tabs.${key}`)}
          </button>
        ))}
      </div>
      {/* Both panels stay mounted so a half-typed key survives a tab switch. */}
      <div
        role="tabpanel"
        id={`${baseId}-panel-connection`}
        aria-labelledby={`${baseId}-tab-connection`}
        hidden={tab !== "connection"}
      >
        <StaffLineConnection
          connection={status.value.connection}
          replies={status.value.replies}
          canManage={canManage}
        />
      </div>
      <div
        role="tabpanel"
        id={`${baseId}-panel-agents`}
        aria-labelledby={`${baseId}-tab-agents`}
        hidden={tab !== "agents"}
      >
        {tab === "agents" ? <AgentsTab canManage={canManage} /> : null}
      </div>
      <div
        role="tabpanel"
        id={`${baseId}-panel-people`}
        aria-labelledby={`${baseId}-tab-people`}
        hidden={tab !== "people"}
      >
        {tab === "people" ? <StaffLinePeople canManage={canManage} /> : null}
      </div>
      <div
        role="tabpanel"
        id={`${baseId}-panel-messages`}
        aria-labelledby={`${baseId}-tab-messages`}
        hidden={tab !== "messages"}
      >
        {tab === "messages" ? <MessagesTab /> : null}
      </div>
    </div>
  );
}

"use client";

import { useQuery } from "@/lib/convex/react";
import { useTranslations } from "next-intl";
import { useId, useState, type KeyboardEvent } from "react";

import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { useCan } from "@/hooks/useCan";
import { updateBrowserQuery } from "@/lib/browser/history";
import { staffLineRefs } from "@/lib/convex/staffLineApi";
import { useQueryParams, useUrlBackedState } from "@/lib/deepLink";
import { ROUTES } from "@/lib/navigation";

import { AgentsTab } from "./AgentsTab";
import { MessagesTab } from "./MessagesTab";
import { StaffLineConnection } from "./StaffLineConnection";
import { StaffLinePeople } from "./StaffLinePeople";

const TABS = ["connection", "agents", "people", "messages"] as const;
type Tab = (typeof TABS)[number];
const tabOf = (value: string | null): Tab =>
  TABS.find((tab) => tab === value) ?? "connection";

/** Keys that move focus between tabs; activation stays Enter or Space. */
const TAB_KEYS: Readonly<
  Record<string, (index: number, count: number) => number>
> = {
  ArrowRight: (index, count) => (index + 1) % count,
  ArrowLeft: (index, count) => (index - 1 + count) % count,
  Home: () => 0,
  End: (_, count) => count - 1,
};

function moveTabFocus(event: KeyboardEvent<HTMLButtonElement>) {
  const move = TAB_KEYS[event.key];
  const tabs = Array.from(
    event.currentTarget
      .closest('[role="tablist"]')
      ?.querySelectorAll<HTMLButtonElement>('[role="tab"]') ?? [],
  );
  if (move === undefined || tabs.length === 0) return;
  event.preventDefault();
  tabs[move(tabs.indexOf(event.currentTarget), tabs.length)]?.focus();
}

/** Staff LINE administration (`/staff-line`): Connection, Agents, Linked people, Messages. */
export function StaffLineScreen() {
  const t = useTranslations("StaffLine");
  const baseId = useId();
  // `?tab=` keeps the tab across refresh and direct links. Switching replaces
  // the entry (locale, other params and hash kept), so Back leaves the page.
  const fromUrl = tabOf(useQueryParams().get("tab"));
  const [tab, setTab] = useUrlBackedState(fromUrl, fromUrl);
  // A panel stays mounted once opened, so unsaved edits survive a switch.
  const [opened, setOpened] = useState<readonly Tab[]>([tab]);
  if (!opened.includes(tab)) setOpened([...opened, tab]);
  const status = useQuery(staffLineRefs.status, {});
  const canManage = useCan("staffLine", "update");
  const choose = (next: Tab) => {
    if (next === tab) return;
    setTab(next);
    updateBrowserQuery(
      (query) =>
        next === "connection" ? query.delete("tab") : query.set("tab", next),
      { mode: "replace" },
    );
  };

  const header = (
    <PageHeader
      title={t("title")}
      helpText={t("summary")}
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
        className="flex w-fit max-w-full min-w-0 flex-wrap gap-1 rounded-lg border border-border bg-raised p-1"
      >
        {TABS.map((key) => (
          <button
            key={key}
            id={`${baseId}-tab-${key}`}
            type="button"
            role="tab"
            aria-selected={tab === key}
            aria-controls={`${baseId}-panel-${key}`}
            tabIndex={tab === key ? 0 : -1}
            onKeyDown={moveTabFocus}
            onClick={() => choose(key)}
            className="min-h-touch rounded-md px-3 text-sm text-text focus-visible:outline-2 focus-visible:outline-ring aria-selected:bg-surface aria-selected:font-medium aria-selected:shadow-sm dense:min-h-control"
          >
            {t(`tabs.${key}`)}
          </button>
        ))}
      </div>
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
        {opened.includes("agents") ? <AgentsTab canManage={canManage} /> : null}
      </div>
      <div
        role="tabpanel"
        id={`${baseId}-panel-people`}
        aria-labelledby={`${baseId}-tab-people`}
        hidden={tab !== "people"}
      >
        {opened.includes("people") ? (
          <StaffLinePeople canManage={canManage} />
        ) : null}
      </div>
      <div
        role="tabpanel"
        id={`${baseId}-panel-messages`}
        aria-labelledby={`${baseId}-tab-messages`}
        hidden={tab !== "messages"}
      >
        {opened.includes("messages") ? <MessagesTab /> : null}
      </div>
    </div>
  );
}

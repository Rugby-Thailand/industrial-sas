"use client";

import { useQuery } from "@/lib/convex/react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";

import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { TabList, tabPanelProps } from "@/components/ui/Tabs";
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
      <TabList
        id={baseId}
        label={t("title")}
        value={tab}
        onValueChange={choose}
        tabs={TABS.map((key) => ({ value: key, label: t(`tabs.${key}`) }))}
      />
      <div
        {...tabPanelProps(baseId, "connection")}
        hidden={tab !== "connection"}
      >
        <StaffLineConnection
          connection={status.value.connection}
          replies={status.value.replies}
          canManage={canManage}
        />
      </div>
      <div {...tabPanelProps(baseId, "agents")} hidden={tab !== "agents"}>
        {opened.includes("agents") ? <AgentsTab canManage={canManage} /> : null}
      </div>
      <div {...tabPanelProps(baseId, "people")} hidden={tab !== "people"}>
        {opened.includes("people") ? (
          <StaffLinePeople canManage={canManage} />
        ) : null}
      </div>
      <div {...tabPanelProps(baseId, "messages")} hidden={tab !== "messages"}>
        {opened.includes("messages") ? <MessagesTab /> : null}
      </div>
    </div>
  );
}

"use client";

import { UserRoundCheck } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";

import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { CursorPagination } from "@/components/system/CursorPagination";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/PageHeader";
import { Skeleton } from "@/components/ui/skeleton";
import { useHrClockRefresh, useHrQuery } from "@/hooks/useHrQuery";
import { hrRefs } from "@/lib/convex/hrApi";
import { HR_CODES } from "@/lib/navigation";

import { HrPagedState, useHrPagedQuery } from "../HrPagedList";
import { HrGate, HrInlineError, useHrBack } from "../HrShared";
import { ApprovalList } from "./ApprovalList";
import { Elsewhere } from "./Elsewhere";
import { StandInForm, StandInLines } from "./StandIns";
import { useItemWords } from "./useItemWords";

/** Everything that waits for the reader's decision, on one page. */
export function ApprovalsScreen() {
  const t = useTranslations("Hr.approvals");
  const back = useHrBack();
  const { permissions } = useHrAccess();
  const set = useRef<HTMLButtonElement>(null);
  const [setting, setSetting] = useState(false);
  // Only somebody whose own work is to decide can be away from it.
  const decides =
    permissions.includes(HR_CODES.review) ||
    permissions.includes(HR_CODES.requests);
  return (
    <div className="relative max-w-3xl">
      <PageHeader compact title={t("title")} {...back}>
        {decides ? (
          <Button
            ref={set}
            type="button"
            variant="ghost"
            aria-expanded={setting}
            onClick={() => setSetting(!setting)}
            className="-mr-3 aria-expanded:bg-transparent"
          >
            <UserRoundCheck aria-hidden="true" />
            {t("standIn.set")}
          </Button>
        ) : null}
      </PageHeader>
      <HrGate code={HR_CODES.self}>
        <Approvals
          setting={setting && decides}
          onSetting={setSetting}
          onFocusSet={() => set.current?.focus()}
        />
      </HrGate>
    </div>
  );
}

function Approvals({
  setting,
  onSetting,
  onFocusSet,
}: {
  readonly setting: boolean;
  readonly onSetting: (setting: boolean) => void;
  /** Done with a stand-in: back to the button that sets one. */
  readonly onFocusSet: () => void;
}) {
  const t = useTranslations("Hr.approvals");
  const { today = "", timezone = "UTC", permissions } = useHrAccess();
  const managesRequests = permissions.includes(HR_CODES.requests);
  const now = useHrClockRefresh(true);
  const words = useItemWords({ timezone, today, now });
  const [said, setSaid] = useState("");
  const { view, paging } = useHrPagedQuery(
    hrRefs.inboxPage,
    today === "" ? "skip" : { today },
    "approvals",
  );
  const standIns = useHrQuery(
    hrRefs.ownStandIns,
    today === "" ? "skip" : { today },
    false,
  );
  const closeForm = () => {
    onSetting(false);
    onFocusSet();
  };
  const list = standIns?.ok && standIns.value.ok ? standIns.value : null;
  return (
    <div className="space-y-4">
      <p role="status" className="sr-only">
        {said}
      </p>
      {setting ? (
        <StandInForm
          today={today}
          onClose={closeForm}
          onSaved={(name) => {
            setSaid(t("standIn.saved", { name }));
            closeForm();
          }}
        />
      ) : null}
      {list ? (
        <StandInLines
          list={list}
          onEnded={() => {
            setSaid(t("standIn.ended"));
            onFocusSet();
          }}
        />
      ) : null}
      {view.kind === "loading" ? (
        <LoadingRows label={t("loading")} />
      ) : (
        <HrPagedState<typeof hrRefs.inboxPage>
          view={view}
          refused={(code) => <HrInlineError code={code} />}
        >
          {(_, rows) => (
            <ApprovalList
              key={paging.page}
              // Nothing tells the list that a change's 48 hours ran out.
              items={rows.filter(
                (row) => row.source !== "ACCESS" || row.expiresAt > now,
              )}
              words={words}
              timezone={timezone}
              canMove={managesRequests}
            />
          )}
        </HrPagedState>
      )}
      <CursorPagination {...paging} label={t("pages")} />
      {managesRequests && today !== "" ? (
        <Elsewhere today={today} words={words} />
      ) : null}
    </div>
  );
}

function LoadingRows({ label }: { readonly label: string }) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={label}
      className="divide-y divide-border"
    >
      {[0, 1, 2].map((row) => (
        <div key={row} aria-hidden="true" className="flex gap-3 py-3">
          <Skeleton className="size-8 shrink-0 rounded-full" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-5 w-40" />
            <Skeleton className="h-3 w-52" />
          </div>
        </div>
      ))}
    </div>
  );
}

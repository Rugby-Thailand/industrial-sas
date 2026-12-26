"use client";

import { Clock3, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useRef, useState } from "react";

import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { EmptyState } from "@/components/ui/EmptyState";
import { IconButton } from "@/components/ui/IconButton";
import { Label } from "@/components/ui/label";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { PageHeader } from "@/components/ui/PageHeader";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { hrRefs } from "@/lib/convex/hrApi";
import { useQuery } from "@/lib/convex/react";
import { HR_CODES, ROUTES } from "@/lib/navigation";

import { HrGate, HrInlineError, HrQueryState, useHrBack } from "../HrShared";
import { HrSiteSelect } from "../HrSiteSelect";
import { ShiftEditor, type EditTarget } from "./ShiftEditor";
import { ShiftIcon } from "./ShiftIcon";
import type { ShiftRow } from "./types";

/** The shifts of a workplace: their names, times and colours. */
export function HrShiftListScreen() {
  const t = useTranslations("Hr.shifts");
  const back = useHrBack();
  const access = useHrAccess();
  const usable =
    access.status !== "LOADING" &&
    access.permissions.includes(HR_CODES.schedule);
  const [site, setSite] = useState<string | null>(null);
  const siteId = site ?? access.sites[0]?.id ?? "";
  const [target, setTarget] = useState<EditTarget | null>(null);
  // Forward reopens the editor this entry belonged to.
  const last = useRef<EditTarget>({ id: null });
  const open = (next: EditTarget) => {
    last.current = next;
    setTarget(next);
  };
  return (
    <>
      <PageHeader
        title={t("week.list")}
        helpText={t("summary")}
        {...back}
        backFallbackHref={ROUTES.hrShifts}
      >
        {usable ? (
          <IconButton
            label={t("add")}
            disabled={siteId === "" || target !== null}
            onClick={() => open({ id: null })}
          >
            <Plus aria-hidden="true" />
          </IconButton>
        ) : null}
      </PageHeader>
      <HrGate code={HR_CODES.schedule}>
        <ShiftList
          siteId={siteId}
          onSite={setSite}
          target={target}
          onOpen={open}
          onOpenChange={(next) => setTarget(next ? last.current : null)}
        />
      </HrGate>
    </>
  );
}

function ShiftList({
  siteId,
  onSite,
  target,
  onOpen,
  onOpenChange,
}: {
  readonly siteId: string;
  readonly onSite: (siteId: string) => void;
  readonly target: EditTarget | null;
  readonly onOpen: (target: EditTarget) => void;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("Hr.shifts");
  const id = useId();
  const access = useHrAccess();
  const outcome = useQuery(
    hrRefs.shifts,
    siteId === "" ? "skip" : { warehouseId: siteId },
  ) as
    | undefined
    | { readonly ok: false; readonly requestId: string }
    | {
        readonly ok: true;
        readonly value:
          | { readonly ok: true; readonly items: readonly ShiftRow[] }
          | { readonly ok: false; readonly code: string };
      };
  const value = outcome?.ok ? outcome.value : undefined;
  const items = value?.ok ? value.items : [];
  return (
    <div className="max-w-3xl space-y-3">
      {access.sites.length > 1 || access.sitesComplete === false ? (
        <div className="sm:max-w-64">
          <Label htmlFor={`${id}-site`} className="sr-only">
            {t("site")}
          </Label>
          <HrSiteSelect
            id={`${id}-site`}
            surface="shifts-site"
            value={siteId}
            onChange={onSite}
            placeholder={t("chooseSite")}
            emptyLabel={t("noSites")}
            disabled={target !== null}
          />
        </div>
      ) : null}
      {siteId === "" ? (
        <EmptyState title={t("noSites")} body={t("chooseSiteHint")} />
      ) : (
        <HrQueryState outcome={outcome}>
          {() =>
            value && !value.ok ? (
              <HrInlineError code={value.code} />
            ) : items.length === 0 ? (
              <EmptyState
                icon={<Clock3 />}
                title={t("empty")}
                body={t("emptyHint")}
              />
            ) : (
              <RowList flush aria-label={t("week.list")}>
                {items.map((row) => (
                  <ListRow
                    key={row.id}
                    leading={
                      <ShiftIcon
                        startTime={row.startTime}
                        color={row.color}
                        className="size-5"
                      />
                    }
                    title={row.name}
                    facts={[
                      row.code,
                      t("timeValue", {
                        start: row.startTime,
                        end: row.endTime,
                        breakMinutes: row.breakMinutes,
                      }),
                      ...(row.endsNextDay ? [t("nextDay")] : []),
                    ].join(" · ")}
                    status={
                      row.status === "ACTIVE" ? null : (
                        <StatusBadge tone="muted" label={t("inactive")} />
                      )
                    }
                    aria-label={`${t("editLabel", { code: row.code })} ${row.name}`}
                    disabled={target !== null}
                    onOpen={() => onOpen({ id: row.id })}
                  />
                ))}
              </RowList>
            )
          }
        </HrQueryState>
      )}
      <ShiftEditor
        target={target}
        row={
          target?.id == null
            ? undefined
            : items.find((row) => row.id === target.id)
        }
        siteId={siteId}
        onOpenChange={onOpenChange}
      />
    </div>
  );
}

"use client";

import { useLocale, useTranslations } from "next-intl";

import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { CursorPagination } from "@/components/system/CursorPagination";
import { hrRefs } from "@/lib/convex/hrApi";

import { formatBusinessDate, formatDateTime } from "../format";
import { HrPagedState, useHrPagedQuery } from "../HrPagedList";

const SAFE_VALUE_FIELDS = new Set([
  "code",
  "displayName",
  "employmentStartDate",
  "employmentEndDate",
  "employmentType",
  "probationEndDate",
  "status",
]);
const LABELLED_FIELDS = new Set([
  "code",
  "displayName",
  "warehouseId",
  "userId",
  "supervisorUserId",
  "employmentStartDate",
  "employmentEndDate",
  "status",
  "branchId",
  "departmentId",
  "positionId",
  "levelId",
  "employmentType",
  "probationEndDate",
  "schedule",
]);

/** A stored audit value (JSON text) as the person reading it would expect. */
function auditValue(
  field: string,
  raw: string | undefined,
  locale: string,
  t: (key: string) => string,
): string {
  if (raw === undefined) return t("auditEmpty");
  let value: unknown = raw;
  try {
    value = JSON.parse(raw);
  } catch {
    /* plain text */
  }
  if (typeof value !== "string") return t("auditEmpty");
  if (field === "status") return t(value === "ACTIVE" ? "active" : "inactive");
  if (field === "employmentType")
    return value === "PERMANENT" || value === "FIXED_TERM"
      ? t(`employmentTypeValue.${value}`)
      : value;
  if (field.startsWith("employment") || field === "probationEndDate")
    return formatBusinessDate(value, locale);
  return value;
}

/**
 * Employee change history with human labels. Internal identifiers (site,
 * account, supervisor) are named as changed rather than printed as IDs.
 */
export function EmployeeHistory({
  employeeId,
}: {
  readonly employeeId: string;
}) {
  const t = useTranslations("Hr.employees");
  const locale = useLocale();
  const timezone = useHrAccess().timezone ?? "Asia/Bangkok";
  const { view, paging } = useHrPagedQuery(
    hrRefs.employeeHistoryPage,
    { employeeId },
    "employee-history",
  );
  // History never blocks the editor: a refusal or denial simply hides it.
  if (view.kind === "refused" || view.kind === "denied") return null;
  return (
    <section
      aria-labelledby={`${employeeId}-history`}
      className="space-y-2 border-t border-border pt-4"
      data-testid="hr-employee-history"
    >
      <h3
        id={`${employeeId}-history`}
        className="text-sm font-semibold text-text"
      >
        {t("history")}
      </h3>
      <HrPagedState<typeof hrRefs.employeeHistoryPage>
        view={view}
        refused={() => null}
      >
        {(_value, items) =>
          items.length === 0 ? (
            <p className="text-sm text-muted">{t("noHistory")}</p>
          ) : (
            <ol className="space-y-3 text-sm">
              {items.map((item) => {
                // A create sets the required code for the first time.
                // Updates can also add fields with no previous value.
                const created = item.changes.some(
                  (change) =>
                    change.field === "code" &&
                    change.from === undefined &&
                    change.to !== undefined,
                );
                const changes = item.changes.filter((change) =>
                  LABELLED_FIELDS.has(change.field),
                );
                return (
                  <li key={item.id} className="text-muted">
                    <span className="tabular-nums">
                      {formatDateTime(item.at, locale, timezone)}
                    </span>
                    {" · "}
                    <span className="text-text">{item.actorName ?? "—"}</span>
                    {" · "}
                    {t(created ? "auditCreated" : "auditUpdated")}
                    {created ? null : (
                      <ul className="mt-1 list-disc pl-5">
                        {changes.map((change) => (
                          <li key={change.field}>
                            <span className="text-text">
                              {t(`auditField.${change.field}`)}
                            </span>
                            {SAFE_VALUE_FIELDS.has(change.field)
                              ? `: ${auditValue(change.field, change.from, locale, t)} → ${auditValue(change.field, change.to, locale, t)}`
                              : ` ${t("auditChanged")}`}
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ol>
          )
        }
      </HrPagedState>
      <CursorPagination {...paging} label={t("historyPagination")} />
    </section>
  );
}

"use client";

import { useQuery } from "convex/react";
import { useEffect, useState } from "react";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { QueryGate } from "@/components/system/QueryGate";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { FormSelect } from "@/components/ui/FormSelect";
import { Notice } from "@/components/ui/Notice";
import { Panel } from "@/components/ui/Panel";
import { Link } from "@/i18n/navigation";
import { fgRefs, type OpenWork } from "@/lib/convex/finishedGoodsApi";
import { packageScanPath } from "@/lib/navigation";
import {
  FG_PATH,
  Heading,
  Loading,
  palletPath,
  Status,
  storagePath,
  useCanManage,
  useFGCrumb,
  useFGText,
} from "./shared";

type GroupKey = keyof OpenWork["groups"];
type Row = OpenWork["groups"][GroupKey][number];
const GROUPS: readonly GroupKey[] = [
  "issue",
  "measure",
  "place",
  "reserved",
  "moving",
];
const MINUTE = 60_000;
/** The per-kind read limit, for a result from before `limit` was returned. */
const DEFAULT_LIMIT = 50;

/** Age as the largest whole unit: 45m, 5h, 3d. */
export function ageText(since: number, now: number, th: boolean) {
  const minutes = Math.max(0, Math.floor((now - since) / MINUTE));
  if (minutes < 60) return th ? `${minutes} นาที` : `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return th ? `${hours} ชม.` : `${hours}h`;
  const days = Math.floor(hours / 24);
  return th ? `${days} วัน` : `${days}d`;
}

/** The existing screen that continues a row; each keeps its own checks. */
export function resumeAction(row: Row, canManage: boolean) {
  const details = { href: palletPath(row.palletId), key: "view" } as const;
  if (!canManage) return details;
  switch (row.state) {
    case "MOVE_RESERVED":
    case "IN_TRANSIT":
      return {
        href: `${palletPath(row.palletId)}/move`,
        key: row.owner?.mine ? "continue-move" : "open-move",
      } as const;
    case "AWAITING_MEASUREMENT":
    case "AWAITING_PLACEMENT":
      if (row.state === "AWAITING_PLACEMENT" && !row.simplePacking)
        return { href: storagePath(row.palletId), key: "store" } as const;
      return {
        href: packageScanPath({
          unitId: row.palletId,
          ...(row.batchId ? { batchId: row.batchId } : {}),
        }),
        key: "scan",
      } as const;
    case "RESERVED":
      return { href: palletPath(row.palletId), key: "place" } as const;
  }
}

function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), MINUTE);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

export function OpenWorkScreen() {
  return (
    <QueryGate scope="WAREHOUSE">
      {(warehouseId) => <OpenWorkLoader warehouseId={warehouseId} />}
    </QueryGate>
  );
}

function OpenWorkLoader({ warehouseId }: { warehouseId: string }) {
  const { t, locale } = useFGText();
  const root = useFGCrumb();
  const canManage = useCanManage();
  const outcome = useQuery(fgRefs.openWork, { warehouseId });
  const now = useNow();
  const [scope, setScope] = useState<"all" | "mine">("all");
  const [where, setWhere] = useState("");
  const heading = (
    <Heading
      title={t("copy.open-work")}
      description={t("copy.open-work-description")}
      breadcrumbs={[root]}
      backFallbackHref={FG_PATH}
    />
  );
  if (!outcome)
    return (
      <>
        {heading}
        <Loading />
      </>
    );
  if (!outcome.ok)
    return (
      <>
        {heading}
        <LedgerPanelStatus
          state={{ kind: "DENIED", requestId: outcome.requestId }}
        />
      </>
    );
  const work = outcome.value;
  const places = new Map<string, string>();
  for (const key of GROUPS)
    for (const row of work.groups[key])
      for (const at of row.locations) {
        places.set(`b:${at.buildingId}`, at.buildingCode);
        places.set(
          `f:${at.floorId}`,
          `${at.buildingCode} · ${t("copy.floor")} ${at.floorNumber}`,
        );
      }
  const options = places.size
    ? [
        { value: "", label: t("copy.open-work-all-locations") },
        ...[...places]
          .sort(([, a], [, b]) => a.localeCompare(b))
          .map(([value, label]) => ({ value, label })),
      ]
    : [];
  const selected = places.has(where) ? where : "";
  const visible = (row: Row) =>
    (scope === "all" || row.owner?.mine === true) &&
    (!selected ||
      row.locations.some((at) =>
        selected.startsWith("b:")
          ? `b:${at.buildingId}` === selected
          : `f:${at.floorId}` === selected,
      ));
  const shown = Object.fromEntries(
    GROUPS.map((key) => [key, work.groups[key].filter(visible)]),
  ) as Record<GroupKey, Row[]>;
  const total = GROUPS.reduce((sum, key) => sum + shown[key].length, 0);
  const filtered =
    total === 0 && GROUPS.some((key) => work.groups[key].length > 0);
  const filtering = scope === "mine" || Boolean(selected);
  // Groups the server did not read completely. A filter, or a group with
  // nothing visible, would otherwise read as a complete answer.
  const partial = GROUPS.filter((key) => work.truncated[key]);
  const partialUnseen =
    partial.length > 0 &&
    (filtering || partial.some((key) => shown[key].length === 0));
  const th = locale === "th";
  const limit = (work as { limit?: number }).limit ?? DEFAULT_LIMIT;
  return (
    <>
      {heading}
      <div className="mb-5 flex flex-wrap items-end gap-4">
        {/* A view switch, styled like the Notifications All/Unread switch:
            the filled primary style is kept for actions, not filters. */}
        <div
          role="group"
          aria-label={t("copy.open-work-show")}
          className="inline-flex rounded-lg border border-border bg-surface p-1"
        >
          {(["all", "mine"] as const).map((value) => (
            <Button
              key={value}
              size="sm"
              variant={scope === value ? "active" : "ghost"}
              aria-pressed={scope === value}
              onClick={() => setScope(value)}
            >
              {value === "all"
                ? t("copy.open-work-all")
                : t("copy.open-work-mine")}
            </Button>
          ))}
        </div>
        {options.length ? (
          <div className="w-full sm:w-auto sm:min-w-56">
            <FormSelect
              label={t("copy.open-work-location")}
              value={selected}
              onValueChange={setWhere}
              options={options}
              placeholder={t("copy.open-work-all-locations")}
              emptyLabel={t("copy.open-work-all-locations")}
            />
          </div>
        ) : null}
      </div>
      <p className="mb-4 text-sm text-muted" aria-live="polite">
        {GROUPS.map(
          (key) => `${t(`copy.open-work-group-${key}`)} ${shown[key].length}`,
        ).join(" · ")}
      </p>
      {selected ? (
        <p className="mb-4 text-sm text-muted">
          {t("copy.open-work-location-hides-unplaced")}
        </p>
      ) : null}
      {partialUnseen ? (
        <div className="mb-4">
          <Notice
            tone="warning"
            title={t("copy.open-work-partial")}
            body={t("copy.open-work-partial-body", {
              groups: partial
                .map((key) => t(`copy.open-work-group-${key}`))
                .join(", "),
            })}
          />
        </div>
      ) : null}
      {total === 0 ? (
        <EmptyState
          title={
            filtered && partial.length
              ? t("copy.open-work-no-match-checked")
              : filtered
                ? t("copy.open-work-no-match")
                : t("copy.open-work-empty")
          }
          body={
            filtered
              ? t("copy.open-work-no-match-body")
              : t("copy.open-work-empty-body")
          }
        />
      ) : (
        <div className="space-y-5">
          {GROUPS.filter((key) => shown[key].length > 0).map((key) => (
            <Panel
              key={key}
              as="section"
              aria-labelledby={`open-work-${key}`}
              className="space-y-3"
            >
              <h2
                id={`open-work-${key}`}
                className="text-lg leading-7 font-semibold"
              >
                {t(`copy.open-work-group-${key}`)}{" "}
                <span className="text-muted tabular-nums">
                  {shown[key].length}
                </span>
              </h2>
              {work.truncated[key] ? (
                <Notice
                  layout="inline"
                  title={t(
                    key === "issue"
                      ? "copy.open-work-truncated-issue"
                      : key === "reserved"
                        ? "copy.open-work-truncated-combined"
                        : "copy.open-work-truncated",
                    { limit },
                  )}
                />
              ) : null}
              <ul className="divide-y divide-border">
                {shown[key].map((row) => (
                  <WorkRow
                    key={row.key}
                    row={row}
                    age={ageText(row.since, now, th)}
                    canManage={canManage}
                  />
                ))}
              </ul>
            </Panel>
          ))}
        </div>
      )}
    </>
  );
}

function WorkRow({
  row,
  age,
  canManage,
}: {
  row: Row;
  age: string;
  canManage: boolean;
}) {
  const { t } = useFGText();
  const action = resumeAction(row, canManage);
  const place = (at: Row["locations"][number]) =>
    [
      at.buildingCode,
      `${t("copy.floor")} ${at.floorNumber}`,
      at.zoneLabel,
      at.positionCode,
    ]
      .filter(Boolean)
      .join(" · ");
  const source = row.locations.find((at) => at.role === "SOURCE");
  const target = row.locations.find((at) => at.role !== "SOURCE");
  return (
    <li className="flex flex-wrap items-start justify-between gap-3 py-3">
      <div className="min-w-0 space-y-1">
        <p className="flex flex-wrap items-center gap-2">
          <Link
            href={palletPath(row.palletId)}
            className="font-mono font-medium text-link underline-offset-4 hover:underline"
          >
            {row.palletCode}
          </Link>
          <Status value={row.state} />
          <span className="text-sm text-muted tabular-nums">
            {t("copy.open-work-age", { age })}
          </span>
        </p>
        {row.pickupUnknown === true ? (
          <p className="text-sm text-muted">
            {t("copy.open-work-pickup-unknown-row")}
          </p>
        ) : null}
        <p className="text-sm break-words">
          {row.product
            ? `${row.product.sku} · ${row.product.name}`
            : t("copy.this-record-is-unavailable")}
        </p>
        {source || target ? (
          <p className="text-sm break-words text-muted">
            {source && target
              ? `${place(source)} → ${place(target)}`
              : place((source ?? target)!)}
          </p>
        ) : null}
        {row.owner ? (
          <p className="text-sm text-muted">
            {row.owner.mine
              ? t("copy.open-work-owner-you")
              : t("copy.open-work-owner", {
                  name: row.owner.name ?? t("copy.another-operator"),
                })}
          </p>
        ) : null}
        {row.issue ? (
          <p className="text-sm font-medium break-words text-warning">
            {row.issue}
          </p>
        ) : null}
      </div>
      <Button
        asChild
        variant="outline"
        className="max-w-full text-center whitespace-normal"
      >
        <Link href={action.href}>
          {t(`copy.open-work-action-${action.key}`)}
        </Link>
      </Button>
    </li>
  );
}

"use client";

import { QueryGate } from "@/components/system/QueryGate";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { TableScroller } from "@/components/ui/TableScroller";
import { useAsyncOperation } from "@/hooks/useAsyncOperation";
import { useWorkspaceFeatureAction } from "@/hooks/useFeatureAction";
import { Link, useRouter } from "@/i18n/navigation";
import {
  storageLayoutRefs,
  type LayoutReadiness,
  type LayoutReadinessIssue,
} from "@/lib/convex/storageLayoutApi";
import {
  ROUTES,
  storageBuildingPath,
  storageFloorPath,
} from "@/lib/navigation";
import { completeTask } from "@/lib/taskNavigation";
import { useMutation, useQuery } from "convex/react";
import { Zap } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { IsometricBuilding } from "./IsometricBuilding";
import {
  layoutFailure,
  layoutRefusal,
  OperationFailure,
  type LayoutRefusal,
  storageWriteMessage,
  zoneUnmeasuredCount,
} from "./layoutActions";
import { BuildingUnavailable, LoadingCard } from "./StorageLayoutQueryStates";
import { metres, squareMetres } from "./storageLayoutShared";
import { useStorageBuilding } from "./useStorageBuilding";

export function StorageBuildingReview({
  buildingId,
}: {
  readonly buildingId: string;
}) {
  return (
    <QueryGate scope="WAREHOUSE">
      {(warehouseId) => (
        <ReviewContent warehouseId={warehouseId} buildingId={buildingId} />
      )}
    </QueryGate>
  );
}

function ReviewContent({
  warehouseId,
  buildingId,
}: {
  readonly warehouseId: string;
  readonly buildingId: string;
}) {
  const t = useTranslations("StorageLayouts");
  const panel = useTranslations("Panel");
  const router = useRouter();
  const canActivate = useWorkspaceFeatureAction("buildings", "activate");
  const outcome = useStorageBuilding(warehouseId, buildingId);
  const readinessOutcome = useQuery(storageLayoutRefs.readiness, {
    warehouseId,
    buildingId,
  });
  const activate = useMutation(storageLayoutRefs.activate);
  const lastActivation = useRef<Parameters<typeof activate>[0]>(undefined);
  const operation = useAsyncOperation({
    scope: `building-review:${warehouseId}:${buildingId}`,
    describeError: (code) => code || "NETWORK_ERROR",
    navigation: "write",
  });
  const [refusal, setRefusal] = useState<LayoutRefusal>();
  if (outcome === undefined) return <LoadingCard />;
  if (!outcome.ok || !outcome.value.found)
    return (
      <BuildingUnavailable
        warehouseId={warehouseId}
        buildingId={buildingId}
        page="review"
        deniedRequestId={outcome.ok ? undefined : outcome.requestId}
      />
    );
  const { building: savedBuilding, floors } = outcome.value;
  const unmeasuredPalletCount = floors.reduce(
    (sum, floor) => sum + zoneUnmeasuredCount(floor.storageZones),
    0,
  );
  const building = {
    ...savedBuilding,
    unmeasuredPalletCount,
    measuredAreaPartial: unmeasuredPalletCount > 0,
  };
  // "Ready" is only ever the server preflight's answer for this version (F15).
  const readiness: LayoutReadiness | undefined = readinessOutcome?.ok
    ? readinessOutcome.value
    : undefined;
  const readinessFailed = readinessOutcome !== undefined && !readiness?.found;
  const current =
    readiness?.found === true && readiness.version === building.version;
  const issues = current ? (readiness.issues ?? []) : [];
  const blocking = issues.filter((issue) => issue.blocking);
  const advisory = issues.filter((issue) => !issue.blocking);
  const ready = current && readiness.ready === true;
  async function submit(retryCommand?: Parameters<typeof activate>[0]) {
    if ((!retryCommand && !ready) || operation.busy) return;
    const payload = {
      warehouseId,
      buildingId,
      expectedVersion: building.version,
    };
    const command = retryCommand ?? {
      ...payload,
      requestId: operation.request(JSON.stringify(payload)),
    };
    lastActivation.current = command;
    setRefusal(undefined);
    await operation.run(
      () => activate(command),
      (result) => {
        if (!result.ok || !result.value.written)
          setRefusal(layoutRefusal(result, t("activate")));
        else {
          operation.clearRequests();
          lastActivation.current = undefined;
          operation.complete(() =>
            completeTask(storageBuildingPath(buildingId), router.replace),
          );
        }
      },
    );
  }
  const issueText = (issue: LayoutReadinessIssue) => {
    if (issue.code === "LAYOUT_CAPACITY_LIMIT")
      return storageWriteMessage(t, issue.code);
    const key = `layoutActions.issue.${issue.code}` as Parameters<typeof t>[0];
    return t.has(key)
      ? t(key)
      : t("layoutActions.issue.other", { code: issue.code });
  };
  const issueWhere = (issue: LayoutReadinessIssue) =>
    issue.zoneCode !== undefined && issue.floorNumber !== undefined
      ? t("layoutActions.issueWhereSpot", {
          floor: issue.floorNumber,
          code: issue.zoneCode,
          label: issue.zoneLabel ?? "",
        })
      : issue.floorNumber !== undefined
        ? t("layoutActions.issueWhereFloor", { floor: issue.floorNumber })
        : null;
  const issueList = (list: readonly LayoutReadinessIssue[]) => (
    <ul className="mt-3 space-y-2 text-sm">
      {list.map((issue, index) => (
        <li
          key={`${issue.code}:${issue.floorNumber ?? ""}:${issue.zoneCode ?? ""}:${index}`}
          className="flex flex-wrap items-center justify-between gap-2"
        >
          <span>
            {issueWhere(issue) ? (
              <span className="font-medium">{issueWhere(issue)} · </span>
            ) : null}
            {issueText(issue)}
          </span>
          {issue.floorNumber !== undefined && building.status !== "ARCHIVED" ? (
            <Button asChild size="sm" variant="ghost">
              <Link href={storageFloorPath(buildingId, issue.floorNumber)}>
                {t("layoutActions.fixFloor", { floor: issue.floorNumber })}
              </Link>
            </Button>
          ) : null}
        </li>
      ))}
    </ul>
  );
  return (
    <div className="space-y-4">
      <PageHeader
        title={t("reviewTitle")}
        summary={t("reviewDescription")}
        breadcrumbs={[
          { label: t("breadcrumbRoot"), href: ROUTES.storageLayouts },
          { label: savedBuilding.name, href: storageBuildingPath(buildingId) },
        ]}
      />
      <div className="min-w-0 space-y-4">
        <IsometricBuilding building={building} floors={floors} />
        <TableScroller label={t("reviewTitle")}>
          <Table scroll={false} className="border-collapse">
            <TableCaption className="px-4 py-3 text-left">
              {t("reviewTitle")}
            </TableCaption>
            <TableHeader>
              <TableRow className="border-b border-border-strong text-left">
                {[
                  "floors",
                  "dimensions",
                  "usableArea",
                  "blockedArea",
                  "storageZones",
                  "actions",
                ].map((key) => (
                  <TableHead
                    key={key}
                    scope="col"
                    aria-sort="none"
                    className="px-4 py-2 text-left font-semibold whitespace-nowrap"
                  >
                    {t(key)}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {floors.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6}>
                    <EmptyState
                      title={panel("empty")}
                      body={panel("emptyHint")}
                    />
                  </TableCell>
                </TableRow>
              ) : (
                floors.map((floor) => (
                  <TableRow
                    key={floor.floorId}
                    className="border-b border-border last:border-0"
                  >
                    <TableHead
                      scope="row"
                      className="px-4 py-3 text-left align-top font-normal"
                    >
                      {t("floor", { floor: floor.floorNumber })}
                    </TableHead>
                    <TableCell className="px-4 py-3 text-left align-top">
                      {`${metres(floor.widthMm ?? building.widthMm)} × ${metres(floor.depthMm ?? building.depthMm)} m`}
                    </TableCell>
                    <TableCell className="px-4 py-3 text-left align-top">
                      {`${squareMetres(floor.usableAreaSqMm)} m²`}
                    </TableCell>
                    <TableCell className="px-4 py-3 text-left align-top">
                      {`${squareMetres(floor.reservedAreaSqMm)} m²`}
                    </TableCell>
                    <TableCell className="px-4 py-3 text-left align-top">
                      {floor.storageZones.length}
                    </TableCell>
                    <TableCell className="px-4 py-3 text-left align-top">
                      {building.status === "ARCHIVED" ? null : (
                        <Button size="sm" variant="ghost" asChild>
                          <Link
                            href={storageFloorPath(
                              buildingId,
                              floor.floorNumber,
                            )}
                          >
                            <Zap className="size-3.5" />
                            {t("quickChange")}
                          </Link>
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </TableScroller>
      </div>
      <aside className="space-y-4" aria-label={t("review")}>
        {building.status === "ARCHIVED" ? (
          <Notice tone="muted" title={t("layoutActions.archivedNotice")} />
        ) : building.status === "ACTIVE" ? (
          <Notice
            tone="muted"
            title={t("layoutActions.readinessActiveNotice")}
          />
        ) : null}
        {readinessFailed ? (
          <Notice
            tone="warning"
            title={t("layoutActions.readinessUnavailable")}
          />
        ) : !current ? (
          <p role="status" className="text-sm text-muted">
            {t("layoutActions.readinessChecking")}
          </p>
        ) : blocking.length > 0 ? (
          <Notice
            layout="panel"
            tone="warning"
            title={t("layoutActions.readinessBlocked")}
            testId="readiness-blocking"
          >
            {issueList(blocking)}
          </Notice>
        ) : (
          <Notice
            tone="success"
            title={t("readyToActivate")}
            body={t("validationPassed")}
            testId="readiness-ready"
          />
        )}
        {current && advisory.length > 0 ? (
          <Notice
            layout="panel"
            tone="muted"
            title={t("layoutActions.readinessAdvisory")}
          >
            {issueList(advisory)}
          </Notice>
        ) : null}
        <OperationFailure
          failure={layoutFailure(refusal, operation)}
          onRetry={() => {
            // The live preflight becomes not-ready once activation commits.
            // Recover its accepted result with the exact original command.
            if (lastActivation.current) void submit(lastActivation.current);
          }}
          retrying={operation.busy}
        />
        {building.status !== "ACTIVE" && canActivate ? (
          <>
            <Button
              className="w-full"
              variant="success"
              disabled={operation.busy || !ready}
              onClick={() => void submit()}
            >
              {operation.busy
                ? t("activating")
                : building.status === "ARCHIVED"
                  ? t("layoutActions.reactivate")
                  : t("activate")}
            </Button>
            {current && !ready ? (
              <p className="text-xs text-muted">
                {t("layoutActions.activateBlocked")}
              </p>
            ) : null}
          </>
        ) : null}
      </aside>
    </div>
  );
}

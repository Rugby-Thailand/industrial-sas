"use client";

import { Languages } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { useLocaleSwitch } from "@/components/shell/LocaleSwitcher";
import { QueryGate } from "@/components/system/QueryGate";
import { Button } from "@/components/ui/button";
import type { DialogCompletionHandle } from "@/components/ui/dialog";
import { IconButton } from "@/components/ui/IconButton";
import { ErrorNotice } from "@/components/ui/Notice";
import { PageContainer } from "@/components/ui/PageContainer";
import { PageHeader } from "@/components/ui/PageHeader";
import { ScanIcon } from "@/components/ui/ScanIcon";
import { CodeCameraDialog } from "@/features/finishedGoods";
import { fromThaiKeys, ScanField, useScannerKeys } from "@/features/storageKit";
import { useRouter } from "@/i18n/navigation";
import { useConvex } from "@/lib/convex/react";
import { useQueryParams } from "@/lib/deepLink";
import { floorRefs, type FloorSeen } from "@/lib/convex/stockApi";
import { ROUTES } from "@/lib/navigation";
import { guardedNavigate } from "@/lib/navigationGuard";
import { mapPalletPath, palletLoadPath } from "@/lib/storageMapPaths";
import { DayRows } from "./DayRows";
import { FloorRows } from "./FloorRows";
import { FloorAnswer } from "./FloorAnswer";
import { loadMemory } from "./loadMemory";
import { useDeviceChoice } from "./useDeviceChoice";
import { useInAddress } from "./useInAddress";

/** The first thing on the floor: one scan opens what comes next. */
export function FloorScreen() {
  const t = useTranslations("PalletsFloor.today");
  const { readiness, selectedWarehouseId } = useWorkspace();
  const ready =
    readiness.kind === "READY_TO_QUERY" && selectedWarehouseId !== undefined;
  return (
    <PageContainer size="compact">
      {ready ? null : <FloorHeader title={t("title")} />}
      <QueryGate scope="WAREHOUSE" loadingLabel={t("loading")}>
        {(warehouseId) => <Floor key={warehouseId} warehouseId={warehouseId} />}
      </QueryGate>
    </PageContainer>
  );
}

function FloorHeader({
  title,
  back,
  children,
}: {
  readonly title: string;
  /** Where Back goes when the page was opened on an answer. */
  readonly back?: string;
  readonly children?: ReactNode;
}) {
  const t = useTranslations("PalletsFloor.today");
  const language = useLocaleSwitch();
  return (
    <PageHeader compact title={title} backFallbackHref={back ?? null}>
      {children}
      <IconButton
        label={t("language")}
        pending={language.isPending}
        onClick={language.choose}
      >
        <Languages aria-hidden="true" />
      </IconButton>
    </PageHeader>
  );
}

/** Where a fresh scan goes at once; anything else is shown here. */
function straightTo(seen: FloorSeen, building: string | null) {
  if (seen.kind !== "pallet") return null;
  // One of another building than the device works in: say where it is first.
  if (building !== null && seen.building && seen.building.id !== building)
    return null;
  if (seen.next === "store") return mapPalletPath(seen.id);
  if (seen.next === "truck") return palletLoadPath(seen.truck.id);
  return null;
}

function Floor({ warehouseId }: { readonly warehouseId: string }) {
  const t = useTranslations("PalletsFloor.today");
  const convex = useConvex();
  const router = useRouter();
  // The address as the router knows it: Back on a directly opened answer
  // replaces it with the same page, which the browser events do not tell.
  const code = useQueryParams().get("seen");
  const [, setCode] = useInAddress("seen");
  const [choice] = useDeviceChoice(loadMemory, warehouseId);
  const [camera, setCamera] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const dialog = useRef<DialogCompletionHandle>(null);
  // Only the newest scan counts, and none after the page is left.
  const latest = useRef(0);
  useEffect(
    () => () => {
      latest.current += 1;
    },
    [],
  );

  async function scan(text: string) {
    const mine = ++latest.current;
    setFailed(false);
    setBusy(true);
    let found: { readonly code: string; readonly seen: FloorSeen } | null =
      null;
    // A scanner types Thai letters while the keyboard is Thai.
    for (const one of new Set([text.trim(), fromThaiKeys(text.trim())])) {
      const answer = await convex
        .query(floorRefs.seen, { warehouseId, code: one })
        .catch(() => null);
      if (!answer?.ok) break;
      const unknown = answer.value.kind === "unknown";
      // Said as it was read, unless the other spelling knows it.
      if (!found || !unknown) found = { code: one, seen: answer.value };
      if (!unknown) break;
    }
    if (mine !== latest.current) return;
    setBusy(false);
    if (!found) return setFailed(true);
    const to = straightTo(found.seen, choice.buildingId);
    if (to) return guardedNavigate(() => router.push(to));
    // A second answer takes the place of the first, so Back leaves both.
    setCode(found.code, code === null);
  }
  useScannerKeys((read) => void scan(read));

  const field = (
    <ScanField
      label={t("number")}
      hint={t("camera")}
      onCode={(read) => void scan(read)}
    />
  );
  return (
    <>
      <FloorHeader
        title={t(code === null ? "title" : "seen")}
        {...(code === null ? {} : { back: ROUTES.palletFloor })}
      >
        {code === null ? null : (
          <IconButton label={t("again")} onClick={() => setCamera(true)}>
            <ScanIcon aria-hidden="true" />
          </IconButton>
        )}
      </FloorHeader>
      <CodeCameraDialog
        label={t("scan")}
        hint={t("camera")}
        completionRef={dialog}
        open={camera}
        onOpenChange={setCamera}
        onCode={(read) => {
          setCamera(false);
          void scan(read);
        }}
      />
      {failed ? <ErrorNotice message={t("notAsked")} /> : null}
      {code === null ? (
        <>
          <Button
            className="h-40 w-full flex-col gap-3 rounded-2xl text-xl"
            pending={busy}
            onClick={() => setCamera(true)}
          >
            <ScanIcon aria-hidden="true" className="size-14" />
            {t("scan")}
          </Button>
          <DayRows warehouseId={warehouseId} />
          <FloorRows warehouseId={warehouseId} />
          <div className="max-w-72">{field}</div>
        </>
      ) : (
        <FloorAnswer
          key={code}
          warehouseId={warehouseId}
          code={code}
          field={field}
        />
      )}
    </>
  );
}
